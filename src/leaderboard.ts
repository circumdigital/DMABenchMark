import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Client } from '@libsql/client'
import { and, desc, eq, lt, sql } from 'drizzle-orm'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { challenges, rateLimits, scores } from './schema.js'

const type = z.string().regex(/^[a-z0-9_-]{1,40}$/)
const name = z.string().trim().min(1).max(32).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const score = z.number().nonnegative()
const submission = z.strictObject({
  type, name, score,
  hwid: z.string().trim().min(1).max(256).regex(/^[!-~]+$/),
  challenge: z.string().regex(/^[a-f0-9]{64}$/),
})
const edit = z.strictObject({ name, score }).partial()
  .refine(data => data.name !== undefined || data.score !== undefined)
const page = z.object({
  type,
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
})
const secret = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/)
const config = z.object({
  ADMIN_TOKEN: secret,
  HWID_SECRET: secret,
  SCORE_LIMITS: z.string(),
}).refine(env => env.ADMIN_TOKEN !== env.HWID_SECRET)
const { id, time, hwid } = scores
const fields = { id, time, type: scores.type, name: scores.name, score: scores.score }
const challengeTtlMs = 90_000
const rateWindowMs = 60_000
const rateLimitCount = 60

export function createApp(db: LibSQLDatabase, client: Client, env: NodeJS.ProcessEnv) {
  const settings = config.parse(env)
  const limits = z.record(type, z.number().positive()).parse(JSON.parse(settings.SCORE_LIMITS))
  const app = new Hono().basePath('/api/leaderboard')
  const getClientIp = (forwarded: string | undefined, real: string | undefined) => {
    const address = real?.trim() || forwarded?.split(',')[0]?.trim() || 'unknown'
    return address.slice(0, 128)
  }
  const consumeRateLimit = async (ip: string) => {
    const now = Date.now()
    const bucket = createHmac('sha256', settings.HWID_SECRET)
      .update('ip:' + ip + ':' + Math.floor(now / rateWindowMs)).digest('hex')
    await client.execute({
      sql: 'delete from submission_rate_limits where expiresAt < ?',
      args: [now],
    })
    const result = await client.execute({
      sql: 'insert into submission_rate_limits (bucket, count, expiresAt) values (?, 1, ?) on conflict (bucket) do update set count = submission_rate_limits.count + 1 where submission_rate_limits.count < ? returning count',
      args: [bucket, now + rateWindowMs, rateLimitCount],
    })
    return result.rows.length > 0
  }
  app.onError((error, c) => {
    console.error('Leaderboard request failed', error)
    return c.json({ error: 'internal_error' }, 500)
  })
  app.use('*', async (c, next) => {
    if (['POST', 'PATCH', 'DELETE'].includes(c.req.method)) {
      if (c.req.method === 'POST') {
        if (c.req.path.endsWith('/challenge')) {
          await next()
          return
        }
        const ip = getClientIp(c.req.header('x-forwarded-for'), c.req.header('x-real-ip'))
        if (!(await consumeRateLimit(ip))) return c.json({ error: 'rate_limited' }, 429)
        await next()
        return
      }
      const token = settings.ADMIN_TOKEN
      const expected = Buffer.from('Bearer ' + token)
      const received = Buffer.from(c.req.header('authorization') ?? '')
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
        return c.json({ error: 'unauthorized' }, 401)
      }
    }
    await next()
  })
  app.use('*', bodyLimit({ maxSize: 4096, onError: c => c.json({ error: 'body_too_large' }, 413) }))

  app.get('/', async c => {
    const query = page.safeParse(c.req.query())
    if (!query.success) return c.json({ error: 'invalid_query' }, 400)
    const { type, limit, offset } = query.data
    const rows = await db.select(fields).from(scores).where(eq(scores.type, type))
      .orderBy(desc(scores.score), time, id).limit(limit).offset(offset)
    return c.json(rows)
  })

  app.post('/challenge', async c => {
    const ip = getClientIp(c.req.header('x-forwarded-for'), c.req.header('x-real-ip'))
    const ipHash = createHmac('sha256', settings.HWID_SECRET).update('challenge-ip:' + ip).digest('hex')
    const now = Date.now()
    await db.delete(challenges).where(lt(challenges.expiresAt, now))
    const bucket = createHmac('sha256', settings.HWID_SECRET)
      .update('ip:' + ip + ':' + Math.floor(now / rateWindowMs)).digest('hex')
    const limited = await client.execute({
      sql: 'insert into submission_rate_limits (bucket, count, expiresAt) values (?, 1, ?) on conflict (bucket) do update set count = submission_rate_limits.count + 1 where submission_rate_limits.count < ? returning count',
      args: [bucket, now + rateWindowMs, rateLimitCount],
    })
    if (!limited.rows.length) return c.json({ error: 'rate_limited' }, 429)
    const challenge = randomBytes(32).toString('hex')
    const tokenHash = createHash('sha256').update(challenge).digest('hex')
    const created = await client.execute({
      sql: 'insert into submission_challenges (tokenHash, ipHash, expiresAt) select ?, ?, ? where (select count(*) from submission_challenges where ipHash = ? and expiresAt >= ?) < 10 returning tokenHash',
      args: [tokenHash, ipHash, now + challengeTtlMs, ipHash, now],
    })
    if (!created.rows.length) return c.json({ error: 'too_many_pending_challenges' }, 429)
    return c.json({ challenge, expiresIn: challengeTtlMs / 1000 }, 201)
  })

  app.use('/:id', async (c, next) => {
    if (!z.uuid().safeParse(c.req.param('id')).success) return c.json({ error: 'invalid_id' }, 400)
    await next()
  })
  app.get('/:id', async c => {
    const [row] = await db.select(fields).from(scores).where(eq(id, c.req.param('id')))
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404)
  })

  app.post('/', async c => {
    const input = submission.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ error: 'invalid_submission' }, 400)
    const data = input.data
    if (!Object.hasOwn(limits, data.type) || data.score > limits[data.type]) {
      return c.json({ error: 'invalid_type_or_score' }, 422)
    }
    const tokenHash = createHash('sha256').update(data.challenge).digest('hex')
    const ip = getClientIp(c.req.header('x-forwarded-for'), c.req.header('x-real-ip'))
    const ipHash = createHmac('sha256', settings.HWID_SECRET).update('challenge-ip:' + ip).digest('hex')
    const device = createHmac('sha256', settings.HWID_SECRET).update(data.hwid.toLowerCase()).digest('hex')
    const [validChallenge] = await db.delete(challenges).where(and(
      eq(challenges.tokenHash, tokenHash),
      eq(challenges.ipHash, ipHash),
      sql`${challenges.expiresAt} >= ${Date.now()}`,
    )).returning({ tokenHash: challenges.tokenHash })
    if (!validChallenge) return c.json({ error: 'invalid_or_expired_challenge' }, 400)
    const [row] = await db.insert(scores).values({ ...data, hwid: device })
      .onConflictDoUpdate({
        target: [scores.type, hwid],
        set: { score: data.score, name: data.name, time: sql`excluded.time` },
        setWhere: and(sql`${scores.score} < ${data.score}`,
          sql`${time} <= excluded.time - 30000`),
      }).returning(fields)
    return row ? c.json(row) : c.json({ error: 'not_improved_or_cooldown' }, 409)
  })

  app.patch('/:id', async c => {
    const input = edit.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ error: 'invalid_edit' }, 400)
    const match = eq(id, c.req.param('id'))
    const changes = input.data
    if (changes.score !== undefined) {
      const [current] = await db.select({ type: scores.type }).from(scores).where(match)
      if (!current) return c.json({ error: 'not_found' }, 404)
      if (!Object.hasOwn(limits, current.type) || changes.score > limits[current.type]) {
        return c.json({ error: 'invalid_score' }, 422)
      }
    }
    const [row] = await db.update(scores).set(changes).where(match).returning(fields)
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404)
  })

  app.delete('/:id', async c => {
    const [row] = await db.delete(scores).where(eq(id, c.req.param('id'))).returning({ id })
    return row ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
  })
  return app
}

import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { createApp } from '../src/leaderboard.js'

test('leaderboard permissions, ranking and atomic personal bests', async t => {
  const client = createClient({ url: 'file::memory:' })
  t.after(() => client.close())
  const db = drizzle(client)
  await migrate(db, { migrationsFolder: './drizzle' })
  const admin = 'b'.repeat(32)
  const app = createApp(db, client, {
    ADMIN_TOKEN: admin, HWID_SECRET: 'c'.repeat(32),
    SCORE_LIMITS: '{"read":100,"write":200}',
  })
  const url = '/api/leaderboard'
  const request = (method: string, path = '', token = '', data?: unknown, ip = '198.51.100.1') =>
    app.request(url + path, {
      method, body: JSON.stringify(data),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    })
  const challenge = async () => {
    const response = await request('POST', '/challenge')
    assert.equal(response.status, 201)
    return (await response.json() as { challenge: string }).challenge
  }
  const entry = { name: '测试', score: 10, type: 'read', hwid: 'Device1' }
  const post = async (changes = {}) => request('POST', '', '', { ...entry, challenge: await challenge(), ...changes })
  assert.equal((await request('POST', '', '', { ...entry, challenge: 'a'.repeat(64) })).status, 400)
  assert.equal((await post({ time: '2020' })).status, 400)
  assert.equal((await post({ score: 101 })).status, 422)
  assert.equal((await post({ type: 'other' })).status, 422)
  const responses = await Promise.all([post(), post()])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  const first = await responses.find(r => r.ok)!.json() as { id: string }
  assert.ok(!('hwid' in first))
  const path = '/' + first.id
  assert.equal((await post({ score: 12, hwid: 'device1' })).status, 409)
  await client.execute('update leaderboard set time = time - 60000')
  assert.equal((await post({ score: 9 })).status, 409)
  assert.equal((await post({ score: 15 })).status, 200)
  assert.equal((await post({ type: 'write', score: 120 })).status, 200)
  assert.equal((await post({ hwid: 'other', score: 30 })).status, 200)
  const list = await (await request('GET', '?type=read')).json() as { score: number }[]
  assert.deepEqual(list.map(row => row.score), [30, 15])
  assert.equal((await request('PATCH', path, '', { score: 1 })).status, 401)
  assert.equal((await request('PATCH', path, admin, { score: 101 })).status, 422)
  assert.equal((await request('PATCH', path, admin, { score: 1 })).status, 200)
  assert.equal((await request('GET', path)).status, 200)
  assert.equal((await request('DELETE', path)).status, 401)
  assert.equal((await request('DELETE', path, admin)).status, 204)
  assert.equal((await request('GET', path)).status, 404)
  const oneUse = await challenge()
  const challengeEntry = { ...entry, hwid: 'challenge-test', challenge: oneUse }
  assert.equal((await request('POST', '', '', challengeEntry)).status, 200)
  assert.equal((await request('POST', '', '', { ...challengeEntry, score: 11 })).status, 400)
})

test('anonymous challenge and submit requests are rate limited per source', async t => {
  const client = createClient({ url: 'file::memory:' })
  t.after(() => client.close())
  const db = drizzle(client)
  await migrate(db, { migrationsFolder: './drizzle' })
  const app = createApp(db, client, {
    ADMIN_TOKEN: 'b'.repeat(32), HWID_SECRET: 'c'.repeat(32), SCORE_LIMITS: '{"read":100}',
  })
  const url = '/api/leaderboard/challenge'
  const send = () => app.request(url, { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' } })
  for (let index = 0; index < 60; index++) {
    const response = await send()
    if (response.status === 429) break
  }
  assert.equal((await send()).status, 429)
})

test('a source can hold at most ten unspent challenges', async t => {
  const client = createClient({ url: 'file::memory:' })
  t.after(() => client.close())
  const db = drizzle(client)
  await migrate(db, { migrationsFolder: './drizzle' })
  const app = createApp(db, client, {
    ADMIN_TOKEN: 'b'.repeat(32), HWID_SECRET: 'c'.repeat(32), SCORE_LIMITS: '{"read":100}',
  })
  const send = () => app.request('/api/leaderboard/challenge', {
    method: 'POST', headers: { 'x-forwarded-for': '192.0.2.40' },
  })
  for (let index = 0; index < 10; index++) assert.equal((await send()).status, 201)
  const limited = await send()
  assert.equal(limited.status, 429)
  assert.deepEqual(await limited.json(), { error: 'too_many_pending_challenges' })
})

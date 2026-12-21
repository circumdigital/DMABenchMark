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
  const submit = 'a'.repeat(32)
  const admin = 'b'.repeat(32)
  const app = createApp(db, {
    SUBMIT_TOKEN: submit, ADMIN_TOKEN: admin, HWID_SECRET: 'c'.repeat(32),
    SCORE_LIMITS: '{"read":100,"write":200}',
  })
  const url = '/api/leaderboard'
  const request = (method: string, path = '', token = '', data?: unknown) =>
    app.request(url + path, {
      method, body: JSON.stringify(data),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    })
  const entry = { name: '测试', score: 10, type: 'read', hwid: 'Device1' }
  const post = (changes = {}) => request('POST', '', submit, { ...entry, ...changes })
  assert.equal((await request('POST', '', '', entry)).status, 401)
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
  assert.equal((await request('PATCH', path, submit, { score: 1 })).status, 401)
  assert.equal((await request('PATCH', path, admin, { score: 101 })).status, 422)
  assert.equal((await request('PATCH', path, admin, { score: 1 })).status, 200)
  assert.equal((await request('GET', path)).status, 200)
  assert.equal((await request('DELETE', path, submit)).status, 401)
  assert.equal((await request('DELETE', path, admin)).status, 204)
  assert.equal((await request('GET', path)).status, 404)
})

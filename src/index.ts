import 'dotenv/config'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { createApp } from './app.js'

const client = createClient({
  url: process.env.DATABASE_URL ?? 'file:leaderboard.db',
  authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
})
const app = createApp(drizzle(client), process.env)
export default app

import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { check, index, integer, real, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'

export const scores = sqliteTable('leaderboard', {
  id: text().primaryKey().$defaultFn(() => randomUUID()),
  time: integer({ mode: 'timestamp_ms' }).default(sql`(cast(unixepoch('subsec') * 1000 as integer))`).notNull(),
  type: text().notNull(),
  score: real().notNull(),
  name: text().notNull(),
  hwid: text().notNull(),
}, table => [
  unique().on(table.type, table.hwid),
  index('ranking_idx').on(table.type, sql`score desc`, table.time, table.id),
  check('valid_score', sql`${table.score} between 0 and 1.7976931348623157e308`),
])

export const challenges = sqliteTable('submission_challenges', {
  tokenHash: text().primaryKey(),
  ipHash: text().notNull(),
  expiresAt: integer().notNull(),
})

export const rateLimits = sqliteTable('submission_rate_limits', {
  bucket: text().primaryKey(),
  count: integer().notNull(),
  expiresAt: integer().notNull(),
})

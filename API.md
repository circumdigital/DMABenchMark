# DMA Benchmark 排行榜 API

生产环境基础地址为 https://dmabenchmark.vercel.app/api/leaderboard，使用 HTTPS。

## 认证与通用规则

GET 和免登录提交接口公开。管理员 PATCH、DELETE 使用 ADMIN_TOKEN，通过 Authorization: Bearer YOUR_ADMIN_TOKEN 传入。管理员令牌仅保存在可信服务端。JSON 请求使用 Content-Type: application/json，请求体最大 4096 字节。

| 字段 | 类型 | 规则 |
|---|---|---|
| id | string | 服务端生成的 UUID |
| time | string | 提交时间，ISO 8601 UTC |
| type | string | 小写字母、数字、下划线或连字符，1–40 字符，须在 SCORE_LIMITS 配置 |
| score | number | 不小于 0 且不超过该类型上限 |
| name | string | 去除首尾空白后 1–32 字符，不能含控制或格式字符 |
| hwid | string | 提交必填，1–256 个可见 ASCII 字符，服务端仅保存 HMAC 摘要 |
| challenge | string | 提交必填，挑战接口返回的 64 位小写十六进制值 |

## 查询排行榜

GET /api/leaderboard?type=default&limit=50&offset=0。type 必填，limit 默认 50、范围 1–100，offset 默认 0、范围 0–10000。结果按分数降序，平分时按提交时间和 ID 排序。无记录返回 []。

~~~sh
curl 'https://dmabenchmark.vercel.app/api/leaderboard?type=default&limit=50&offset=0'
~~~

## 查询单条记录

GET /api/leaderboard/{id}，ID 必须为 UUID。成功时返回排行榜对象。

~~~sh
curl 'https://dmabenchmark.vercel.app/api/leaderboard/2e86fcb8-c518-43cb-9d06-9daebf72932f'
~~~

## 申请短期挑战码

POST /api/leaderboard/challenge 无需登录。每个来源 IP 每分钟最多 60 次挑战或提交请求，共用一个额度。每个来源最多有 10 个未使用挑战码。挑战码有效期 90 秒，并绑定申请时的来源 IP。

~~~sh
curl -X POST 'https://dmabenchmark.vercel.app/api/leaderboard/challenge'
~~~

成功返回 HTTP 201。

~~~json
{"challenge":"64位小写十六进制挑战码","expiresIn":90}
~~~

## 提交或更新个人最高分

取得挑战码后，在 90 秒内向 POST /api/leaderboard 提交成绩。挑战码只能成功使用一次，且提交请求来源 IP 必须与申请挑战码时的 IP 一致。每台设备每个排行榜类型最多一条记录。只有更高分数且距设备上次成功提交至少 30 秒时才会更新。

~~~sh
curl -X POST 'https://dmabenchmark.vercel.app/api/leaderboard' \
  -H 'Content-Type: application/json' \
  -d '{"type":"default","score":9527.5,"name":"玩家A","hwid":"device-001","challenge":"64位小写十六进制挑战码"}'
~~~

成功返回 HTTP 200 及成绩对象。分数未提高或设备仍在冷却期时返回 HTTP 409 和 {"error":"not_improved_or_cooldown"}。无效、过期、已用或来源 IP 不匹配的挑战返回 HTTP 400 和 {"error":"invalid_or_expired_challenge"}。

## 管理员修改记录

PATCH /api/leaderboard/{id} 需要 ADMIN_TOKEN，请求体至少含 name 或 score，可同时修改两项。更新时间保留。成功时返回更新后对象。

~~~sh
curl -X PATCH 'https://dmabenchmark.vercel.app/api/leaderboard/2e86fcb8-c518-43cb-9d06-9daebf72932f' \
  -H 'Authorization: Bearer YOUR_ADMIN_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"name":"新名称","score":9600}'
~~~

## 管理员删除记录

DELETE /api/leaderboard/{id} 需要 ADMIN_TOKEN。成功返回 HTTP 204 且无响应体。

~~~sh
curl -X DELETE 'https://dmabenchmark.vercel.app/api/leaderboard/2e86fcb8-c518-43cb-9d06-9daebf72932f' \
  -H 'Authorization: Bearer YOUR_ADMIN_TOKEN'
~~~

## 错误码

| HTTP | 错误 | 含义 |
|---:|---|---|
| 400 | invalid_query | 查询参数错误 |
| 400 | invalid_id | ID 不是 UUID |
| 400 | invalid_submission | 提交内容或字段错误 |
| 400 | invalid_edit | 修改内容无效或没有修改字段 |
| 400 | invalid_or_expired_challenge | 挑战无效、过期、已用或来源 IP 不匹配 |
| 401 | unauthorized | 管理员令牌缺失或无效 |
| 404 | not_found | 记录不存在 |
| 409 | not_improved_or_cooldown | 分数未提高或设备处于冷却期 |
| 413 | body_too_large | 请求体超过 4096 字节 |
| 422 | invalid_type_or_score | 类型未配置或分数超过上限 |
| 422 | invalid_score | 管理员修改的分数超过上限 |
| 429 | rate_limited | IP 每分钟请求数已达 60 次 |
| 429 | too_many_pending_challenges | IP 有 10 个未使用挑战码 |
| 500 | internal_error | 服务器内部错误 |

## 防刷说明

服务端为每次挑战生成 256 位随机值，仅保存 SHA-256 摘要，提交时原子删除挑战记录。挑战和限流状态保存在共享 Turso 数据库中。限流以 Vercel 提供的来源 IP 为准，只保存 HMAC 摘要。设备标识同样经 HMAC-SHA256 处理，数据库不保存原始标识。

挑战码用于防重放，不证明桌面客户端提交的跑分真实。开源客户端可自行申请挑战并构造成绩请求。分数上限、每 IP 限流和设备冷却可限制滥用规模，但不能单独验证跑分真实性。

# DMA Benchmark 排行榜 API

生产环境 API 使用 HTTPS，基础地址为 `https://dmabenchmark.vercel.app/api/leaderboard`。

## 认证

`GET` 接口公开。`POST` 使用 `SUBMIT_TOKEN`，`PATCH` 和 `DELETE` 使用 `ADMIN_TOKEN`。在 `Authorization` 请求头中传入 Bearer Token。

~~~http
Authorization: Bearer YOUR_TOKEN
~~~

写入接口应从可信后端调用。请勿将令牌嵌入客户端程序或公开网页。JSON 请求使用 `Content-Type: application/json`，请求体上限为 4096 字节。

## 字段

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 服务端生成的 UUID |
| `time` | string | 提交时间，ISO 8601 UTC 格式 |
| `type` | string | 类型，仅小写字母、数字、下划线和连字符，1–40 字符 |
| `score` | number | 大于或等于 0，不能超过类型上限 |
| `name` | string | 昵称，去除首尾空白后 1–32 字符，不能含控制或格式字符 |
| `hwid` | string | 仅提交时提供，1–256 个可见 ASCII 字符，经 HMAC 摘要保存，不会返回 |

`id` 和 `time` 由服务端生成。提交请求不接受额外字段。

## 查询排行榜

`GET /api/leaderboard?type=default&limit=50&offset=0`

| 参数 | 必填 | 默认值 | 规则 |
|---|---|---:|---|
| `type` | 是 | — | 排行榜类型 |
| `limit` | 否 | 50 | 整数，1–100 |
| `offset` | 否 | 0 | 整数，0–10000 |

按分数由高到低排序，分数相同时按提交时间及 ID 排序。无记录时返回空数组。

~~~sh
curl 'https://dmabenchmark.vercel.app/api/leaderboard?type=default&limit=50&offset=0'
~~~

响应示例

~~~json
[
  {
    "id": "2e86fcb8-c518-43cb-9d06-9daebf72932f",
    "time": "2026-12-21T02:00:00.000Z",
    "type": "default",
    "score": 9527.5,
    "name": "玩家A"
  }
]
~~~

## 查询单条记录

`GET /api/leaderboard/{id}`。ID 必须是 UUID。成功时返回上述记录对象。

~~~sh
curl 'https://dmabenchmark.vercel.app/api/leaderboard/2e86fcb8-c518-43cb-9d06-9daebf72932f'
~~~

## 提交或更新个人最高分

`POST /api/leaderboard` 需要 `SUBMIT_TOKEN`。每台设备在同一类型下最多一条记录。新成绩须高于原分数，且距上次成功提交至少 30 秒，才会更新。

~~~sh
curl -X POST 'https://dmabenchmark.vercel.app/api/leaderboard' \
  -H 'Authorization: Bearer YOUR_SUBMIT_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"type":"default","score":9527.5,"name":"玩家A","hwid":"device-001"}'
~~~

成功返回 HTTP `200` 及记录对象。分数没有提高或仍处于冷却期时返回 HTTP `409`。

~~~json
{"error":"not_improved_or_cooldown"}
~~~

## 管理员修改记录

`PATCH /api/leaderboard/{id}` 需要 `ADMIN_TOKEN`。请求中提供至少一项 `name` 或 `score`。更新时间保持不变，成功时返回更新后对象。

~~~sh
curl -X PATCH 'https://dmabenchmark.vercel.app/api/leaderboard/2e86fcb8-c518-43cb-9d06-9daebf72932f' \
  -H 'Authorization: Bearer YOUR_ADMIN_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"name":"新名称","score":9600}'
~~~

## 管理员删除记录

`DELETE /api/leaderboard/{id}` 需要 `ADMIN_TOKEN`。删除成功返回 HTTP `204` 且无响应体。

~~~sh
curl -X DELETE 'https://dmabenchmark.vercel.app/api/leaderboard/2e86fcb8-c518-43cb-9d06-9daebf72932f' \
  -H 'Authorization: Bearer YOUR_ADMIN_TOKEN'
~~~

## 错误响应

错误响应是包含 `error` 字段的 JSON 对象。

| 状态码 | 错误 | 含义 |
|---:|---|---|
| 400 | `invalid_query` | 查询参数无效 |
| 400 | `invalid_id` | ID 不是有效 UUID |
| 400 | `invalid_submission` | 提交内容或字段无效 |
| 400 | `invalid_edit` | 修改内容无效或没有修改字段 |
| 401 | `unauthorized` | 缺少或无效的写入令牌 |
| 404 | `not_found` | 找不到指定记录 |
| 409 | `not_improved_or_cooldown` | 分数未提高或处于冷却期 |
| 413 | `body_too_large` | 请求体超过 4096 字节 |
| 422 | `invalid_type_or_score` | 类型未启用或分数超出上限 |
| 422 | `invalid_score` | 管理员设置的分数超出上限 |
| 500 | `internal_error` | 服务器内部错误 |

## 防刷与接入说明

- `SCORE_LIMITS` 配置已允许的类型和各自上限，例如 `{"default":1000000}`。未配置的类型不能提交。
- `hwid` 去除首尾空白并转为小写后，由服务端使用 HMAC-SHA256 摘要保存。数据库不保存原始设备标识。
- 数据库唯一索引及原子更新处理并发提交，避免同设备同类型重复记录。
- 令牌提供接口认证，但不能证明客户端分数真实。客户端跑分需由可信后端验证后再调用提交接口。

# DMA 排行榜 API

生产环境接口、请求示例和错误码请见 [线上 API 文档](API.md)。

使用 Hono、TypeScript、Drizzle ORM、SQLite（libSQL）和 Zod。Vercel 使用 src/index.ts 作为 Hono 入口。

## 部署

1. 使用 Node.js 22，在项目根目录执行 npm ci。复制 .env.example 为 .env。
2. 本地使用 DATABASE_URL=file:leaderboard.db，DATABASE_AUTH_TOKEN 留空。Vercel 的临时文件无法跨实例持久保存，部署时在 Turso 创建数据库，集成会自动设置 TURSO_DATABASE_URL 和 TURSO_AUTH_TOKEN。每次切换目标库后，在本地的 .env 使用相同 TURSO_DATABASE_URL 和 TURSO_AUTH_TOKEN，执行 npm run db:migrate 创建表和索引。
3. 分别生成 SUBMIT_TOKEN、ADMIN_TOKEN 和 HWID_SECRET。以下命令每次生成一个值，执行三次。HWID_SECRET 需要长期保存，更换会导致旧设备被识别成新设备。

~~~sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
~~~

4. SCORE_LIMITS 使用 JSON 指定允许提交的类型和各自的最高有效分数，例如 `{"default":1000000}`。示例上限需按实际跑分校准。类型仅允许小写英文字母、数字、下划线和连字符，长度 1 到 40。
5. 执行 npm run check 和 npm test。测试使用独立的 SQLite 数据库。在 Vercel 导入该仓库，选择 Hono，将使用远程库的 .env 中的六个变量填入项目环境变量，部署后访问 /api/leaderboard?type=default 验证，空榜返回 []。

## HTTP 接口

所有路径以 /api/leaderboard 为前缀。写请求使用 Authorization 头，格式为 Bearer 后接空格和对应密钥。请求体使用 application/json，最大 4096 字节。

| 方法 | 路径后缀 | 权限 | 作用 |
|---|---|---|---|
| GET | ?type=default&limit=50&offset=0 | 公开 | 按分数从高到低，平分时先提交者优先，最后按 id 排序。limit 最大 100，offset 最大 10000 |
| GET | /{id} | 公开 | 查询一条 UUID 记录 |
| POST | 空 | SUBMIT_TOKEN | 新增或刷新设备最高分 |
| PATCH | /{id} | ADMIN_TOKEN | 修改 name 或 score，可同时修改两项，保留原时间 |
| DELETE | /{id} | ADMIN_TOKEN | 删除成功返回 204 |

POST 请求体示例

~~~json
{"type":"default","name":"玩家A","score":9527.5,"hwid":"device-001"}
~~~

PATCH 请求体示例

~~~json
{"score":9100}
~~~

成功提交返回 id、time、type、score、name。time 由数据库生成。hwid 使用去除首尾空白、转小写后的可见 ASCII 标识，最长 256 字符，数据库只保存 HMAC-SHA256 摘要。每台设备每个类型仅有一条记录。成功提交后 30 秒内再次提交或未超过原分数返回 409。参数错误返回 400，鉴权失败返回 401，记录不存在返回 404，类型未开放或分数超上限返回 422。

## 成绩验证

仅由可信服务在核验跑分结果与设备身份后调用 POST。提交密钥和管理密钥均应保存在服务端。客户端内置密钥可以被提取，客户端也可以伪造分数和更换设备标识。此 API 负责写入权限、分数范围、去重和更新冷却。跑分真实性需要上游验证服务提供依据。

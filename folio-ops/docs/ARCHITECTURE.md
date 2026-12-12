# Folio Ops v1 · 冻结契约

本仓库从 bluedao10000/folio-ops@5d6b6ff 的 LICENSE 起步。应用放在 folio-ops/，独立锁定 npm 依赖。生产只写 growth、私有图片卷和 Pi 会话目录，不改动知识发布、读者身份或计费数据。

## 选型与边界

- Node 24.13+ (24.x)、npm 11、Next.js 15 App Router、React 19、TypeScript strict、Tailwind 4。采用 [Beautiful UI 44a274e](https://github.com/slev12397/beautiful-ui/tree/44a274e598395ab61e7c96c26fda2758780253b7) 的 globals.css 与 IceCreamHarness 组合方式，保留 MIT 声明。SidebarNav 仅用 iconoir-react。按运营原型布局，单层会话栏，欢迎简报、对话与双图、表格与 360px 停靠对话、复盘四态。窄屏切换画布和对话。无表单弹窗。
- 单个常驻 Node 进程，Next Route Handlers 直接嵌入 [Pi 1.10.0 SDK](https://github.com/earendil-works/pi/blob/06186461d5324db7b6f1dd987b482c912bc0c848/packages/coding-agent/docs/sdk.md)，无 RPC 子进程。服务端使用 ModelRuntime.getModel(provider,id) 与 await session.setModel(model)。gemini 映射 google，openai 同名。每轮固定一个生态，切换仅影响下一轮，故障显式返回。SessionManager 独立目录，DefaultResourceLoader 仅读取受信任的业务扩展和技能，禁用内建文件、命令、项目环境自动发现等能力。工具不得调用确认接口。每个会话同一时刻一轮，断线中止，消息终态只发一次。
- PostgreSQL 17 + pg.Pool，直写参数化 SQL。生产使用 DATABASE_URL，开发演示和测试通过 embedded-postgres 运行隔离的真实 PG17。DDL 事务可重放。单渠道一个包，编辑派生新草稿，不覆盖已发版本。一个作品一条当前授权，触发器自动递增版本并保存历史。审批计划单独持久化。数据库共四张业务表及两张历史/审批表。
- ObjectStore.put/get 以 UUID 定位 PNG。本地实现使用私有 OPS_DATA_DIR/objects 持久卷，返回 /api/media/{uuid} 相对路径。可替换为 S3/R2 私有桶适配器，禁止取用模型任意 URL。图 2 使用 Playwright + Chromium 与中文字体，1080×1440。生产部署在鉴权网关后，单工作组、单副本、持久磁盘，不使用 Edge 或短时函数。代理禁用 SSE 缓冲。机器接口单独用 Bearer token。
- OPS_DEMO=1 为显式隔离演示，Pi SDK 仍创建会话，模型、图片与角色试演走确定性测试替身，明显标注。生产绝不自动切入演示。无 COPYRIGHT_ENGINE_URL 才使用可辨识的模拟检测，模拟回执不能作为真实发布依据。检测与创作独立。只有人可以确认变更，定稿不对外发帖。

## Folio 对接基线

对照 [player 4adf2cd](https://github.com/bluedao10000/player/tree/4adf2cdb339bb349810efb2919d0055c92898a69)。目标仓库原无设计稿或检查脚本，已按用户随附 HTML 和 Markdown 对齐，沿用 folio-player/tools/check_public_repository.py 到根目录。

1. 从 CONTENT_API_URL 读取 GET /api/v1/knowledge/weekly-updates?region=cn 的 items 和 /api/v1/knowledge/worlds/{work}/chapters/{chapter}。按需使用 CONTENT_ROLEPLAY_TOKEN 获取 /api/v1/knowledge/worlds/{work}/episodes/{chapter}/roleplay。仅将公开钩子、场景 ID、角色名与问题传给前端。周更按播出时间。Brief.newReleases 为集成期增加的兼容可选字段，表示当天首次入库发布、仍已上线且可推的剧集。无数据应显示空态。
2. 共享角色能力由 folio-agent/go/roleplay 提供。已存在的试演入口是 knowledge-content preview WORK CHAPTER SCENE，stdin 为 {"turns":[{"action":"speak","text":"…"}]}，取 session.state.turns[0].answer。可通过配置的本机二进制 KNOWLEDGE_CONTENT_BIN 或专用 FOLIO_PREVIEW_URL 服务桥接。禁止使用读者真实身份，禁止将 /internal/growth 排练统计误作角色 API。
3. PLAYER_ORIGIN 下 /work/{workSlug}?explore=1&chapter=…&prompt=…&utm_source=…&utm_campaign=…&utm_content={packId}。用 URLSearchParams 一次编码，问题上限 600。该地址打开预填探索框，独立的角色页使用另一套入口。国内站当前 analytics/events.ts 只识别 first-readers 批次且未采集 utm_content。接入前不能声称存在单包线上统计。新增按 utmContent 上报的幂等累计快照协议，接收端拒绝旧数据，汇总不含个人字段。复盘用开聊人数/点击，分母零显示空值，昨日取上海自然日发布的包。
4. 只用当集情节、人物反差和未决问题吸引读者。图 1 鼓励角色神态、服饰、斜切、手写大字和朱红重点。小红书首图不印域名。图片生成后再分别检查，文本资产不参与图片审查。

## v1 接口与文件所有权

所有类型以 src/contracts/ops-types.ts 为准。JSON 错误返回 {error:string}。UI 只发同源请求。sessionId 为服务端生成的 UUID。所有日期为 ISO 8601。已保存的授权版本从 1 起。版本 0 仅用于尚未创建授权的变更预览。

创作室自由输入时，Pi 同时获得六项业务工具。生成前必须已有当集剧情，渲染前必须已有封面，改图时必须匹配当前包的封面。显式快捷指令和划词润色仍按各自工具范围执行。画布同题重出通过 `/pack` 发送 `regenerate=true`、原包 ID、渠道与编辑选定的提供商。服务端从原包绑定剧集、角色和开聊问题，为新草稿签发独立追踪链接。`Brief.imageModels` 提供当前生图模型名称，`Brief.licenses` 包含独立登记的作品授权。

- A 负责 app/（排除 app/api/）、components/。GET /api/brief → Brief。POST /api/chat 发送 ChatRequest，SSE 每条为 data: 单行 OpsEvent JSON 外加空行。先 session 再任意 tool/text_delta/artifact，错误用 error，最后 done。新草稿后服务端推送 pack 和定稿 diff_preview 两个 artifact。手动点击定稿也可 POST /api/preview {sessionId,filters:{packIds:[id]},patch:{kind:"pack",status:"APPROVED"}} → DiffPreview。所有确认只 POST /api/approve ApprovalRequest → {packs:Pack[]}，成功后刷新 brief。GET /api/media/{id} → PNG。独立回执可轮询 brief 更新，不能覆盖当前聊天的筛选和审批。UI 明示 demo、mock、无数据。导出双图与文案深链在浏览器执行。
- B 负责 src/server/pi/、.pi/skills/folio-campaign/SKILL.md、app/api/{chat,brief}/route.ts。src/server/pi/index.ts 导出 runChat(req:ChatRequest, emit:Emit, signal:AbortSignal):Promise<void> 和 getBrief():Promise<Brief>。runChat 自己发 session、error、done。六项工具按 ToolInputs/ToolOutputs，禁止模型输入 provider。图 1 临时保存，render_slide2_chat 收齐配文，使用 store.saveDraft 一次插入包、双图、文案、深链，然后异步发起两次 store.scan，发更新后的 pack 与定稿审批。改图或划词润色派生新包并保留未改素材，重新绑定追踪 ID。/assets、/funnel、/pack、/edit 都可由前端触发。生产只读已配置来源，禁止静默模拟。
- C 负责 src/server/db/、app/api/{approve,preview,media,copyright,metrics}/**、tests/ 下的 Node 测试。src/server/db/index.ts 导出 store:OpsStore、objects:ObjectStore、pool:pg.Pool、migrate():Promise<void>。store.saveDraft 用 INSERT ON CONFLICT DO NOTHING 保留已有授权。scan 由资产 ID 取图片，支持远程 POST、异步回调和无配置 Mock。POST /api/copyright/callback 使用独立令牌并匹配 scanId，终态防重放。POST /api/metrics 只接受带 METRICS_TOKEN 的 {rows:MetricsUpdate[]}。preview 返回 15 分钟有效的计划，授权按作品去重，confirm 用事务锁定计划和当前版本，拒绝跨会话、重放、过期或过时 diff。校验状态和输入边界。定稿、标记已发布、归档与授权是独立操作。禁止提交 BLOCK/PENDING/REVIEW 图片，正式发布还需有效授权与非模拟回执。测试使用隔离 PG，对接 B 的 runChat。Astra 提供 scripts/postgres.ts 的 startPostgres(dir?:string):Promise<{url:string;stop:()=>Promise<void>}>，调用前不连接数据库。
- Astra 负责工程骨架、配置、scripts/、入口鉴权、跨模块集成、浏览器验收与最终审查。执行 npm run check、npm run build、迁移、自动化测试与根目录 python3 tools/check_public_repository.py --index。不得提交运行凭据、会话、媒体和真实地址。

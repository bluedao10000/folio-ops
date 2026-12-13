# 联调手册

## 运营工作台

正式环境使用 PostgreSQL 17、R2 私有桶和 HTTPS。参见 [部署步骤](CLOUDFLARE_DEPLOY.md) 与 [变量清单](../.env.example)。同一工作台的编辑共享图库。访问控制在边缘和 Next 两处执行，写请求必须带与 OPS_ORIGIN 一致的 Origin 和 JSON 请求体。可使用 Access，或单独配置 Basic。两项机器接口使用独立的随机 Bearer 令牌。

创建后即可导出 ZIP、定稿或登记外部帖子。向 `POST /api/packs` 提交 `{"changes":[{"packId":"<uuid>","version":1,"status":"PUBLISHED","externalPostUrl":"https://example.org/post/1"}]}`。登记只记录外站链接。批量操作按包 ID 顺序加行锁，任意版本过期则整批回滚，刷新图库后重新提交。编辑文案、修改图片或重出一版会生成新包和独立试聊链接。

## 生成与排障

- 编辑本轮选择一家模型服务。默认 OpenAI 为 gpt-5 与 gpt-image-2，Gemini 为 gemini-3.1-pro-preview 与 gemini-nano-banana-3。部署前核实账号能访问这些模型及其参数。可用 OPS_OPENAI_MODEL、OPS_GEMINI_MODEL 与对应的 OPS_*_IMAGE_MODEL 覆盖 ID。缺少凭据或模型不可用会报错，系统不会跨供应商重试。
- Gemini 原生 generateContent 请求使用 HIGH、2K、3:4。OpenAI 使用 1536×2048、high、PNG。参考图从已保存的私有素材读取。sharp 解码检查返回的图像并转存 PNG。上游异常时 stderr 只记录提供商、HTTP 状态及白名单内的错误码或本地分类，网络错误的状态为 null。
- 图 2 由 Chromium 渲染为 1080×1440。短标题一行，最多 20 字，正文两到三句，合计最多 90 字。文末可另附最多 5 个以空格分隔的 #话题，每个最多 20 字，标签不计入正文的字数和句数，试聊深链另附。会话结束前写回 PostgreSQL，遇到并发冲突时等待上一轮结束再重试。
- 生产镜像包含中文字体和 Pi 创作指南。同机开发可从应用目录直接使用 DATABASE_URL、R2 与 CHROMIUM_PATH。演示启动器自动清空线上配置。

## 取材和试演

指定 CONTENT_API_URL 为知识底座的源站。公开周更只提供本周播出记录。可额外配置独立只读的 CONTENT_RELEASE_DATABASE_URL，仅授予知识库 public.knowledge_episode_revisions 中 work、chapter、revision、released_at、publication 的 SELECT 权限。今日新入库按上海自然日内首次发布到内容库、仍可用且已播出的分集计算。前端优先展示这些可推剧集。未配只读连接时单独展示今日播出，避免混用两个日期。角色稿使用 CONTENT_ROLEPLAY_TOKEN 单独读取。只使用公开章节时依赖公开场景及角色信息。

图 2 需要下列一种试演入口。桥接服务优先。

- FOLIO_PREVIEW_URL 接收带 FOLIO_PREVIEW_TOKEN 的 POST。请求体示例为 `{"workSlug":"tidepost","chapterSlug":"episode-1","sceneId":"letter","locale":"zh-CN","turns":[{"action":"speak","text":"信封里为什么是空的？"}]}`，响应为 `{"session":{"state":{"turns":[{"answer":"你先看看落款。"}]}}}`。这是工作台桥接协议，需由部署方将其转到试演服务。
- 同机使用 KNOWLEDGE_CONTENT_BIN，指定上游 knowledge-content 可执行文件，另设 CONTENT_PUBLISH_DATABASE_URL 和 EDITOR_ROLEPLAY_MODEL_BASE_URL、EDITOR_ROLEPLAY_MODEL_MODEL、EDITOR_ROLEPLAY_MODEL_API_KEY。CLI 按上游 preview 命令试演当前草稿，使用此路径前须核对草稿和已发布内容修订。生产优先给试演服务独立身份与预算。

## 单包试聊归因

将 PLAYER_ORIGIN 设为读者站 HTTPS 源站。生成的深链进入 /work/{workSlug}，预填 chapter、prompt 和渠道参数。现有读者站的 explore 页会预填问题，读者自主发送第一条消息。该入口和单独的角色试演页相互独立。

[读者站基线](https://github.com/bluedao10000/player/blob/4adf2cdb339bb349810efb2919d0055c92898a69/folio-player/apps/web/src/features/analytics/events.ts) 尚未保留 utm_content，单凭旧站内统计不能恢复每个包的历史数据。工作台提供以下两种汇总对接方式，任选其一。

- 由站点汇总任务 POST /api/metrics，带 `Authorization: Bearer <METRICS_TOKEN>`。
- 工作台每五分钟 GET PLAYER_METRICS_URL，带 `Authorization: Bearer <PLAYER_METRICS_TOKEN>`。上游返回相同的 JSON 结构。拉取时跳过本库不存在或过时的包。

```json
{
  "rows": [{
    "utmContent": "<pack-uuid>",
    "syncedAt": "2026-12-12T09:00:00Z",
    "clicks": 200,
    "guestTurn1Users": 118,
    "guestTurn2Users": 71,
    "registeredUsers": 19
  }]
}
```

在读者站采集获准的落地事件时保留合法包 ID，按入口会话关联游客首轮、第二轮和随后注册认领成功事件，过滤排练与机器人。只传递该包截至 syncedAt 的累计值。每批最多 500 条。相同时间相同数据重复投递无副作用，推送倒退或冲突的快照会整批拒绝。开聊率为首轮人数除以落地点击数。零分母和未接入数据应保留为未知。不要上报读者身份、聊天原文或游客凭据。

## Magpie 模型网关

广州 Docker 工作台可复用 Folio 的私网隧道。在容器中同时设置以下四项，保留 Pi 注册的 `OPS_OPENAI_MODEL` 作为 Responses 协议模板。工作台无需填写供应商的 `OPENAI_API_KEY`。

- `MAGPIE_BASE_URL` 为带 `/v1` 的网关地址。远程连接使用 HTTPS，本地隧道可使用回环地址或 `host.docker.internal`。
- `MAGPIE_API_KEY` 仅从服务器受限配置文件注入。
- `MAGPIE_CONTENT_MODEL` 为完整文字路由，例如 `codex/gpt-6-luna`。Pi 对话与后续工具调用使用同一路由。
- `MAGPIE_IMAGE_MODEL` 为完整图片路由，例如 `codex/gpt-image-2`。生成和编辑分别请求 `/images/generations` 和 `/images/edits`。

启用网关后，配置不全或请求失败都会终止本轮。部署前检查容器能通过隧道读取模型列表。模型列表可能只列出文字模型。自动化测试使用模拟网关，不发送真实编辑内容。

### 原作还原与独立排版

广州部署使用直连 PostgreSQL 和私有 R2。先执行迁移 002，再更新应用。新会话默认原作还原。
用 @ 选集或打开已有图文包，选择原作还原，再上传已获授权的静态 PNG、JPEG 或 WebP（单张不超过 6 MB）。
本集截图仅限当前章节，同季服装和角色标准图按作品与角色共享。备注可记录衣着、表情或来源。
手选最多四张，按编号送入网关，第一张为主图。未手选时原作还原和剧情定格按本集、服装、标准图的顺序取一张。
自由创作可以无参考图。旧构图继续兼容历史海报。图 2 取无字底图中段。
新模式用程序生成 1080×1440 封面。编辑标题后点击「仅重新排版」或输入 /edit 排版 新标题，复用底图并保存独立草稿。

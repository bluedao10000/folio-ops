# 联调手册

## 运营工作台

- 公开仓库只提供空配置。正式环境设置 DATABASE_URL、OPS_DATA_DIR、OPS_ACCESS_TOKEN、OPS_ORIGIN、PLAYER_ORIGIN、CONTENT_API_URL 和所需的模型密钥。使用至少 32 字节随机 ASCII 字符作为访问凭证，为机器接口分别生成独立令牌。不要把运营接口或私有磁盘直接暴露给读者。
- 使用 PostgreSQL 17。先用迁移身份运行 npm run migrate，应用身份只需 growth 的 USAGE、表的读写权限和授权历史触发器执行所需权限。独立备份 PostgreSQL 及 OPS_DATA_DIR，两者应一起恢复。单机单进程持有 Pi 会话执行锁和重试计时器。
- Next 启动命令从应用目录运行，保留 .pi/skills、database 和 node_modules。运行环境安装中文字体，例如 Noto Sans CJK SC。浏览器渲染器不加载外部资源。
- 编辑选定一家后，文本模型从当前 Pi 目录按模型 ID 解析，图片使用同一家 API。默认 OpenAI 为 gpt-5 和 gpt-image-2，Google 为 gemini-3.1-pro-preview 和 gemini-nano-banana-3。可在 .env.local 指定相同提供商中账号可用的模型。缺少凭据或模型不可用会报错。图片模型需支持 3:4 竖图与参考图编辑。
- Gemini 返回的 `image/*` 交给 sharp 解码、校验比例并转为 PNG。服务端在图片请求失败时向 stderr 记录提供商、HTTP 状态和白名单内的错误码。无 HTTP 响应时状态为 `null`，未知错误使用本地分类。日志不写入上游响应正文、密钥或提示词。
- 正式工作台要求访问凭证。浏览器 POST 的 Origin 必须与 OPS_ORIGIN 一致。机器回调使用下列独立 Bearer 认证。确认操作只接受服务器签发的预览 ID 和同一会话 ID，预览有效期 15 分钟，提交时核对版本，并检查每张图片最新回执。审批记录和授权历史保留在数据库。

## 取材和试演

指定 CONTENT_API_URL 为知识底座的源站。公开周更只提供本周播出记录。可额外配置独立只读的 CONTENT_RELEASE_DATABASE_URL，仅授予知识库 public.knowledge_episode_revisions 中 work、chapter、revision、released_at、publication 的 SELECT 权限。今日新入库按上海自然日内首次发布到内容库、仍可用且已播出的分集计算。前端优先展示这些可推剧集。未配只读连接时单独展示今日播出，避免混用两个日期。角色稿使用 CONTENT_ROLEPLAY_TOKEN 单独读取。只使用公开章节时依赖公开场景及角色信息。

图 2 需要下列一种试演入口。桥接服务优先。

- FOLIO_PREVIEW_URL 接收带 FOLIO_PREVIEW_TOKEN 的 POST。请求体示例为 `{"workSlug":"tidepost","chapterSlug":"episode-1","sceneId":"letter","locale":"zh-CN","turns":[{"action":"speak","text":"信封里为什么是空的？"}]}`，响应为 `{"session":{"state":{"turns":[{"answer":"你先看看落款。"}]}}}`。这是工作台桥接协议，需由部署方将其转到试演服务。
- 同机使用 KNOWLEDGE_CONTENT_BIN，指定上游 knowledge-content 可执行文件，另设 CONTENT_PUBLISH_DATABASE_URL 和 EDITOR_ROLEPLAY_MODEL_BASE_URL、EDITOR_ROLEPLAY_MODEL_MODEL、EDITOR_ROLEPLAY_MODEL_API_KEY。CLI 按上游 preview 命令试演当前草稿，使用此路径前须核对草稿和已发布内容修订。生产优先给试演服务独立身份与预算。

## ① 图片检测

每张图片使用独立 scanId。工作台将图片字节投递至 COPYRIGHT_ENGINE_URL，认证方式为 `Authorization: Bearer <COPYRIGHT_ENGINE_TOKEN>`。请求不包含存储凭据或原始读者信息。

```json
{
  "assetId": "<uuid>",
  "scanId": "<uuid>",
  "mimeType": "image/png",
  "imageBase64": "<base64>",
  "callbackUrl": "https://ops.example/api/copyright/callback"
}
```

- 同步引擎返回 HTTP 200，例如 `{"status":"REVIEW","score":31.5,"report":{"source":"frame-match"}}`。终态为 PASS、REVIEW、BLOCK。score 为 0 到 100 的重合度百分比。
- 异步引擎返回 HTTP 202。设置 COPYRIGHT_CALLBACK_URL，检测完成后向该地址 POST 上述回执并携带原 scanId、assetId 和相同 Bearer 认证。重复回调返回 409。服务每分钟检查待处理任务，超过两分钟未收到终态会按原 scanId 重新投递。引擎应按 scanId 幂等处理。
- 未配置引擎地址时，新图片使用显式模拟回执。COPYRIGHT_MOCK_STATUS 可设为 PASS、REVIEW 或 BLOCK。接入真实引擎后，可对模拟回执调用 run_copyright_engine 重新提交。已配置的服务出错时保持 PENDING，绝不降级到模拟通过。模拟结果只能用于演练和内部定稿。图片不通过时可修改并生成新包，保留原检测记录。

## ② 发行方授权

`growth.work_licenses` 按作品保存当前状态。单独指定 `workSlug` 时，已有授权可直接修改。对于尚无记录的作品，服务端从周更目录核验作品及名称，包含待播作品。新建预览的版本为 0，确认时写入版本 1。另一操作已创建同一授权时返回 409，需重新预览。若指定渠道、检测状态或图文包 ID，仍要求有对应图文包。无图文包时确认结果为 `{"packs":[]}`，从 `/api/brief` 的 `licenses` 刷新台账。

每次确认变更都保存 license_history 快照，以作品和版本号定位。可记录发行方、工单、授权范围与到期时间。定稿要求两张图片都通过，正式登记已发布还要求有效授权和真实图片回执。登记已发布只更新台账，不向外站发帖。付费投流须单独核对商业授权和合同范围。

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

# Folio 时光 · 图文运营工作台

在同一个对话里选分集、写开聊问题、做双图、核对授权，再看有多少读者进站和角色聊了起来。

## 一键体验

使用 Node 24.13+（24.x）、npm 11 和普通系统用户。在仓库根目录运行

```sh
node start.mjs
```

首次启动安装依赖、创建本地 PostgreSQL 17、执行迁移、加载一条昨日样例并启动 Next。打开 [本机工作台](http://127.0.0.1:3000)。Linux x64 自动使用随依赖安装的无头 Chromium。macOS 可直接使用已安装的 Chrome，其他环境用 CHROMIUM_PATH 指向浏览器。渲染环境需要中文字体。演示数据保存在 folio-ops/.local/demo，按 Ctrl+C 关闭。

如果旧版本在安装 sharp 时提示 `Please add node-addon-api`，在仓库根目录执行 `git pull --ff-only`，再运行 `node start.mjs`。启动器会重新安装未完成的依赖，并优先使用对应平台的预编译包。无需删除演示数据或卸载系统的 libvips。单独重装依赖可运行 `node start.mjs --install-only`。

**演示模式使用真实 Pi 会话、PostgreSQL、浏览器截图和审批事务。** 文本推理、图像供应商、剧情资料、角色回复和检测回执使用本地样例，界面标出演示状态。演示不会发送线上请求。演示封面由本机浏览器按代码绘制，样例剧情与投递数据不代表线上发布记录。

1. 从简报点选剧集，或在输入框键入 `@猫猫`。选 `Gemini · Nano Banana 3` 或 `OpenAI · GPT-Image 2`，发送“画一张夜宴海报”。也可用 `/pack` 明确发起制作。
2. 对着画布说“把标题字改大一点”，或用 `/edit` 改图。点「同题重出一版」中的模型会生成独立草稿，沿用原剧集、角色、开聊问题与渠道。确认定稿后可导出 ZIP。
3. 在资产视图发送 `/assets 将药屋少女的呢喃的发行方授权更新为洽谈中，工单号 LG-2026-019`。已在周更目录中的作品可以先登记授权，后做首份草稿。核对预览并点击确认才会写入授权台账。
4. 用 `/funnel` 复盘点击、首轮、两轮和注册认领。没有回流数据时不估算转化率。

## 正式接入

完整配置见 [环境变量示例](folio-ops/.env.example) 和 [服务契约](folio-ops/docs/INTEGRATIONS.md)。在常驻 Node 主机部署，运行目录必须为 folio-ops。使用独立的 PostgreSQL 数据库和可持久写入的私有数据目录，配置代理 TLS 和运营访问凭证。

```sh
node start.mjs --install-only
cd folio-ops
cp -n .env.example .env.local
# 在本机填写 .env.local 或使用部署环境注入配置
npm run migrate
npm run build
npm start
```

生产启动默认只监听回环地址。HTTP Basic 用户为 `ops`，密码为运行环境的 `OPS_ACCESS_TOKEN`。反向代理必须保留 Host、Origin、Authorization，关闭 SSE 缓冲，配置与外部地址一致的 OPS_ORIGIN。该版本面向同一信任域下的一组编辑，用户权限分层由上游网关负责。

## 验证

在 folio-ops 目录运行 `npm run verify`，依次完成类型检查、自动化测试、生产构建、浏览器联调和 Git 暂存区全量脱敏检查。测试不需要线上密钥，使用临时数据库。浏览器截图写入被 Git 忽略的 .local/browser。单独执行浏览器检查前先运行 `npm run build`。

根目录可用 `git config --local core.hooksPath .githooks` 启用提交检查。提交前执行 `python3 tools/check_public_repository.py --index`，提交后执行 `python3 tools/check_public_repository.py --tree HEAD`。凭据、部署地址和真实运营素材只保留在私有环境。

[架构与分工](folio-ops/docs/ARCHITECTURE.md) · [共享类型](folio-ops/src/contracts/ops-types.ts) · [数据库迁移](folio-ops/database/migrations/001_growth_ops.sql) · [Beautiful UI 许可](folio-ops/docs/beautiful-ui.LICENSE)

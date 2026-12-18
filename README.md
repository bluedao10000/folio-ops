# Folio 时光 · 视觉运营工作台

从当集人物冲突出发，创作一张 3:4 主海报和一张角色试聊图。附上短文案和专属深链，在视觉图库比较每版海报带来的开聊率。

## 追更与站内发布

[接管与回滚手册](folio-ops/docs/DISCOVERY_HANDOFF.md) 说明如何开启追更。Ops 定时对账已收录作品的正片、发现热门候选并通知显式白名单。编辑从邮件进入简报，核实来源、领取草稿、预览后确认发布，H5 和 iOS 共用最新可聊列表。手动编辑可独立完成。发布后按需继续做推广，已收录、站内发布和外站投递各自记录。

## 一键体验

使用 Node 24.13+（24.x）、npm 11 和普通系统用户。在仓库根目录运行

```sh
node start.mjs
```

首次启动安装依赖、创建本地 PostgreSQL 17、执行迁移、加载一条昨日样例并启动 Next。打开 [本机工作台](http://127.0.0.1:3000)。Linux x64 自动使用随依赖安装的无头 Chromium。macOS 可直接使用已安装的 Chrome，其他环境用 CHROMIUM_PATH 指向浏览器。渲染环境需要中文字体。演示数据保存在 folio-ops/.local/demo，按 Ctrl+C 关闭。

如果旧版本在安装 sharp 时提示 `Please add node-addon-api`，在仓库根目录执行 `git pull --ff-only`，再运行 `node start.mjs`。启动器会重新安装未完成的依赖，并优先使用对应平台的预编译包。无需删除演示数据或卸载系统的 libvips。单独重装依赖可运行 `node start.mjs --install-only`。

**演示模式使用真实 Pi 会话、PostgreSQL、浏览器截图和 ZIP 导出。** 推理、海报、剧情、角色回复和历史数据均用本地样例，无需模型密钥。

1. 首页点选剧集，或在输入框键入 `@猫猫`。点「＋」选构图、渠道和参考图。点模型名切换 Gemini 或 OpenAI。演示时可选「微表情特写」，发送「画一张夜宴海报」。
2. 生成后自动打开双图画布，手机上点「画布」查看。点图片看原图，划选文案润色，展开「精修与重出」或用 `/edit` 改图。换模型同题重出会保留原稿和独立的转化数据。
3. 直接导出双图 ZIP 或定稿。外站发帖后展开「发布链接」登记网址。工作台不会代发。输入 `/gallery` 或 `/assets` 查看海报墙，右上角可切换紧凑列表。
4. 用 `/funnel` 复盘点击、首轮、两轮和注册认领。没有回流数据时不估算转化率。

「运营简报」集中展示昨日数据、剧集待办和编辑部进度。点「新建会话」或按 Ctrl / ⌘ + K 回到空白创作页。

## Cloudflare 上线

按 [Cloudflare Containers 部署手册](folio-ops/docs/CLOUDFLARE_DEPLOY.md) 准备 Access、私有 R2、Hyperdrive 和托管 PostgreSQL，再部署 Worker 与容器。生产容器无持久磁盘依赖。旧版升级请先备份数据，运行迁移并复制原图到私有桶。接入分集、角色试演和读者站指标请看 [联调手册](folio-ops/docs/INTEGRATIONS.md)。

## 验证

```sh
node start.mjs --install-only
cd folio-ops
npm run verify
```

依次执行前后端与 Worker 类型检查、Wrangler 试打包、自动化测试、Next 生产构建、镜像文件结构和 standalone 实跑、浏览器联调及 Git 暂存区全量脱敏检查。测试用临时 PostgreSQL，无需线上密钥。浏览器截图保存在本地 .local/browser。Docker 实构建命令见部署手册。

根目录可用 `git config --local core.hooksPath .githooks` 启用提交检查。提交前执行 `python3 tools/check_public_repository.py --index`，提交后执行 `python3 tools/check_public_repository.py --tree HEAD`。凭据、部署地址和真实运营素材只保留在私有环境。

[架构与分工](folio-ops/docs/ARCHITECTURE.md) · [共享类型](folio-ops/src/contracts/ops-types.ts) · [数据库迁移](folio-ops/database/migrations/001_growth_ops.sql) · [Beautiful UI 许可](folio-ops/docs/beautiful-ui.LICENSE)

# 分集自动运营

发现任务仍负责日本首播、国内播出状态和基础章节。编辑部只给当前目录中可读、集数和分集身份一致的章节增加导读，原文继续由内容库管理。先处理新发布的分集，再补齐已有目录。资料变更会产生新版本，旧版在新版通过文图审核前保持可用。工作台的“暂缓”会停止该分集的重试，“恢复旧版”可退回前一个发布快照或原始目录。

## 广州部署

1. 用迁移账号执行 npm run migrate。运行账号对 discovery.editorial_policy 只读，对 discovery.editions、discovery.edition_log、discovery.lookbook 和 discovery.interactions 授予所需的查询、写入权限。应用使用已有的生产发现、内容、Magpie、R2 和通知配置。
2. 执行 sh scripts/build-newsroom.sh，把 .local/newsroom.mjs 作为 worker.mjs，与两个 loop 脚本、publish-editions.py、editorial-feedback.py 一起部署到宿主机 /opt/folio-ops/newsroom。保留同目录的图片回执和 public 子目录。宿主机脚本必须由部署账户控制，不可由 Web 进程写入。
3. 将 public 目录只读挂载到 Player，配置 OPS_EDITION_MANIFEST 指向该目录里的 editions.json。该清单通过同目录原子替换生效。Magpie 的私有原图保存在 R2，审核后的横图经图片服务发布。
4. 在 newsroom.cron 顶部注入 FOLIO_SITE_DOMAIN，作为系统 cron 安装。任务使用宿主机文件锁与数据库锁防重。可从 folio-editor、folio-publisher、folio-health、folio-feedback 日志和工作台执行记录核对效果。
5. 首次部署时 rollout 默认为关闭。三集样板均 verified 并完成移动、桌面抽查后开启 rollout。临时暂停可设置 editorial_policy.paused，进行中的请求可能仍会结束。每天按上海时间限制模型请求次数，额度耗尽后顺延。

## 运维与验证

画面、文稿都须获批准且评分至少 80。重试使用相同请求标识恢复网关任务，复核要求改画时才换提示词。发布后核验目录、分集、角色状态、iOS 数据、首屏 HTML、原图校验和与 WebP 缩略图。巡检优先检查新发布的内容，旧内容分批轮查。作品撤回后，独立清单不能恢复其访问权限。

每小时按日聚合读者允许统计时的阅读、问题位置、首轮和第二轮事件，编辑部不保存读者标识和提问原文。标题测试在两组各有至少 200 次按日去重的曝光后比较。低样本继续收集。复核失败的决定项每日最多发送一封摘要给指定的运营邮箱。

在项目目录运行 npm run check、npm test、python3 scripts/test_newsroom.py、npm run build、npm run check:public。生产回滚应保留版本和日志，先暂停调度，再切回上个应用镜像。需要回到原目录展示时可以移除 Player 的清单配置。

## 已发布新番的三语同步

publish-loop.sh 在生成公开版本后调用 translation-signal.py。把两个脚本及 translation-model.sh、translation-model.mjs 一起安装在 /opt/folio-ops/newsroom，保留原有发布锁。translation.signal 只保存公开版本清单与已发布任务状态的组合摘要。模型脚本由授权发布机通过 SSH 调用，使用 Ops 容器已有的 Magpie 配置。只传公开文案和术语，不传草稿、凭证或用户资料。翻译端故障不撤销已完成的中文发布。发布机的安装和回滚步骤见 folio-global-reader/docs/episode-translations.md。

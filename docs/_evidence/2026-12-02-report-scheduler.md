# 每周自动报告调度 — 实施与验收证据

- 日期：2026-12-02（Asia/Shanghai）
- 范围：`G:\上饶规芯科技\sites\global.guixinkeji.cn`
- 阶段：Phase 4（只读 Shopify 数据，不含发布/付款变更）

## 1. 调度策略

| Job | 类型 | 时间（Asia/Shanghai） | 命令 |
|---|---|---|---|
| `audit-refresh` | 每周 | 周一 07:30 | `tools/dorjea-audit-agent.js` + `tools/dorjea-monitor.js` |
| `finance-weekly` | 每周 | 周一 08:00 | `tools/dorjea-finance-weekly.js` |
| `continuous-monitor` | 间隔 | 每 360 分钟 | `tools/dorjea-continuous-monitor.js` |

- 时区偏移固定为 `+480` 分钟，不依赖服务器本地时区。
- 状态：`docs/_agent_reports/report-scheduler-state.json`
- 历史：`docs/_agent_reports/report-scheduler-history.jsonl`
- 互斥锁：`docs/_agent_reports/report-scheduler.lock`（`wx` 原子创建；持有/过期锁均不会被静默删除）。

## 2. 自动触发

- 生产模板：`ops/systemd/dorjea-report-scheduler.service` + `.timer`
  - timer 每 5 分钟触发一次；`Persistent=true` 支持宕机后补跑。
  - 环境变量文件：`/etc/guixin/dorjea-scheduler.env`，模板见 `ops/systemd/dorjea-scheduler.env.example`。
- 本地/无 systemd 场景：`node tools/dorjea-report-scheduler.js --daemon`
  - 默认每 5 分钟检查一次，可用 `SCHEDULER_POLL_MINUTES` 调整。
  - 支持 SIGINT/SIGTERM 优雅退出。
- 单次执行：`node tools/dorjea-report-scheduler.js`
- 只读查看：`node tools/dorjea-report-scheduler.js --status`

## 3. 失败闭锁与重试

- 失败任务不会等待下周一：记录 `retryAfterAt = 失败时间 + 30 分钟`，到点即重试。
- 成功任务清除重试状态，按原计划计算下一次运行。
- 财务任务 token 不可用时不执行命令，标记 `TOKEN_UNAVAILABLE`，30 分钟后重试。
- 任何任务失败均写入 history 与 state，不伪造成功。

## 4. Token 刷新

- 使用 `client_credentials` 换取新 token，支持两种密钥来源：
  - `SHOPIFY_CLIENT_SECRET`
  - `SHOPIFY_CLIENT_SECRET_FILE`（推荐，密钥放在仓库外，如 `/etc/guixin/shopify-client-secret`）
- 刷新结果只输出 `ok` / `length` / 错误码；不输出 token 或 secret。
- 密钥缺失 / 文件缺失 / HTTP 400 / 网络失败均 fail closed，错误码分别为
  `CLIENT_SECRET_MISSING`、`CLIENT_SECRET_FILE_MISSING`、`TOKEN_REFRESH_FAILED`、`TOKEN_REFRESH_NETWORK`。

## 5. 测试结果（本次实际运行）

```
Report scheduler: PASS 14 / FAIL 0
Token refresh:    PASS 6 / FAIL 0
npm test:         EXIT 0   (server/agent-full-test21.log)
```

覆盖点：

- 周一 08:00 Asia/Shanghai 的 next/previous 计算。
- 周任务与间隔任务的 due / 幂等。
- 失败后 30 分钟重试；成功任务忽略过期的 `retryAfterAt`。
- 锁互斥与过期锁识别。
- 密钥缺失不发起网络请求；文件密钥可用；失败不泄漏 secret。

## 6. 真实运行与下一次执行

上一次真实运行（2026-12-01T16:25Z，本地 2026-12-02）三个 job 均成功：

- 审计：61 pass / 5 warn / 0 fail；monitor findings=5；ledger 校验通过。
- 财务：`NO_ORDERS`，币种 `TWD`，无收入/利润声明。
- 连续监控：`warn`，5 条 warning，0 条 fail。

下一次执行：

- `audit-refresh` / `finance-weekly`：`2026-12-07T00:00:00.000Z`（周一 08:00）
- `continuous-monitor`：`2026-12-01T22:25:12.446Z`

`--status` 当前显示无到期任务。

## 7. 交付包

- `shopify-dorjea/global-theme-package-20261202.tar.gz`
- Deployment files：174
- Deployment fingerprint：`0af1b9ed63e202095ae255ab516128e175c2fc01af204119dd5f3485dd9d886e`
- Deployment SHA-256：`13b710ebea7f8a63649eff0f4aa6dd828289fd215ba68d5f093f61d72e674adb`
- `node tools/verify-dorjea-package.js`：Errors 0 / PASS

调度器与四个 job 脚本已加入部署入口，随包含 `agents/lib` 依赖一起打包。

## 8. 未完成的外部前置条件

- 本机目前未配置有效的 `SHOPIFY_CLIENT_SECRET` 或 `SHOPIFY_CLIENT_SECRET_FILE`；
  `--refresh-token` 实际返回 `CLIENT_SECRET_MISSING`。密钥需由账号持有人在 Dorjea 后台重新获取后写入仓库外文件。
- 生产 systemd timer 尚未安装/启用（需部署授权与服务器操作）；本次只提交模板与本地 daemon 能力。
- 在密钥补齐前，财务 job 仍可使用尚未过期的 `SHOPIFY_ACCESS_TOKEN`；token 过期后会按 30 分钟节奏重试并保持失败状态，不会生成虚假报表。

## 9. 生产部署与真实触发（2026-12-02）

已授权部署到 `47.93.122.222:/opt/guixin-global`，未重启主站服务。

- scheduler 依赖包：`agents/lib`、`agents/contracts/roles.json`、6 个 tools 脚本；
  tar.gz SHA-256 `c3b3f862a4ccb21adae607ab406c5127c5cc3611e9e5a3a5cf81a889e9c60c79`，21 entries。
- 生产目录：`agents/data`、`docs/_agent_reports`、`docs/_evidence` 已创建并 chown 给 `guixin:guixin`。
- systemd：`dorjea-report-scheduler.service` + `.timer` 已安装并 `enable --now`；`OnCalendar=*:0/5`，`Persistent=true`。
- 环境文件：`/etc/guixin/dorjea-scheduler.env`（0640 root:guixin），不含 secret，只含 shop domain、client id、secret 文件路径。

真实触发证据：

- 2026-12-02 01:10:04 CST 首次自动执行（timer 触发）：三个 job 都到期并被调度；
  - `audit-refresh`：FAIL，原因是生产缺少 `docs/design/dorjea-offering`、`docs/dorjea-*.json/txt`、`agents/adapters` 等审计资产；
  - `finance-weekly`：`TOKEN_UNAVAILABLE`（secret 文件不存在）；
  - `continuous-monitor`：FAIL，依赖审计结果。
  - 三个 job 均写入 `retryAfterAt = 01:40:04 CST`。
- 2026-12-02 01:15:09 CST 第二次自动执行：无到期 job，`results: []`，`ExecMainStatus=0`，systemd `Result=success`。
- 状态文件：`/opt/guixin-global/docs/_agent_reports/report-scheduler-state.json`；历史：同目录 `report-scheduler-history.jsonl`。

未完成（不声称已全绿）：

- `SHOPIFY_CLIENT_SECRET_FILE` 指向的 `/etc/guixin/shopify-client-secret` 尚不存在，财务 job 会按 30 分钟重试并保持失败，不会生成虚假报表。
- 审计所需共享资产（`docs/design/dorjea-offering` 含 4 张 reference 图片、`docs/dorjea-*.json/txt`、`agents/adapters`、测试文件）尚未写入生产：批量解压 shared docs 被生产写保护拦截，需对该具体路径单独授权。
- 在资产与密钥补齐前，生产 timer 会每 30 分钟出现一次可见失败；这是真实状态，不是调度器缺陷。

## 10. 本机密钥与 token 刷新验证（2026-12-02）

- 密钥文件位于仓库外：`C:\Users\zhuga\.guixin\shopify-client-secret`，权限 600；值未进入聊天、日志或仓库。
- `node tools/dorjea-report-scheduler.js --refresh-token` 真实返回 `{"ok":true,"length":38}`，退出码 0。
- 修复 CLI 退出路径：由 `process.exit()` 改为 `process.exitCode`，避免 Node 24/Windows 在 fetch 后强制退出触发 libuv assertion（曾出现输出成功后 EXIT=127）。
- 回归测试：`test-report-scheduler.js` 14/0；`test-shopify-token-refresh.js` 6/0。
- 交付包重建：174 deployment files；deployment fingerprint `6857d5fe190ceb35d883fa9189dcc63f3a02cf95bf2d7cf6c6adc581d7041610`；deployment SHA-256 `c3231caf47f7333a65d7b0d83e330d24ac63f2cf7bf377e1cd9bfcd50c3a9a2f`；theme fingerprint `26ec29bcab247d6b1c333cef3cc2243a154edfd8c6bd655e887e680ad3ce4e17`；Errors 0，`test-theme-package.js` PASS。

生产端的 `/etc/guixin/shopify-client-secret` 尚未创建；该文件必须由账号持有人放置，财务 job 在文件出现前保持 `TOKEN_UNAVAILABLE` 并按 30 分钟重试。

## 11. 生产密钥落盘与财务真实执行（2026-12-02）

- 生产 `/etc/guixin/shopify-client-secret` 已由账号持有人放置：`-rw-r----- root:guixin`，38 字节。
- 生产端以 `guixin` 用户读取该文件并调用 `refreshShopifyToken`：`{"ok":true,"length":38}`。
- 本机用同一密钥刷新 token 后执行真实财务 job：
  - `dataStatus: NO_ORDERS`
  - `orderCount: 0`
  - 区间：`2026-11-25T01:49:30Z` ~ `2026-12-02T01:49:30Z`
  - 报告：`docs/_evidence/finance-weekly-2026-12-02.json/.md`
  - `cogsStatus / grossMarginStatus: NOT_AVAILABLE`，未生成收入或利润声明。
- 生产调度状态中 finance 的 `retryAfterAt` 为 `2026-12-02T02:10:06.482Z`；timer 下一次命中为 `02:10:10Z`（10:10:10 CST），届时财务 job 将使用生产密钥自动执行。
- 审计 job 仍会因缺少 `docs/design` 等共享资产而失败；因此该轮 systemd 退出码仍可能为 1，但财务 job 的状态与报告独立记录，不伪造成功。

## 12. 生产主题补齐与审计清零（2026-12-02 11:00–11:05 CST）

生产主题 `/opt/guixin-global/dorjea-theme` 与本地相比缺 5 个文件、9 个文件内容落后。未整目录替换，改为逐文件部署：

- 新增（5）：`assets/dorjea-footer.css`、`sections/dorjea-footer.liquid`、`sections/dorjea-incense-home.liquid`、`snippets/dorjea-faq-schema.liquid`、`snippets/structured-data-blog.liquid`。
- 覆盖（9，均先备份为 `.bak-<时间戳>`）：
  - `snippets/meta-tags.liquid`（新增 `/#organization`）
  - `snippets/structured-data-product.liquid`（新增 `category`）
  - `snippets/structured-data-page.liquid`（新增 `AboutPage` 映射）
  - `sections/main-blog.liquid`（新增 `{% render 'structured-data-blog' %}`）
  - `layout/theme.liquid`（改为渲染 `dorjea-footer`）
  - `sections/announcement-bar.liquid`（DORJEA 藏香文案/配色）
  - `sections/footer.liquid`（DORJEA 品牌文案）
  - `snippets/structured-data-collection.liquid`（`@id` 与 `isPartOf` 引用）
  - `templates/index.json`（DORJEA 首页分区，替换旧智能眼镜首页）
- 覆盖前备份文件：`meta-tags.liquid.bak-20261202105621`、`structured-data-product.liquid.bak-20261202105621`、`structured-data-page.liquid.bak-20261202105621`、`main-blog.liquid.bak-20261202110422`，以及 `*.bak-20261202111000`（theme/footer/announcement/collection/index）。
- 覆盖后全主题校验：本地与生产逐文件 md5 对比，除备份文件外差异为 0。

结果：

- 生产审计：`Pass: 61 / Warn: 5 / Fail: 0`（此前 53/5/8）。
- 生产 monitor：`Audit monitor: 61 pass / 5 warn / 0 fail; findings=5`，`ledger valid: true`，不再出现 `FINANCE_REPORT_MISSING`。
- 主题源码已与本地 DORJEA 版本一致，无遗留旧文案或旧 schema。
- 调度器在 02:10/02:45 的历史失败由此前旧主题导致；重试队列指向 03:15Z。
- 2026-12-02 03:15:13Z（11:15:13 CST）自然 tick 重试全部通过：
  - `audit-refresh`：ok，exit 0，nextRunAt `2026-12-07T00:00:00Z`
  - `monitor-weekly`：ok，exit 0，nextRunAt `2026-12-07T00:00:00Z`
  - `continuous-monitor`：ok，exit 0，nextRunAt `2026-12-02T09:15:14Z`
  - systemd：`Result=success`，`ExecMainStatus=0`（11:20:14 CST 轮次同样为 0）。

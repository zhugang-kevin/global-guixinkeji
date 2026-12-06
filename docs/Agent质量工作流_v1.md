# Agent 质量工作流 v1

> 目的：让项目有人盯着。不是让 AI 自己宣布“做好了”，而是把“评估 → 检测 → 修复 → 复核 → 验收”拆成可复查的步骤，任何一步造假都会留下记录。
>
> 落地时间：2026-11-15。适用范围：`I:\Tibet OPCs` 当前项目目录内。

## 1. 六个角色

| 角色 | 谁来做 | 能做什么 | 不能做什么 |
| --- | --- | --- | --- |
| 评估员 | `agent:detect` | 建立受保护文件基线、跑全部门禁、列出缺陷和交付态污染 | 不改任何文件、不签收 |
| 检测员 | `agent:detect` / `agent:verify` | 抓测试失败、抓受保护文件被改、抓交付目录多出账号文件 | 不相信“我改好了”的口头说明，只看退出码和证据 |
| 修复员 | 执行 Agent 或人 | 只改业务代码；在隔离副本里改，改完交复核 | 改测试、改门禁、改验收标准来换绿灯 |
| 复核员 | `agent:verify` | 独立重跑全部门禁，自己取证据 | 复用检测阶段的结论 |
| 验收员 | `agent:assess` | 对照验收标准，给出自动项结论和人工待办清单 | 代替审稿人或项目负责人签字 |
| 项目负责人 | 你 | 决定是否重设基线、是否签收、是否进入下一步 | 把“自动项通过”当成“这一步完美” |

## 2. 四个命令

```bash
# 1) 检测：建基线（首次）、查篡改、跑 5 道门禁、查交付污染
npm --prefix server run agent:detect

# 2) 复核：独立重跑 5 道门禁，只认自己跑出来的结果
npm --prefix server run agent:verify

# 3) 验收：只输出 AUTOMATED_PASS_MANUAL_PENDING 或 BLOCKED，approved 永远为 false
npm --prefix server run agent:assess

# 4) 查看最近一次结论
npm --prefix server run agent:status
```

需要机器可读时加 `--json`；需要重设基线时必须写明原因：

```bash
node tools/agent-loop.js detect --rebaseline --reason "为什么改测试/门禁/验收标准"
```

没有 `--reason` 会直接拒绝。每次重设都会写入 `docs/_agent_reports/baseline-history.json`，谁在什么时候改了基线可回溯。

## 3. 五道门禁

| 门禁 | 实际命令 | 抓什么 |
| --- | --- | --- |
| `npm-test` | `npm test` | 全部测试套件（含交付质检、Agent 自身的越界与篡改测试） |
| `verify-local` | `node tools/verify-local.js --json` | 真实进程、真实端口、重启后数据仍在 |
| `verify-browser` | `node tools/verify-browser.js` | 真 Chrome 打开页面，生成、编辑、导出、质检单、控制台零错误 |
| `audit-reality` | `node tools/audit-reality.js --json` | 生态真实性：功能不是空壳、证据不是编的、交付目录干净 |
| `audit-ux` | `node tools/audit-ux.js --json` | 用户看得到的字里不许出现技术黑话 |

任何一道门禁非零退出，`detect` 和 `verify` 都判 `FAIL`，`assess` 判 `BLOCKED`。

## 4. 受保护文件与篡改判定

受保护清单由 `listProtected()` 自动生成，包含：

- `server/test-*.js` 全部测试套件；
- `server/package.json`（防止从 `npm test` 里删套件）；
- `tools/verify-local.js`、`tools/verify-browser.js`、`tools/audit-reality.js`、`tools/audit-ux.js`；
- `tools/agent-loop.js` 自身（不能偷偷削弱门禁）；
- `docs/验收标准_v1.md`。

检测和复核都会对每个文件算 sha256，与 `docs/_agent_reports/baseline.json` 比对：

- 被改 → `TAMPER_MODIFIED`，判 `FAIL`；
- 被删 → `TAMPER_DELETED`，判 `FAIL`；
- 新增文件只记录在 `added`，不单独判失败。

改受保护文件后，唯一合法路径是项目负责人显式 `--rebaseline --reason`。没有这一步，改测试换绿灯一定会被抓住。

## 5. 修复与回滚

- 修复员只能改业务代码，不能为了让测试过而改测试。
- 修复必须在隔离副本或独立工作区完成，复核阶段重新跑完整门禁，避免“本地过了、交付没过”。
- 门禁失败时先看报告里的 `defects[].evidence`，不猜。
- 需要撤销修改时用版本控制回退；当前目录不是 git 仓库，回退前先复制改动文件到项目内临时目录并告知项目负责人，不要直接覆盖。
- 门禁运行前后都会检查 `server/data/` 是否多出 `users.json` / `sessions.json` 等账号文件；多出来判 `DELIVERY_LEAK` 或 `DELIVERY_DIRTY`，交付态必须干净。

## 6. 人工项（Agent 永远不代签）

`agent:assess` 固定列六项，全部为 `PENDING`：

1. 3 个品类 × 10 条真实 Listing 全部签收，不得用合成样品凑数；
2. 审稿人逐条确认无误译、无曲解，并在质检单签字；
3. 项目负责人签收；未签字、内容改动或核对码不符只能导出“未验收版”；
4. 智能审稿是否纳入本步：当前决定为“不接，规则 + 人工”，不得对外说已有 AI 审稿；
5. 本地联调沙盘四段（平台字段 / 物流报价 / 收款对账 / 报关清单）跑通并带沙盘标记；
6. 至少 3 个付费小单完成。

这六项没有系统内的签收记录之前，只能说“自动项通过”，不能说“完美、完整、优化、完善”。

## 7. 当前真实状态（2026-11-15）

- `agent:detect`：5 / 5 门禁通过；
- `agent:verify`：独立复核 5 / 5 通过；
- `agent:assess`：`AUTOMATED_PASS_MANUAL_PENDING`，`approved: false`，`signoff: null`；
- 报告位置：`docs/_agent_reports/detect-*.json`、`verify-*.json`、`assess-*.json`，以及各自的 `latest-*.json`；
- 已知边界：`agent-loop.js` 负责发现、复核、出报告，不负责自动改代码；真正的代码修改仍由执行者完成，再走同一套门禁。

## 8. 什么时候可以进入下一步

同时满足才进入：

1. `agent:detect` 和 `agent:verify` 连续通过，且没有篡改、没有交付污染；
2. 六项人工待办全部有签字或明确决定，不是口头“差不多了”；
3. 审稿人确认 30 条真实 Listing 无误译、无曲解；
4. 项目负责人在验收单上签字。

少一条都不算完成。自动项全绿只是“可以请人验收”的门票。

## 9. 第二步：系统内审稿、双签与交付锁（2026-11-15）

Agent 的“独立复核”不能代替真人审稿和项目负责人签收。第二步把这两件事做进系统，且由服务端强制：

1. **执行人提交**：只能提交已入库、自动质检通过、未命中红线的内容；审稿人必须是另一个已开通账号。
2. **审稿人核对**：待审内容只出现在被指名账号的收件箱；执行人或其他账号不能代点通过。审稿人通过或写原因退回。
3. **项目负责人签收**：只认超管，必须在界面上显式确认；审稿未通过时系统拒绝签收。
4. **签字绑定核对码**：标题、描述、卖点、价格、尺寸、材质、工艺、用途、产地任一改动，旧签字立即失效；签收记录本身被改会判为记录不一致。
5. **交付锁**：导出商品清单、质检单和交付包都由服务端判标签：
   - 双签齐全且内容未改 → `已验收版`；
   - 未双签 / 内容已改 / 自动质检未过 → `未验收版`；
   - 红线命中 → `禁止交付`。
   前端不能自己拼 CSV 或改标签，改代码绕不过服务端记录。

这套流程只解决“谁签了、签的是哪一版、导出是什么版本”。它不会替人判断译文好坏；审稿人仍要逐条看。Agent 的 `assess` 依然只能输出“自动项通过 / 人工待办”，不能代替上述双签。

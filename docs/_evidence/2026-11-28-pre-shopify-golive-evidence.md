# 出海帮 · Shopify 上线前交叉验证证据（2026-11-28）

- 范围：仅 `G:\上饶规芯科技\sites\global.guixinkeji.cn`（出海帮）前端、后端、交付主题包。
- 验证时间：2026-11-28 23:25 – 2026-11-29 00:52 CST（含 G4 24/0 交叉复核、Windows 原子替换修复、交付包重建与部署）。
- 生产：`47.93.122.222:/opt/guixin-global`，`guixin-global` 自 2026-11-27 12:48:45 起持续 active。
- 本轮结论：未发现前端/后端失败项；运行时（前端 `app/`、后端 `server/`、主题 `dorjea-theme/`）**208/208 文件完全一致**。`tools/` 与验证日志是本地取证工具，不进入生产运行目录。

## 1. 验证矩阵

| 层 | 命令/方式 | 结果 | 证据 |
|---|---|---|---|
| 后端全量回归 | `cd server && npm test` | exit 0；49 个测试文件；2102 条通过断言；0 真实失败 | `2026-11-28-backend-full.log` |
| 应用真实浏览器 | `node tools/verify-browser.js` | 66 通过 / 0 失败；4 张真实截图；无 JS 异常、console.error、4xx/5xx | `2026-11-28-browser-acceptance.log`、`docs/_visual_evidence/` |
| 全导航巡检 | 真实 Chrome：登录 + 20 个导航视图 + 公开需求 + 买方确认 + MFA + 390px | 0 问题 | `2026-11-28-browser-tour.log` |
| 主题真实浏览器 | `node tools/verify-dorjea-browser.js` | 84 通过 / 0 失败；10 张响应式截图；无异常/错误请求 | `2026-11-28-theme-browser.log`、`docs/_theme_evidence/` |
| G4 真店铺授权 UI | 独立会话 `tools/verify-g4-browser.js` | 24 通过 / 0 失败；锁定/授权/撤销 3 张截图互不相同；cleanup 3/3 | `docs/_theme_evidence/g4-browser-20261128.json`（SHA-256 `c6ece597…`）、`2026-11-29-g4-verification.txt` |
| 零漂移 | 本地/生产逐文件 MD5（app+server+dorjea-theme，排除 data/测试数据/日志） | 208 vs 208，diff 条目 0，PASS 记录非空 | `2026-11-29-runtime-manifest-local.txt`、`2026-11-29-runtime-manifest-prod.txt`、`2026-11-29-runtime-drift.txt` |
| 公网 HTTP | `/health`、`/`、公开页、JS、API | 全部符合预期（见下） | `2026-11-28-prod-http-check.log` |
| 生产浏览器 | 登录页、公开需求、买方确认、MFA、旧链接 | 0 问题；无 CSP 拦截 | `2026-11-28-prod-browser.log` |
| 生产服务 | systemd + 近 24h journal | active；无 error/exception/unhandled/EACCES/ENOENT | `2026-11-28-prod-service.log` |

## 2. 后端关键套件结果（全量日志节选）

- 消息与渲染/路由/多租户/生态真实接入/端点覆盖/分支穷举/反假象/规则包/交付包/探索/邮箱/签收/公网安全等共 36 个结果段，全部 0 失败。
- 交付模块：`PASS 149 / FAIL 0`。
- 端点覆盖：通过 141 / 失败 0（193 条路由 × 1100 个声明分支）。
- 分支穷举：通过 141 / 失败 0；V8 实测块覆盖率 ≥ 60%。
- DORJEA 主题行为：`PASS 9 / FAIL 0`；主题包校验 `PASS`。
- 完整日志：`docs/_evidence/2026-11-28-backend-full.log`。

## 3. 独立复核（交叉验证）

同一工作区的另一会话在相同目录独立重跑，结果与本会话一致：

- 全量 `npm test`：2816 行日志；交付模块 `PASS 149 / FAIL 0`；主题行为 `PASS 9 / FAIL 0`；主题包校验 `PASS`。证据：`independent-npm-test.log`。
- 主题真实浏览器：`PASS 84 / FAIL 0`，10 张截图。证据：`independent-theme-browser.log`。
- 主题包重建与篡改拒绝：`Theme package validation: PASS`、`Package tamper rejection: PASS`；重建后部署包指纹 `a76d9758…`。证据：`independent-theme-package.log`、`2026-11-29-package-rebuild.log`。
- G4 真店铺授权浏览器：首次运行因**验收脚本自身**漏传 `email`（`auth-core.js:582` 对含 @ 的账号要求 email）而失败；修正为不含 `@` 的临时 username 并新增契约断言后，2026-11-29 00:52 重跑 **PASS 24 / FAIL 0**，锁定/授权/撤销三张截图互不相同，无 4xx/5xx/控制台错误；临时数据、Profile、工作目录清理 3/3 为 true，磁盘残留 0。产品校验逻辑未被修改。证据：`docs/_theme_evidence/g4-browser-20261128.json`（SHA-256 `c6ece5975fd7b5ed5426f1b1c9f365755c423a896108daa95d9c8c119fba0dd1`）、`2026-11-29-g4-browser-final.log`。

## 4. 前端/公网实测结果

```
/health                      200
/                            200
/intake.html                 200
/flow-confirm.html           200
/mfa-setup.html              200
/app/flow-confirm.html       200   （旧链接兼容）
/js/intake.js                200
/js/flow-confirm.js          200
/js/mfa-setup.js             200
/js/views.js                 200
/api/config/public           200
/api/shopify/delivery        401   （未登录，路由存在）
/api/flow/confirm/bad-token  404   （无效链接明确拒绝）
POST /api/delivery/intake    400 CONSENT_REQUIRED（未勾选同意，不写数据）
CSP: script-src 'self'      （三个独立页面的外部脚本均真实执行）
```

生产浏览器实测：
- 公开需求页：提交前明确提示“请先勾选同意联系。”
- 买方确认页：无效 token 显示“确认链接无效”，不再卡在“正在读取报价…”
- MFA 页：无会话时提示“登录会话已失效，请重新登录后再绑定。”
- 旧版 `/app/flow-confirm.html`：正常渲染新页面。

## 5. 本轮确认已修复的历史缺陷

1. CSP 拦截内联脚本，导致 `intake.html`、`flow-confirm.html`、`mfa-setup.html` 全部失效。
2. MFA 页请求不带 Bearer 令牌，管理员无法完成二次验证绑定。
3. 买方确认链接生成 `/app/` 前缀导致 404；现改为根路径并兼容旧链接。
4. 免费诊断后端三档措辞与文档/页面承诺不一致。
5. 交付列表读取失败时页面永久停留在“正在读取…”。
6. 两份历史零漂移 `diff` 证据原为 0 字节，虽表示无差异但违反证据非空门禁；已改为显式 PASS 记录，并保留 218/218、208/208 manifest 的 SHA-256 与历史快照边界。
7. Windows 原子替换回退曾使用 PowerShell `Add-Type` 现场编译；编译失败会让 `/api/auth/register` 返回 500。现改为 rename 重试 + `Move-Item -Force` 回退，并保留“备份失败不得覆盖主文件”的硬保证；store 基础设施 17/0、分支穷举恢复 141/0、全量 `npm test` 退出码 0。生产已同步 `server/store.js` 并重启。

## 6. 部署一致性

- 运行时清单 SHA-256：`2fd64779d69f7e3a04449e96ccbcdcc119545ac8d4984feac8573f97ed98067e`（本地与生产一致）。
- 部署包指纹（重建后）：`a76d97583c94b5ba80f35cceaf4b4c93d9e20e9cff76e156016401e0810d9316`；部署包 SHA-256：`be285c04b915d2a8cca17524d99b4eb52bd297488d5cca2511040fd249b9da90`。
- 主题指纹：`1676a680db4c2c453a2d08eafdcf9d04b7c11119e1e856fd3dea4a4f2e4fa279`；主题 ZIP SHA-256：`da79c7844fd2263d5a86adcd7750640f4f479e230d71b7e48b126f7bb8d53b46`。
- 关键文件 SHA-256：见 `2026-11-28-key-hashes.txt`。
- 生产同步与重启由同工作区监督会话执行并留存证据；本会话未执行生产写入。2026-11-29 00:40 的 208/208 运行时零漂移证据对应当前快照，旧回滚备份仅适用于 2026-11-27 快照。
- 生产回滚备份：
  - `/root/guixin-backup-20261127-global-sync.tar.gz`
  - `/root/guixin-backup-20261127-1242-pre-delta.tar.gz`

## 7. 上线前外部边界（不属于前端/后端代码失败）

以下项目必须在真实 Shopify 上线阶段完成，本轮**故意不执行**真实写入：

- DORJEA 店当前缺少 `write_themes` 权限：完整主题包写入会被明确拒绝，不会假装成功；需在 Shopify Custom App 增加权限并重新授权。
- 真实 Shopify 页面发布、MAIN 主题发布、真实订单/付款回读：需真实店铺授权与 G1–G4 验收，系统有“付款验收前禁止发布”“禁止向 MAIN 主题写入”等硬门禁。
- 生产未配置邮件网关：公网自助注册按设计关闭并返回明确提示，账号由平台负责人代建。

## 8. 复现命令

```bash
cd G:/上饶规芯科技/sites/global.guixinkeji.cn/server && npm test
cd .. && node tools/verify-browser.js
cd .. && node tools/verify-dorjea-browser.js
cd .. && node tools/verify-g4-browser.js
# 运行时零漂移清单（app + server + dorjea-theme，排除 data/测试数据/日志）
cd .. && diff docs/_evidence/2026-11-29-runtime-manifest-local.txt docs/_evidence/2026-11-29-runtime-manifest-prod.txt
```

## 9. 证据文件索引

- `docs/_evidence/2026-11-29-backend-full-final2.log`（2817 行；exit 0；0 真实失败）
- `docs/_evidence/2026-11-29-store-fix-branch.log`（store 修复后分支穷举 141/0）
- `docs/_evidence/2026-11-29-package-rebuild.log`（部署包重建，154 文件，指纹 `a76d9758…`）
- `server/verify-shopify-summary-20261129.log`（脱敏全量摘要）
- `docs/_evidence/2026-11-28-backend-full.log`（第一次全量，历史）
- `docs/_evidence/2026-11-28-browser-acceptance.log`
- `docs/_evidence/2026-11-28-browser-tour.log`
- `docs/_evidence/2026-11-28-theme-browser.log`
- `docs/_evidence/2026-11-28-prod-http-check.log`
- `docs/_evidence/2026-11-28-prod-browser.log`
- `docs/_evidence/2026-11-28-prod-service.log`
- `docs/_evidence/2026-11-29-runtime-manifest-local.txt` / `2026-11-29-runtime-manifest-prod.txt` / `2026-11-29-runtime-drift.txt`（208 条逐字节一致；显式 ZERO_DRIFT）
- `docs/_evidence/2026-11-28-local-manifest.txt` / `2026-11-28-prod-manifest.txt` / `2026-11-28-drift-diff.txt`（218 条历史快照；非空 PASS）
- 独立复核：`docs/_evidence/independent-npm-test.log`、`independent-theme-browser.log`、`independent-theme-behavior.log`、`independent-theme-package.log`、`independent-g4-browser.log`
- `docs/_evidence/2026-11-28-evidence-integrity.txt`（61 个证据文件非空；visual 66/0、theme 84/0、G4 24/0；证据哈希表 61/61）
- `docs/_evidence/2026-11-28-key-hashes.txt`
- `docs/_visual_evidence/`（4 张截图 + manifest）
- `docs/_theme_evidence/`（10 张主题截图 + 3 张 G4 截图 + `manifest.json` + `g4-browser-20261128.json`）

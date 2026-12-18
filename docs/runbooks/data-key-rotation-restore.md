# 数据密钥轮换、备份恢复与删除台账演练

> 适用对象：平台运维 / 平台负责人。本文不记录任何真实密钥；生产密钥只通过 systemd 安全配置注入。

## 1. 适用范围

- 订单/客户 PII 静态加密：`shopify.json`、`orders.json`、`shopify-compliance-requests.json`、`growth.json`（`contactEnc`）。
- 加密实现：`server/pii-crypto.js`（AES-256-GCM）。
- 密钥版本：
  - 当前密钥：`OPC_DATA_KEY`
  - 当前版本：`OPC_DATA_KEY_VERSION`（默认 `v1`）
  - 历史密钥环：`OPC_DATA_KEY_RING`（JSON，例如 `{"v1":"旧密钥","v2":"新密钥"}`；仅保存在服务器安全配置中）
- 密文格式：默认 `v1.*`；轮换版本（`v2` 及以上）为 `v2.<版本>.*`。解密时先试当前密钥，再按密钥环尝试，旧数据不会因换钥立即不可读。

## 2. 轮换步骤（先演练、后生产）

1. 先在隔离目录跑演练与全量测试：
   - `cd server && node test-data-recovery.js`
   - `npm test`
2. 创建一份新备份并保留回滚锚点：
   - 管理台触发备份，或调用 `backup.run('pre-key-rotation')`。
   - 确认 `backup.status().healthy === true`。
3. 保持服务停止写窗口（systemd stop），准备新密钥：
   - `OPC_DATA_KEY` = 新密钥
   - `OPC_DATA_KEY_VERSION` = 新版本号（如 `v2`）
   - `OPC_DATA_KEY_RING` = 包含旧版本密钥与当前密钥的 JSON
4. 运行迁移模块（离线）：`data-key-migration.migrateDir(OPC_DATA_DIR)`。
   - 修改前自动复制到 `migration-backups/<时间>/`。
   - 迁移后二次校验所有密文都能用当前密钥解开，否则返回失败，不宣称完成。
5. 启动服务，验证：
   - `/health` 正常；订单/询盘读取正常；
   - 使用仅含新密钥的环境能解开新密文；仅保留旧密钥无法解开新密文。
6. 观察期后移除密钥环中的旧密钥；保留迁移备份到保留期结束。

## 3. 备份恢复与删除不复活

- `server/deletion-ledger.js` 记录商店删除与客户删除（只存店铺域名、客户 ID/哈希、订单编号，不存邮箱/电话/地址）。
- 删除台账同时镜像到 `OPC_BACKUP_DIR/_deletion-ledger.json`，快照本身也保留一份。
- `backup-core.restore(backupName, { targetDir, allowInPlace })`：
  - 必须显式指定目标目录；覆盖当前数据目录需 `allowInPlace: true`。
  - 校验备份文件名、清单版本、每个文件的字节数与 SHA-256。
  - 恢复后合并并重放删除台账：商店级删除重新清理；客户级删除再次抹除 PII。
  - 重放失败会返回 `RESTORE_DELETION_REPLAY_FAILED`，不得把恢复视为完成。
- 恢复到新目录后先检查再切换；不要在未核对删除台账前把旧备份直接覆盖生产数据。

## 4. 演练命令

`node server/test-data-recovery.js` 全部在系统临时目录执行，覆盖：

- 双店同账号、旧密钥密文、备份快照；
- 版本化迁移到新密钥；旧密钥失效；
- 客户删除 + 店铺删除写入删除台账；
- 恢复旧备份后重放删除台账：已删店铺不复活、未删店铺数据完整、客户删除仍生效；
- 篡改备份哈希被拒绝、非法备份名/未指定目标被拒绝。

该演练在源码工作区、CI 以及生产主机临时目录执行，不读写生产数据目录。

# DORJEA 主题发布清单

本文件是 `shopify-dorjea/` 主题包的唯一发布台账：哪个版本在线、哪个可回滚、哪些只是草稿。
**线上状态以 Shopify 后台实际主题为准**；本地只能依据部署记录，不能代替后台核对。

| 状态 | 版本 | 文件 | SHA-256 | 依据 |
|---|---|---|---|---|
| 本地候选，未上传 | 2.1.1 | `dorjea-os2-2.1.1.zip` | `489c40201b70b57c0fd460af7f86cd3541ee397a0b5873e132cd19985036a10d` | 2026-12-15：修复候补表单、空店引导、空日期与问答出处。115 个文件与源码一致，尚未在 Shopify 预览。 |
| 本地候选，未上传 | 2.1.0 | `dorjea-os2-2.1.0.zip` | `3ba82b66c70057397bd05768764c78814cd21e23b290f72a7e9d6e38fbf155d6` | 2026-12-15：默认规格购买修复、保留推广来源、按主题筛选博客、阅读目录、出处与关联商品、搜索与分享摘要。115 个文件与源码逐字节一致。待真实草稿验收。 |
| **公开店面观察到的版本** | 2.0.6 | `dorjea-os2-2.0.6.zip` | `2f2c35bd192fed9d59ac3effaf2d7a59b1278a546aeda60e34340335ce458323` | 2026-12-15 公开页面显示 main 209226465652；哈希仅指本地文件，未核对远端源码。 |
| 历史线上记录 | 2.0.3 | `dorjea-os2-2.0.3.zip` | `e184ef9cf5863b7dd54a0e90dcf7774b65bd3b4e0882a45eb44ac2607d8d9a49` | 2026-12-06 部署记录 |
| 待上传 | 2.0.5 | `dorjea-os2-2.0.5.zip` | `fe553dabd0f452954e8f20b09a5267f0dd9068e05cff3ec8ba56ff521ec914ef` | 2026-12-08 构建：页脚 Morning/Stillness/Evening 不再全指向 `/collections/all`；115 文件、路径指纹 `98a203d1de2f84a9` 未变；**尚未进 Shopify** |
| 已作废 | 2.0.4 | `dorjea-os2-2.0.4.zip` | `112a5cd97ed2669b1c9c434a509efa820e82c257c4f7caf7687096da560964d3` | 2026-12-07 构建，修死锚点；因页脚假导航未上传即被 2.0.5 取代（zip 未入库，文件仍在磁盘且哈希已复核） |
| **回滚点** | 1.5.0 | `dorjea-editorial-1.5.0.zip` | `2b98a0a0bf63a5e3004935909e19415ecc2db2ff56950e4216932ef885517858` | 2026-12-06 记录的上一线上版 |
| 草稿 | 2.0.2 | `dorjea-os2-2.0.2.zip` | `640b259ea9511c2a68e6de864f31efcb6d0dbb22be9560bd420ca1483416391d` | 未发布 |
| 草稿 | 2.0.1 | `dorjea-os2-2.0.1.zip` | `3467b54ea3d8444d7f3352fa93b4872c18d6eb538afe92ee403c62f0c8fb336f` | 未发布 |
| 草稿 | 2.0.0 | `dorjea-os2-2.0.0.zip` | `e31523b17e0b66ac62eea3c264b3eb7a2352d31f7a7b0f05afdf70848e009c50` | 未发布 |
| 草稿 | 1.5.1 | `dorjea-editorial-1.5.1.zip` | `33c85717ee797c67a2dfcc7d2d4f7b09be6afa840e9a447cf686406d63b4b95a` | 未发布 |
| 历史 | 1.4.0 | `dorjea-editorial-1.4.0.zip` | `34aa66a4971969cef613239c66dd3e46b40973162038a60f984c655050c5212c` | 已被 1.5.x 取代 |
| 历史 | 1.3.0 | `dorjea-editorial-1.3.0.zip` | `2ea14b52117956749397b053887e912e5a67ce252286be5530d1fd0686d98bd8` | 已被取代 |
| 历史 | 1.2.2 | `dorjea-editorial-1.2.2.zip` | `ffbff6503cb23df425274ba1705eb2604ee7cc5807991b00ad2b83ab756ba920` | 已被取代 |
| 历史 | 1.2.1 | `dorjea-editorial-1.2.1.zip` | `8a50cb6eb7d60bb4c95ba62c80aaa4ab47e462be05752e997fec2a826040e0c3` | 已被取代 |
| 历史 | 1.2.0 | `dorjea-editorial-1.2.0.zip` | `e5de723cb83141f150b39fd72628b8754c37900a803c24c86041f5d66d680dbf` | 已被取代 |
| 历史 | 1.1.3 | `dorjea-editorial-1.1.3.zip` | `cc944b7889e9e50f5e0e53b9e8aa107d24056e682be57c6e83140219105075bf` | 已被取代 |

对应清单：2.1.0 → `dorjea-os2-2.1.0.manifest.json`；2.0.6 → `dorjea-os2-2.0.6.manifest.json`；1.5.1 → `dorjea-editorial-1.5.1.manifest.json`；1.5.0 → `dorjea-editorial.manifest.json`。
`dorjea-os2.manifest.json` 描述当前本地源码，不是已上线版本证明。2.0.3 的线上记录只反映当时状态。

## 已知不一致：`dorjea-theme/` 源码树既不是 1.5.0 也不是 1.5.1（2026-12-08 三方实测）

结论先说：**两个 zip 包本身都可信，出问题的是那个"可编辑源码目录"。**

| 对照 | 实测 |
|---|---|
| `dorjea-editorial-1.5.0.zip` ↔ 它自己的清单 | zip 1,722,972 字节、sha256 `2b98a0a0…` **与清单和本表那行逐字一致**（包级；那份清单的 files 字段是旧写法，本轮没做逐文件比对） |
| `dorjea-editorial-1.5.1.zip` ↔ 它自己的清单 | zip 1,826,191 字节、sha256 `33c85717…` **与清单和本表那行逐字一致**；91 个文件逐个 sha256 比对 **0 处不一致** |
| `dorjea-theme/`（84 文件） ↔ 1.5.0 清单 | **19 处不一致**（含 `layout/theme.liquid`、多个 section/snippet） |
| `dorjea-theme/` ↔ 1.5.1 清单 | **21 处内容不一致 + 树里少 7 个文件**（`assets/dorjea-conversion.css`、`sections/dorjea-coming-soon.liquid`、`snippets/dorjea-coming-soon-cards.liquid`、`assets/dorjea-logo-512.png`、`assets/dorjea-og-1200x630.jpg` 等），且 `settings_schema.json` 里仍写 `1.5.0` |

含义：**1.5.x 的发布物能核对，但改不出来**。想按源码修 1.5.1，必须先反解 zip，不能直接编辑 `dorjea-theme/`——改的是另一个东西。

```
node tools/verify-dorjea-package.js                                  → exit 1，Errors: 19（真实内容漂移，不是配对错：清单和源码树都写着 1.5.0）
DORJEA_EDITORIAL_MANIFEST=dorjea-editorial-1.5.1.manifest.json …      → exit 1，只报一句：那份清单是 pack-151 的扁平 schema，本工具验不了，改用 --verify-only
```
工具现在会先打印 `Manifest: <文件名>（源码目录 <目录名>；换清单用 DORJEA_EDITORIAL_MANIFEST）`，
避免把"对错了清单"误读成"包坏了"。清单文件名会先 `basename` 再拼进 `shopify-dorjea/`，实测路径穿越落不出去。

- 这批差异都来自初始提交 `93cb8c3`：`dorjea-theme/` 和两份清单是同批入库的，2026-12-08 当天没有动过 1.5.x 线，只动了 OS2 和工具。
- 影响面：只影响 1.5.x editorial 这条**没在生产里启用过**的旧交付线。OS2 线走 `tools/os2/build.js` 出包 +
  `node tools/dorjea-theme-upload.js --verify-only` 回读；1.5.x 打包链路本身仍被回归覆盖——
  `server/test-theme-package.js` 在临时目录里现出现验（build → 解压 → 冒烟 → 篡改必拒，PASS 4 项）。
- **2026-12-08 决定：冻结 1.5.x editorial 线，不再出包**（用户拍板）。OS2（`dorjea-theme-os2/` + `dorjea-os2.manifest.json`）是唯一产品线。
  - 本节的红灯**保持原样不修**，当提醒用；不要为了"测试变绿"去 `--build` 或改 `dorjea-theme/`。
  - `dorjea-theme/` 视为**历史参考，不是任何已发布包的源码**。要动 1.5.x 只能先从对应 zip 反解，别在这个目录上改。
  - 表内 1.5.0 / 1.5.1 两行继续作为**回滚点**有效——它们的身份靠 zip 哈希，不靠这个目录。
  - 若将来有人重新启用这条线，先补一节"从 zip 反解 → 出新版本号 → 追加一行"的流程，再动手。

规则：

1. 已发布的版本号不改写、不覆盖；任何改动出新版本号并追加一行。
2. 上线/回滚前后都用 `sha256sum` 核对上表哈希；不一致即停止。
3. 回滚只回到表内“回滚点”或经确认的历史版本，不凭文件名猜。

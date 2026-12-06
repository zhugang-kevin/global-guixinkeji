# DORJEA 主题发布清单

本文件是 `shopify-dorjea/` 主题包的唯一发布台账：哪个版本在线、哪个可回滚、哪些只是草稿。
**线上状态以 Shopify 后台实际主题为准**；本地只能依据部署记录，不能代替后台核对。

| 状态 | 版本 | 文件 | SHA-256 | 依据 |
|---|---|---|---|---|
| **线上（live）** | 2.0.3 | `dorjea-os2-2.0.3.zip` | `e184ef9cf5863b7dd54a0e90dcf7774b65bd3b4e0882a45eb44ac2607d8d9a49` | 2026-12-06 部署记录 |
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

对应清单：2.0.3 → `dorjea-os2.manifest.json`；1.5.1 → `dorjea-editorial-1.5.1.manifest.json`；1.5.0 → `dorjea-editorial.manifest.json`。

规则：

1. 已发布的版本号不改写、不覆盖；任何改动出新版本号并追加一行。
2. 上线/回滚前后都用 `sha256sum` 核对上表哈希；不一致即停止。
3. 回滚只回到表内“回滚点”或经确认的历史版本，不凭文件名猜。

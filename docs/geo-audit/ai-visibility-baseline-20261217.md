# AI 可见性基线 · 2026-12-17

> 口径：检查公开页面正文是否覆盖固定查询所需的真实答案要点。覆盖率 100% 只说明页面有对应事实文本，不代表 Google/AI 搜索排名或引用次数。外部引用监测需接真实搜索/AI 平台数据源。

## 固定查询集与生产结果

运行方式：`node server/test-ai-visibility-baseline.js`（逻辑与缺口断言）+ 生产公开页面抓取评估（`server/ai-visibility-baseline.js`）。

| 查询 ID | 目标页面 | 要点覆盖 | 说明 |
|---|---|---|---|
| platform-growth-system | `/growth-system` | 100% | 六个增长中心、90 天、30 天、计算 |
| platform-30day-calculator | `/growth-system` | 100% | AOV、转化率、订单、访问 |
| platform-landing-templates | `/lp` | 100% | Landing Page、模板、行业 |
| platform-app-support | `/support` | 100% | Guixin Connector、Support、privacy |
| cutetalkers-240w-display | `/site/cutetalkers/products` | 100% | 240W、Digital Display、USB-C |
| cutetalkers-usb4-flat | `/site/cutetalkers/products` | 100% | USB4、40Gbps、8K、240W |
| cutetalkers-buying-guide | `/site/cutetalkers/news` | 100% | charging、data、cable |

本次生产抓取：7 / 7 查询目标页面返回 200 且要点全覆盖。

## 已知缺口（不得伪造为已覆盖）

1. **兼容性查询页**：`/site/cutetalkers` 尚无独立 USB-C 兼容性查询页；3C 品牌 V1 需接入 `server/product-intelligence.js` 后上线。
2. **商品对比页**：尚无 60W/100W/240W 对比页；需商家提供完整事实后上线。
3. **欧盟多语言**：暂无 DE/FR 页面与当地合规配置，需商家确认投放国、税代与翻译。

## 回归要求

- 每次修改公开页面标题/正文/结构化数据后重跑基线模块测试与生产抓取。
- 新增产品参数必须能追溯到商家事实来源；禁止为了让“覆盖 100%”写入未证实声明。
- 页面区分平台方法内容与商家经营数据，避免 AI 把平台示例当成商家承诺。

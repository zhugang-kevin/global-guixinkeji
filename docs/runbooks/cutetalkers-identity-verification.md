# CUTETALKERS 品牌主体与别名核验记录

> 目的：只把**可核实的法定主体名、历史品牌名、英文拼写或外部官方主页**写入官网结构化数据；无法核实时保持缺失，不编造。

## 1. 截至 2026-12-21 的核验结果

| 来源 | 结果 |
| --- | --- |
| 仓库官网目录 `server/official-sites/official-sites-catalog.json` | 只有品牌名 `CUTETALKERS` 与自营商城 `https://1veziq-va.myshopify.com`；没有法定主体名、别名或历史品牌名 |
| Shopify 店铺前台与政策页（`1veziq-va.myshopify.com`、`/policies/*`、`/pages/*`） | 返回 HTTP 402（店铺试用/账单状态不可用），无法读取政策页或关于页中的主体信息 |
| 公开网页搜索 `CUTETALKERS` + 公司/主体/数据线 | 未找到可归属到该品牌的官方公司登记、商标或官网主体声明，不能用第三方榜单/同名品牌推断 |
| 平台记录 | 平台方与商家分离；不得把规芯科技或其他公司的主体写成 CUTETALKERS 的法定主体 |

结论：**目前没有足够证据新增 `brand.legalName`、`brand.alternateName` 或额外 `brand.sameAs`。** 现有官网页面只写 `CUTETALKERS` 品牌名；`ai-discoverability.js` 中“品牌别名”保持 `partial` 是如实结果，不是遗漏代码。

## 2. 需要商家提供的核验材料

至少提供以下任一项（扫描件/截图需能核对名称与主体，不要在聊天或公开文档里发敏感证件号）：

1. **法定主体名**：营业执照或商业登记上的完整名称；如为英文注册主体，提供注册证书上的英文全称。
2. **历史品牌名/其他英文拼写**：商标注册证、品牌变更/转让文件、官方旗舰店或历史官网存档，能够证明两个名称指向同一主体/品牌。
3. **外部官方主页**：可公开访问的官方店铺、公司官网、LinkedIn 公司页或品牌旗舰店链接；不接受第三方排行榜、百科或同名未确认页面。
4. **认证与制造证据（如商家主张）**：MFi 持证人/证号/官方查询链接；工厂产能、设备、OEM/ODM 资质及可核验来源。没有证据时仍不得写入。

## 3. 核实后的写入方式

在 `server/official-sites/official-sites-catalog.json` 的 `brand` 对象补充已核实字段，例如：

```json
{
  "brand": {
    "mark": "C",
    "name": "CUTETALKERS",
    "legalName": "经核实的注册主体全称",
    "alternateName": ["经核实的英文拼写"],
    "sameAs": ["https://经核实的官方主页"],
    "shopLabel": "Shop Online",
    "shopUrl": "https://1veziq-va.myshopify.com"
  }
}
```

写入后会自动进入 Organization JSON-LD、`ai.json` 官网实体记录与 `llms.txt` 的 Verified names 行；不要手改生成页面或另写一份实体名称。

## 4. 写入后必须执行的检查

```bash
cd server
node test-official-site.js
node test-ai-discoverability.js
node test-public-discovery.js
cd ..
node tools/audit-ai-discoverability.js
```

检查通过标准：官网 JSON-LD 中 `Organization` 出现核实后的别名/主体；`ai-discoverability` 的 `brand-name-bias` 从 `partial` 变为 `mitigated`；其他未核实项（MFi、工厂/OEM/ODM）仍保持如实状态。

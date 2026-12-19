# 商家回传商品资料：怎么发、怎么收、怎么判

这套流程的分工先说清楚：**商品、图片、批次、成本、授权都在商家那边**。我们只出表格、出工具、出判定。
平台方（我们）做的事只有四件：发表格 → 收资料包 → 跑门禁 → 把报告原文退回。

## 一、发出去的模板

- 仓库内文件：`app/downloads/demo-catalog-template.xlsx`（只有一份，直接在静态目录里，不再往 docs 复制第二份）
- 公网链接：**https://global.guixinkeji.cn/downloads/demo-catalog-template.xlsx**
- 站内入口：`https://global.guixinkeji.cn/intake.html`（需求页底部）

发商家优先发链接，不要发附件——微信里的 Excel 会被清理，链接随时能点开。

文件有 4 张表：

| 工作表 | 给谁看 | 内容 |
| --- | --- | --- |
| 商品 | 商家填 | 46 列表头，一行一个商品，没有假数据 |
| 填写说明 | 商家看 | 每一列的中文名、必填时机、是否前台可见、不填的后果 |
| tag词表 | 商家看 | 允许的 tag、哪些是主类目标、每个 tag 会进哪个集合 |
| 证据清单 | 商家看 | 图片/报告/授权至少要交几份，缺了前台显示什么 |

重新生成（改了列契约之后必须重跑，然后部署这一个文件）：

```bash
node tools/dorjea-catalog-template.js --make-xlsx app/downloads/demo-catalog-template.xlsx
```

模板要改哪一列，改 `tools/dorjea-catalog-template.js` 里的 `COLUMNS`，同时改
`tools/validate-dorjea-catalog.js` 的 `CSV_HEADER`。两边不一致时 `assertContract()` 直接抛
`TEMPLATE_CONTRACT_DRIFT`，测试也会红——不允许出现"A 列表格收料、B 列标准判定"。

## 二、商家回传的资料包

```
商家名-日期/
  catalog.xlsx        商家用 Excel 填完直接发这个（改名 catalog.csv 也收）
  media/              商品图，文件名要和 images 列逐字对上
  evidence/           检测报告、制作授权、批次单，evidence_ref / test_report 列写相对路径
```

只有表没有文件，门禁会判 `IMAGE_FILE_MISSING` / `EVIDENCE_FILE_MISSING`——表格里的文件名不算交付。

## 三、跑判定

```bash
node tools/validate-dorjea-catalog.js "收到的资料包目录"
```

第一行是口径，比如：

```
FAIL 商品数据门禁 — 行数 2 / 检查 130 / 错误 5（其中硬性 1） / 提醒 17
表格来源：catalog.xlsx 的「商品」表
```

退出码：`0` 可以进上架流程；`1` 退回补料；`2` 目录或表格读不出来。

报告逐条长这样，退回商家时**原文贴过去**，不要自己转述成"资料不全"：

```
BLOCK 第3行 [DJ-IN-010] [price_usd] PRICE_INVALID：售价无效：(空)
      后果：没有有效售价就进不了结账
```

## 四、两档口径

- `status=draft`：字段缺口算**提醒**，先收进来。
- `status=active`：同一批缺口升为**错误**，必须补齐才允许上架。

以下几种不管什么状态都是硬性拒绝，因为它们会让前台说出没有依据的话：
无证 `verified`、假划线价、疗效宣称（cure / anxiety / insomnia…）、环保宣称无报告、
"Made in Tibet"无产地细项、公开字段里出现中文。

## 五、Excel 会把日期改成数字

商家在 `production_date` 里打 `2026-11-12`，Excel 常存成 46338 这种序列号。
读表时按列还原回 `2026-11-12`（只认 20000–60000 这段，避免把只填年份的 `2026` 变成 1975 年某天）。
还原不了的（比如 `2026/11`）报 `DATE_FORMAT`；万一是 CSV 里残留序列号，报 `DATE_AS_SERIAL` 并算出对应日期。

## 六、平台后台的通用 Excel 导入

平台工作台「我的商品 → 下载商品表格模板」提供同一份 `demo-catalog-template.xlsx`；「导入 Excel 商品」会把按该模板填写的 `.xlsx` 逐行校验后写入当前账号的商品库草稿（不直接发布 Shopify，仍需质检与双签）。本地图片文件名不会随 Excel 上传，`images` 列只有 HTTPS 公网地址才会进入商品图片；其余情况会在导入结果里明确提示，请保存后用原图建品上传。

## 七、这套东西现在不能干什么

- 它**不写 Shopify**。商品进店铺仍然需要后台令牌或人工录入，本工具只判资料能不能上。
- 它**不验图片内容**。图是不是实拍、是不是工坊照，机器看不出来，仍需人工过一遍证据清单。
- 词表取自 `docs/dorjea-taxonomy-map.json`。集合规则改了要重跑
  `npm run test:dorjea-catalog` 和 `npm run test:dorjea-catalog-template`（两条都在 `npm test` 里）。

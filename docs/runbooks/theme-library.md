# 多行业主题库与页面定制（OS 2.0）使用手册

## 1. 主题库一览（6 个行业主题 + 历史兼容）

所有主题共用同一套通过 Shopify Theme Check 的 OS 2.0 架构（Liquid / CSS / JS / JSON 模板 / 结构化数据 / 抽屉购物车 / 搜索 / 筛选排序 / 无障碍），但各自拥有独立配色、字体、首页内容与页面默认设置。每个主题均可在 Shopify 主题编辑器里继续深度定制集合页、商品页、页面、博客/文章、页头页脚与全局设计变量。

| 主题包 ID | 名称 | 适合行业 / 品类 | 视觉方向 | 主色 / 背景 |
|---|---|---|---|---|
| `3c-v1` | 3C 数码配件 · Signal Grid | 手机配件、充电线、耳机、智能硬件 | 深色科技网格 + 数据化规格 | `#39e5d0` / `#f4f7f5` |
| `home-living-v1` | 家居木作 · Warm Craft | 家具、木制餐具、家居饰品、生活方式 | 暖纸色 + 杂志衬线 + 手作质感 | `#b4532a` / `#f7f2e8` |
| `apparel-jewelry-v1` | 服饰珠宝 · Atelier | 服装、首饰、箱包、时尚配饰 | 杂志感衬线 + 秀场留白 + 四列商品墙 | `#b3536e` / `#f8f3f4` |
| `outdoor-pet-v1` | 户外宠物 · Trail & Paws | 户外装备、运动用品、宠物用品 | 自然绿 + 人文无衬线 + 耐用功能感 | `#c96a16` / `#f4f7f1` |
| `handmade-art-v1` | 手工艺文创 · Studio Craft | 手工艺品、文创礼品、茶器、香品、艺术衍生品 | 暖金 + 衬线 + 双列画册节奏 | `#b8892d` / `#f8f4ec` |
| `b2b-factory-v1` | 工厂精品 B2B · Factory Direct | 工厂直供、OEM/ODM、批发询盘、工业品 | 商务蓝 + 人文无衬线 + 能力型首页 | `#2563eb` / `#f2f6fb` |

`dorjea` 仍保留为历史兼容包，不用于平台新项目默认（见 `server/theme-packages.js`）。

## 2. 每个主题可定制什么

### 全局（`config/settings_schema.json`）
- 主色 `accent_color`、页面背景 `background_color`、卡片底色 `surface_color`、正文色 `text_color`、辅助色 `muted_color`、边框色 `border_color`、深色场 `night_color`
- 标题字体风格 `heading_font`（现代无衬线 / 杂志衬线 / 人文无衬线）
- 圆角 `corner_radius`（0–24px）
- 页面内容宽度 `content_width`（1100–1440px）

### 页头 / 页脚（`sections/header.liquid`、`footer.liquid`）
- 主导航菜单 / 页脚菜单、是否吸顶、公告栏开关、搜索入口、账号入口
- 页脚三条信任说明、订阅表单显隐、订阅标题/说明/按钮文字

### 集合页（`templates/collection.json` + `sections/collection-grid.liquid`）
- 面包屑、眉题、自定义集合标题（留空用集合名）、自定义描述、商品数量显示
- 筛选显示/隐藏、筛选标题/清除/应用按钮、排序显示/隐藏、排序文字
- 每行商品列数（2/3/4）、每页商品数（12–48）
- 商品卡：品牌、类型、摘要、快速加购、悬停第二图
- 空集合标题/说明/按钮；集合页还可增删 `editorial-story`、`faq-accordion`、`value-props` 等区块

### 商品页（`templates/product.json` + `sections/product-specs.liquid`）
- 面包屑、自定义眉题、品牌与 SKU 显示/标签、图库布局（标准/宽图）、缩略图开关
- 三项规格亮点显隐与每项标签（3C 主题默认开启；其他行业默认关闭，可在主题编辑器打开并配合 metafields）
- 商品描述显隐/标题、数量输入、变体标签、库存/售罄/加购按钮文字
- 购买说明区块（最多 6 个，可增删/改文字）、规格区开关/标题/内置规格表/设备兼容检查/吸底加购
- 商品模板另含可编辑 FAQ 区块（问答可增删）

### 内容页（`templates/page.json`、`page.about.json`、`page.faq.json`、`page.contact.json` + `sections/main-page.liquid`）
- 面包屑、标题显隐、眉题覆盖、内容宽度（窄/标准/宽）、区域底色（纸面/浅强调/深色）、上下留白、页尾按钮文字与链接
- 任何页面模板都可在主题编辑器中追加/排序 `editorial-story`、`value-props`、`faq-accordion`、`featured-collection`、`collection-showcase`、`compatibility-band` 等区块

### 博客/文章（`main-blog.liquid`、`main-article.liquid`）
- 博客：眉题、标题覆盖、每页文章数、列数、封面图/日期/摘要开关、阅读按钮文字、空状态文案
- 文章：面包屑、眉题、作者/日期/封面/标签开关

### 中文商家的主题编辑器体验
- 关键 section 的 schema label 均为中文 / English 双语（如 `集合页 / Collection grid`、`每行列数 / Columns`、`商品页 / Product specs`），中文运营人员可直接在 Shopify 主题编辑器操作，不必猜英文参数。
- 主题打包/重建脚本：`tools/build-industry-themes.js` 从基础主题生成 5 个行业主题；每次修改基础主题后运行 `node tools/build-industry-themes.js` 重新生成，确保所有行业主题共享修复与定制能力。

## 3. 平台内如何选择主题与 UI/UX 服务

- GLOBAL「建店交付」新建项目：
  - 「主题包」选择器 + 下方**主题卡片画廊**：显示每个主题的行业、适合品类、风格描述和配色色块，点击即可选中
  - 新增「UI/UX 增值服务」选择：`先看方案再定服务` / `标准主题包（自助配置）` / `品牌视觉定制（主题与视觉代调）` / `高级 UI/UX 陪跑（页面动线与转化优化）`；服务类型保存在交付项目里，便于后续交付与报价
- Shopify 嵌入 App「Guixin Connector」首页：
  - 「主题库 / Theme library」面板列出 6 大行业主题、适用行业与 UI/UX 增值服务说明；商户可直接看到可选主题，并提示在 Shopify Theme Editor 继续定制集合页/商品页/页面/全局样式
  - 「中国卖家出海清单 / China seller essentials」面板：收款结汇、物流与 9610 报关、多语言内容、税务与产品合规、隐私退货与客服、主题与页面体验六项实操提醒（仅作清单，不构成税务/法律意见）

## 4. 验证与部署

```bash
cd server
node test-theme-library.js
node test-3c-theme-skeleton.js
node test-shopify-embedded-billing.js
node --test --test-reporter=spec test-new-views-ui.js
npm test
```

- 每个主题单独执行 `npx shopify theme check --path shopify-<name>`，当前 6 个平台主题均 37 files / 0 offenses。
- 主题包与平台文件同步到生产 `/opt/guixin-global`；主题包安装仍走「建店交付 → 授权真实店铺 → 安装完整主题包」的 G1–G4 授权闸门，不在未授权时替换线上 MAIN 主题。

# DORJEA 后台人工 Import 主题包（2.0.5）操作手册

用途：当浏览器自动化或 Admin API 走不通时，由人在 Shopify 后台把本地 zip 传成**未发布草稿**。
本手册只覆盖"上传草稿"，**不包含发布**。发布需要单独授权和回滚演练。

- 编写时间：2026-12-08（同日随 2.0.5 更新）
- 目标店铺：`n6x12s-7p.myshopify.com`（线上域名 dorjea.com）
- 当前线上主题：`dorjea-os2-2-0-3`
- 回滚点（现存草稿）：`dorjea-editorial-1-5-1`、`dorjea-os2-2-0-0`
- 需要登录令牌吗：**上传不需要**，只要后台账号。**传完之后的机器回读需要**（见第 1 层）。

---

## 0. 前提

1. 用 **Chrome Profile 8（Dorjea）**，登录账号 `dorjea.design@gmail.com`。
   不要用 Kevin、默认配置文件或其他浏览器窗口。
2. 登录/passkey 由本人完成，不要把密码、验证码、令牌发给任何人（包括 Qoder）。
3. 上传不会改动线上页面——新主题只是草稿。但**菜单里混着"Publish"，点错就会立刻换掉线上主题**，所以务必按下面的红线操作。

---

## 1. 上传前：先确认本地文件没被改动

在 Git Bash 里执行（或直接看文件属性）：

```bash
certutil -hashfile "G:\上饶规芯科技\sites\global.guixinkeji.cn\shopify-dorjea\dorjea-os2-2.0.5.zip" SHA256
```

期望结果（必须逐字一致）：

```
fe553dabd0f452954e8f20b09a5267f0dd9068e05cff3ec8ba56ff521ec914ef
```

文件大小应为 **1,856,489 字节**（约 1.77 MB），内含 **115 个文件**。
路径集合指纹仍是 `98a203d1de2f84a9`（2.0.5 没有增删文件，只改了内容）。

对不上就停下，不要上传——那说明传的不是这次复核过的那份包。

---

## 2. 打开主题页

直达地址：

```
https://admin.shopify.com/store/n6x12s-7p/themes
```

（也可以用左侧菜单：More actions → Online Store → Themes。
注意地址栏里必须是 **`n6x12s-7p`**，别在别的店铺里操作。）

页面上应该看到两块：**Current theme**（当前线上，显示 `dorjea-os2-2-0-3`）和 **Draft theme(s)**（草稿）。
如果草稿被折叠成一行，点 **Show all** 展开。

---

## 3. 打开 Import 菜单

在 **Draft themes** 区块的工具条上找到 **Import**（它是一个带下拉箭头的小按钮）。

点开之后，菜单里必须出现这两项之一才算成功：

- **Upload zip file** ← 我们要点的
- Connect from GitHub ← 不要点

> 界面上这个按钮也可能显示为 `Import theme` 或一个 `▾` 箭头。判断标准不看按钮名，看菜单里有没有 **Upload zip file**。
> 如果点下去没有任何菜单出现，或菜单里没有 Upload zip file：**停下告诉我**，不要改点别的按钮试。

---

## 4. 选中文件并上传

1. 点 **Upload zip file** → 弹出 Windows 文件选择框。
2. 在"**文件名**"输入框里**整段粘贴**下面这行，然后点"打开"：

   ```
   G:\上饶规芯科技\sites\global.guixinkeji.cn\shopify-dorjea\dorjea-os2-2.0.5.zip
   ```

3. 若后台再弹一个确认框，确认文件名是 `dorjea-os2-2-0.4.zip`（1.77 MB），再点确认。
4. 等待上传完成（十几秒到一分钟）。期间**不要刷新页面、不要关标签**。

---

## 5. 验收：只看，不点

上传成功后，回到主题页（必要时按 F5 刷新一次），逐条核对：

| 检查项 | 期望 |
|---|---|
| Draft themes 里 | 出现 **`dorjea-os2-2-0-4`**（Shopify 按 zip 名自动命名，小数点变横线） |
| 它旁边 | **没有** CURRENT / Live 标记 |
| Current theme 区 | 仍然是 **`dorjea-os2-2-0-3`** |
| 草稿总数 | 由 9 个变成 **10 个** |
| 打开 dorjea.com | 页面**没有任何变化**（因为没发布） |

若名字不是 `dorjea-os2-2-0-4`（例如带空格、中文或随机名）：
点该草稿卡片的 `…` 菜单 → **Rename** → 改成 `dorjea-os2-2-0-4`。
`…` 菜单里只能点 **Rename** 和 **Preview**，见下一节红线。

想确认渲染没问题，可以在 `…` 菜单里点 **Preview**，它只开预览页，不影响线上。

---

## 6. 红线：这些绝对不能点

| 位置 | 危险项 | 后果 |
|---|---|---|
| 每个草稿卡片右侧 | **Publish** | 立刻成为线上主题 |
| 草稿卡片 `…` 菜单 | **Publish** / **Update live theme** / **Duplicate and publish** | 同上 |
| Current theme 卡片 | **… → Unpublish / Delete** | 线上下架或删掉当前主题 |
| 任意卡片 | **Delete** | 删除主题，不可撤销 |
| 顶部 | **Add theme**（会跳主题商店，可能产生费用） | 不需要 |

判断方法：只要按钮文字里出现 **Publish**，或确认框里出现 **live / publish / replace**，就停手。

---

## 7. 万一误发布了

不要慌，也不要继续点别的：

1. 立刻在 **Current theme** 或草稿列表里找到 **`dorjea-os2-2-0-3`**，点它的 **Publish**，把线上恢复成原样。
2. 打开 https://dorjea.com 确认恢复。
3. 把屏幕上的文字贴给我（哪一步、按钮叫什么、弹出什么确认框），我来记录状态和后续处置。

---

## 8. 上传完成后告诉我什么

只需要回一句"传好了"，并说明：

- 草稿显示的名字；
- 当前主题是否仍是 `dorjea-os2-2-0-3`。

我这边能补的验收（**需要 Admin API 令牌**，见另一份说明）：

- 用 `shopify theme list` / 后台代码编辑器核对草稿的**文件数是否正好 115**；
- 逐文件比对远端内容哈希与本地 manifest（指纹 `98a203d1de2f84a9`）；
- 用只读脚本跑 `npm run smoke:dorjea`。

没有令牌时，这两项只能靠后台肉眼看到的信息，我会如实标注为"未逐项核验"，不会说成已全部核验。

---

# 传成草稿之后：验证内容，再谈发布

四层，顺序不能颠倒。**每一层证明的是不同的事**，跑通前一层不代表后一层成立。

## 第 1 层 · 文件一致性（需要 Admin API 令牌）

把 Shopify 实际存下来的东西拉回本地，和 manifest 逐字节对比：

```bash
cd G:\上饶规芯科技\sites\global.guixinkeji.cn
node tools/dorjea-theme-upload.js --verify-only <草稿数字ID或主题名>
```

它只做两件事：`theme list` 找到那份草稿，`theme pull` 拉到系统临时目录，然后和
`shopify-dorjea/dorjea-os2.manifest.json` 逐文件比 sha256，比完删掉临时目录。
**不会推送、不会发布**（`--publish` / `--allow-live` / `--live` 这类旗标在代码里直接拒）。
令牌只从环境变量 `SHOPIFY_CLI_THEME_TOKEN` / `SHOPIFY_ACCESS_TOKEN` 读，不进命令行、不会被打印。

比对标准（这三条全过才算一致）：

| 项 | 期望 |
|---|---|
| 文件数 | 115 |
| 路径集合指纹 | `98a203d1de2f84a9` |
| 每个文件 sha256 | 等于 `shopify-dorjea/dorjea-os2.manifest.json` 里对应条目 |

退出码：`0` 一致且角色是未发布草稿；`8` 拉不到或对不上（逐条列差异）；
`9` 内容一致但**角色不是草稿**——这条专门防止把线上主题误当成草稿验收通过。

证明的是：**远端草稿 = 我们复核过的那份包**，没有少文件、没有编码被改写。

**这一层没有令牌做不了。** 没有令牌时，只能靠后台 Code 编辑器逐目录数文件，属"肉眼抽样"，不能写成 115/115 通过。

## 第 2 层 · 真实渲染（草稿预览，不碰线上）

预览地址形态（交付核心 `server/shopify-delivery-core.js:1457` 已在用，并有测试断言）：

```
https://dorjea.com/?preview_theme_id=<草稿数字ID>
```

在 Profile 8 里逐页过，重点验 **2.0.5 相对 2.0.3 的实际改动**：

- [ ] 首页所有 CTA 锚点**点了真跳**（2.0.3 上是坏的——这是这次上传的唯一目的）
- [ ] 导航、页脚、Morning/Stillness/Evening 三张卡、Provenance 区块渲染正常
- [ ] `/products`、`/collections/*`、购物车、文章页、14 个固定页都能打开，无 500、无 Liquid 报错文本
- [ ] 手机端视口（390px 宽）核心页不溢出、不出现 424px 窄条
- [ ] 页面文字全英文，无中文残留

**必须区分开的两件事**：

| 现象 | 判定 |
|---|---|
| 商品 0、集合只有「主页」 | **数据缺口，不是主题 bug**，别记成发布失败 |
| 顶部导航里没有指向商品的入口（线上实测只有 Home / Contact / About / FAQ / Craft / Journal / Wholesale） | **后台 Navigation 数据缺口**：`sections/header.liquid:2` 只渲染 `linklists[...]`，主题不写死菜单。建好集合后要在后台 Online Store → Navigation 的 `main-menu` 里加，改代码不管用 |
| 页脚 Morning/Stillness/Evening 变成一行 "Morning / Stillness / Evening · In preparation" + 一条 Browse all products | **这是 2.0.5 的预期行为**：集合还不存在时不再摆三条假入口。等商家数据建好集合后，三条会自动变回各自的真链接 |
| 锚点点了不跳、Liquid 报错、样式塌了 | 主题问题，退回 2.0.3 排查，不发布 |

## 第 3 层 · 机器门禁（本地，零网络）

```bash
cd G:\上饶规芯科技\sites\global.guixinkeji.cn
node tools/os2/validate-dorjea-os2.js         # OS2 专用，1819 项
node tools/os2/check-os2-templates.js         # OS2 专用，1259 项
GUIXIN_THEME_DIR=dorjea-theme-os2 node tools/validate-dorjea-theme.js   # 2129 项：死锚点检查 + 假导航门禁（类目名链接不许指向全部商品，<a> 标签和模板 JSON 的 label/url 配对都扫）
cd server && npm run test:dorjea-theme-upload # 72 项上传契约（含 --verify-only 回读）
```

**这条必须写清楚，否则会被假绿骗过去**：`tools/validate-dorjea-theme.js`、`server/test-dorjea-theme.js`、`server/test-theme-package.js`
的主题根目录默认是 `dorjea-theme`（1.5.x editorial 线，84 文件），**不是** `dorjea-theme-os2`（115 文件）。
不显式设 `GUIXIN_THEME_DIR=dorjea-theme-os2`，你测的是另一套主题。`npm test` 全绿也证明不了 OS2 合法。

证明的是：**包本身合法、模板/区块齐、锚点有声明**。
它证明不了浏览器里真的长这样——所以不能替代第 2 层。

## 第 4 层 · 发布闸门（这一步现在制度上是"禁止"）

现状是硬事实，不是我在拖：

- `docs/dorjea-phase3-mandate.json` 里 **`allowPublish: false`**，`taskTypes` 只有 `product`，2026-12-31 到期；
- `agents/lib/mandate.js:51`：`action === 'publish'` 且 mandate 不放行 → 直接拒绝；
- `tools/dorjea-theme-upload.js` 把 `--publish / -p / --allow-live / -a / --live / -l` 全部封死，`shopify theme publish` 也从不被它调用。

所以要发布，必须**你本人重新签一份 mandate**（`allowPublish: true` + 填那句人类确认语），并且**先做回滚演练**：

1. 确认 `dorjea-os2-2-0-3` 仍在草稿列表里（不要在发布前删任何旧主题）；
2. 演练一次「发布 → 立刻切回 2.0.3 → 打开 dorjea.com 确认恢复」，再决定要不要正式切；
3. 发布命令（授权后才执行）：
   ```bash
   shopify theme publish --store n6x12s-7p.myshopify.com --theme <2.0.5数字ID> --force --no-input
   ```
   或后台该草稿的 `…` → **Publish**（会弹确认框，**读完再点**）。

## 我的建议顺序

第 1 层要等令牌，所以并行做：

1. 人工 Import 成草稿（本手册前半部分）→ 立刻能做第 2、3 层；
2. 令牌到手 → 补第 1 层字节级核验；
3. **先建 ≥1 个真实商品 + 把 Morning/Stillness/Evening 建成真集合 + 改英文菜单，并在 `main-menu` 里加上指向商品/集合的入口**，再发布。
   否则发上去还是一间空店——2.0.5 只修锚点、门禁和页脚假导航，不会让店开始收钱（PayPal setup 仍未完成）。


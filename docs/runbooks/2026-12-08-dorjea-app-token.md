# DORJEA 自定义 App 授权 + 令牌落地（2026-12-08）

## 0. 这一步是为了解决什么

现在所有"DORJEA 后台的事"都卡在同一处：**没有一个属于 DORJEA 店铺的 Admin API 令牌**。

| 事实 | 证据（2026-12-08 本机实测） |
|---|---|
| 终端里有 `SHOPIFY_ACCESS_TOKEN`，38 位 | `node -e "console.log(!!process.env.SHOPIFY_ACCESS_TOKEN)"` → true |
| 但它属于**别人的店** | `SHOPIFY_STORE_DOMAIN = mfifactory.myshopify.com` |
| 所以 DORJEA 脚本一律拒绝运行 | `tools/lib/dorjea-shop.js` 钉死 `n6x12s-7p.myshopify.com`，指向别的店就"未发出任何请求"直接退出 |

这个拒绝是故意的：脚本曾经可以在错误的店里跑，那样建出来的商品/主题就不是交付给客户的那份。

**没有这个令牌我能做的事**：只能给你人工步骤（现在这样）。
**有了之后能自动做的事**：主题上传、商品/集合/页面/菜单/文章的批量写入、上传后逐字节回读、只读冒烟。
换句话说：你现在在后台点的每一件事，之后都能变成一条命令 + 一份证据。

---

## 1. 开始前（三条红线）

1. 浏览器只用 **Chrome Profile 8（Dorjea）**，账号 `dorjea.design@gmail.com`。
   不用 Kevin、不用默认配置文件、不用其他窗口。
2. **登录、passkey、验证码、密码全部由你本人完成。不要发给我，也不要贴进对话。**
3. 生成的 `shpat_...` 令牌**只显示一次**。它只能进环境变量或 `server/.env`（已在 `.gitignore` 里）。
   不进聊天、不进提交、不进截图、不进文档。

---

## 2. 打开"开发应用"页

直达地址：

```
https://admin.shopify.com/store/n6x12s-7p/settings/apps/development
```

地址栏必须是 **`n6x12s-7p`**。如果这个地址 404，就走菜单：
左下角 **Settings** → 左侧 **Apps and sales channels** → **Apps** → 页底 **Develop apps**
（Shopify 改版过，也可能写作 "App development"）。

首次进入如果弹一句"了解自定义应用"之类的介绍，关掉即可，不要点里面任何"发布/上架"字样。

---

## 3. 找到（或新建）这个 App

App ID 应该是 **454179192833**（之前建过但没装）。

- **列表里能看到它** → 点它的名字进去。
- **看不到** → 点右上 **Create an app**，名字填 `DORJEA Ops`（英文，别用中文），然后进入下一步。

进去后找 **Configurations and scopes**（也可能显示为 **API credentials** 旁边的 **Configure** / **Edit API scopes**）。

---

## 4. 勾选权限（照抄，别多勾）

在 **Admin API extensions → Account creation / API scopes** 里勾这些：

| 勾选项 | 出现在界面上可能是 | 为什么需要 |
|---|---|---|
| 主题（读+写） | `read_themes`, `write_themes` | 上传草稿、上传后逐字节回读 |
| 产品（读+写） | `read_products`, `write_products` | 建商品、建集合（自定义集合走产品域） |
| 内容（读+写） | `read_content`, `write_content` | 建文章、建固定页 |
| 导航（读+写） | `read_navigation`, `write_navigation` | 把菜单从中文改回英文、指向真集合 |
| 店铺（读） | `read_shop` | 确认令牌连的是哪家店、货币、域名 |

**不要勾**：`write_orders`、`read_customers`、`write_payment*`、`read_all_orders`、任何带 `fulfillment` 的。
现在用不到，勾了只是让一个令牌能碰钱和客户数据。将来要订单验收再单独加。

勾完点 **Save**。

---

## 5. 生成令牌

回到 App 页面的 **API credentials** 区块 → 点 **Create token**。

- 如果它问 "Administration" 还是 "Frontend"：选 **Administration**。
- 弹窗里的确认（可能要求邮箱验证码或 passkey）由你本人完成。
- 生成后出现一串以 `shpat_` 开头的值，旁边有复制按钮。**点复制，只复制这一次。**
  页面刷新后这串就再也看不到了——看不到是正常的，不要为了再看一遍去重建令牌，重建后旧的立刻失效。

---

## 6. 把令牌放到正确的位置

在 Git Bash 里，**临时**（只对当前窗口有效，关掉就没了，这是最安全的做法）：

```bash
unset SHOPIFY_STORE_DOMAIN SHOPIFY_SHOP_DOMAIN SHOPIFY_SHOP
export SHOPIFY_ACCESS_TOKEN='把刚才复制的 shpat_... 粘贴到这里'
```

两条都要跑。第一条是清掉指向 `mfifactory` 的旧店名——不清掉，脚本会继续拒绝运行（这是保护，不是 bug）。

> 不要用 `echo xxx > .env` 之类的方式把令牌写进任何文件，除非你确实需要长期用。
> 长期存放的唯一位置是 `server/.env`（已被 `.gitignore` 排除），而且写完不要 `cat` 它。

---

## 7. 验收（跑这三条，看输出，不要凭感觉）

```bash
cd G:\上饶规芯科技\sites\global.guixinkeji.cn

# ① 通道 + 店身份 + 线上可达（全程只发 GET，不写任何东西）
node tools/dorjea-smoke.js

# ② 主题包计划干跑（不发任何请求，只打印将要执行的命令）
node tools/dorjea-theme-upload.js

# ③ 机器门禁（零网络）
GUIXIN_THEME_DIR=dorjea-theme-os2 node tools/validate-dorjea-theme.js
```

**逐条怎么看**（下面的名字就是脚本打印出来的原词，逐行前缀是 `[PASS]` / `[GAP]` / `[FAIL]`）：

| 脚本里的检查名 | 通过时长什么样 | 不通过说明什么 |
|---|---|---|
| `店铺守卫` | `[PASS] 已钉住 n6x12s-7p.myshopify.com` | 环境变量指向别的店 → 回到第 6 步先 `unset` |
| `Admin 令牌` | `[PASS] 已从环境变量读取（值不打印）` | `[FAIL] AUTH_MISSING` = 第 6 步的 `export` 没生效（换窗口了？拼错了？） |
| `店铺身份` | `[PASS] name=... / currency=...` | `[FAIL] SHOP_UNREADABLE：HTTP 401` = 令牌无效；`[FAIL] SHOP_IDENTITY_MISMATCH：令牌属于 mfifactory...` = 令牌是别家店的，回去重做第 4–5 步 |
| `主题` / `商品` / `分类` / `固定页` / `博客` | `[PASS]` 或 `[GAP] 在售商品 0 个（店铺是空货架…）` | **`GAP` 不是失败**，那是数据缺口，等商家回资料表；只有 `FAIL` 才是通道/权限问题 |
| `公开站` | `[PASS] 4 个入口全部 200` | `[GAP] ... 入口 404` = 有页面还没建（现在 `/blog` 就是 404，因为 0 篇文章） |
| 结尾一行 | `结果：PASS x / GAP y / FAIL 0` | **`FAIL 0` 才算通道通过**；`GAP` 条数现在必然不为 0，别当成坏了 |

② 期望看到 `版本: 2.0.5`（打印为 `文件数: 115 / 指纹: 98a203d1de2f84a9 / 版本: 2.0.5`）、
`目标主题名: dorjea-os2-2-0-5 （新建未发布草稿）`，
并且明确写着"发布旗标: 已封禁"。这个命令**不会**上传任何东西，只是把计划念给你听。

③ 期望 `Checks: 2126 / Errors: 0 / PASS`。

---

## 8. 三条都过了之后

回来告诉我"过了"，我会接着做（**每批动作前仍然会单独问你**，不会一路做到发布）：

1. `node tools/dorjea-theme-upload.js --confirm` → 把 2.0.5 传成**未发布草稿**，然后
   `node tools/dorjea-theme-upload.js --verify-only dorjea-os2-2-0-5` → 逐字节回读，证明 Shopify 存下来的就是这份。
2. 建集合 `incense-morning` / `incense-stillness` / `incense-evening` / `incense-gifts` / `thangka-*`（按 `docs/dorjea-taxonomy-map.json` 的规则），
   菜单改英文并指向真集合。
3. 商品要等**商家把资料表填回来**（下载：https://global.guixinkeji.cn/downloads/DORJEA-catalog-template.xlsx ），
   填完先跑 `npm run verify:dorjea-catalog -- <资料包目录>`，判定通过才进 Shopify。**我不会自己编商品**。

**发布线上主题不在这里面。** 发布需要单独一次授权 + 回滚演练，见 `2026-12-08-dorjea-manual-theme-import.md` 第 4 层。

---

## 9. 顺带要你在后台点的另外四件（跟令牌无关，但都在收费前必须完成）

| 事项 | 位置 | 说明 |
|---|---|---|
| 顶部导航没有进店入口 | Online Store → Navigation → `main-menu`（线上实测只有 Home / Contact / About / FAQ / Craft / Journal / Wholesale） | 主题只渲染后台菜单（`sections/header.liquid:2`），改代码不管用。买家从首页**没有任何路径走到商品列表**，只能靠页脚那条 Browse all products |
| PayPal 收款设置未完成 | Settings → Payments → PayPal（当前显示 **Setup incomplete**，还有 2 步） | 不完成 = **今天一毛钱都收不到**。需要你本人过 KYC/银行/地址验证，我不能代填 |
| 组织实体名不对 | Settings → Details → Business information（现为「我的商店 - 实体」，且国家/地区涉及 Taiwan 一项） | 影响收据/发票与后台一致性，英文填写 |
| 店员账号 | Settings → Users and permissions → Add staff | 用**另一个邮箱**（不要和店主 `dorjea.design@gmail.com` 同一个），权限给到够用即可 |

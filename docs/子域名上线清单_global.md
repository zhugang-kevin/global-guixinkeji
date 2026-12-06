# `global.guixinkeji.cn` 子域名上线清单（国际贸易 / 外贸系统）

> 2026-12-01 定义更新：`global.guixinkeji.cn` 代表国际贸易/外贸系统；“出海帮”是旧产品名，不再作为本系统对外名称。

> 前提：主域名 `guixinkeji.cn` **已经完成 ICP 备案**，且备案主体与现在使用的主体一致。
> 结论先说：**子域名通常不需要单独的 ICP 备案号，但可能需要“新增网站/域名”或“新增接入”手续。** 这不是代码问题，必须让接入商书面确认。

---

## 一、先判断：你是否可以直接用

满足以下四条，才可以“直接搭建、直接对外”：

1. `guixinkeji.cn` 已在工信部可查，备案主体是公司/个体户；
2. `global.guixinkeji.cn` 解析到的服务器，仍在该备案的接入商/备案服务码下；
3. 子域名内容与主域名属于同一主体、同一网站体系，不换经营主体；
4. 接入商确认：该子域名不需要新增网站/域名，或已经帮你新增完成。

任何一条不满足，先别对外收费或公开推广。

### 最容易踩的坑

- **主域名备案 ≠ 新服务器自动合规。** 如果 `global` 指向另一台云服务器/另一个云账号，通常要做“新增接入”；不做可能被拦截。
- **主域名备案 ≠ 子域名内容随便放。** 如果接入商把它视为独立网站，可能要求在主备案下“新增网站/域名”；仍然不产生新备案号，但要走手续。
- **公安联网备案**是否覆盖子域名，按当地公安与接入商要求确认。
- **不要用子域名规避备案。** 主域名没备案，子域名不会自动获得备案。

### 给接入商的原话（直接复制去问）

> 我司主域名 `guixinkeji.cn` 已在贵司完成 ICP 备案，主体为【公司全称】。现在计划新增子域名 `global.guixinkeji.cn`，解析到同一主体、同一台服务器，用于同一个产品的登录与作业台。请问：是否需要新增网站/域名或新增接入？是否需要更新公安联网备案？请书面确认。

拿到“可以/需要什么手续”的书面答复再上线。

---

## 二、现在就能做的 8 步

### 1. DNS

在域名解析里加一条：

| 类型 | 主机记录 | 值 |
|---|---|---|
| A | `global` | 现有服务器公网 IP |

如果服务器有 IPv6，再加 AAAA；不要用 CNAME 指向主域名（容易和备案/证书绕晕）。

### 2. SSL 证书

证书必须包含 `global.guixinkeji.cn`：

- 单域名证书：只签 `global.guixinkeji.cn`；
- 泛域名证书：`*.guixinkeji.cn`；
- 只有 `guixinkeji.cn` 的证书不够，浏览器会报错。

### 3. Nginx 反向代理

在现有 Nginx 里加一个 server 块（示例，按实际证书路径改）：

```nginx
server {
    listen 80;
    server_name global.guixinkeji.cn;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name global.guixinkeji.cn;

    ssl_certificate     /etc/letsencrypt/live/global.guixinkeji.cn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/global.guixinkeji.cn/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}
```

### 4. 系统环境变量

```bash
export HOST=127.0.0.1
export PORT=3001
export OPC_PUBLIC_MODE=1
export OPC_TRUST_PROXY=1
export OPC_HOST_ALLOWLIST=global.guixinkeji.cn
export CORS_ORIGINS=https://global.guixinkeji.cn
export OPC_ADMIN_2FA_REQUIRED=1
export OPC_EMAIL_ENDPOINT=https://api.resend.com/emails
export OPC_EMAIL_KEY=...
export OPC_EMAIL_FROM='外贸系统 <no-reply@guixinkeji.cn>'
node server/platform-api.js
```

要点：

- `OPC_HOST_ALLOWLIST` 只写主机名，不带 `https://` 和端口；
- 由 Nginx 终止 TLS 时，系统只监听 `127.0.0.1`，不要直接对公网开 3001；
- 如果邮件网关没配置，公网自助注册会主动关闭，只能由负责人代建账号，这是有意为之。

### 5. 备案信息

登录平台管理 → 备案信息：

- 公司主体全称：与营业执照一致；
- 官网：`guixinkeji.cn`；
- ICP 备案号：填主域名的备案号（子域名共用，不单独申请）；
- 联系邮箱：`zhugang.kevin@outlook.com`（已设为默认）。

登录页和首页底部会显示主域名的 ICP 号，链接到 `https://beian.miit.gov.cn/`。

### 6. 自检

```bash
# 本机
curl -s http://127.0.0.1:3001/health

# 域名
curl -I https://global.guixinkeji.cn/
curl -s https://global.guixinkeji.cn/api/config/public

# 外网不能直接打 3001
curl -m 3 http://服务器IP:3001/health
```

页面检查：

- 左上角显示“外贸系统 / 规芯科技”；
- 页脚显示公司名、官网、ICP 号、联系邮箱、关于我们/隐私政策/用户协议；
- 登录/注册/找回密码可打开；
- 公网模式注册出现拼图验证；
- HTTPS 锁正常，HTTP 自动跳 HTTPS。

### 7. 保留迁移余地

- DNS TTL 先设 `300` 秒（迁移前 24 小时再确认一次）；
- 数据目录 `server/data/` 与备份目录提前打包；
- SSL 证书可单独签子域名，迁移时不用动主域名；
- 迁移后保留旧地址 301 至少 30 天，避免客户书签失效。

### 8. 上线后再做

- 备案接入商确认公安联网备案是否覆盖子域名；
- 监控 HTTPS 到期、备份、域名可用性；
- 如果要让 `guixinkeji.cn` 和 `global.guixinkeji.cn` 共享登录态，再规划 Cookie Domain 与单点登录；当前应用使用各自源下的 localStorage，不要默认跨子域共享。

---

## 三、后期迁移会怎样

| 迁移方式 | 备案动作 |
|---|---|
| `global` 换同一接入商下的另一台服务器 | 可能只需更新接入 IP/解析；按接入商要求 |
| `global` 换到另一家云厂商 | 通常要做“新增接入”，原备案不自动覆盖新接入商 |
| 换成新域名 | 新域名要单独 ICP 备案，不能沿用旧号 |
| 迁到香港/海外服务器 | 不需要 ICP，但属于另一套访问与合规口径；国内访问/合作可能受影响 |
| 只换服务器、不换主体/域名 | 备案主体不变；接入信息按接入商要求变更 |

**不要偷偷把备案号搬到新主体/新域名上。** 备案号跟主体、域名、接入商绑定，不是一张万能牌照。

---

## 四、SEO 上的小建议

- `global.guixinkeji.cn` 做登录后的作业台：合适，干净、好部署；
- 公开内容/SEO 落地页：优先 `guixinkeji.cn/chuhai/` 子目录，权重更集中；
- 如果公开内容也放在 `global` 子域，主域和子域要互相内链，并用 canonical/301 说明主版本，避免重复内容。

---

## 五、一句话

**可以先用 `global.guixinkeji.cn` 搭，通常不用单独备案号；但先让接入商书面确认“子域名是否已被主备案覆盖、是否需要新增网站/接入”。确认了再对外，没确认就只在内网/本机验收。**

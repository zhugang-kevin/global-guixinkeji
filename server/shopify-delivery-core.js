// ============================================================
// shopify-delivery-core.js — 独立站建店交付（服务商模式）
// ------------------------------------------------------------
// 定位：不是 SaaS 自助建店，而是规芯交付团队的工作台。
// 一个客户 = 一个交付项目；平台负责检查、生成、留证，人工负责
// 支付/域名/主题设计/上线确认。能做自动的自动做，不能做的明确标人工。
// 零依赖，数据落 server/data/shopify-deliveries.json，按 owner 隔离。
// ============================================================
"use strict";

const fs = require("fs");
const path = require("path");
const store = require("./store");
const themePackages = require('./theme-packages');

const DESIGN_SERVICES = {
  theme_only: "标准主题包（自助配置）",
  brand_visual: "品牌视觉定制（主题与视觉代调）",
  ux_plus: "高级 UI/UX 陪跑（页面动线与转化优化）",
  not_sure: "先看方案再定服务"
};
function normalizeDesignService(v, fallback) {
  const key = txt(v);
  if (!key) return fallback === undefined ? "not_sure" : fallback;
  return Object.prototype.hasOwnProperty.call(DESIGN_SERVICES, key) ? key : null;
}
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const shopifyCore = require("./shopify-core");
const shopifyVault = require("./shopify-vault");
const shopifyClient = require("./shopify-client");
const shopifySeoAudit = require("./shopify-seo-audit");
const piiCrypto = require("./pii-crypto");

const FILE = "shopify-deliveries.json";
const INTAKE_OWNER = "intake@guixinkeji.cn";
const REQUIRED_SCOPES = [
  "read_products", "write_products", "read_publications", "write_publications",
  "read_orders", "read_inventory", "write_inventory", "write_content"
];
const OPTIONAL_SCOPES = [
  "write_online_store_navigation", "read_themes", "write_themes", "write_orders", "write_fulfillments"
];
const PAGE_HANDLES = ["about", "faq", "shipping", "returns", "privacy", "terms", "contact", "compatibility"];
const PAGE_TITLES = {
  about: "About", faq: "FAQ", shipping: "Shipping",
  returns: "Returns", privacy: "Privacy", terms: "Terms", contact: "Contact", compatibility: "Compatibility"
};

const CHECKLIST = [
  {
    key: "intake", group: "准备", label: "客户需求与市场", mode: "manual",
    guide: "确认目标市场、品类、客单价、语言、支付主体、发货方式、退换货口径。缺一项就会在后面反复返工。"
  },
  {
    key: "credential", group: "接入", label: "店铺授权凭证", mode: "auto",
    guide: "在「我的店铺 → Shopify 一键连接」由商家在 Shopify 官方授权页确认权限；平台保存加密凭证并自动刷新，不要求商家手工复制 Token。"
  },
  {
    key: "scopes", group: "接入", label: "API 权限范围", mode: "auto",
    guide: "必需权限：商品读写、渠道读写、订单只读、库存读写、内容读写。导航/主题/订单写入为可选，缺了对应功能会明确报错。"
  },
  {
    key: "domain", group: "店铺配置", label: "域名与 HTTPS", mode: "auto",
    guide: "商家在 Shopify 后台绑定自有域名并完成 DNS。系统只读取主域名和 SSL 状态，不代注册域名。"
  },
  {
    key: "payments", group: "店铺配置", label: "支付与 KYC", mode: "manual",
    guide: "由商家主体在 Shopify Payments 或第三方支付完成开户与 KYC。规芯不代做，也不承诺审核通过。"
  },
  {
    key: "shipping_tax", group: "店铺配置", label: "运费与税费", mode: "manual",
    guide: "在 Shopify 后台设置发货区域、运费模板、税率。系统只同步商品是否可税和库存，不替商家定税。"
  },
  {
    key: "theme", group: "店铺配置", label: "主题与模板", mode: "partial",
    guide: "系统可复制线上主题为未发布副本，并写入完整主题包（layout/templates/sections/snippets/assets/config/locales）；预览、手机验收、品牌视觉确认和发布必须人工完成，未验收不得发布。"
  },
  {
    key: "pages", group: "内容", label: "政策与说明页", mode: "auto",
    guide: "About / FAQ / Shipping / Returns / Privacy / Terms 可由系统生成英文初稿并写入 Shopify（默认草稿），商家确认后发布。"
  },
  {
    key: "navigation", group: "内容", label: "导航菜单", mode: "partial",
    guide: "系统可读取菜单结构并写入含子菜单的主导航（Shop / About 分组）；写入需要 write_online_store_navigation 权限，主题 Header 读取 main-menu 后自动显示下拉子菜单。"
  },
  {
    key: "products", group: "商品", label: "商品导入与上架", mode: "auto",
    guide: "通过现有 Shopify 刊登链路导入商品、变体、库存、图片与渠道发布；上架前必须完成文案门禁与双签。"
  },
  {
    key: "webhooks", group: "运营", label: "订单/商品 Webhook", mode: "auto",
    guide: "注册 products/create|update|delete、orders/create|updated|paid|cancelled|edited、orders/fulfilled|partially_fulfilled、refunds/create。"
  },
  {
    key: "orders", group: "运营", label: "订单同步与首单", mode: "auto",
    guide: "系统读取订单数量与同步状态；首单、退款、履约需要真实测试单或客户真实订单，不能用演示数据替代。"
  },
  {
    key: "launch", group: "上线", label: "上线门禁", mode: "manual",
    guide: "手机宽度、结构化数据、sitemap、密码关闭、Search Console、真实订单/退款、数据归属交接，逐项留证后才算交付。"
  }
];

const CONTACT_PII_FIELDS = ["clientName", "supportEmail", "contactEmail", "contactName", "notes"];
function sealContact(rec) {
  if (!rec || typeof rec !== "object") return rec;
  if (rec.contactPiiEnc && !CONTACT_PII_FIELDS.some(f => rec[f])) return rec;
  const pii = {};
  let has = false;
  for (const f of CONTACT_PII_FIELDS) {
    if (rec[f] !== undefined && rec[f] !== null && rec[f] !== "") { pii[f] = rec[f]; has = true; }
  }
  if (!has) return rec;
  const out = Object.assign({}, rec);
  for (const f of CONTACT_PII_FIELDS) delete out[f];
  out.contactPiiEnc = piiCrypto.encryptJson(pii);
  return out;
}
function unsealContact(rec) {
  if (!rec || typeof rec !== "object" || !rec.contactPiiEnc) return rec;
  const out = Object.assign({}, rec);
  try {
    const pii = piiCrypto.decryptJson(out.contactPiiEnc);
    for (const f of CONTACT_PII_FIELDS) if (pii && pii[f] !== undefined) out[f] = pii[f];
    delete out.contactPiiEnc;
  } catch (e) {
    delete out.contactPiiEnc;
    out.contactPiiError = true;
  }
  return out;
}
function loadAll() { return store.load(FILE, []).map(unsealContact); }
function saveAll(arr) { store.save(FILE, arr.map(sealContact)); }
function now() { return new Date().toISOString(); }
function txt(v) { return v === undefined || v === null ? "" : String(v).trim(); }
function escapeHtml(v) {
  return txt(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function verifiedStoreBase(rec) {
  const domain = rec && rec.shop && rec.shop.primaryDomain;
  const host = String(domain && domain.host || "").toLowerCase().replace(/\.$/, "");
  if (!domain || domain.sslEnabled !== true || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) return "";
  if (/\.myshopify\.com$/.test(host)) return "";
  return "https://" + host;
}
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function packageFingerprint(files) {
  const manifest = files.map(file => ({ filename: file.filename, sha256: sha256(file.bytes) })).sort((a, b) => a.filename.localeCompare(b.filename));
  return sha256(JSON.stringify(manifest));
}
function newId() { return "DLV-" + Date.now().toString(36) + "-" + crypto.randomBytes(2).toString("hex"); }
function own(rec, owner) { return !!rec && (!owner || rec.owner === owner); }
const AUTHORIZATION_CONFIRMATION = "I_APPROVE_REAL_STORE_VALIDATION";
const AUTHORIZATION_GATES = ["G1", "G2", "G3", "G4"];
function authorizationView(rec, at) {
  const auth = rec && rec.realStoreAuthorization;
  if (!auth || !auth.active) return { status: auth && auth.status || "unconfigured", allowed: false, expiresAt: auth && auth.expiresAt || null, reportHash: auth && auth.reportHash || null };
  const current = at || Date.now();
  const expired = !auth.expiresAt || !Number.isFinite(Date.parse(auth.expiresAt)) || Date.parse(auth.expiresAt) <= current;
  const status = expired ? "expired" : "active";
  return { status, allowed: status === "active", expiresAt: auth.expiresAt, reportHash: auth.reportHash };
}
function realStoreAllowed(rec, at) { return authorizationView(rec, at).allowed; }
function stageBlocked(rec) {
  const auth = authorizationView(rec);
  return { ok: false, code: "PREPAYMENT_STAGE_BLOCKED", msg: "付款前 G1–G4 验收未授权，禁止读取或写入真实 Shopify 店铺", realStoreAuthorization: auth };
}
function revokeAuthorization(rec, reason) {
  if (!rec.realStoreAuthorization) return;
  rec.realStoreAuthorization.active = false;
  rec.realStoreAuthorization.status = "revoked";
  rec.realStoreAuthorization.revokedAt = now();
  rec.realStoreAuthorization.revokeReason = txt(reason).slice(0, 200) || "项目资料已变更";
}
function publicRec(rec) {
  if (!rec) return null;
  return Object.assign({}, rec, { checklist: checklistView(rec), realStoreAuthorization: authorizationView(rec) });
}

function authorizeRealStoreUnlocked(id, owner, role, input, accessOwner) {
  if (role !== "superadmin") return { ok: false, code: "SUPERADMIN_REQUIRED", msg: "只有平台负责人可以授权真实店铺验收" };
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && (role === "superadmin" || own(r, accessOwner || owner)));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  const b = input || {};
  if (!/^[a-f0-9]{64}$/.test(txt(b.reportHash))) return { ok: false, code: "REPORT_HASH_REQUIRED", msg: "验收报告 SHA-256 缺失或格式不正确" };
  if (b.confirmation !== AUTHORIZATION_CONFIRMATION) return { ok: false, code: "EXPLICIT_CONFIRMATION_REQUIRED", msg: "缺少真实店铺验收的明确确认" };
  const gates = b.gates || {};
  const invalid = AUTHORIZATION_GATES.filter(g => !gates[g] || gates[g].passed !== true || !/^[a-f0-9]{64}$/.test(txt(gates[g].sha256)) || !Number.isFinite(Date.parse(gates[g].checkedAt)));
  if (invalid.length) return { ok: false, code: "PREPAYMENT_EVIDENCE_INCOMPLETE", msg: "G1–G4 必须有通过状态、检查时间和证据 SHA-256", gates: invalid };
  const hours = b.expiresInHours == null ? 24 : Number(b.expiresInHours);
  if (!Number.isFinite(hours) || hours < 1 || hours > 168) return { ok: false, code: "AUTHORIZATION_EXPIRY_INVALID", msg: "授权有效期必须为 1–168 小时" };
  const at = now();
  rec.realStoreAuthorization = {
    active: true, status: "active", authorizedBy: owner, authorizedAt: at,
    expiresAt: new Date(Date.now() + hours * 3600 * 1000).toISOString(),
    reportHash: txt(b.reportHash), confirmation: b.confirmation, gates
  };
  rec.updatedAt = at;
  rec.history = (rec.history || []).concat([{ at, action: "authorize-real-store", detail: "平台负责人授权真实店铺验收，报告 " + txt(b.reportHash) }]).slice(-100);
  saveAll(arr);
  return { ok: true, project: publicRec(rec) };
}

function revokeRealStoreUnlocked(id, owner, role, reason, accessOwner) {
  if (role !== "owner" && role !== "superadmin") return { ok: false, code: "FORBIDDEN", msg: "只有项目负责人或平台负责人可以撤销授权" };
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && (role === "superadmin" || own(r, accessOwner || owner)));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  revokeAuthorization(rec, reason);
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "revoke-real-store", detail: "撤销真实店铺验收授权" }]).slice(-100);
  saveAll(arr);
  return { ok: true, project: publicRec(rec) };
}

const ADMIN_PATHS = {
  intake: "交付团队内部：客户需求表 → 市场/品类/语言/支付主体/发货方式/退货口径",
  credential: "Shopify 后台 → 设置 → 应用和销售渠道 → 开发应用 → 创建应用 → 配置 Admin API 权限 → 安装 → 复制 Admin API 访问令牌",
  scopes: "通过 Guixin Connector 官方授权页确认：商品读写、渠道读写、订单只读、库存读写、内容读写、文件读写、主题读写与在线商店导航；少授权时系统会明确列出缺失权限。",
  domain: "Shopify 后台 → 设置 → 域名 → 连接现有域名 → 按提示改 DNS",
  payments: "Shopify 后台 → 设置 → 收款 → 开通 Shopify Payments 或第三方支付（KYC 由商家主体完成）",
  shipping_tax: "Shopify 后台 → 设置 → 发货和配送（区域/运费模板）；设置 → 税费和关税",
  theme: "Shopify 后台 → 在线商店 → 模板；系统可复制未发布副本并写入完整主题包，预览/手机验收/品牌确认后再发布",
  pages: "系统生成草稿后 → Shopify 后台 → 在线商店 → 页面 → 审核并发布",
  navigation: "Shopify 后台 → 在线商店 → 导航 → 主菜单（写入需要 write_online_store_navigation）",
  products: "规芯工作台 → 我的商品 → 上传 Shopify；上架前完成文案门禁与双签",
  webhooks: "系统自动注册；Shopify 后台 → 设置 → 通知 可核对",
  orders: "Shopify 后台 → 订单；用测试单或客户真实订单做首单/退款验收",
  launch: "在线商店 → 偏好设置（密码保护）；sitemap.xml；Google Search Console；手机实机"
};

function checklistView(rec) {
  const checks = rec.checks || {};
  return CHECKLIST.map(function (def) {
    const c = checks[def.key] || { status: "manual", detail: "尚未检查", at: null };
    return Object.assign({}, def, c, { key: def.key, label: def.label, group: def.group, mode: def.mode, guide: def.guide, admin: ADMIN_PATHS[def.key] || "" });
  });
}

function overall(checks) {
  const values = Object.keys(checks || {}).map(k => checks[k]);
  if (!values.length) return "draft";
  if (values.some(c => c.status === "fail")) return "blocked";
  if (values.some(c => c.status === "warn" || c.status === "manual" || c.status === "skip")) return "in_progress";
  return "ready";
}

function list(owner) {
  return loadAll().filter(r => own(r, owner)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(publicRec);
}

function listFor(owner, includeIntake) {
  return loadAll().filter(r => own(r, owner) || (includeIntake && r.owner === INTAKE_OWNER))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(publicRec);
}

function claimUnlocked(id, owner) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id);
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在" };
  if (rec.owner !== INTAKE_OWNER) return { ok: false, code: "NOT_INTAKE", msg: "这个项目已经被认领，或不属于公开需求池" };
  if (!owner) return { ok: false, code: "OWNER_REQUIRED", msg: "缺少认领账号" };
  rec.owner = owner;
  rec.status = "draft";
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "claim", detail: "从公开需求池认领" }]).slice(-100);
  saveAll(arr);
  return { ok: true, project: publicRec(rec) };
}

function intake(input) {
  const b = input || {};
  if (txt(b.website)) return { ok: false, code: "SPAM", msg: "提交失败" };
  const name = txt(b.name || b.clientName);
  const email = txt(b.email || b.supportEmail);
  const market = txt(b.market);
  const category = txt(b.category);
  if (!name) return { ok: false, code: "NAME_REQUIRED", msg: "请填称呼或公司名" };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, code: "EMAIL_REQUIRED", msg: "请填有效邮箱，方便我们回复" };
  if (!market) return { ok: false, code: "MARKET_REQUIRED", msg: "请填目标市场" };
  if (!category) return { ok: false, code: "CATEGORY_REQUIRED", msg: "请填品类" };
  if (b.consent !== true) return { ok: false, code: "CONSENT_REQUIRED", msg: "请勾选同意我们联系你" };
  const recent = loadAll().find(r => r && r.source === "public-intake" && r.contactEmail === email && r.status !== "archived" &&
    Number.isFinite(Date.parse(r.createdAt)) && Date.now() - Date.parse(r.createdAt) < 10 * 60 * 1000);
  if (recent) return { ok: true, id: recent.id, duplicate: true, message: "需求已提交，我们会在 1 个工作日内联系你" };
  const created = create(INTAKE_OWNER, {
    clientName: name, market, category, shopDomain: b.shopDomain,
    supportEmail: email, returnDays: b.returnDays, notes: b.needs || b.notes,
    source: "public-intake", contactName: name, contactEmail: email,
    consentAt: now(), consentSource: "public-intake"
  });
  if (!created.ok) return created;
  return { ok: true, id: created.project.id, message: "需求已提交，我们会在 1 个工作日内联系你" };
}

function get(id, owner) {
  const rec = loadAll().find(r => r.id === id);
  return own(rec, owner) ? rec : null;
}

function createUnlocked(owner, input) {
  const b = input || {};
  const clientName = txt(b.clientName);
  if (!clientName) return { ok: false, code: "CLIENT_REQUIRED", msg: "请填客户名称" };
  if (clientName.length > 80) return { ok: false, code: "CLIENT_TOO_LONG", msg: "客户名称最多 80 个字" };
  let shopDomain = "";
  try { shopDomain = b.shopDomain ? shopifyCore.normalizeShopDomain(b.shopDomain) : ""; }
  catch (e) { return { ok: false, code: e.code, msg: e.message }; }
  let themePackage = "";
  if (b.themePackage !== undefined && b.themePackage !== null && String(b.themePackage).trim() !== "") {
    const tp = themePackages.get(String(b.themePackage).trim());
    if (!tp) return { ok: false, code: "THEME_PACKAGE_UNKNOWN", msg: "未知的主题包" };
    themePackage = tp.id;
  } else {
    themePackage = themePackages.defaultId();
  }
  const designService = normalizeDesignService(b.designService, "not_sure");
  if (designService === null) return { ok: false, code: "DESIGN_SERVICE_INVALID", msg: "请选择有效的 UI/UX 设计服务类型" };
  const ownerKey = owner || "unknown";
  const arr = loadAll();
  const dup = arr.find(r => r.owner === ownerKey && r.clientName === clientName && r.status !== "archived");
  if (dup) return { ok: false, code: "DUPLICATE_CLIENT", msg: "这个客户已有进行中的交付项目：" + dup.id, id: dup.id };
  const rec = {
    id: newId(),
    owner: ownerKey,
    clientName,
    market: txt(b.market),
    category: txt(b.category),
    language: txt(b.language) || "en",
    shopDomain,
    supportEmail: txt(b.supportEmail),
    source: txt(b.source) || "manual",
    contactName: txt(b.contactName),
    contactEmail: txt(b.contactEmail),
    consentAt: txt(b.consentAt) || null,
    consentSource: txt(b.consentSource) || null,
    returnDays: Number(b.returnDays) > 0 ? Math.min(365, Math.floor(Number(b.returnDays))) : 0,
    notes: txt(b.notes).slice(0, 2000),
    themePackage,
    designService,
    status: "draft",
    checks: {},
    pages: { appliedAt: null, ids: {}, published: false },
    lastCheckAt: null,
    createdAt: now(),
    updatedAt: now(),
    history: [{ at: now(), action: "create", detail: "创建交付项目" }]
  };
  arr.push(rec);
  saveAll(arr);
  return { ok: true, project: publicRec(rec) };
}

function updateUnlocked(id, owner, patch) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  const b = patch || {};
  if (b.clientName !== undefined) {
    const name = txt(b.clientName);
    if (!name) return { ok: false, code: "CLIENT_REQUIRED", msg: "客户名称不能为空" };
    rec.clientName = name;
  }
  for (const k of ["market", "category", "language", "supportEmail", "notes"]) {
    if (b[k] !== undefined) rec[k] = txt(b[k]);
  }
  if (b.themePackage !== undefined) {
    const tp = themePackages.get(String(b.themePackage || "").trim());
    if (!tp) return { ok: false, code: "THEME_PACKAGE_UNKNOWN", msg: "未知的主题包" };
    if (tp.id !== rec.themePackage) {
      rec.themePackage = tp.id;
      rec.theme = Object.assign({}, rec.theme || {}, { appliedAt: null, themeId: null, verified: false });
      revokeAuthorization(rec, "主题包已变更，需要重新完成验收");
    }
  }
  if (b.designService !== undefined) {
    const ds = normalizeDesignService(b.designService, "");
    if (ds === null) return { ok: false, code: "DESIGN_SERVICE_INVALID", msg: "请选择有效的 UI/UX 设计服务类型" };
    if (rec.designService !== ds) {
      rec.designService = ds;
      rec.designServiceUpdatedAt = now();
    }
  }
  if (b.shopDomain !== undefined) {
    let nextDomain = "";
    try { nextDomain = b.shopDomain ? shopifyCore.normalizeShopDomain(b.shopDomain) : ""; }
    catch (e) { return { ok: false, code: e.code, msg: e.message }; }
    if (nextDomain !== rec.shopDomain) revokeAuthorization(rec, "Shopify 店铺域名已变更，原授权失效");
    rec.shopDomain = nextDomain;
  }
  if (["clientName", "market", "category", "language", "supportEmail", "notes", "returnDays"].some(k => b[k] !== undefined)) {
    revokeAuthorization(rec, "交付项目资料已变更，需要重新完成验收");
  }
  if (b.returnDays !== undefined) {
    const n = Number(b.returnDays);
    rec.returnDays = n > 0 ? Math.min(365, Math.floor(n)) : 0;
  }
  rec.status = overall(rec.checks);
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "update", detail: "更新项目资料" }]).slice(-100);
  saveAll(arr);
  return { ok: true, project: publicRec(rec) };
}

// ---------------- Shopify 读取 ----------------
async function gql(client, query, variables) {
  try {
    const r = await client.request("/graphql.json", {
      method: "POST",
      body: JSON.stringify({ query, variables: variables || {} })
    });
    const json = r.json || {};
    if (json.errors && json.errors.length) {
      return { ok: false, code: "GRAPHQL_ERROR", msg: json.errors.map(e => e.message).join("；") };
    }
    return { ok: true, data: json.data || {} };
  } catch (e) {
    return { ok: false, code: e.code || "SHOPIFY_HTTP_ERROR", msg: String(e.message || e) };
  }
}

async function resolveClient(owner, shopDomain, opts) {
  const o = opts || {};
  const resolver = o.resolveCredential || shopifyVault.resolve;
  let credential;
  try { credential = await resolver(owner, shopDomain); }
  catch (e) { return { ok: false, code: e.code || "SHOPIFY_NOT_READY", msg: String(e.message || e) }; }
  const client = o.client || shopifyClient.createClient({
    shopDomain, accessToken: credential.accessToken, onRefresh: credential.onRefresh, timeoutMs: 15000
  });
  return { ok: true, credential, client };
}

function scopeSet(scopes) {
  const set = new Set((scopes || []).map(x => String(x && x.handle || x)));
  return set;
}

function pageSet(nodes) {
  const map = {};
  for (const p of nodes || []) map[String(p.handle || "").toLowerCase()] = p;
  return map;
}

function webhookMiss(topics) {
  const set = new Set((topics || []).map(x => String(x)));
  const need = [
    "PRODUCTS_CREATE", "PRODUCTS_UPDATE", "PRODUCTS_DELETE", "ORDERS_CREATE", "ORDERS_UPDATED",
    "ORDERS_PAID", "ORDERS_CANCELLED", "ORDERS_EDITED", "ORDERS_FULFILLED", "ORDERS_PARTIALLY_FULFILLED", "REFUNDS_CREATE",
    "APP_UNINSTALLED", "APP_SUBSCRIPTIONS_UPDATE"
  ];
  return need.filter(t => !set.has(t));
}

async function listConnection(client, options) {
  const items = [];
  const seen = new Set();
  const idField = options.idField || "id";
  let after = null;
  for (let page = 0; page < 20; page++) {
    const out = await gql(client, `query ${options.operation}($after: String) {
      ${options.root}(first: ${options.pageSize}, after: $after) {
        ${options.selection}
        pageInfo { hasNextPage endCursor }
      }
    }`, { after });
    if (!out.ok) return out;
    const connection = out.data[options.root];
    if (!connection || !Array.isArray(connection.nodes) || !connection.pageInfo || typeof connection.pageInfo.hasNextPage !== "boolean") {
      return { ok: false, code: options.invalidCode, msg: "Shopify 返回的" + options.label + "连接格式无效" };
    }
    for (const item of connection.nodes) {
      const identity = item && String(item[idField] || "");
      if (!identity || seen.has(identity)) {
        return { ok: false, code: options.invalidCode, msg: "Shopify " + options.label + "包含缺失或重复 ID" };
      }
      seen.add(identity);
      items.push(item);
    }
    const info = connection.pageInfo;
    if (!info.hasNextPage) return { ok: true, items };
    if (!info.endCursor || info.endCursor === after) {
      return { ok: false, code: options.invalidCode, msg: "Shopify " + options.label + "分页游标无效" };
    }
    after = info.endCursor;
  }
  return { ok: false, code: options.timeoutCode, msg: "Shopify " + options.label + "分页超过限制" };
}

function listThemes(client) {
  return listConnection(client, {
    root: "themes", operation: "DeliveryThemes", pageSize: 20,
    selection: "nodes { id name role processing processingFailed }",
    label: "主题列表", invalidCode: "THEME_LIST_INVALID", timeoutCode: "THEME_LIST_TIMEOUT"
  }).then(out => out.ok ? { ok: true, themes: out.items } : out);
}

function listPages(client, operation) {
  return listConnection(client, {
    root: "pages", operation: operation || "DeliveryPages", pageSize: 30,
    selection: "nodes { id handle title isPublished }",
    label: "页面列表", invalidCode: "PAGE_LIST_INVALID", timeoutCode: "PAGE_LIST_TIMEOUT"
  });
}

function listMenus(client) {
  return listConnection(client, {
    root: "menus", operation: "DeliveryMenus", pageSize: 10,
    selection: "nodes { id handle title }",
    label: "菜单列表", invalidCode: "MENU_LIST_INVALID", timeoutCode: "MENU_LIST_TIMEOUT"
  });
}

function listWebhooks(client) {
  return listConnection(client, {
    root: "webhookSubscriptions", operation: "DeliveryWebhooks", pageSize: 30,
    selection: "nodes { id topic }",
    label: "Webhook 列表", invalidCode: "WEBHOOK_LIST_INVALID", timeoutCode: "WEBHOOK_LIST_TIMEOUT"
  });
}

async function runCheck(rec, opts) {
  const o = opts || {};
  const checks = {};
  const at = now();
  const set = (key, status, detail, evidence, code) => {
    checks[key] = { status, detail: String(detail || ""), evidence: evidence || null, code: code || null, at };
  };

  if (!rec.shopDomain) {
    set("credential", "fail", "还没有填 Shopify 店铺域名", null, "SHOP_DOMAIN_REQUIRED");
    set("scopes", "skip", "未连接店铺，无法检查权限");
    set("domain", "manual", "填了店铺域名后再检查", null);
    set("products", "skip", "未连接店铺");
    set("pages", "skip", "未连接店铺");
    set("navigation", "skip", "未连接店铺");
    set("theme", "skip", "未连接店铺");
    set("webhooks", "skip", "未连接店铺");
    set("orders", "skip", "未连接店铺");
    ["intake", "payments", "shipping_tax", "launch"].forEach(k => set(k, "manual", "人工确认项，系统不做假自动"));
    return checks;
  }

  const resolved = await resolveClient(rec.owner, rec.shopDomain, o);
  if (!resolved.ok) {
    set("credential", "fail", resolved.msg, { code: resolved.code }, resolved.code);
    set("scopes", "skip", "凭证未通过，无法检查权限");
    set("domain", "skip", "凭证未通过");
    set("products", "skip", "凭证未通过");
    set("pages", "skip", "凭证未通过");
    set("navigation", "skip", "凭证未通过");
    set("theme", "skip", "凭证未通过");
    set("webhooks", "skip", "凭证未通过");
    set("orders", "skip", "凭证未通过");
    ["intake", "payments", "shipping_tax", "launch"].forEach(k => set(k, "manual", "人工确认项，系统不做假自动"));
    return checks;
  }

  set("credential", "pass", "店铺凭证已通过 Shopify Admin API 验证", { shopDomain: rec.shopDomain });

  const base = await gql(resolved.client, `query DeliveryBase {
    shop { name myshopifyDomain currencyCode primaryDomain { host url sslEnabled } }
    currentAppInstallation { accessScopes { handle } }
  }`);
  if (!base.ok) {
    set("scopes", "fail", "读取权限范围失败：" + base.msg, { code: base.code }, base.code);
    return checks;
  }
  const shop = base.data.shop || {};
  rec.shop = {
    name: shop.name || "",
    myshopifyDomain: shop.myshopifyDomain || rec.shopDomain,
    currencyCode: shop.currencyCode || "",
    primaryDomain: shop.primaryDomain || null,
    verifiedAt: at
  };
  const scopes = scopeSet((base.data.currentAppInstallation || {}).accessScopes);
  const missing = REQUIRED_SCOPES.filter(s => !scopes.has(s));
  const optionalMissing = OPTIONAL_SCOPES.filter(s => !scopes.has(s));
  if (missing.length) set("scopes", "fail", "缺少必需权限：" + missing.join("、"), { missing, optionalMissing }, "SHOPIFY_SCOPES_MISSING");
  else set("scopes", "pass", "必需权限齐全" + (optionalMissing.length ? "；可选权限未开：" + optionalMissing.join("、") : "；可选权限也齐全"), { scopes: Array.from(scopes), missing, optionalMissing });

  const domain = shop.primaryDomain || {};
  const host = String(domain.host || "").toLowerCase();
  if (!host) set("domain", "warn", "没有读取到主域名", { primaryDomain: domain });
  else if (/\.myshopify\.com$/.test(host)) set("domain", "warn", "当前只有 Shopify 默认域名，尚未绑定自有域名", { host });
  else if (domain.sslEnabled === false) set("domain", "fail", "自有域名已绑定但 HTTPS 未启用", { host });
  else set("domain", "pass", "自有域名已绑定：" + host, { host, url: domain.url });

  const pageQuery = await listPages(resolved.client);
  if (!pageQuery.ok) {
    set("pages", "warn", "读取页面失败，可能是权限不足：" + pageQuery.msg, { code: pageQuery.code }, pageQuery.code);
  } else {
    const pages = pageSet(pageQuery.items);
    const missingPages = PAGE_HANDLES.filter(h => !pages[h]);
    if (missingPages.length) set("pages", "warn", "缺少页面：" + missingPages.join("、"), { missing: missingPages, found: Object.keys(pages) }, "PAGES_MISSING");
    else {
      const drafts = PAGE_HANDLES.filter(h => !pages[h].isPublished);
      if (drafts.length) set("pages", "warn", "页面已存在但未发布：" + drafts.join("、"), { drafts }, "PAGES_DRAFT");
      else set("pages", "pass", PAGE_HANDLES.length + " 个基础页面都已存在并发布", { pages: PAGE_HANDLES });
    }
  }

  const productsQuery = await gql(resolved.client, `query DeliveryProducts { productsCount { count } }`);
  if (!productsQuery.ok) set("products", "warn", "读取商品数量失败：" + productsQuery.msg, { code: productsQuery.code }, productsQuery.code);
  else {
    const count = Number(((productsQuery.data.productsCount || {}).count) || 0);
    if (count > 0) set("products", "pass", "店铺已有 " + count + " 个商品", { count });
    else set("products", "warn", "店铺还没有商品；导入后会进入发布链路", { count }, "PRODUCTS_EMPTY");
  }

  const menusQuery = await listMenus(resolved.client);
  if (!menusQuery.ok) {
    set("navigation", "warn", "读取菜单失败（常见原因：缺少 write_online_store_navigation）：" + menusQuery.msg, { code: menusQuery.code }, menusQuery.code);
  } else {
    const menus = menusQuery.items;
    const main = menus.find(m => String(m.handle) === "main-menu") || menus[0];
    if (main) set("navigation", "pass", "已读取到菜单：" + (main.title || main.handle), { id: main.id, handle: main.handle });
    else set("navigation", "warn", "店铺还没有菜单", { count: 0 }, "MENU_EMPTY");
  }

  const themesQuery = await listThemes(resolved.client);
  if (!themesQuery.ok) {
    set("theme", "warn", "读取主题失败：" + themesQuery.msg, { code: themesQuery.code }, themesQuery.code);
  } else {
    const themes = themesQuery.themes;
    const delivered = rec.theme;
    const live = themes.find(t => String(t.role) === "MAIN");
    if (!delivered || delivered.verified !== true || !delivered.packageFingerprint) {
      set("theme", "warn", "完整主题包尚未安装并完成逐文件回读；线上已有主题不能替代交付验收", {
        count: themes.length,
        live: live ? { id: live.id, name: live.name } : null
      }, "THEME_PACKAGE_NOT_INSTALLED");
    } else {
      const target = themes.find(t => String(t.id) === String(delivered.themeId));
      if (!target) {
        set("theme", "fail", "已验收的交付主题副本已不存在", { themeId: delivered.themeId }, "THEME_DELIVERY_NOT_FOUND");
      } else if (String(target.role) === "MAIN") {
        set("theme", "fail", "交付主题被发布为 MAIN，前置验收副本边界已失效", { theme: target }, "THEME_DELIVERY_PUBLISHED");
      } else if (target.processingFailed === true) {
        set("theme", "fail", "Shopify 报告交付主题处理失败", { theme: target }, "THEME_PROCESSING_FAILED");
      } else if (target.processing === true) {
        set("theme", "warn", "Shopify 仍在处理交付主题，暂不能通过", { theme: target }, "THEME_PROCESSING");
      } else if (String(target.name) !== String(delivered.packageName)) {
        set("theme", "fail", "交付主题名称与安装记录不一致", { expected: delivered.packageName, actual: target.name }, "THEME_IDENTITY_MISMATCH");
      } else {
        set("theme", "pass", "指定未发布主题副本已完成逐文件回读：" + target.name, {
          themeId: target.id,
          themeName: target.name,
          role: target.role,
          packageFingerprint: delivered.packageFingerprint,
          fileCount: delivered.fileCount,
          verifiedAt: delivered.verifiedAt
        });
      }
    }
  }

  const ordersQuery = await gql(resolved.client, `query DeliveryOrders { ordersCount { count } }`);
  if (!ordersQuery.ok) set("orders", "warn", "读取订单数量失败：" + ordersQuery.msg, { code: ordersQuery.code }, ordersQuery.code);
  else {
    const count = Number(((ordersQuery.data.ordersCount || {}).count) || 0);
    if (count > 0) set("orders", "pass", "店铺已有 " + count + " 个订单，可继续做首单同步验收", { count });
    else set("orders", "warn", "还没有订单；首单/退款验收尚未完成", { count }, "ORDERS_EMPTY");
  }

  const hooksQuery = await listWebhooks(resolved.client);
  if (!hooksQuery.ok) {
    set("webhooks", "warn", "读取 Webhook 失败：" + hooksQuery.msg, { code: hooksQuery.code }, hooksQuery.code);
  } else {
    const topics = hooksQuery.items.map(x => String(x.topic));
    const missingHooks = webhookMiss(topics);
    if (missingHooks.length) set("webhooks", "fail", "缺少关键 Webhook：" + missingHooks.join("、"), { topics, missing: missingHooks }, "WEBHOOKS_MISSING");
    else set("webhooks", "pass", "关键 Webhook 已注册（共 " + topics.length + " 个）", { topics });
  }

  ["intake", "payments", "shipping_tax", "launch"].forEach(k => {
    const detail = k === "intake" ? "核对市场、品类、语言、支付主体、发货方式" :
      k === "payments" ? "商家主体完成支付开户与 KYC（规芯不代做）" :
      k === "shipping_tax" ? "在 Shopify 后台配置发货区域、运费、税率" :
      "手机宽度、结构化数据、sitemap、密码关闭、Search Console、真实订单/退款、数据交接";
    set(k, "manual", detail);
  });
  return checks;
}

async function check(id, owner, opts) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!realStoreAllowed(rec)) return stageBlocked(rec);
  const checks = await runCheck(rec, opts);
  rec.checks = checks;
  rec.lastCheckAt = now();
  rec.status = overall(checks);
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "check", detail: "自动检查：" + rec.status }]).slice(-100);
  saveAll(arr);
  return { ok: true, project: publicRec(rec) };
}

function markManualUnlocked(id, owner, key, done, note) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  const def = CHECKLIST.find(x => x.key === key);
  if (!def) return { ok: false, code: "BAD_ITEM", msg: "未知的交付项：" + key };
  if (def.mode !== "manual") return { ok: false, code: "NOT_MANUAL", msg: "这一项由系统自动检查，不能人工标记" };
  if (!done) revokeAuthorization(rec, "人工验收项已撤销，需要重新授权");
  rec.checks = rec.checks || {};
  rec.checks[key] = {
    status: done ? "pass" : "manual",
    detail: txt(note) || (done ? "人工确认完成" : def.guide),
    evidence: { confirmedBy: owner, confirmedAt: now() },
    code: null,
    at: now()
  };
  rec.status = overall(rec.checks);
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "manual", detail: def.label + (done ? "：人工确认完成" : "：撤销确认") }]).slice(-100);
  saveAll(arr);
  return { ok: true, project: publicRec(rec) };
}

// ---------------- 页面生成 ----------------
function pageCopy(rec) {
  const brand = escapeHtml(rec.clientName || "Our store");
  const email = escapeHtml(rec.supportEmail || "our support email");
  const marketLine = rec.market ? "We currently ship to " + escapeHtml(rec.market) + "." : "Available shipping destinations and costs are shown at checkout.";
  const returnLine = rec.returnDays > 0
    ? "You may request a return within " + rec.returnDays + " days of delivery, provided the item is unused and in its original condition and packaging."
    : "Contact us before returning any item so we can confirm whether it is eligible and give you the return address.";
  return {
    about: "<p>" + brand + " focuses on products we can describe honestly and support after the sale.</p>" +
      "<p>Product pages list the available specifications, price and availability. Where a page states a certification, it refers to the named standard rather than a marketing label.</p>" +
      "<p>For questions about a product or an order, use the <a href=\"/pages/contact\">contact page</a> or email " + email + ".</p>",
    faq: "<h2>Orders</h2>" +
      "<h3>How do I track my order?</h3><p>When a tracking number is available, it is sent with the shipping confirmation.</p>" +
      "<h3>Do you ship to my country?</h3><p>" + marketLine + "</p>" +
      "<h3>How do I contact you?</h3><p>Email " + email + " with your order number.</p>" +
      "<h2>Returns</h2>" +
      "<h3>What is your return policy?</h3><p>See the <a href=\"/pages/returns\">Returns</a> page for the current process and conditions.</p>",
    shipping: "<h2>Where we ship</h2><p>" + marketLine + " If your country is not available at checkout, contact us at " + email + ".</p>" +
      "<h2>Cost and delivery</h2><p>The shipping cost and any estimated delivery window are shown at checkout before you pay. Delivery times depend on the destination and carrier; we do not guarantee a fixed delivery date.</p>" +
      "<h2>Processing</h2><p>Orders are prepared after payment is confirmed. If an item is out of stock, we will contact you before shipping.</p>" +
      "<h2>Tracking and delivery issues</h2><p>If a parcel is lost or arrives damaged, contact us with your order number so we can open a carrier investigation.</p>",
    returns: "<h2>Before you return</h2><p>Contact us at " + email + " with your order number before sending anything back. We will confirm whether the item is eligible and give you the return address.</p>" +
      "<h2>Return conditions</h2><p>" + returnLine + "</p>" +
      "<h2>Damaged or incorrect items</h2><p>Contact us within 7 days of delivery with your order number and photos. If the item arrived damaged or we sent the wrong item, we will arrange a replacement or refund and cover the return shipping.</p>" +
      "<h2>Refunds</h2><p>Approved refunds are sent to the original payment method. Processing time depends on your bank or payment provider.</p>",
    privacy: "<p><em>Last updated: " + new Date().toISOString().slice(0, 10) + "</em></p>" +
      "<h2>Who we are</h2><p>" + brand + " operates this store. For privacy questions, contact " + email + ".</p>" +
      "<h2>Information we collect</h2><p>When you place an order or contact us, we collect the details you provide: name, email address, phone number, shipping address, order contents and messages. Payment details are processed by our payment providers; we do not store full card numbers.</p>" +
      "<h2>How we use information</h2><p>We use this information to process and deliver orders, provide support, prevent fraud, meet tax and accounting obligations, and understand how the store is used.</p>" +
      "<h2>Sharing</h2><p>We share information with service providers that help us run the store, including Shopify, payment providers, shipping carriers and email services. We do not sell personal information.</p>" +
      "<h2>Your choices</h2><p>You may ask to access, correct or delete your personal information by contacting us, subject to applicable law.</p>",
    terms: "<h2>Orders</h2><p>By placing an order you agree to these terms. An order is accepted when we confirm it; we may refuse or cancel an order for stock, pricing errors, suspected fraud or legal reasons.</p>" +
      "<h2>Prices and payment</h2><p>Prices and the currency are shown at checkout. Taxes, shipping and any duties are shown before you pay where applicable.</p>" +
      "<h2>Shipping and returns</h2><p>Shipping is described on the <a href=\"/pages/shipping\">Shipping</a> page. Returns are described on the <a href=\"/pages/returns\">Returns</a> page. Nothing in these terms limits rights you have under mandatory consumer law.</p>" +
      "<h2>Contact</h2><p>Questions about these terms: " + email + ".</p>",
    contact: "<h2>Contact us</h2><p>For product questions, order support or returns, email <a href=\"mailto:" + email + "\">" + email + "</a>. Include your order number when writing about an existing order.</p>" +
      "<h2>Response times</h2><p>We reply during business days. Response times can vary during holidays or peak periods; we do not guarantee an instant reply.</p>" +
      "<h2>Returns</h2><p>Before sending anything back, contact us so we can confirm eligibility and provide the return address.</p>",
    compatibility: "<h2>Check compatibility before you buy</h2><p>Compatibility information on this site is shown only when the product listing includes verified specifications such as connector type, power profile, protocol or supported device models.</p>" +
      "<h2>What we do not claim</h2><p>We do not guarantee compatibility with devices or standards that are not stated on the product page. If a listing does not state a specification you need, email " + email + " before ordering.</p>" +
      "<h2>How to verify</h2><p>Compare the specifications on the product page with your device manual or the connector label. Specifications can vary by model and region.</p>"
  };
}

function pageStructuredData(rec, base, handle, copyText) {
  if (!base) return null;
  const brand = rec.clientName || rec.shopDomain || "Store";
  const title = PAGE_TITLES[handle] || handle;
  const canonical = base + "/pages/" + handle;
  const pageType = handle === "about" ? "AboutPage" : (handle === "contact" ? "ContactPage" : "WebPage");
  const graph = [
    { "@type": pageType, "@id": canonical + "#webpage", url: canonical, name: title + " | " + brand,
      description: brand + " - " + title + " information.", isPartOf: { "@type": "WebSite", url: base + "/" }, inLanguage: rec.language || "en" },
    { "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: base + "/" },
      { "@type": "ListItem", position: 2, name: title, item: canonical }
    ] }
  ];
  if (handle === "faq") {
    const faq = faqFromHtml(copyText);
    if (faq.length) graph.push({
      "@type": "FAQPage", "@id": canonical + "#faq",
      mainEntity: faq.map(x => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } }))
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

function pageInput(rec, handle, copy, published, schema) {
  const title = PAGE_TITLES[handle];
  const brand = rec.clientName || "Store";
  const metafields = [
    { namespace: "global", key: "title_tag", type: "single_line_text_field", value: (title + " | " + brand).slice(0, 70) },
    { namespace: "global", key: "description_tag", type: "single_line_text_field", value: (brand + " - " + title + " information.").slice(0, 320) }
  ];
  if (schema) {
    metafields.push({ namespace: "guixin_seo", key: "structured_data", type: "single_line_text_field", value: JSON.stringify(schema) });
  }
  return {
    title,
    handle,
    body: copy,
    isPublished: !!published,
    metafields
  };
}

async function applyPages(id, owner, opts) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!realStoreAllowed(rec)) return stageBlocked(rec);
  if (opts && opts.publish === true) return { ok: false, code: "PREPAYMENT_PUBLISH_BLOCKED", msg: "付款前验收阶段禁止发布页面；确认后只能写入草稿" };
  if (!rec.shopDomain) return { ok: false, code: "SHOP_DOMAIN_REQUIRED", msg: "先填 Shopify 店铺域名" };
  const o = opts || {};
  const resolved = await resolveClient(rec.owner, rec.shopDomain, o);
  if (!resolved.ok) return { ok: false, code: resolved.code, msg: resolved.msg };

  const base = await gql(resolved.client, `query DeliveryScopes { currentAppInstallation { accessScopes { handle } } }`);
  if (!base.ok) return { ok: false, code: base.code, msg: base.msg };
  const scopes = scopeSet((base.data.currentAppInstallation || {}).accessScopes);
  if (!scopes.has("write_content")) {
    return { ok: false, code: "SHOPIFY_SCOPES_MISSING", msg: "缺少 write_content 权限，不能创建/更新页面。请在「我的店铺」重新完成 Shopify 一键连接并确认内容权限后再试。", missing: ["write_content"] };
  }

  const existing = await listPages(resolved.client, "DeliveryPageLookup");
  if (!existing.ok) return { ok: false, code: existing.code, msg: existing.msg };
  const found = pageSet(existing.items);
  const copy = pageCopy(rec);
  const schemaBase = verifiedStoreBase(rec);
  const results = [];
  for (const handle of PAGE_HANDLES) {
    const schema = pageStructuredData(rec, schemaBase, handle, copy[handle]);
    const input = pageInput(rec, handle, copy[handle], o.publish === true, schema);
    const hit = found[handle];
    let r;
    if (hit) {
      r = await gql(resolved.client, `mutation DeliveryPageUpdate($id: ID!, $page: PageUpdateInput!) {
        pageUpdate(id: $id, page: $page) { page { id handle title isPublished metafields(first: 20) { nodes { namespace key value } } } userErrors { field message } }
      }`, { id: hit.id, page: input });
    } else {
      r = await gql(resolved.client, `mutation DeliveryPageCreate($page: PageCreateInput!) {
        pageCreate(page: $page) { page { id handle title isPublished metafields(first: 20) { nodes { namespace key value } } } userErrors { field message } }
      }`, { page: input });
    }
    if (!r.ok) { results.push({ handle, ok: false, code: r.code, msg: r.msg }); continue; }
    const payload = r.data.pageCreate || r.data.pageUpdate || {};
    const errs = payload.userErrors || [];
    if (errs.length || !payload.page || !payload.page.id) { results.push({ handle, ok: false, code: errs.length ? "USER_ERROR" : "PAGE_WRITE_INVALID", msg: errs.length ? errs.map(e => e.message).join("；") : "Shopify 未返回有效的页面写入结果" }); continue; }
    const remoteMf = (payload.page.metafields && payload.page.metafields.nodes) || [];
    if (input.metafields.some(m => !remoteMf.some(x => x.namespace === m.namespace && x.key === m.key && String(x.value) === String(m.value)))) {
      results.push({ handle, ok: false, code: "PAGE_METAFIELD_INVALID", msg: "Shopify 未回读页面 SEO 或结构化数据字段" });
      continue;
    }
    results.push({ handle, ok: true, page: payload.page, structuredData: !!schema });
  }
  const okAll = results.every(x => x.ok);
  rec.pages = {
    appliedAt: now(),
    ids: results.filter(x => x.ok).reduce((acc, x) => { acc[x.handle] = x.page && x.page.id; return acc; }, {}),
    published: o.publish === true,
    structuredDataFiles: results.filter(x => x.ok && x.structuredData).length,
    results
  };
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "pages", detail: "生成页面：" + results.filter(x => x.ok).length + "/" + results.length + "（含结构化数据 " + results.filter(x => x.ok && x.structuredData).length + " 页）" }]).slice(-100);
  saveAll(arr);
  return { ok: okAll, code: okAll ? null : "PAGE_PARTIAL", msg: okAll ? "6 个页面已写入 Shopify，SEO 与结构化数据字段已回读" : "部分页面写入失败，逐条查看 results", pages: rec.pages, project: publicRec(rec) };
}

function stripHtml(v) {
  return String(v || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}

function faqFromHtml(html) {
  const out = [];
  const re = /<h3[^>]*>([\s\S]*?)<\/h3>\s*<p[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(String(html || "")))) {
    const q = stripHtml(m[1]);
    const a = stripHtml(m[2]);
    if (q && a) out.push({ q, a });
  }
  return out;
}

function buildSeoPack(id, owner) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!rec.shopDomain) return { ok: false, code: "SHOP_DOMAIN_REQUIRED", msg: "先填 Shopify 店铺域名，才能生成 canonical 和 sitemap" };

  const base = verifiedStoreBase(rec);
  if (!base) return { ok: false, code: "PRIMARY_DOMAIN_UNVERIFIED", msg: "尚未回读到启用 HTTPS 的自有主域名，不能生成 canonical 和 sitemap" };
  const brand = rec.clientName || rec.shopDomain;
  const email = rec.supportEmail || "";
  const copy = pageCopy(rec);
  const definitions = [
    { path: "/", title: "Home", description: brand + " storefront.", body: "", type: "WebPage" },
    { path: "/pages/about", title: "About", description: "About " + brand + ".", body: copy.about, type: "AboutPage" },
    { path: "/pages/faq", title: "FAQ", description: "Frequently asked questions about orders, shipping and returns.", body: copy.faq, type: "FAQPage" },
    { path: "/pages/shipping", title: "Shipping", description: "Shipping destinations, costs and delivery information.", body: copy.shipping, type: "WebPage" },
    { path: "/pages/returns", title: "Returns", description: "Return conditions, refunds and damaged-item process.", body: copy.returns, type: "WebPage" },
    { path: "/pages/privacy", title: "Privacy", description: "How personal information is collected, used and shared.", body: copy.privacy, type: "WebPage" },
    { path: "/pages/terms", title: "Terms", description: "Order, price, shipping and returns terms.", body: copy.terms, type: "WebPage" },
    { path: "/pages/contact", title: "Contact", description: "Contact " + brand + ".", body: "", type: "ContactPage" }
  ];
  const pages = definitions.map((p) => {
    const canonical = base + p.path;
    return Object.assign({}, p, {
      canonical,
      metaTitle: p.title + " | " + brand,
      metaDescription: p.description,
      schema: {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            name: brand,
            url: base + "/",
            email: email || undefined
          },
          {
            "@type": "WebSite",
            name: brand,
            url: base + "/",
            inLanguage: "en",
            potentialAction: {
              "@type": "SearchAction",
              target: base + "/search?q={search_term_string}",
              "query-input": "required name=search_term_string"
            }
          },
          {
            "@type": p.type === "AboutPage" ? "AboutPage" : (p.type === "ContactPage" ? "ContactPage" : "WebPage"),
            "@id": canonical + "#webpage",
            url: canonical,
            name: p.metaTitle,
            description: p.description,
            isPartOf: { "@type": "WebSite", url: base + "/" },
            inLanguage: "en"
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: "Home", item: base + "/" },
              { "@type": "ListItem", position: 2, name: p.title, item: canonical }
            ]
          }
        ]
      }
    });
  });
  const faqPage = pages.find(p => p.path === "/pages/faq");
  if (faqPage) {
    const faq = faqFromHtml(copy.faq);
    if (faq.length) {
      faqPage.schema["@graph"].push({
        "@type": "FAQPage",
        "@id": faqPage.canonical + "#faq",
        mainEntity: faq.map(x => ({
          "@type": "Question",
          name: x.q,
          acceptedAnswer: { "@type": "Answer", text: x.a }
        }))
      });
    }
  }

  const lastmod = new Date().toISOString().slice(0, 10);
  const sitemap = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    pages.map(p => '<url><loc>' + p.canonical.replace(/&/g, "&amp;") + '</loc><lastmod>' + lastmod + '</lastmod><changefreq>monthly</changefreq><priority>' + (p.path === "/" ? "1.0" : "0.7") + '</priority></url>').join("") + '</urlset>';
  const robots = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin",
    "Disallow: /cart",
    "Disallow: /checkout",
    "Disallow: /account",
    "",
    "User-agent: GPTBot",
    "Allow: /",
    "User-agent: ClaudeBot",
    "Allow: /",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "Sitemap: " + base + "/sitemap.xml",
    "LLMs: " + base + "/llms.txt",
    "AI: " + base + "/ai.json"
  ].join("\n") + "\n";
  const llms = [
    "# " + brand,
    "",
    "> " + brand + " storefront. This file describes the public pages and the limits of what the store claims.",
    "",
    "## Pages",
    ...pages.map(p => "- [" + p.title + "](" + p.canonical + "): " + p.description),
    "",
    "## Truth boundaries",
    "- Product specifications, certifications and prices are those shown on the product page at the time of purchase.",
    "- Shipping costs, taxes and delivery windows are shown at checkout and are not guaranteed beyond what is stated.",
    "- Returns are subject to the published return conditions.",
    "",
    "## Contact",
    email ? "- Email: " + email : "- Contact page: " + base + "/pages/contact"
  ].join("\n") + "\n";
  const ai = {
    site: base,
    brand,
    language: "en",
    generatedAt: now(),
    pages: pages.map(p => ({ url: p.canonical, title: p.metaTitle, description: p.metaDescription })),
    schema: ["Organization", "WebSite", "WebPage", "AboutPage", "ContactPage", "FAQPage", "BreadcrumbList"],
    boundaries: [
      "Prices, stock and specifications are those shown at the time of purchase.",
      "Shipping and taxes are shown at checkout.",
      "No fixed ranking, traffic, sales or marketplace approval is promised."
    ],
    contact: email || (base + "/pages/contact")
  };

  const pack = {
    generatedAt: now(),
    domain: base,
    brand,
    pageCount: pages.length,
    pages,
    robots,
    sitemap,
    llms,
    ai,
    head: pages.map(p => ({
      path: p.path,
      canonical: p.canonical,
      title: p.metaTitle,
      description: p.metaDescription
    }))
  };
  rec.seoPack = { generatedAt: pack.generatedAt, domain: pack.domain, pageCount: pack.pageCount, hasFaq: !!(faqPage && faqPage.schema["@graph"].some(x => x["@type"] === "FAQPage")), deployment: "pack_only" };
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "seo-pack", detail: "生成 SEO/AI 资料包：" + pack.pageCount + " 页" }]).slice(-100);
  saveAll(arr);
  return { ok: true, pack, project: publicRec(rec) };
}

async function applyNavigation(id, owner, opts) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!realStoreAllowed(rec)) return stageBlocked(rec);
  if (!rec.shopDomain) return { ok: false, code: "SHOP_DOMAIN_REQUIRED", msg: "先填 Shopify 店铺域名" };
  const o = opts || {};
  const resolved = await resolveClient(rec.owner, rec.shopDomain, o);
  if (!resolved.ok) return { ok: false, code: resolved.code, msg: resolved.msg };

  const scopeOut = await gql(resolved.client, `query DeliveryNavScopes { currentAppInstallation { accessScopes { handle } } }`);
  if (!scopeOut.ok) return { ok: false, code: scopeOut.code, msg: scopeOut.msg };
  const scopes = scopeSet((scopeOut.data.currentAppInstallation || {}).accessScopes);
  if (!scopes.has("write_online_store_navigation")) {
    return {
      ok: false, code: "SHOPIFY_SCOPES_MISSING",
      msg: "缺少 write_online_store_navigation 权限，不能写入菜单。请在「我的店铺」重新完成 Shopify 一键连接并确认在线商店导航权限后再试。",
      missing: ["write_online_store_navigation"]
    };
  }

  const shopOut = await gql(resolved.client, `query DeliveryNavShop { shop { primaryDomain { host } } }`);
  if (!shopOut.ok) return { ok: false, code: shopOut.code, msg: shopOut.msg };
  const pageOut = await listPages(resolved.client);
  if (!pageOut.ok) return { ok: false, code: pageOut.code, msg: pageOut.msg };
  const menuOut = await listMenus(resolved.client);
  if (!menuOut.ok) return { ok: false, code: menuOut.code, msg: menuOut.msg };
  const host = String(((shopOut.data.shop || {}).primaryDomain || {}).host || "").replace(/\/+$/, "");
  const root = host ? "https://" + host : "";
  const pages = new Set(pageOut.items.map(p => String(p.handle)));
  const shopChildren = [
    { title: "All products", type: "HTTP", url: root + "/collections/all" },
    { title: "Collections", type: "HTTP", url: root + "/collections" }
  ];
  const aboutChildren = [
    { title: "About us", type: "HTTP", url: root + "/pages/about" },
    { title: "FAQ", type: "HTTP", url: root + "/pages/faq" }
  ];
  if (pages.has("contact")) aboutChildren.push({ title: "Contact", type: "HTTP", url: root + "/pages/contact" });
  const items = [
    { title: "Home", type: "HTTP", url: root + "/" },
    { title: "Shop", type: "HTTP", url: root + "/collections/all", items: shopChildren },
    { title: "About", type: "HTTP", url: root + "/pages/about", items: aboutChildren },
    { title: "FAQ", type: "HTTP", url: root + "/pages/faq" }
  ];
  if (pages.has("contact")) items.push({ title: "Contact", type: "HTTP", url: root + "/pages/contact" });

  if (o.replace !== true) {
    return { ok: true, preview: true, msg: "这是菜单预览；确认后传 replace=true 才会改动线上菜单", items };
  }

  const menus = menuOut.items;
  const main = menus.find(m => String(m.handle) === "main-menu") || menus[0];
  let out;
  if (main) {
    out = await gql(resolved.client, `mutation DeliveryMenuUpdate($id: ID!, $title: String!, $items: [MenuItemUpdateInput!]!) {
      menuUpdate(id: $id, title: $title, items: $items) { menu { id handle title } userErrors { field message } }
    }`, { id: main.id, title: main.title || "Main menu", items });
  } else {
    out = await gql(resolved.client, `mutation DeliveryMenuCreate($title: String!, $handle: String!, $items: [MenuItemCreateInput!]!) {
      menuCreate(title: $title, handle: $handle, items: $items) { menu { id handle title } userErrors { field message } }
    }`, { title: "Main menu", handle: "main-menu", items });
  }
  if (!out.ok) return { ok: false, code: out.code, msg: out.msg };
  const payload = out.data.menuUpdate || out.data.menuCreate || {};
  const errs = payload.userErrors || [];
  if (errs.length) return { ok: false, code: "USER_ERROR", msg: errs.map(e => e.message).join("；") };
  if (!payload.menu || !payload.menu.id) return { ok: false, code: "MENU_WRITE_INVALID", msg: "Shopify 未返回有效的菜单写入结果" };
  rec.navigation = { appliedAt: now(), menu: payload.menu, items, submenuCount: items.reduce((n, x) => n + (Array.isArray(x.items) ? x.items.length : 0), 0) };
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "navigation", detail: "更新菜单：" + items.length + " 项（含子菜单 " + items.reduce((n, x) => n + (Array.isArray(x.items) ? x.items.length : 0), 0) + " 项）" }]).slice(-100);
  saveAll(arr);
  return { ok: true, msg: "导航菜单已更新", menu: payload.menu, items, project: publicRec(rec) };
}

function dueProjects(hours, limit) {
  const maxAge = Math.max(1, Number(hours) || 24) * 3600 * 1000;
  const nowMs = Date.now();
  return loadAll().filter(r => {
    if (!r.shopDomain || !realStoreAllowed(r)) return false;
    if (r.status === "archived") return false;
    const last = r.lastCheckAt ? Date.parse(r.lastCheckAt) : 0;
    return !last || (nowMs - last) >= maxAge;
  }).slice(0, Math.max(1, Number(limit) || 50));
}

async function checkDue(hours, opts) {
  const list = dueProjects(hours, opts && opts.limit);
  const results = [];
  for (const rec of list) {
    try {
      const out = await check(rec.id, rec.owner, opts);
      results.push({ id: rec.id, owner: rec.owner, ok: !!out.ok, status: out.project && out.project.status, code: out.code || null });
    } catch (e) {
      results.push({ id: rec.id, owner: rec.owner, ok: false, code: e.code || "CHECK_FAILED", msg: String(e.message || e) });
    }
  }
  return { total: results.length, results };
}

function themeSectionLiquid(rec) {
  const heading = (rec.clientName || "Our store") + " · Questions";
  const intro = rec.supportEmail ? "Questions? Email " + escapeHtml(rec.supportEmail) + "." : "";
  return `<section class="guixin-aieo" style="max-width:1100px;margin:40px auto;padding:0 20px">
  <h2>{{ section.settings.heading | escape }}</h2>
  {% if section.settings.intro != blank %}<div style="margin:8px 0 18px">{{ section.settings.intro }}</div>{% endif %}
  {% for block in section.blocks %}
    <details style="border-top:1px solid #e5e5e5;padding:12px 0">
      <summary style="cursor:pointer;font-weight:600">{{ block.settings.q | escape }}</summary>
      <div style="margin-top:8px">{{ block.settings.a }}</div>
    </details>
  {% endfor %}
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": [
      {% for block in section.blocks %}{% if block.settings.q != blank and block.settings.a != blank %}
      {"@type":"Question","name":{{ block.settings.q | json }},"acceptedAnswer":{"@type":"Answer","text":{{ block.settings.a | strip_html | strip_newlines | json }}}}{% unless forloop.last %},{% endunless %}
      {% endif %}{% endfor %}
    ]
  }
  </script>
</section>
{% schema %}
{
  "name": "Guixin AIEO answers",
  "settings": [
    { "type": "text", "id": "heading", "label": "Heading", "default": ${JSON.stringify(heading)} },
    { "type": "richtext", "id": "intro", "label": "Intro", "default": ${JSON.stringify("<p>" + intro + "</p>")} }
  ],
  "blocks": [
    { "type": "qa", "name": "Question", "settings": [
      { "type": "text", "id": "q", "label": "Question" },
      { "type": "richtext", "id": "a", "label": "Answer" }
    ]}
  ],
  "presets": [ { "name": "Guixin AIEO answers", "blocks": [ { "type": "qa" } ] } ]
}
{% endschema %}`;
}

function themeSleep(opts) {
  const o = opts || {};
  if (typeof o.sleep === "function") return o.sleep(Math.max(0, Number(o.pollIntervalMs) || 0));
  return new Promise(resolve => setTimeout(resolve, Math.max(1, Number(o.pollIntervalMs) || 1000)));
}

async function waitForThemeJob(client, job, opts) {
  if (!job || !job.id) return { ok: false, code: "THEME_JOB_MISSING", msg: "Shopify 未返回主题写入任务 ID" };
  const maxPolls = Math.max(1, Number(opts && opts.maxJobPolls) || 120);
  for (let attempt = 0; attempt < maxPolls; attempt++) {
    const out = await gql(client, `query DeliveryJob($id: ID!) { job(id: $id) { id done } }`, { id: job.id });
    if (!out.ok) return out;
    if (!out.data.job) return { ok: false, code: "THEME_JOB_NOT_FOUND", msg: "Shopify 找不到主题写入任务" };
    if (out.data.job.done === true) return { ok: true, jobId: job.id, polls: attempt + 1 };
    if (attempt + 1 < maxPolls) await themeSleep(opts);
  }
  return { ok: false, code: "THEME_JOB_TIMEOUT", msg: "Shopify 主题写入任务在限定时间内未完成", jobId: job.id };
}

async function upsertThemeFiles(client, themeId, files, opts) {
  if (!Array.isArray(files) || !files.length) return { ok: false, code: "THEME_FILES_EMPTY", msg: "没有要写入的主题文件" };
  if (files.length > 50) return { ok: false, code: "THEME_BATCH_TOO_LARGE", msg: "单批主题文件不能超过 Shopify 官方 50 个上限" };
  const out = await gql(client, `mutation DeliveryThemePackageFiles($themeId: ID!, $files: [OnlineStoreThemeFilesUpsertFileInput!]!) {
    themeFilesUpsert(themeId: $themeId, files: $files) {
      upsertedThemeFiles { filename }
      job { id }
      userErrors { code field message }
    }
  }`, { themeId, files });
  if (!out.ok) return out;
  const payload = out.data.themeFilesUpsert || {};
  const errs = payload.userErrors || [];
  if (errs.length) return { ok: false, code: "USER_ERROR", msg: errs.map(e => e.message).join("；") };
  const expected = files.map(file => file.filename);
  const actual = (payload.upsertedThemeFiles || []).map(file => file.filename);
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  const missing = expected.filter(name => !actualSet.has(name));
  const unexpected = actual.filter(name => !expectedSet.has(name));
  if (missing.length || unexpected.length || actual.length !== expected.length || actualSet.size !== actual.length) {
    return { ok: false, code: "THEME_FILE_RECEIPT_MISMATCH", msg: "Shopify 文件回执与提交清单不一致", missing, unexpected };
  }
  const job = await waitForThemeJob(client, payload.job, opts);
  if (!job.ok) return job;
  return { ok: true, filenames: actual, jobId: job.jobId, polls: job.polls };
}

async function readThemeSnapshot(client, themeId) {
  const files = [];
  const seen = new Set();
  let after = null;
  let theme = null;
  for (let page = 0; page < 20; page++) {
    const out = await gql(client, `query DeliveryThemeReadback($id: ID!, $after: String) {
      theme(id: $id) {
        id name role processing processingFailed
        files(first: 250, after: $after) {
          nodes {
            filename checksumMd5
            body {
              ... on OnlineStoreThemeFileBodyText { content }
              ... on OnlineStoreThemeFileBodyBase64 { contentBase64 }
            }
          }
          userErrors { code filename }
          pageInfo { hasNextPage endCursor }
        }
      }
    }`, { id: themeId, after });
    if (!out.ok) return out;
    theme = out.data.theme;
    if (!theme) return { ok: false, code: "THEME_DELIVERY_NOT_FOUND", msg: "Shopify 找不到待回读的主题" };
    const connection = theme.files || { nodes: [] };
    if ((connection.userErrors || []).length) {
      return { ok: false, code: "THEME_READBACK_FAILED", msg: "Shopify 主题文件回读返回错误", readErrors: connection.userErrors };
    }
    for (const file of connection.nodes || []) {
      if (!file || !file.filename || seen.has(file.filename)) return { ok: false, code: "THEME_READBACK_INVALID", msg: "主题回读包含缺失或重复文件名" };
      seen.add(file.filename);
      files.push(file);
    }
    const info = connection.pageInfo || {};
    if (!info.hasNextPage) return { ok: true, theme, files };
    if (!info.endCursor || info.endCursor === after) return { ok: false, code: "THEME_READBACK_INVALID", msg: "主题回读分页游标无效" };
    after = info.endCursor;
  }
  return { ok: false, code: "THEME_READBACK_TIMEOUT", msg: "主题文件回读分页超过限制" };
}

function verifyThemeFiles(snapshot, expected) {
  const remote = new Map(snapshot.files.map(file => [file.filename, file]));
  const missing = [];
  const mismatched = [];
  for (const file of expected) {
    const installed = remote.get(file.filename);
    if (!installed) { missing.push(file.filename); continue; }
    const body = installed.body || {};
    let bytes;
    if (typeof body.content === "string") bytes = Buffer.from(body.content, "utf8");
    else if (typeof body.contentBase64 === "string") bytes = Buffer.from(body.contentBase64, "base64");
    if (!bytes || sha256(bytes) !== sha256(file.bytes)) mismatched.push(file.filename);
  }
  return {
    ok: missing.length === 0 && mismatched.length === 0,
    missing,
    mismatched,
    fileCount: expected.length,
    remoteFileCount: snapshot.files.length,
    packageFingerprint: packageFingerprint(expected)
  };
}

function validateThemePackageLocal(root, pkgId) {
  const out = themePackages.validateLocal(pkgId || themePackages.defaultId(), root);
  if (!out.ok) return { ok: false, code: out.code || "THEME_LOCAL_VALIDATION_FAILED", msg: out.msg || "本地主题校验未通过；修复前不解析凭证、不调用 Shopify", validation: out.validation };
  return { ok: true, validation: out.validation };
}

async function installThemeSection(id, owner, opts) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!realStoreAllowed(rec)) return stageBlocked(rec);
  if (!rec.shopDomain) return { ok: false, code: "SHOP_DOMAIN_REQUIRED", msg: "先填 Shopify 店铺域名" };
  const o = opts || {};
  const resolved = await resolveClient(rec.owner, rec.shopDomain, o);
  if (!resolved.ok) return { ok: false, code: resolved.code, msg: resolved.msg };
  const scopeOut = await gql(resolved.client, `query DeliveryThemeScopes { currentAppInstallation { accessScopes { handle } } }`);
  if (!scopeOut.ok) return { ok: false, code: scopeOut.code, msg: scopeOut.msg };
  const scopes = scopeSet((scopeOut.data.currentAppInstallation || {}).accessScopes);
  const missingScopes = ["read_themes", "write_themes"].filter(scope => !scopes.has(scope));
  if (missingScopes.length) {
    return { ok: false, code: "SHOPIFY_SCOPES_MISSING", msg: "主题写入和回读需要 read_themes + write_themes 权限", missing: missingScopes };
  }
  const themeOut = await listThemes(resolved.client);
  if (!themeOut.ok) return { ok: false, code: themeOut.code, msg: themeOut.msg };
  const themes = themeOut.themes;
  const recorded = rec.theme && themes.find(t => String(t.id) === String(rec.theme.themeId) && String(t.role) !== "MAIN");
  const packageName = "Guixin Template - " + (rec.clientName || rec.shopDomain || "Store");
  const target = recorded || themes.find(t => t.name === packageName.slice(0, 50) && String(t.role) !== "MAIN");
  if (!target) return { ok: false, code: "THEME_MAIN_WRITE_BLOCKED", msg: "前置验收禁止改写 MAIN 线上主题；请先安装完整主题包生成未发布副本" };
  const themeFailure = (code, msg, details) => {
    const theme = Object.assign({}, rec.theme, {
      themeId: target.id, themeName: target.name, verified: false,
      installState: "failed", failureCode: code, failureAt: now()
    }, details || {});
    rec.theme = theme;
    rec.updatedAt = now();
    rec.history = (rec.history || []).concat([{ at: now(), action: "theme", detail: msg }]).slice(-100);
    saveAll(arr);
    return { ok: false, code, msg, theme, project: publicRec(rec) };
  };
  if (target.processingFailed === true) return themeFailure("THEME_PROCESSING_FAILED", "Shopify 报告交付主题处理失败，禁止写入区块");
  if (target.processing === true) return themeFailure("THEME_PROCESSING", "Shopify 仍在处理交付主题，暂停区块写入");

  const filename = "sections/guixin-aieo-answers.liquid";
  const value = themeSectionLiquid(rec);
  const body = { type: "TEXT", value };
  const expected = [{ filename, bytes: Buffer.from(value, "utf8") }];
  const written = await upsertThemeFiles(resolved.client, target.id, [{ filename, body }], o);
  if (!written.ok) return themeFailure(written.code, written.msg, { jobId: written.jobId || null });
  const snapshot = await readThemeSnapshot(resolved.client, target.id);
  if (!snapshot.ok) return themeFailure(snapshot.code, snapshot.msg, { readErrors: snapshot.readErrors || [] });
  if (String(snapshot.theme.role) === "MAIN") return themeFailure("THEME_MAIN_WRITE_BLOCKED", "回读发现目标已变为 MAIN，停止后续操作");
  if (snapshot.theme.processingFailed === true) return themeFailure("THEME_PROCESSING_FAILED", "区块回读发现交付主题处理失败，不能标记完成");
  if (snapshot.theme.processing === true) return themeFailure("THEME_PROCESSING", "区块回读发现交付主题仍在处理，不能标记完成");
  const verification = verifyThemeFiles(snapshot, expected);
  if (!verification.ok) return themeFailure("THEME_READBACK_MISMATCH", "区块写入后的逐文件回读不一致", { verification });
  const theme = Object.assign({}, rec.theme, {
    appliedAt: now(),
    themeId: target.id,
    themeName: target.name,
    filename,
    requiresEditor: true,
    verified: true,
    verifiedAt: now(),
    sectionFingerprint: verification.packageFingerprint,
    verification
  });
  rec.theme = theme;
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "theme", detail: "安装并回读内容区块：" + filename }]).slice(-100);
  saveAll(arr);
  return {
    ok: true,
    msg: "内容区块已写入未发布副本并完成回读；还需要到在线商店 → 模板 → 自定义，把「Guixin AIEO answers」添加到页面",
    theme,
    requiresEditor: true,
    project: publicRec(rec)
  };
}

const THEME_DIRS = ["assets", "config", "layout", "locales", "sections", "snippets", "templates"];
const THEME_TEXT_EXT = new Set([".liquid", ".json", ".css", ".js", ".svg", ".txt", ".md", ".xml"]);

function themeFiles(root) {
  const out = [];
  for (const dirName of THEME_DIRS) {
    const dir = path.join(root, dirName);
    if (!fs.existsSync(dir)) continue;
    const stack = [dir];
    while (stack.length) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
          continue;
        }
        if (!entry.isFile()) continue;
        if (/\.zip$/i.test(entry.name) || entry.name === ".DS_Store") continue;
        const rel = path.relative(root, full).split(path.sep).join("/");
        out.push({ filename: rel, full });
      }
    }
  }
  return out.sort((a, b) => a.filename.localeCompare(b.filename));
}

function themeFileBody(file) {
  const ext = path.extname(file.filename).toLowerCase();
  if (THEME_TEXT_EXT.has(ext)) {
    return { type: "TEXT", value: fs.readFileSync(file.full, "utf8") };
  }
  return { type: "BASE64", value: fs.readFileSync(file.full).toString("base64") };
}

async function installThemePackage(id, owner, opts) {
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!realStoreAllowed(rec)) return stageBlocked(rec);
  if (!rec.shopDomain) return { ok: false, code: "SHOP_DOMAIN_REQUIRED", msg: "先填 Shopify 店铺域名" };

  const o = opts || {};
  // Never infer the theme of a pre-registry project or override the reviewed package
  // from a process-wide legacy directory. The merchant must re-select and re-authorize.
  const pkgId = rec.themePackage;
  if (!pkgId || (o.themePackage && o.themePackage !== pkgId)) {
    return { ok: false, code: "THEME_PACKAGE_UNKNOWN", msg: "请在交付项目中明确选择主题包并重新授权" };
  }
  const pkg = themePackages.get(pkgId);
  if (!pkg) return { ok: false, code: "THEME_PACKAGE_UNKNOWN", msg: "未知的主题包", themePackage: pkgId };
  const root = path.resolve(o.themeRoot || pkg.root);
  if (!fs.existsSync(root)) {
    return { ok: false, code: "THEME_PACKAGE_MISSING", msg: "服务器上没有主题包目录", themeRoot: root, themePackage: pkg.id };
  }
  const local = validateThemePackageLocal(root, pkg.id);
  if (!local.ok) return local;
  const files = themeFiles(root);
  if (!files.length) {
    return { ok: false, code: "THEME_PACKAGE_EMPTY", msg: "主题包目录里没有可写入的文件", themeRoot: root };
  }
  const expected = files.map(file => {
    const bytes = fs.readFileSync(file.full);
    const body = THEME_TEXT_EXT.has(path.extname(file.filename).toLowerCase())
      ? { type: "TEXT", value: bytes.toString("utf8") }
      : { type: "BASE64", value: bytes.toString("base64") };
    return { filename: file.filename, bytes, body };
  });

  const resolved = await resolveClient(rec.owner, rec.shopDomain, o);
  if (!resolved.ok) return { ok: false, code: resolved.code, msg: resolved.msg };
  const scopeOut = await gql(resolved.client, `query DeliveryThemeScopes { currentAppInstallation { accessScopes { handle } } }`);
  if (!scopeOut.ok) return { ok: false, code: scopeOut.code, msg: scopeOut.msg };
  const scopes = scopeSet((scopeOut.data.currentAppInstallation || {}).accessScopes);
  const missingScopes = ["read_themes", "write_themes"].filter(scope => !scopes.has(scope));
  if (missingScopes.length) {
    return { ok: false, code: "SHOPIFY_SCOPES_MISSING", msg: "完整主题安装和回读需要 read_themes + write_themes 权限", missing: missingScopes };
  }

  const themeOut = await listThemes(resolved.client);
  if (!themeOut.ok) return { ok: false, code: themeOut.code, msg: themeOut.msg };
  const themes = themeOut.themes;
  const live = themes.find(t => String(t.role) === "MAIN");
  if (!live) return { ok: false, code: "THEME_NOT_FOUND", msg: "没有找到已发布主题，先到 Shopify 在线商店启用主题" };

  const packageName = ("Guixin Template - " + (rec.clientName || rec.shopDomain || "Store")).slice(0, 50);
  let target = themes.find(t => t.name === packageName && String(t.role) !== "MAIN");
  let created = false;
  if (!target) {
    const dupOut = await gql(resolved.client, `mutation DeliveryThemeDuplicate($id: ID!) {
      themeDuplicate(id: $id) {
        newTheme { id name role }
        userErrors { field message }
      }
    }`, { id: live.id });
    if (!dupOut.ok) return { ok: false, code: dupOut.code, msg: dupOut.msg };
    const dup = dupOut.data.themeDuplicate || {};
    const dupErrors = dup.userErrors || [];
    if (dupErrors.length) return { ok: false, code: "USER_ERROR", msg: dupErrors.map(e => e.message).join("；") };
    if (!dup.newTheme || !dup.newTheme.id) return { ok: false, code: "THEME_DUPLICATE_FAILED", msg: "Shopify 没有返回复制后的主题 ID" };
    if (String(dup.newTheme.role) === "MAIN") return { ok: false, code: "THEME_MAIN_WRITE_BLOCKED", msg: "Shopify 返回了 MAIN 主题，禁止写入" };
    target = dup.newTheme;
    created = true;

    const renameOut = await gql(resolved.client, `mutation DeliveryThemeRename($id: ID!, $input: OnlineStoreThemeInput!) {
      themeUpdate(id: $id, input: $input) {
        theme { id name role }
        userErrors { field message }
      }
    }`, { id: target.id, input: { name: packageName } });
    if (!renameOut.ok) return { ok: false, code: renameOut.code, msg: renameOut.msg };
    const rename = renameOut.data.themeUpdate || {};
    const renameErrors = rename.userErrors || [];
    if (renameErrors.length || !rename.theme) return { ok: false, code: "THEME_RENAME_FAILED", msg: renameErrors.map(e => e.message).join("；") || "Shopify 未返回重命名后的主题" };
    target = rename.theme;
  }
  if (String(target.role) === "MAIN") return { ok: false, code: "THEME_MAIN_WRITE_BLOCKED", msg: "前置验收禁止向 MAIN 主题写入文件" };
  let written = 0;
  let failureCode = null;
  let failureMsg = "";
  const failedBatches = [];
  const jobs = [];
  if (target.processingFailed === true) {
    failureCode = "THEME_PROCESSING_FAILED";
    failureMsg = "Shopify 报告交付主题处理失败，禁止写入文件";
    failedBatches.push({ from: 0, code: failureCode, msg: failureMsg });
  } else if (target.processing === true) {
    failureCode = "THEME_PROCESSING";
    failureMsg = "Shopify 仍在处理交付主题，暂停文件写入";
    failedBatches.push({ from: 0, code: failureCode, msg: failureMsg });
  }
  const numericId = String(target.id).split("/").pop();
  if (!/^\d+$/.test(numericId)) return { ok: false, code: "THEME_ID_INVALID", msg: "Shopify 返回的主题 ID 不是数字 ID" };
  const storeSlug = String(rec.shopDomain).replace(/\.myshopify\.com$/i, "");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(storeSlug)) return { ok: false, code: "SHOP_DOMAIN_INVALID", msg: "店铺域名无法生成 Shopify Admin 地址" };


  for (let i = 0; i < expected.length && !failureCode; i += 20) {
    const currentOut = await listThemes(resolved.client);
    if (!currentOut.ok) {
      failureCode = currentOut.code;
      failureMsg = currentOut.msg;
      failedBatches.push({ from: i, code: currentOut.code, msg: currentOut.msg });
      break;
    }
    const currentTarget = currentOut.themes.find(t => String(t.id) === String(target.id));
    if (!currentTarget) {
      failureCode = "THEME_DELIVERY_NOT_FOUND";
      failureMsg = "交付主题副本已不存在，停止后续写入";
      failedBatches.push({ from: i, code: failureCode, msg: failureMsg });
      break;
    }
    if (String(currentTarget.role) === "MAIN") {
      failureCode = "THEME_MAIN_WRITE_BLOCKED";
      failureMsg = "批次之间发现目标主题已成为 MAIN，立即停止写入";
      failedBatches.push({ from: i, code: failureCode, msg: failureMsg });
      break;
    }
    if (currentTarget.processingFailed === true || currentTarget.processing === true) {
      failureCode = currentTarget.processingFailed ? "THEME_PROCESSING_FAILED" : "THEME_PROCESSING";
      failureMsg = currentTarget.processingFailed ? "批次之间发现交付主题处理失败，立即停止写入" : "批次之间发现交付主题仍在处理，立即停止写入";
      failedBatches.push({ from: i, code: failureCode, msg: failureMsg });
      break;
    }
    const batch = expected.slice(i, i + 20);
    const out = await upsertThemeFiles(resolved.client, target.id, batch.map(file => ({ filename: file.filename, body: file.body })), o);
    if (!out.ok) {
      failureCode = out.code === "USER_ERROR" || out.code === "THEME_FILE_RECEIPT_MISMATCH" ? "THEME_PACKAGE_PARTIAL" : out.code;
      failureMsg = out.msg;
      failedBatches.push({ from: i, code: out.code, msg: out.msg, missing: out.missing || [], unexpected: out.unexpected || [] });
      break;
    }
    written += out.filenames.length;
    jobs.push({ jobId: out.jobId, polls: out.polls, files: out.filenames.length });
  }

  const fingerprint = packageFingerprint(expected);
  let schema = [];
  try { schema = JSON.parse(fs.readFileSync(path.join(root, "config", "settings_schema.json"), "utf8")); } catch (e) { /* local validation already rejected invalid JSON */ }
  const themeInfo = Array.isArray(schema) && schema.find(group => group && group.name === "theme_info");
  const theme = {
    appliedAt: now(),
    installState: "writing",
    themeId: target.id,
    themeName: target.name,
    packageName,
    packageVersion: themeInfo && themeInfo.theme_version || "1.0.0",
    packageFingerprint: fingerprint,
    fileCount: expected.length,
    written,
    created,
    requiresPublish: true,
    previewUrl: "https://" + rec.shopDomain + "/?preview_theme_id=" + numericId,
    editorUrl: "https://admin.shopify.com/store/" + storeSlug + "/themes/" + numericId + "/editor",
    localValidation: local.validation,
    jobs,
    verified: false
  };

  if (failureCode) {
    theme.installState = "failed";
    theme.failureCode = failureCode;
    rec.theme = theme;
    rec.updatedAt = now();
    rec.history = (rec.history || []).concat([{ at: now(), action: "theme-package", detail: "完整主题写入中断：" + written + "/" + expected.length + "（" + failureCode + "）" }]).slice(-100);
    saveAll(arr);
    return {
      ok: false,
      code: failureCode,
      msg: failureMsg,
      failedBatches,
      theme,
      project: publicRec(rec)
    };
  }

  const snapshot = await readThemeSnapshot(resolved.client, target.id);
  if (!snapshot.ok) {
    theme.installState = "failed";
    theme.failureCode = snapshot.code;
    theme.readErrors = snapshot.readErrors || [];
    rec.theme = theme;
    rec.updatedAt = now();
    saveAll(arr);
    return { ok: false, code: snapshot.code, msg: snapshot.msg, theme, project: publicRec(rec) };
  }
  if (String(snapshot.theme.role) === "MAIN") {
    theme.installState = "failed";
    theme.failureCode = "THEME_MAIN_WRITE_BLOCKED";
    rec.theme = theme;
    rec.updatedAt = now();
    saveAll(arr);
    return { ok: false, code: theme.failureCode, msg: "回读发现目标主题已成为 MAIN，停止验收", theme, project: publicRec(rec) };
  }
  if (snapshot.theme.processingFailed === true || snapshot.theme.processing === true) {
    theme.installState = "failed";
    theme.failureCode = snapshot.theme.processingFailed ? "THEME_PROCESSING_FAILED" : "THEME_PROCESSING";
    rec.theme = theme;
    rec.updatedAt = now();
    saveAll(arr);
    return { ok: false, code: theme.failureCode, msg: "Shopify 尚未完成交付主题处理", theme, project: publicRec(rec) };
  }
  const verification = verifyThemeFiles(snapshot, expected);
  theme.verification = verification;
  theme.verifiedAt = now();
  theme.verified = verification.ok;
  theme.installState = verification.ok ? "verified" : "failed";
  if (!verification.ok) theme.failureCode = "THEME_READBACK_MISMATCH";
  rec.theme = theme;
  rec.updatedAt = now();
  rec.history = (rec.history || []).concat([{ at: now(), action: "theme-package", detail: verification.ok ? "完整主题安装并逐文件回读通过：" + written + " 个文件" : "完整主题回读不一致：" + verification.missing.length + " 缺失、" + verification.mismatched.length + " 不一致" }]).slice(-100);
  saveAll(arr);
  if (!verification.ok) {
    return { ok: false, code: "THEME_READBACK_MISMATCH", msg: "主题写入完成但回读不一致，不能标记安装成功", verification, theme, project: publicRec(rec) };
  }
  return {
    ok: true,
    msg: "完整主题已写入未发布副本并完成逐文件回读；先预览手机/商品/集合/政策页，确认后再发布",
    theme,
    requiresPublish: true,
    project: publicRec(rec)
  };
}

function structuredDataSnippet(opts) {
  const o = opts || {};
  const parts = [];
  if (o.includeProduct !== false) parts.push(`{%- if template.name == 'product' and product -%}
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": {{ product.title | json }},
  "description": {{ product.description | strip_html | truncate: 1000 | json }},
  "url": {{ shop.url | append: product.url | json }},
  {%- if product.featured_image -%}"image": [{% for image in product.images %}{{ image | image_url: width: 1200 | prepend: 'https:' | json }}{% unless forloop.last %},{% endunless %}{% endfor %}],{%- endif -%}
  {%- if product.type != blank -%}"category": {{ product.type | json }},{%- endif -%}
  "brand": { "@type": "Brand", "name": {{ shop.name | json }} },
  "offers": [
    {%- for variant in product.variants -%}
    {"@type":"Offer","sku":{{ variant.sku | json }},"price":{{ variant.price | divided_by: 100.0 | json }},"priceCurrency":{{ cart.currency.iso_code | default: shop.currency | json }},"availability":{% if variant.available %}"https://schema.org/InStock"{% else %}"https://schema.org/OutOfStock"{% endif %},"url":{{ shop.url | append: variant.url | json }}}{% unless forloop.last %},{% endunless %}
    {%- endfor -%}
  ]
}
</script>
{%- endif -%}`);
  if (o.includeOrganization !== false) parts.push(`<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {"@type":"Organization","name":{{ shop.name | json }},"url":{{ shop.url | json }},"description":{{ shop.description | default: shop.name | json }}{% if settings.logo %},"logo":{{ settings.logo | image_url: width: 512 | prepend: 'https:' | json }}{% endif %}},
    {"@type":"WebSite","name":{{ shop.name | json }},"url":{{ shop.url | json }}}
  ]
}
</script>`);
  parts.push(`{%- if template.name == 'page' and page.metafields.guixin_seo.structured_data.value != blank -%}
<script type="application/ld+json">{{ page.metafields.guixin_seo.structured_data.value }}</script>
{%- endif -%}`);
  return parts.join("\n");
}

function themeFileText(file) {
  const body = (file && file.body) || {};
  if (typeof body.content === "string") return body.content;
  if (typeof body.contentBase64 === "string") return Buffer.from(body.contentBase64, "base64").toString("utf8");
  return "";
}

async function installStructuredData(id, owner, opts) {
  const o = opts || {};
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!realStoreAllowed(rec)) return stageBlocked(rec);
  const targetId = rec.theme && rec.theme.themeId;
  if (!targetId) return { ok: false, code: "THEME_COPY_REQUIRED", msg: "请先安装完整主题包到未发布副本，再写入结构化数据片段" };
  const resolved = await resolveClient(rec.owner, rec.shopDomain, o);
  if (!resolved.ok) return { ok: false, code: resolved.code, msg: resolved.msg };
  const scopeOut = await gql(resolved.client, `query DeliveryThemeScopes { currentAppInstallation { accessScopes { handle } } }`);
  if (!scopeOut.ok) return { ok: false, code: scopeOut.code, msg: scopeOut.msg };
  const scopes = scopeSet((scopeOut.data.currentAppInstallation || {}).accessScopes);
  const missingScopes = ["read_themes", "write_themes"].filter(scope => !scopes.has(scope));
  if (missingScopes.length) return { ok: false, code: "SHOPIFY_SCOPES_MISSING", msg: "结构化数据写入需要 read_themes + write_themes 权限", missing: missingScopes };
  const themeOut = await listThemes(resolved.client);
  if (!themeOut.ok) return { ok: false, code: themeOut.code, msg: themeOut.msg };
  const target = themeOut.themes.find(t => String(t.id) === String(targetId));
  if (!target) return { ok: false, code: "THEME_DELIVERY_NOT_FOUND", msg: "待写入的未发布主题副本已不存在" };
  if (String(target.role) === "MAIN") return { ok: false, code: "THEME_MAIN_WRITE_BLOCKED", msg: "禁止向线上 MAIN 主题写入结构化数据，请先使用未发布副本" };
  if (target.processingFailed === true || target.processing === true) return { ok: false, code: target.processingFailed ? "THEME_PROCESSING_FAILED" : "THEME_PROCESSING", msg: "Shopify 仍在处理目标主题，暂停写入" };
  const snapshot = await readThemeSnapshot(resolved.client, target.id);
  if (!snapshot.ok) return { ok: false, code: snapshot.code, msg: snapshot.msg };
  if (String(snapshot.theme.role) === "MAIN") return { ok: false, code: "THEME_MAIN_WRITE_BLOCKED", msg: "回读发现目标主题已是 MAIN，停止写入" };
  const layoutFile = snapshot.files.find(f => f.filename === "layout/theme.liquid");
  if (!layoutFile) return { ok: false, code: "THEME_LAYOUT_MISSING", msg: "主题缺少 layout/theme.liquid，无法安全挂载结构化数据片段" };
  const allText = snapshot.files.map(themeFileText).join("\n");
  const includeProduct = !/"@type"\s*:\s*"Product"/i.test(allText);
  const includeOrganization = !/"@type"\s*:\s*"Organization"/i.test(allText);
  const snippet = structuredDataSnippet({ includeProduct, includeOrganization });
  const layoutText = themeFileText(layoutFile);
  let layoutNew = layoutText;
  if (!/guixin-structured-data/.test(layoutText)) {
    const idx = layoutText.search(/<\/head>/i);
    if (idx < 0) return { ok: false, code: "THEME_LAYOUT_INVALID", msg: "主题 layout/theme.liquid 缺少 </head>" };
    layoutNew = layoutText.slice(0, idx) + "  {% render 'guixin-structured-data' %}\n" + layoutText.slice(idx);
  }
  const expected = [
    { filename: "snippets/guixin-structured-data.liquid", bytes: Buffer.from(snippet, "utf8"), body: { type: "TEXT", value: snippet } },
    { filename: "layout/theme.liquid", bytes: Buffer.from(layoutNew, "utf8"), body: { type: "TEXT", value: layoutNew } }
  ];
  const written = await upsertThemeFiles(resolved.client, target.id, expected.map(f => ({ filename: f.filename, body: f.body })), o);
  if (!written.ok) return { ok: false, code: written.code, msg: written.msg };
  const after = await readThemeSnapshot(resolved.client, target.id);
  if (!after.ok) return { ok: false, code: after.code, msg: after.msg };
  if (String(after.theme.role) === "MAIN") return { ok: false, code: "THEME_MAIN_WRITE_BLOCKED", msg: "回读发现目标主题已变为 MAIN，不能标记完成" };
  const verification = verifyThemeFiles(after, expected);
  if (!verification.ok) return { ok: false, code: "THEME_READBACK_MISMATCH", msg: "结构化数据片段回读不一致", verification };
  const at = now();
  return store.withFileLock(FILE, () => {
    const latest = loadAll();
    const current = latest.find(r => r.id === id && own(r, owner));
    if (!current) return { ok: false, code: "NOT_FOUND", msg: "交付项目已不存在" };
    const info = {
      appliedAt: at, themeId: target.id, themeName: target.name,
      filename: "snippets/guixin-structured-data.liquid", layoutInjected: true,
      includeProductSchema: includeProduct, includeOrganizationSchema: includeOrganization,
      verified: true, verification, requiresPublish: true
    };
    current.theme = Object.assign({}, current.theme, { structuredData: info });
    current.updatedAt = at;
    current.history = (current.history || []).concat([{ at, action: "structured-data", detail: "写入并回读结构化数据片段（Product=" + includeProduct + "，Organization=" + includeOrganization + "）" }]).slice(-100);
    saveAll(latest);
    return { ok: true, msg: "结构化数据片段已写入未发布主题副本并逐文件回读；Product=" + (includeProduct ? "新增" : "沿用主题已有") + "，Organization=" + (includeOrganization ? "新增" : "沿用主题已有"), structuredData: info, project: publicRec(current) };
  });
}

async function auditStoreSeo(id, owner, opts) {
  const o = opts || {};
  const arr = loadAll();
  const rec = arr.find(r => r.id === id && own(r, owner));
  if (!rec) return { ok: false, code: "NOT_FOUND", msg: "交付项目不存在，或不属于当前账号" };
  if (!realStoreAllowed(rec)) return stageBlocked(rec);
  const base = verifiedStoreBase(rec);
  if (!base) return { ok: false, code: "PRIMARY_DOMAIN_UNVERIFIED", status: 400, msg: "尚未回读到启用 HTTPS 的自有主域名，不能抓取真实店面" };
  const warnings = [];
  let handles = Array.isArray(o.productHandles) ? o.productHandles.slice(0, 3) : [];
  if (!Array.isArray(o.productHandles)) {
    const resolved = await resolveClient(rec.owner, rec.shopDomain, o);
    if (!resolved.ok) warnings.push("无法通过 Admin API 读取商品 URL，本次只审计公开页面：" + resolved.code);
    else {
      const q = await gql(resolved.client, `query DeliveryAuditProducts { products(first: 3, sortKey: UPDATED_AT, reverse: true) { nodes { handle } } }`);
      if (q.ok && q.data.products && Array.isArray(q.data.products.nodes)) handles = q.data.products.nodes.map(x => x && x.handle);
      else warnings.push("无法读取商品列表，本次只审计公开页面");
    }
  }
  const fetchImpl = o.fetchImpl || global.fetch;
  const report = await shopifySeoAudit.auditStorefront({ baseUrl: base, productHandles: handles, fetchImpl, timeoutMs: o.timeoutMs });
  if (!report.ok) return report;
  report.warnings = warnings;
  const at = now();
  return store.withFileLock(FILE, () => {
    const latest = loadAll();
    const current = latest.find(r => r.id === id && own(r, owner));
    if (!current) return { ok: false, code: "NOT_FOUND", msg: "交付项目已不存在" };
    current.seoAudit = report;
    current.updatedAt = at;
    current.history = (current.history || []).concat([{ at, action: "seo-audit", detail: "实时抓取审计：" + report.auditedPages + "/" + report.pageCount + " 页（" + report.status + "）" }]).slice(-100);
    saveAll(latest);
    return { ok: true, report, project: publicRec(current) };
  });
}

// 这些同步状态变更以文件锁包裹，跨进程并发时不互相覆盖；同一进程内可重入。
function authorizeRealStore(id, owner, role, input, accessOwner) { return store.withFileLock(FILE, () => authorizeRealStoreUnlocked(id, owner, role, input, accessOwner)); }
function revokeRealStore(id, owner, role, reason, accessOwner) { return store.withFileLock(FILE, () => revokeRealStoreUnlocked(id, owner, role, reason, accessOwner)); }
function claim(id, owner) { return store.withFileLock(FILE, () => claimUnlocked(id, owner)); }
function create(owner, input) { return store.withFileLock(FILE, () => createUnlocked(owner, input)); }
function update(id, owner, patch) { return store.withFileLock(FILE, () => updateUnlocked(id, owner, patch)); }
function markManual(id, owner, key, done, note) { return store.withFileLock(FILE, () => markManualUnlocked(id, owner, key, done, note)); }

module.exports = {
  DESIGN_SERVICES, FILE, CHECKLIST, PAGE_HANDLES, REQUIRED_SCOPES, OPTIONAL_SCOPES, INTAKE_OWNER,
  list, listFor, get, create, update, check, applyPages, applyNavigation, buildSeoPack, installThemeSection, installThemePackage, installStructuredData, auditStoreSeo, markManual, claim, intake, checkDue, dueProjects,
  authorizeRealStore, revokeRealStore, authorizationView, realStoreAllowed,
  runCheck, checklistView, overall, publicRec,
  _test: { gql, pageCopy, pageInput, pageStructuredData, structuredDataSnippet, webhookMiss, scopeSet, pageSet, themeFiles, themeFileBody, faqFromHtml }
};

'use strict';
/* 推荐 Shopify APP 清单与商家安装状态记录。
   Shopify 不允许一个 APP 自动替商家安装第三方 APP；这里只提供清单、官方搜索入口和人工确认状态。 */
const store = require('./store');
const core = require('./shopify-core');
const FILE = 'app_installations.json';

const CATALOG = [
  { id: 'guixin-connector', name: 'Guixin Connector', category: '平台连接器', required: true, official: false, purpose: '连接平台与你的 Shopify 店铺：商品上传、订单/商品 Webhook、合规数据处理、渠道与库存同步。', installHint: '在「我的店铺」点击“Shopify 一键连接”，在 Shopify 授权页确认安装。' },
  { id: 'search-discovery', name: 'Shopify Search & Discovery', category: '搜索与筛选', required: false, official: true, purpose: '商品筛选、搜索推荐、相关商品，提升集合页和站内搜索转化。', installHint: '在 Shopify 后台 Apps 搜索并安装，授权后按需配置筛选。' },
  { id: 'shopify-email', name: 'Shopify Email', category: '邮件营销', required: false, official: true, purpose: '弃购挽回、欢迎邮件、活动邮件；必须只发给已同意订阅的客户并包含退订。', installHint: '在 Shopify 后台 Apps 搜索并安装；先配置发件域名与同意收集。' },
  { id: 'google-youtube', name: 'Google & YouTube', category: '流量渠道', required: false, official: true, purpose: '同步商品到 Google Merchant Center / Shopping，承接搜索与购物广告流量。', installHint: '在 Shopify 后台销售渠道中添加并连接 Google 账号，核对 feed 与税费/运费。' },
  { id: 'judge-me', name: 'Judge.me / Loox（按需二选一）', category: '评价与信任', required: false, official: false, purpose: '收集真实商品评价与买家秀；禁止导入虚假评价或选择性屏蔽差评。', installHint: '在 Shopify App Store 搜索评价类 APP，比较费用与加载性能后安装；二者不要重复装。' },
  { id: 'klaviyo', name: 'Klaviyo（可选）', category: '邮件/短信自动化', required: false, official: false, purpose: '更复杂的邮件/SMS 自动化和分群；与 Shopify Email 不重复安装或按阶段切换。', installHint: '确认目标市场短信/邮件同意规则后安装并配置数据流。' },
  { id: 'shopify-inbox', name: 'Shopify Inbox（可选）', category: '客服', required: false, official: true, purpose: '站内聊天与客服入口，减少询盘流失。', installHint: '在 Shopify 后台添加 Shopify Inbox 并配置工作时间与回复。' }
];

function loadAll() { const a = store.load(FILE, []); return Array.isArray(a) ? a : []; }
function saveAll(a) { store.save(FILE, a); }
function clean(v) { return String(v == null ? '' : v).trim(); }
function now() { return new Date().toISOString(); }
const STATUSES = ['not_started', 'installed', 'skipped'];

function catalog() { return CATALOG.map(x => Object.assign({}, x)); }

function list(owner, shopDomain) {
  let shop = '';
  try { shop = shopDomain ? core.normalizeShopDomain(shopDomain) : ''; } catch (e) { return { ok: false, code: 'INVALID_SHOP_DOMAIN', msg: '店铺域名必须是 xxx.myshopify.com' }; }
  const rows = loadAll();
  const connected = shop && require('./shopify-service').status(owner).connections.find(c => c.shopDomain === shop && c.oauthVerifiedAt);
  const items = CATALOG.map(app => {
    if (app.required) return { ...app, shopDomain: shop, status: connected ? 'installed' : 'not_started',
      evidence: connected ? 'oauth' : 'none', updatedAt: connected?.oauthVerifiedAt || null,
      webhooksReady: connected?.webhooksReady === true };
    const hit = shop ? rows.find(x => x.owner === owner && x.shopDomain === shop && x.appId === app.id) : null;
    return Object.assign({}, app, {
      shopDomain: shop,
      status: hit ? hit.status : 'not_started', evidence: hit ? 'merchant' : 'none',
      note: hit ? hit.note || '' : '',
      updatedAt: hit ? hit.updatedAt : null
    });
  });
  const counts = { installed: items.filter(x => x.status === 'installed').length, skipped: items.filter(x => x.status === 'skipped').length, not_started: items.filter(x => x.status === 'not_started').length };
  return { ok: true, shopDomain: shop, items, counts, note: 'Shopify 不允许平台替商家静默安装第三方 APP；每个 APP 都由商家在 Shopify 后台确认授权，本表只记录安装状态。' };
}

function setStatus(owner, input) {
  const b = input || {};
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED' };
  let shop;
  try { shop = core.normalizeShopDomain(b.shopDomain || ''); }
  catch (e) { return { ok: false, code: 'INVALID_SHOP_DOMAIN', msg: '请填写正确的 Shopify 店铺域名' }; }
  const app = CATALOG.find(x => x.id === clean(b.appId));
  if (!app) return { ok: false, code: 'APP_NOT_FOUND', msg: '推荐清单里没有这个 APP' };
  const status = clean(b.status);
  if (!STATUSES.includes(status)) return { ok: false, code: 'APP_STATUS_INVALID', msg: '安装状态不支持' };
  if (app.required) return { ok: false, code: 'APP_REQUIRED', msg: '连接器状态由 Shopify 店铺授权产生，不能手工标记。' };
  const arr = loadAll();
  const hit = arr.find(x => x.owner === owner && x.shopDomain === shop && x.appId === app.id);
  const rec = hit || { owner, shopDomain: shop, appId: app.id, createdAt: now() };
  rec.status = status;
  rec.note = clean(b.note).slice(0, 300);
  rec.updatedAt = now();
  if (!hit) arr.push(rec);
  saveAll(arr);
  return { ok: true, item: rec, summary: list(owner, shop) };
}

module.exports = { FILE, CATALOG, STATUSES, catalog, list, setStatus };

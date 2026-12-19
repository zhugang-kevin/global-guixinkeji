'use strict';
/* 内容分发中心：把一篇博客/商品内容拆成多平台版本 + UTM 链接 + 排期。
   只做内容与计划记录；不冒充已自动发布到第三方平台（无账号授权时需人工复制发布并回填链接）。 */
const crypto = require('crypto');
const store = require('./store');
const planLimits = require('./plan-limits');
const FILE = 'content_distributions.json';

const CHANNELS = {
  linkedin: { label: 'LinkedIn', medium: 'social' },
  x: { label: 'X / Twitter', medium: 'social' },
  facebook: { label: 'Facebook', medium: 'social' },
  pinterest: { label: 'Pinterest', medium: 'social' },
  reddit: { label: 'Reddit', medium: 'community' },
  email: { label: 'Email', medium: 'email' },
  youtube_script: { label: '短视频脚本', medium: 'video' }
};

function loadAll() { const a = store.load(FILE, []); return Array.isArray(a) ? a : []; }
function saveAll(a) { store.save(FILE, a); }
function clean(v) { return String(v == null ? '' : v).trim(); }
function truncate(v, n) { const s = clean(v); return s.length > n ? s.slice(0, Math.max(0, n - 1)).trimEnd() + '…' : s; }
function now() { return new Date().toISOString(); }
function list(owner) { return loadAll().filter(x => x.owner === owner).slice().reverse(); }
function get(owner, id) { return loadAll().find(x => x.owner === owner && x.id === id) || null; }

function safeUrl(v) {
  const s = clean(v);
  if (!s) return '';
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password ? u.href : ''; } catch (e) { return ''; }
}
function withUtm(url, channel, campaign) {
  const base = safeUrl(url);
  if (!base) return '';
  try {
    const u = new URL(base);
    u.searchParams.set('utm_source', channel === 'x' ? 'twitter' : channel);
    u.searchParams.set('utm_medium', (CHANNELS[channel] && CHANNELS[channel].medium) || 'social');
    if (campaign) u.searchParams.set('utm_campaign', campaign);
    return u.href;
  } catch (e) { return ''; }
}
function hashtags(title) {
  const words = clean(title).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length >= 4);
  return Array.from(new Set(words.slice(0, 3))).map(w => '#' + w.replace(/-/g, '')).join(' ');
}

function buildVariants(input) {
  const b = input || {};
  const title = clean(b.title);
  const summary = clean(b.summary);
  const points = (Array.isArray(b.points) ? b.points : String(b.points || '').split(/\r?\n/)).map(clean).filter(Boolean).slice(0, 5);
  const campaign = clean(b.campaign).slice(0, 80);
  const url = safeUrl(b.sourceUrl);
  const channels = Array.from(new Set((Array.isArray(b.channels) && b.channels.length ? b.channels : Object.keys(CHANNELS)).filter(c => typeof c === 'string' && Object.hasOwn(CHANNELS, c))));
  const out = [];
  const link = c => withUtm(url, c, campaign);
  const factLine = points.join(' · ');
  for (const channel of channels) {
    const href = link(channel);
    let text = '';
    let titleLine = '';
    if (channel === 'linkedin') {
      titleLine = truncate(title, 120);
      text = title + '\n\n' + (summary || factLine || '') + (points.length ? '\n\nKey points:\n- ' + points.join('\n- ') : '') + (href ? '\n\nRead more: ' + href : '') + (hashtags(title) ? '\n\n' + hashtags(title) : '');
    } else if (channel === 'x') {
      const linkPart = href ? '\n' + href : '';
      const tagPart = hashtags(title) ? '\n' + truncate(hashtags(title), 40) : '';
      const fixed = linkPart.length + tagPart.length;
      const budget = Math.max(12, 280 - fixed);
      let base = title + (summary ? ' — ' + summary : '');
      base = truncate(base, budget);
      text = base + linkPart;
      if ((text + tagPart).length <= 280) text += tagPart;
      if (text.length > 280) text = base.slice(0, Math.max(0, 280 - linkPart.length)).trimEnd() + linkPart;
      // A truncated link is worse than an unpublishable draft. create() reports
      // an oversized URL instead of silently sending visitors to a broken one.
    } else if (channel === 'facebook') {
      titleLine = truncate(title, 120);
      text = title + '\n\n' + (summary || factLine) + (href ? '\n\n' + href : '');
    } else if (channel === 'pinterest') {
      titleLine = truncate(title, 100);
      text = (summary || factLine || title) + (href ? ' ' + href : '');
    } else if (channel === 'reddit') {
      titleLine = truncate(title, 300);
      text = (summary || factLine) + '\n\n' + (points.length ? points.join('\n') : '') + (href ? '\n\nSource: ' + href : '') + '\n\nPost only where it is relevant and follow each community rules.';
    } else if (channel === 'email') {
      titleLine = truncate(title, 70);
      text = 'Subject: ' + truncate(title, 70) + '\n' + (summary ? summary + '\n\n' : '') + (points.length ? points.join('\n') + '\n\n' : '') + (href ? 'Read the full article: ' + href : '') + '\n\nYou are receiving this because you opted in. Unsubscribe link must be included by the sending tool.';
    } else if (channel === 'youtube_script') {
      titleLine = truncate(title, 100);
      text = '0-3s Hook: ' + title + '\n3-15s: ' + (summary || factLine || '') + '\n15-25s: ' + (points.slice(0, 2).join('; ') || 'Show the product/guide details from verified facts.') + '\nCTA: ' + (href ? 'Link in bio / description: ' + href : 'See the full guide.');
    }
    out.push({ channel, label: CHANNELS[channel].label, title: titleLine || truncate(title, 100), text, link: href, copied: false, published: false, externalUrl: '' });
  }
  return out;
}

function create(owner, input) {
  return store.withFileLock(FILE, () => createLocked(owner, input));
}
function createLocked(owner, input) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED' };
  const arrBefore = loadAll();
  const quota = planLimits.assertQuota(owner, 'distributionItems', arrBefore.filter(x => x.owner === owner).length);
  if (!quota.ok) return quota;
  const b = input || {};
  const title = clean(b.title).slice(0, 300);
  const shopDomain = clean(b.shopDomain).toLowerCase();
  if (shopDomain && !require('./store-core').list(owner).some(s => s.platform === 'Shopify' &&
      String(s.shopifyDomain || '').trim().toLowerCase() === shopDomain)) {
    return { ok: false, code: 'SHOPIFY_STORE_MISMATCH', msg: '请选择当前账号下的店铺' };
  }
  if (!title) return { ok: false, code: 'DISTRIBUTION_TITLE_REQUIRED', msg: '请填写内容标题' };
  const channels = [...new Set((Array.isArray(b.channels) ? b.channels : Object.keys(CHANNELS)).filter(c => typeof c === 'string' && Object.hasOwn(CHANNELS, c)))];
  if (!channels.length) return { ok: false, code: 'DISTRIBUTION_CHANNEL_REQUIRED', msg: '至少选择一个分发渠道' };
  const variants = buildVariants({ ...b, title, channels });
  if (variants.some(v => v.channel === 'x' && (v.text.length > 280 || v.link.length > 267))) {
    return { ok: false, code: 'DISTRIBUTION_URL_INVALID', msg: '含追踪参数的网址过长，请缩短网址或活动名称，或取消 X 渠道。' };
  }
  const rawSourceUrl = clean(b.sourceUrl);
  if (rawSourceUrl && !safeUrl(rawSourceUrl)) return { ok: false, code: 'DISTRIBUTION_URL_INVALID', msg: '原文链接必须是 https 公网地址' };
  const scheduledAt = clean(b.scheduledAt);
  let schedule = null;
  if (scheduledAt) {
    const t = Date.parse(scheduledAt);
    if (!Number.isFinite(t)) return { ok: false, code: 'DISTRIBUTION_SCHEDULE_INVALID', msg: '排期时间格式不正确' };
    schedule = new Date(t).toISOString();
  }
  const rec = {
    id: 'DST-' + crypto.randomBytes(5).toString('hex'), owner, shopDomain,
    sourceType: ['article', 'product', 'manual'].includes(b.sourceType) ? b.sourceType : 'manual',
    title, summary: clean(b.summary), points: (Array.isArray(b.points) ? b.points : String(b.points || '').split(/\r?\n/)).map(clean).filter(Boolean),
    sourceUrl: safeUrl(b.sourceUrl), campaign: clean(b.campaign).slice(0, 80),
    channels, variants, scheduledAt: schedule, status: schedule ? 'scheduled' : 'draft',
    createdAt: now(), updatedAt: now()
  };
  const arr = arrBefore; arr.push(rec); saveAll(arr);
  return { ok: true, distribution: rec, note: '已生成各平台文案与 UTM 链接；需人工核对事实后复制发布，系统没有自动登录第三方社交账号。' };
}

function updateVariant(owner, id, input) {
  return store.withFileLock(FILE, () => updateVariantLocked(owner, id, input));
}
function updateVariantLocked(owner, id, input) {
  const b = input || {};
  const arr = loadAll();
  const rec = arr.find(x => x.owner === owner && x.id === id);
  if (!rec) return { ok: false, code: 'DISTRIBUTION_NOT_FOUND', status: 404, msg: '分发包不存在或不属于当前账号' };
  const channel = clean(b.channel);
  const v = (rec.variants || []).find(x => x.channel === channel);
  if (!v) return { ok: false, code: 'DISTRIBUTION_CHANNEL_REQUIRED', msg: '找不到对应的分发渠道' };
  if (b.text !== undefined && (!clean(b.text) || String(b.text).length > (channel === 'x' ? 280 : 5000))) {
    return { ok: false, code: 'INVALID', msg: '文案不能为空，X 最多 280 字符，其他渠道最多 5000 字符。' };
  }
  if ((b.text !== undefined && b.text !== v.text) || (b.title !== undefined && b.title !== v.title)) {
    v.copied = false; v.published = false; v.externalUrl = ''; v.publishedAt = null;
  }
  if (b.text !== undefined) v.text = String(b.text);
  if (b.title !== undefined) v.title = String(b.title).slice(0, 300);
  if (b.copied === true) v.copied = true;
  if (b.status === 'published') {
    const ext = safeUrl(b.externalUrl);
    if (!ext) return { ok: false, code: 'DISTRIBUTION_EXTERNAL_URL_REQUIRED', msg: '标记已发布必须填写发布后的 https 链接' };
    v.published = true; v.externalUrl = ext; v.publishedAt = now();
  }
  rec.updatedAt = now();
  saveAll(arr);
  return { ok: true, distribution: rec };
}

function remove(owner, id) {
  return store.withFileLock(FILE, () => removeLocked(owner, id));
}
function removeLocked(owner, id) {
  const arr = loadAll();
  const i = arr.findIndex(x => x.owner === owner && x.id === id);
  if (i < 0) return { ok: false, code: 'DISTRIBUTION_NOT_FOUND', status: 404, msg: '分发包不存在或不属于当前账号' };
  const [rec] = arr.splice(i, 1); saveAll(arr);
  return { ok: true, id: rec.id };
}

module.exports = { FILE, CHANNELS, list, get, withUtm, buildVariants, create, updateVariant, remove };

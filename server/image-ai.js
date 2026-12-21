'use strict';
/* ============================================================
   image-ai.js — 内容工场 AI 图片（OpenAI Images 兼容中转站）
   - 只调用门户已保存的图片接口 Key（或同账号已配置中转站 Key 回退）；
   - 支持文生图 /images/generations 与参考图编辑 /images/edits；
   - 换背景、图片文字翻译必须基于商家上传的真实图片，不凭空生成商品主图；
   - 返回真实上游错误，不伪造图片；不自动发布到 Shopify。
   ============================================================ */
const store = require('./store');
const imageKey = require('./image-key');

const RUNS_FILE = 'image_ai_runs.json';
const DEFAULT_MODEL = 'gpt-image-2.6';
const ALLOWED_SIZES = ['1024x1024', '1024x1536', '1536x1024'];
const MAX_INPUT_DATA_URL = 14 * 1024 * 1024;
const PURPOSES = {
  cover: { label: '内容配图/封面', mode: 'generate' },
  background: { label: '换背景', mode: 'edit' },
  translate: { label: '图片文字翻译', mode: 'edit' }
};

function clean(v) { return String(v == null ? '' : v).trim(); }
function redact(s) {
  return String(s == null ? '' : s)
    .replace(/Bearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer ***')
    .replace(/\b(sk-[A-Za-z0-9_-]{6,})\b/g, 'sk-***');
}
function isHttpUrl(s) { return /^https?:\/\/[^\s<>"']+$/i.test(String(s || '')); }
function normalizeBase(baseUrl) {
  let s = clean(baseUrl).replace(/\/+$/, '');
  s = s.replace(/\/images\/(?:generations|edits)$/i, '');
  return s;
}
function imageModelOf(keyCfg, requested) {
  const req = clean(requested);
  if (req && /^[A-Za-z0-9._:-]{2,80}$/.test(req)) return req;
  const configured = clean(keyCfg && keyCfg.model);
  if (configured && /image|seedream|seeddream/i.test(configured)) return configured;
  return DEFAULT_MODEL;
}
function parseDataUrl(data) {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String(data || '').trim());
  if (!m) return null;
  const b64 = m[2].replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) return null;
    return { mime: m[1].toLowerCase(), data: buf };
  } catch (e) { return null; }
}
function extOf(mime) {
  if (/png/i.test(mime)) return 'png';
  if (/webp/i.test(mime)) return 'webp';
  return 'jpg';
}
function extractImage(j) {
  if (!j || typeof j !== 'object') return null;
  const arr = Array.isArray(j.data) ? j.data : (j.data ? [j.data] : []);
  const images = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.b64_json === 'string' && item.b64_json.trim()) {
      const mime = String(item.mime_type || item.mimeType || j.mime_type || j.mimeType || 'image/png').toLowerCase();
      const safeMime = /^image\/[a-z0-9.+-]+$/.test(mime) ? mime : 'image/png';
      images.push('data:' + safeMime + ';base64,' + item.b64_json.replace(/\s+/g, ''));
    } else if (typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
      images.push(item.url);
    }
  }
  return images;
}
function upstreamError(res, j, text) {
  const msg = (j && j.error && (j.error.message || j.error)) || (j && j.message) || text || '';
  const cleanMsg = redact(msg).slice(0, 260);
  if (res.status === 401 || res.status === 403) {
    return { ok: false, code: 'KEY_REJECTED', httpStatus: res.status, msg: '图片接口拒绝调用（HTTP ' + res.status + '）：' + cleanMsg };
  }
  return { ok: false, code: 'EXTERNAL_FAILED', httpStatus: res.status, msg: '图片接口返回错误（HTTP ' + res.status + '）：' + cleanMsg };
}
function recordRun(rec) {
  try {
    const rows = store.load(RUNS_FILE, []);
    rows.push(Object.assign({ id: 'IMG-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6), createdAt: new Date().toISOString() }, rec || {}));
    store.save(RUNS_FILE, rows.slice(-500), { redaction: true });
  } catch (e) { /* 记录失败不影响已生成结果 */ }
}

async function status(owner, deps) {
  const d = deps || {};
  const keyCfg = Object.prototype.hasOwnProperty.call(d, 'keyCfg') ? d.keyCfg : await (d.resolveKey || imageKey.resolveImageKey)(owner);
  const configured = !!(keyCfg && keyCfg.apiKey && keyCfg.baseUrl);
  return {
    ok: true, configured,
    source: configured ? (keyCfg.source || keyCfg.service || 'portal') : 'none',
    provider: configured ? (keyCfg.provider || '') : '',
    model: configured ? imageModelOf(keyCfg, d.model) : '',
    baseUrl: configured ? normalizeBase(keyCfg.baseUrl) : '',
    fallbackTextKey: !!(configured && keyCfg.source === 'global_ai_fallback'),
    purposes: Object.keys(PURPOSES).map(k => ({ id: k, label: PURPOSES[k].label, mode: PURPOSES[k].mode })),
    sizes: ALLOWED_SIZES.slice(),
    boundary: configured
      ? (keyCfg.source === 'global_ai_fallback'
        ? '当前使用同账号中转站文本 Key 回退调用图片接口；若中转站分组未开启图片生成，上游会返回 403，不会伪造图片。建议在门户「套图工场图片模型」保存独立的图片模型 Key。'
        : '使用门户已保存的图片模型 Key 调用 OpenAI Images 兼容接口；生成图仅供内容配图/辅助编辑，人工核对后才能使用。')
      : '尚未配置图片模型 Key：请到规芯门户「模型接入 → 套图工场图片模型」录入并测试通过后使用。'
  };
}

async function generate(input, deps) {
  const b = input || {};
  const d = deps || {};
  const purposeId = clean(b.purpose) || 'cover';
  const purpose = PURPOSES[purposeId] || PURPOSES.cover;
  const mode = b.mode === 'edit' || purpose.mode === 'edit' ? 'edit' : 'generate';
  const prompt = clean(b.prompt).slice(0, 4000);
  if (!prompt) return { ok: false, code: 'INVALID', msg: '请填写图片提示词或修改要求' };
  if (purposeId === 'cover' && mode === 'generate' && /主图|main|primary/i.test(clean(b.target))) {
    return { ok: false, code: 'INVALID', msg: '商品主图必须使用商家真实原图；纯文生图只能用于内容配图、场景图或封面' };
  }
  const keyCfg = Object.prototype.hasOwnProperty.call(d, 'keyCfg') ? d.keyCfg : await (d.resolveKey || imageKey.resolveImageKey)(d.owner || b.owner);
  if (!keyCfg || !keyCfg.apiKey || !isHttpUrl(keyCfg.baseUrl)) {
    return { ok: false, code: 'KEY_REQUIRED', msg: '尚未配置图片模型 Key：请到规芯门户「模型接入 → 套图工场图片模型」录入并测试通过后使用' };
  }
  const base = normalizeBase(keyCfg.baseUrl);
  const model = imageModelOf(keyCfg, d.model || b.model);
  const size = ALLOWED_SIZES.includes(clean(b.size)) ? clean(b.size) : '1024x1024';
  const n = Math.max(1, Math.min(4, Math.floor(Number(b.n) || 1)));
  const timeout = Math.max(15000, Math.min(Number(d.timeoutMs) || Number(process.env.OPC_IMAGE_AI_TIMEOUT_MS) || 120000, 180000));
  const fetchImpl = d.fetchImpl || global.fetch;
  const startedAt = Date.now();
  try {
    let res, j, text;
    if (mode === 'generate') {
      res = await fetchImpl(base + '/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + keyCfg.apiKey },
        body: JSON.stringify({ model, prompt, size, n, response_format: 'b64_json' }),
        signal: AbortSignal.timeout(timeout)
      });
      text = await res.text();
      try { j = JSON.parse(text); } catch (e) { j = null; }
    } else {
      const source = clean(b.image);
      if (!source) return { ok: false, code: 'INVALID', msg: '换背景或图片文字翻译必须上传一张真实原图' };
      if (source.length > MAX_INPUT_DATA_URL) return { ok: false, code: 'PAYLOAD_TOO_LARGE', msg: '上传图片过大，请压缩到 10 MB 以内再试' };
      const parsed = parseDataUrl(source);
      if (!parsed) return { ok: false, code: 'INVALID', msg: '原图必须是 JPG、PNG 或 WebP 的 data URL' };
      const form = new FormData();
      form.append('model', model);
      form.append('prompt', prompt);
      form.append('size', size);
      form.append('n', String(n));
      form.append('image', new Blob([parsed.data], { type: parsed.mime }), 'source.' + extOf(parsed.mime));
      if (b.mask) {
        const maskSrc = clean(b.mask);
        if (maskSrc.length > MAX_INPUT_DATA_URL) return { ok: false, code: 'PAYLOAD_TOO_LARGE', msg: '蒙版图片过大，请压缩后重试' };
        const mp = parseDataUrl(maskSrc);
        if (mp) form.append('mask', new Blob([mp.data], { type: mp.mime }), 'mask.' + extOf(mp.mime));
      }
      res = await fetchImpl(base + '/images/edits', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + keyCfg.apiKey },
        body: form,
        signal: AbortSignal.timeout(timeout)
      });
      text = await res.text();
      try { j = JSON.parse(text); } catch (e) { j = null; }
    }
    if (!res.ok) {
      const err = upstreamError(res, j, text);
      recordRun({ owner: d.owner || b.owner || '', purpose: purposeId, mode, model, size, n, ok: false, code: err.code, httpStatus: res.status, latencyMs: Date.now() - startedAt, source: keyCfg.source || keyCfg.service });
      return err;
    }
    const images = extractImage(j);
    if (!images.length) {
      recordRun({ owner: d.owner || b.owner || '', purpose: purposeId, mode, model, size, n, ok: false, code: 'EMPTY_OUTPUT', latencyMs: Date.now() - startedAt, source: keyCfg.source || keyCfg.service });
      return { ok: false, code: 'EMPTY_OUTPUT', msg: '图片接口返回成功但没有图片数据，系统没有生成可用图片' };
    }
    recordRun({ owner: d.owner || b.owner || '', purpose: purposeId, mode, model, size, n: images.length, ok: true, latencyMs: Date.now() - startedAt, source: keyCfg.source || keyCfg.service });
    return {
      ok: true, image: images[0], images, purpose: purposeId, mode, prompt,
      meta: {
        provider: keyCfg.provider || '', service: keyCfg.service || 'image', source: keyCfg.source || keyCfg.service || 'portal',
        model, size, n: images.length, latencyMs: Date.now() - startedAt,
        aiGenerated: true, note: 'AI 生成/编辑图仅供内容配图与辅助编辑，必须人工核对，不得冒充商品实拍、检测报告、认证或原文；系统不自动发布到 Shopify。'
      }
    };
  } catch (e) {
    recordRun({ owner: d.owner || b.owner || '', purpose: purposeId, mode, model, size, n, ok: false, code: 'EXTERNAL_FAILED', latencyMs: Date.now() - startedAt, source: keyCfg.source || keyCfg.service });
    return { ok: false, code: 'EXTERNAL_FAILED', msg: '图片接口请求失败或超时：' + redact(String(e && e.message || e).slice(0, 180)) };
  }
}

function listRuns(owner) {
  const rows = store.load(RUNS_FILE, []);
  return rows.filter(x => !owner || x.owner === owner).slice(-50).reverse();
}

module.exports = {
  DEFAULT_MODEL, ALLOWED_SIZES, PURPOSES,
  normalizeBase, imageModelOf, parseDataUrl, extractImage, redact,
  status, generate, listRuns
};

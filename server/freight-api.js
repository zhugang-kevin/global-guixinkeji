// ============================================================
// freight-api.js — 货代运费查询 API 对接骨架（4PX / 云途 / 燕文）
// ------------------------------------------------------------
// 重要（反"忽悠"声明）：
//   货代大多提供运费试算/查价 API，但都需要账号 + API key，
//   且各家端点/签名方式不同。本文件在未配置凭证时【明确返回
//   NO_CREDENTIAL】，绝不返回任何编造的费率或假响应。
//   真实接入时，请按各货代开发者文档补全 queryQuote 内的 HTTP 调用。
// ============================================================
'use strict';

// 已知货代（端点/凭证变量名待按各官方文档确认）
const PROVIDERS = {
  '4PX': { name: '4PX 递四方', endpointHint: '4PX 开发者中心创建应用获取 key；查价端点待接入' },
  '云途': { name: '云途物流', endpointHint: '云途 API 账号；查价端点待接入' },
  '燕文': { name: '燕文物流', endpointHint: '燕文开放平台 key；查价端点待接入' }
};

function envKeyFor(provider) {
  return 'FREIGHT_API_KEY_' + String(provider || '').toUpperCase().replace(/[^A-Z0-9]/g, '_');
}

// 承运商名称大小写不敏感（用户会写 "4px" / "4PX" / "云途"）
function resolveProvider(provider) {
  const raw = String(provider === undefined || provider === null ? '' : provider).trim();
  if (!raw) return null;
  if (Object.prototype.hasOwnProperty.call(PROVIDERS, raw)) return raw;
  const key = raw.toLowerCase();
  for (const p in PROVIDERS) if (p.toLowerCase() === key) return p;
  return null;
}

function getCreds(provider) {
  return process.env[envKeyFor(provider)] || '';
}

// 真实查价：云途已按官方 OpenAPI 实现（需当前商家自己的凭证）；
// 4PX / 燕文仍保持诚实骨架，凭证就绪前明确返回 NO_CREDENTIAL / NOT_IMPLEMENTED。
async function queryQuote({ provider, service, weightKg, toCountry, owner, postalCode, packageType, pieces, length, width, height }) {
  const pid = resolveProvider(provider);
  if (!pid) {
    return { ok: false, code: 'UNKNOWN_PROVIDER', msg: '未知承运商: ' + provider + '（支持: ' + Object.keys(PROVIDERS).join('/') + '）' };
  }
  if (pid === '云途') {
    const vault = require('./yunexpress-vault');
    const creds = owner ? vault.resolve(owner) : null;
    if (!creds) {
      return {
        ok: false,
        code: 'NO_CREDENTIAL',
        msg: '未配置当前商家的云途开放平台凭证（请先在「发货与物流 → 云途官方连接」保存 environment / appId / appSecret / sourceKey）',
        hint: '云途查价使用 openapi.yunexpress.cn / openapi-sbx.yunexpress.cn 官方运费试算服务；凭证按商家独立加密保存'
      };
    }
    const api = require('./yunexpress-api');
    const input = {
      country_code: String(toCountry || '').trim().toUpperCase(),
      weight: Number(weightKg),
      weight_unit: 'KG'
    };
    if (postalCode) input.postal_code = String(postalCode).trim();
    if (packageType) input.package_type = String(packageType).trim().toUpperCase();
    if (pieces !== undefined && pieces !== null && pieces !== '') input.pieces = Number(pieces);
    if (length !== undefined && length !== null && length !== '') input.length = Number(length);
    if (width !== undefined && width !== null && width !== '') input.width = Number(width);
    if (height !== undefined && height !== null && height !== '') input.height = Number(height);
    const r = await api.trialFreight(owner, input);
    if (!r.ok) return r;
    let quotes = r.quotes || [];
    const wanted = String(service || '').trim();
    if (wanted) {
      const exact = quotes.filter(q => q && (q.product_code === wanted || q.product_name === wanted));
      if (exact.length) quotes = exact;
    }
    return {
      ok: true, provider: '云途', carrier: '云途', official: true, environment: r.environment,
      quotes, count: quotes.length, costCny: null,
      currency: quotes[0] && quotes[0].currency ? quotes[0].currency : null,
      note: '来自云途官方运费试算服务，金额与币种以官方返回为准；系统不做汇率换算，也不把试算价当成最终扣费。',
      verified: true, placeholder: false
    };
  }
  const key = getCreds(pid);
  if (!key) {
    return {
      ok: false,
      code: 'NO_CREDENTIAL',
      msg: '未配置 ' + pid + ' 的 API key（请设置环境变量 ' + envKeyFor(pid) + '）',
      hint: PROVIDERS[pid].endpointHint
    };
  }
  // TODO: 凭证已就绪，按官方文档实现：构造请求 → 签名 → 解析费率。
  return {
    ok: false,
    code: 'NOT_IMPLEMENTED',
    msg: pid + ' 真实查价端点待按官方文档接入（凭证已就绪）',
    hint: PROVIDERS[pid].endpointHint
  };
}

module.exports = { queryQuote, PROVIDERS, getCreds, envKeyFor, resolveProvider };

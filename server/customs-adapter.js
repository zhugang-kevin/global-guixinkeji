// ============================================================
// customs-adapter.js — 9610 外部申报适配器
// ------------------------------------------------------------
// 边界：
//   · 只负责把报关批次转成规范报文、调用已配置的外部申报通道、解析官方回执；
//   · 没有配置外部通道时明确返回 NO_CREDENTIAL，不发起网络请求、不伪造回执；
//   · 不记录认证 Token；请求/响应原始报文由上层保存在批次提交历史中；
//   · 支持报关行/外综服 HTTP（模式 A）与单一窗口/电子口岸 HTTP 网关（模式 B）。
// 真实服务商接入时，如官方字段/格式不同，只替换序列化或回执别名，不改变状态机。
// ============================================================
'use strict';

const ADAPTER_VERSION = 'guixin-9610-adapter-v1';
const MAX_RAW = 32768;

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function clip(s, n) { s = String(s == null ? '' : s); return s.length > (n || MAX_RAW) ? s.slice(0, n || MAX_RAW) : s; }
function finiteNum(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }

function config(opts) {
  const env = (opts && opts.env) || process.env;
  const mode = trim(env.CUSTOMS_DECLARATION_MODE || 'manual').toLowerCase();
  if (mode === 'broker_http') {
    const url = trim(env.CUSTOMS_BROKER_URL);
    const token = trim(env.CUSTOMS_BROKER_TOKEN);
    return {
      mode: 'broker_http', label: '报关行 / 外综服 HTTP API',
      format: trim(env.CUSTOMS_BROKER_FORMAT) || 'json', endpoint: url, token,
      timeoutMs: Math.max(1000, finiteNum(env.CUSTOMS_BROKER_TIMEOUT_MS, 15000)),
      configured: !!(url && token)
    };
  }
  if (mode === 'single_window_http') {
    const url = trim(env.CUSTOMS_SINGLE_WINDOW_URL);
    const token = trim(env.CUSTOMS_SINGLE_WINDOW_TOKEN);
    return {
      mode: 'single_window_http', label: '单一窗口 / 电子口岸 HTTP 网关',
      format: trim(env.CUSTOMS_SINGLE_WINDOW_FORMAT) || 'xml', endpoint: url, token,
      timeoutMs: Math.max(1000, finiteNum(env.CUSTOMS_SINGLE_WINDOW_TIMEOUT_MS, 20000)),
      configured: !!(url && token)
    };
  }
  return {
    mode: 'manual', label: '未配置外部申报通道', format: 'json',
    endpoint: '', token: '', timeoutMs: 15000, configured: false
  };
}

function adapterStatus(opts) {
  const c = config(opts);
  return {
    ok: true,
    mode: c.mode,
    label: c.label,
    configured: c.configured,
    format: c.format,
    version: ADAPTER_VERSION,
    hint: c.configured
      ? '外部申报通道已配置：提交成功且返回官方回执号后才会记录为已申报/已放行。'
      : '未配置外部申报通道：请导出清单交报关行；收到官方回执后可在记录里人工录入回执号。'
  };
}

function xmlEscape(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function xmlDecode(v) {
  return String(v == null ? '' : v)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function buildDeclarationMessage(batch) {
  const b = batch || {};
  const items = (Array.isArray(b.items) ? b.items : []).map((it, index) => {
    const qty = Number(it.qty) || 0;
    const amount = Number(it.amountUsd) || 0;
    const unitPrice = it.unitPrice !== undefined && it.unitPrice !== null && it.unitPrice !== ''
      ? Number(it.unitPrice) : (qty > 0 ? Math.round((amount / qty) * 100) / 100 : 0);
    return {
      lineNo: index + 1,
      orderNo: trim(it.orderNo),
      trackingNo: trim(it.trackingNo) || trim((b.trackingNos || []).join(';')),
      sku: trim(it.sku),
      hsCode: trim(it.hsCode),
      nameCn: trim(it.nameCn),
      nameEn: trim(it.nameEn),
      model: trim(it.model),
      brand: trim(it.brand),
      qty,
      unit: trim(it.unit) || '件',
      unitPrice: finiteNum(unitPrice, 0),
      amountUsd: amount,
      currency: trim(it.currency) || trim(b.currency) || 'USD',
      originCountry: trim(it.originCountry) || trim(b.originCountry),
      destCountry: trim(it.destCountry) || trim(b.batchDestCountry),
      weightKg: finiteNum(it.weightKg, 0),
      grossWeightKg: it.grossWeightKg === undefined || it.grossWeightKg === null || it.grossWeightKg === '' ? null : finiteNum(it.grossWeightKg, null),
      licenseNo: trim(it.licenseNo) || trim(b.licenseNo)
    };
  });
  return {
    messageVersion: ADAPTER_VERSION,
    regulatoryMode: '9610',
    generatedAt: new Date().toISOString(),
    batchNo: trim(b.batchNo),
    declareDate: trim(b.declareDate),
    declareType: trim(b.declareType) || '清单核放',
    carrier: trim(b.carrier),
    header: {
      domesticConsignor: trim(b.domesticConsignor),
      domesticConsignorCode: trim(b.domesticConsignorCode),
      overseasConsignee: trim(b.overseasConsignee),
      overseasAddress: trim(b.overseasAddress),
      ecommerceEnterprise: trim(b.ecommerceEnterprise),
      ecommercePlatform: trim(b.ecommercePlatform),
      logisticsEnterprise: trim(b.logisticsEnterprise),
      tradeCountry: trim(b.tradeCountry),
      originCountry: trim(b.originCountry),
      batchDestCountry: trim(b.batchDestCountry),
      transportMode: trim(b.transportMode),
      tradeTerms: trim(b.tradeTerms),
      currency: trim(b.currency) || 'USD',
      grossWeightKg: finiteNum(b.grossWeightKg, 0),
      packageCount: finiteNum(b.packageCount, 0),
      packageType: trim(b.packageType),
      invoiceNo: trim(b.invoiceNo),
      contractNo: trim(b.contractNo),
      destinationPort: trim(b.destinationPort),
      licenseNo: trim(b.licenseNo),
      marks: trim(b.marks)
    },
    totals: {
      totalQty: finiteNum(b.totalQty, 0),
      totalWeightKg: finiteNum(b.totalWeightKg, 0),
      totalAmountUsd: finiteNum(b.totalAmountUsd, 0),
      totalGrossWeightKg: b.totalGrossWeightKg === null || b.totalGrossWeightKg === undefined ? null : finiteNum(b.totalGrossWeightKg, null)
    },
    items
  };
}

function serializeXml(msg) {
  const h = msg.header || {};
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<CustomsDeclaration messageVersion="' + xmlEscape(msg.messageVersion) + '" regulatoryMode="9610">',
    '  <BatchNo>' + xmlEscape(msg.batchNo) + '</BatchNo>',
    '  <DeclareDate>' + xmlEscape(msg.declareDate) + '</DeclareDate>',
    '  <DeclareType>' + xmlEscape(msg.declareType) + '</DeclareType>',
    '  <Carrier>' + xmlEscape(msg.carrier) + '</Carrier>',
    '  <Header>'
  ];
  for (const k of Object.keys(h)) {
    const v = h[k];
    if (v === null || v === undefined) continue;
    lines.push('    <' + k + '>' + xmlEscape(v) + '</' + k + '>');
  }
  lines.push('  </Header>', '  <Totals>');
  for (const k of Object.keys(msg.totals || {})) {
    const v = msg.totals[k];
    if (v === null || v === undefined) continue;
    lines.push('    <' + k + '>' + xmlEscape(v) + '</' + k + '>');
  }
  lines.push('  </Totals>', '  <Items>');
  for (const it of msg.items || []) {
    lines.push('    <Item>');
    for (const k of Object.keys(it)) {
      const v = it[k];
      if (v === null || v === undefined) continue;
      lines.push('      <' + k + '>' + xmlEscape(v) + '</' + k + '>');
    }
    lines.push('    </Item>');
  }
  lines.push('  </Items>', '</CustomsDeclaration>');
  return lines.join('\n');
}

function serializeMessage(msg, format) {
  return String(format || 'json').toLowerCase() === 'xml'
    ? serializeXml(msg)
    : JSON.stringify(msg, null, 2);
}

function firstValue(sources, keys) {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    for (const k of keys) {
      const v = src[k];
      if (v !== undefined && v !== null && String(v).trim() !== '') return v;
    }
  }
  return '';
}

function parseXmlFields(text) {
  const out = {};
  const pick = (target, names) => {
    for (const name of names) {
      const m = new RegExp('<' + name + '[^>]*>([\\s\\S]*?)<\\/' + name + '>', 'i').exec(text);
      if (m) { out[target] = xmlDecode(m[1]).trim(); return; }
    }
  };
  pick('receiptNo', ['receiptNo', 'officialReceiptNo', 'declarationNo', 'entryNo', 'declNo']);
  pick('status', ['status', 'receiptStatus', 'state']);
  pick('declaredAt', ['declaredAt', 'submittedAt', 'declarationTime']);
  pick('releasedAt', ['releasedAt', 'releaseTime']);
  pick('message', ['message', 'msg', 'error', 'detail']);
  return Object.keys(out).length ? out : null;
}

function parseReceipt(body, httpStatus) {
  let parsed = body;
  if (typeof body === 'string') {
    const text = body.trim();
    try { parsed = JSON.parse(text); }
    catch (e) {
      const x = parseXmlFields(text);
      if (!x) return { ok: false, error: { code: 'INVALID_RESPONSE_BODY', message: '外部响应不是可识别的 JSON/XML 回执' } };
      parsed = x;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: { code: 'INVALID_RESPONSE_BODY', message: '外部响应为空或格式错误' } };
  }
  const nested = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : null;
  const sources = [nested, parsed];
  const receiptNo = trim(firstValue(sources, ['receiptNo', 'officialReceiptNo', 'declarationNo', 'entryNo', 'declNo'])).slice(0, 160);
  const rawStatus = trim(firstValue(sources, ['receiptStatus', 'status', 'state'])).toLowerCase();
  const statusMap = {
    submitted: 'submitted', accepted: 'submitted', declared: 'submitted',
    released: 'released', cleared: 'released', passed: 'released',
    rejected: 'rejected', failed: 'rejected', error: 'rejected'
  };
  const status = statusMap[rawStatus] || '';
  const message = trim(firstValue(sources, ['message', 'msg', 'error', 'detail'])).slice(0, 500);
  if (!receiptNo) return { ok: false, error: { code: 'RECEIPT_NO_MISSING', message: message || '外部响应缺少官方回执号' } };
  if (!status || status === 'rejected') {
    return { ok: false, error: { code: 'OFFICIAL_STATUS_INVALID', message: message || ('外部回执状态不可接受：' + (rawStatus || '缺失')) } };
  }
  const toIso = v => {
    const s = trim(v); if (!s) return '';
    const t = Date.parse(s);
    return Number.isFinite(t) ? new Date(t).toISOString() : '';
  };
  const declaredAt = toIso(firstValue(sources, ['declaredAt', 'submittedAt', 'declarationTime', 'declarationDate'])) || new Date().toISOString();
  const releasedAtRaw = toIso(firstValue(sources, ['releasedAt', 'releaseTime', 'releaseDate']));
  const releasedAt = status === 'released' ? (releasedAtRaw || declaredAt) : (releasedAtRaw || null);
  return {
    ok: true,
    receipt: {
      receiptNo, status,
      declaredAt,
      releasedAt,
      message,
      rawStatus,
      providerStatus: httpStatus || 200
    }
  };
}

async function submitDeclaration(batch, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const cfg = config({ env });
  if (!cfg.configured) {
    return {
      ok: false, code: 'NO_CREDENTIAL', mode: cfg.mode,
      msg: '未配置外部申报通道，未提交任何申报；请导出清单交报关行，取得官方回执后再人工录入。',
      hint: adapterStatus({ env }).hint
    };
  }
  const message = buildDeclarationMessage(batch);
  const requestText = serializeMessage(message, cfg.format);
  const idempotencyKey = 'guixin-9610-' + (trim(batch && batch.batchNo) || 'unknown');
  const headers = {
    'Accept': 'application/json',
    'Content-Type': cfg.format === 'xml' ? 'application/xml; charset=utf-8' : 'application/json; charset=utf-8',
    'Idempotency-Key': idempotencyKey,
    'X-Guixin-Adapter': ADAPTER_VERSION
  };
  if (cfg.token) headers.Authorization = 'Bearer ' + cfg.token;
  const fetchImpl = o.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, code: 'EXTERNAL_FAILED', mode: cfg.mode, requestText, responseText: '', httpStatus: 0, msg: '运行环境不支持外部 HTTP 调用' };
  }
  let res;
  let responseText = '';
  try {
    res = await fetchImpl(cfg.endpoint, {
      method: 'POST', headers, body: requestText,
      redirect: 'error', signal: AbortSignal.timeout(cfg.timeoutMs)
    });
    responseText = await res.text();
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return {
      ok: false, code: 'EXTERNAL_FAILED', mode: cfg.mode,
      requestText, responseText: clip(responseText), httpStatus: 0,
      error: { name: (e && e.name) || 'Error', message: clip((e && e.message) || e, 500) },
      msg: timedOut ? '外部申报通道请求超时，未取得回执；批次保持草稿，可重试或人工录入回执。' : '外部申报通道请求失败，未取得回执；批次保持草稿，可重试或人工录入回执。'
    };
  }
  if (!res || !res.ok) {
    const status = res ? res.status : 0;
    let detail = null;
    try { detail = JSON.parse(responseText); } catch (e) { detail = null; }
    return {
      ok: false, code: 'EXTERNAL_REJECTED', mode: cfg.mode,
      requestText, responseText: clip(responseText), httpStatus: status,
      error: { httpStatus: status, details: detail || clip(responseText, 500) },
      msg: '外部申报通道返回错误（HTTP ' + status + '），未取得官方回执；批次保持草稿。'
    };
  }
  const parsed = parseReceipt(responseText, res.status);
  if (!parsed.ok) {
    return {
      ok: false, code: 'EXTERNAL_RECEIPT_INVALID', mode: cfg.mode,
      requestText, responseText: clip(responseText), httpStatus: res.status,
      error: parsed.error,
      msg: '外部申报通道响应缺少有效官方回执号或官方状态，未改变批次状态。'
    };
  }
  return {
    ok: true, mode: cfg.mode, format: cfg.format,
    requestText, responseText: clip(responseText), httpStatus: res.status,
    idempotencyKey, receipt: parsed.receipt
  };
}

module.exports = {
  ADAPTER_VERSION, config, adapterStatus, buildDeclarationMessage,
  serializeMessage, parseReceipt, submitDeclaration
};

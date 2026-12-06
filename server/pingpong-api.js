// ============================================================
// pingpong-api.js — PingPong 开放平台 API 对接骨架
// ------------------------------------------------------------
// 重要（反"忽悠"声明）：
//   PingPong 提供开放平台 API（交易明细 / 对账单下载）。
//   每个客户必须在规芯门户「收款账户」里录入自己的
//   PingPong 商户号 / Client ID / Client Secret。
//   本文件未拿到当前客户账户时【明确返回 NO_CREDENTIAL】，
//   即使拿到账户也不会编造对账单或假响应。
// ============================================================
'use strict';

const accountClient = require('./account-client');

function getCreds(account) {
  const f = (account && account.fields) || {};
  return {
    environment: f.environment || 'production',
    appId: f.appId || '',
    appSecret: f.appSecret || '',
    clientId: f.clientId || ''
  };
}

function hasCreds(over) {
  const c = getCreds(over);
  return !!(c.appId && c.appSecret);
}

// 拉取对账单：仅使用当前 owner 在门户登记的账户；不使用平台共用环境变量。
async function fetchStatements({ from, to, owner } = {}) {
  const account = await accountClient.resolveCollection(owner, 'global', 'pingpong');
  if (!account) {
    return {
      ok: false,
      code: 'NO_CREDENTIAL',
      msg: '当前账号还没有录入自己的 PingPong 收款账户',
      hint: '登录规芯门户 → 收款账户 → 选择 PingPong，填写商户号与开放平台凭证'
    };
  }
  if (!hasCreds(account)) {
    return {
      ok: false,
      code: 'NO_CREDENTIAL',
      msg: 'PingPong 账户缺少开放平台 appId / appSecret',
      hint: '请到规芯门户「收款账户」补齐后点「验证」'
    };
  }
  if (account.status !== 'verified') {
    return {
      ok: false,
      code: 'ACCOUNT_UNVERIFIED',
      msg: 'PingPong 账户还没有通过官方接口验证',
      hint: '请到规芯门户「收款账户」点「验证」，通过后再同步'
    };
  }
  // 官方公开文档提供 token、账户信息、入账审核等接口，但未提供按日期批量下载
  // 对账单的接口；不编造 endpoint。批量对账继续走 CSV 导入。
  return {
    ok: false,
    code: 'NOT_IMPLEMENTED',
    msg: 'PingPong 公开 API 未提供批量对账单下载；请使用 CSV 导入对账',
    hint: '门户已验证你的 appId/appSecret；对账单请在 PingPong 后台导出 CSV 后导入'
  };
}

module.exports = { fetchStatements, getCreds, hasCreds };

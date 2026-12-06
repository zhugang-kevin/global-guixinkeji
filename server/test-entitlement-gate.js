/* 外贸系统统一授权门禁：entitled=false 必须 NOT_ENTITLED；true 不得误拦。
   直接调用 auth-core 的真实 checkSsoEntitlement，只把 fetch 换成 stub，不联网。 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "global-ent-"));
process.env.OPC_DATA_DIR = tmp;
process.env.NODE_ENV = "test";
process.env.SSO_SECRET = "test-sso";
process.env.IDENTITY_URL = "http://identity.test";

const auth = require("./auth-core");
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log("  ✓ " + n); } else { fail++; console.log("  ✗ " + n + (d !== undefined ? "   [" + JSON.stringify(d) + "]" : "")); } };

let calls = [];
function stub(entitled) {
  global.fetch = async (url, opts) => {
    let body = {};
    try { body = JSON.parse((opts && opts.body) || "{}"); } catch (e) {}
    calls.push(body);
    return { ok: true, status: 200, json: async () => ({ ok: true, entitled: !!entitled }) };
  };
}

(async () => {
  const user = { username: "customer@example.com", role: "user" };
  stub(false);
  const s1 = auth.issueSession(user, true, { ssoEmail: "customer@example.com", ssoCheckedAt: 0, dataOwner: "customer@example.com" });
  const r1 = await auth.checkSsoEntitlement(s1.token);
  ok(r1.ok === false && r1.code === "NOT_ENTITLED", "entitled=false → NOT_ENTITLED", r1);
  ok(!auth.sessionInfo(s1.token) || !auth.sessionInfo(s1.token).ok, "未授权会话已被吊销", auth.sessionInfo(s1.token));

  stub(true);
  const s2 = auth.issueSession(user, true, { ssoEmail: "customer@example.com", ssoCheckedAt: 0, dataOwner: "customer@example.com" });
  const r2 = await auth.checkSsoEntitlement(s2.token);
  ok(r2.ok === true, "entitled=true → 放行", r2);
  ok(calls.length > 0 && calls[calls.length - 1].app === "global", "默认按 global 域名复查", calls);

  // 同一会话先过了 global，ecom 仍必须单独复查，不能靠 10 秒缓存跳过。
  calls = [];
  const r3 = await auth.checkSsoEntitlement(s2.token, "ecom");
  ok(r3.ok === true && calls.length === 1 && calls[0].app === "ecom", "ecom 域名单独复查", calls);
  calls = [];
  await auth.checkSsoEntitlement(s2.token, "ecom");
  ok(calls.length === 0, "ecom 复查结果按域名缓存 10 秒", calls);

  stub(false);
  const s3 = auth.issueSession(user, true, { ssoEmail: "customer@example.com", ssoCheckedAt: 0, dataOwner: "customer@example.com" });
  const r4 = await auth.checkSsoEntitlement(s3.token, "ecom");
  ok(r4.ok === false && r4.code === "NOT_ENTITLED", "ecom 未开通 → NOT_ENTITLED", r4);

  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  console.log("\n结果：PASS " + pass + " / FAIL " + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("异常：" + (e && e.stack || e)); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (x) {} process.exit(1); });

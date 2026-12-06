/* 硅基流动 / 阶跃星辰适配器：真实 HTTP 请求 + 独立 provider 标签。 */
"use strict";
const http = require("http");
const AI = require("./ai-core");
const packs = require("./rulepack-core");

let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log("  ✓ " + n); }
  else { fail++; console.log("  ✗ " + n + (d === undefined ? "" : "   [" + JSON.stringify(d).slice(0, 240) + "]")); }
};

(async () => {
  const seen = [];
  const stub = http.createServer((req, res) => {
    let body = "";
    req.on("data", d => { body += d; });
    req.on("end", () => {
      seen.push({ url: req.url, auth: req.headers.authorization || "", body: JSON.parse(body || "{}") });
      res.writeHead(200, { "content-type": "application/json", "connection": "close" });
      res.end(JSON.stringify({
        model: JSON.parse(body || "{}").model,
        choices: [{ message: { content: '{"title":"Adapter Test","desc":"Adapter description for test.","tags":["test"]}' } }],
        usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 }
      }));
    });
  });
  await new Promise(r => stub.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + stub.address().port + "/v1";

  for (const provider of ["siliconflow", "stepfun"]) {
    const cfg = { provider, baseUrl: base, model: provider + "-model", apiKey: "sk-" + provider };
    const ps = AI.providerStatus(cfg);
    ok(ps.activeProvider === provider && ps.adapter.id === provider, provider + " 使用显式适配器", ps);
    const r = await AI.callMinimax({ title: "Handmade Shawl", desc: "hand woven shawl" }, "en-US", "warm", packs.defaultPack(), cfg);
    const s = seen[seen.length - 1];
    ok(r.ok === true && r.listing.title === "Adapter Test", provider + " 真实请求返回可用结果", r);
    ok(s.url === "/v1/chat/completions", provider + " 请求路径正确", s.url);
    ok(s.auth === "Bearer sk-" + provider, provider + " 使用客户 Key Bearer 鉴权", s.auth);
  }
  ok(!!AI.ADAPTERS.siliconflow && !!AI.ADAPTERS.stepfun, "两个适配器已注册");
  ok(AI.providerStatus({ provider: "siliconflow" }).activeProvider === "rules", "无 Key 时不伪装已配置");

  await new Promise(r => stub.close(r));
  console.log("\n结果：PASS " + pass + " / FAIL " + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

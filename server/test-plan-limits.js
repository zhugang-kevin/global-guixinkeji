/* 店铺数套餐硬约束：启航版 1 / 成长版 3 / 专业版 10，额外店铺可叠加；超出必须拒绝。 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "guixin-plan-"));
process.env.OPC_DATA_DIR = tmp;
fs.writeFileSync(path.join(tmp, "users.json"), JSON.stringify([
  { username: "starter@test.local", plan: "starter" },
  { username: "pro@test.local", plan: "pro" },
  { username: "flagship@test.local", plan: "flagship" }
]), "utf8");

const stores = require("./store-core");
const planLimits = require("./plan-limits");
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra !== undefined ? "   [" + JSON.stringify(extra) + "]" : "")); }
}

function add(owner, i) {
  return stores.addStore({ name: "店" + i, platform: "amazon", status: "active" }, owner);
}

for (const [owner, limit] of [["starter@test.local", 1], ["pro@test.local", 3], ["flagship@test.local", 10]]) {
  console.log("\n── " + owner + " 上限 " + limit + " ──");
  for (let i = 1; i <= limit; i++) {
    const r = add(owner, i);
    if (!r.ok) ok(false, "第 " + i + " 家店应成功", r);
  }
  const over = add(owner, limit + 1);
  ok(over.ok === false && over.code === "PLAN_LIMIT_STORES", "第 " + (limit + 1) + " 家店被拒绝", over);
}

for (let i = 1; i <= 1; i++) {
  const r = add("unknown@test.local", i);
  if (!r.ok) ok(false, "未登记套餐第 " + i + " 家应成功", r);
}
const unknown2 = add("unknown@test.local", 2);
ok(unknown2.ok === false && unknown2.code === "PLAN_LIMIT_STORES", "未登记套餐第 2 家被拒绝", unknown2);

// 额外店铺：启航版 1 + 2 = 3 家；写回 users.json 后立刻生效
const users = JSON.parse(fs.readFileSync(path.join(tmp, "users.json"), "utf8"));
users.find(u => u.username === "starter@test.local").extraStores = 2;
fs.writeFileSync(path.join(tmp, "users.json"), JSON.stringify(users), "utf8");
ok(planLimits.limitsFor("starter@test.local").stores === 3 && planLimits.limitsFor("starter@test.local").extraStores === 2, "额外店铺叠加到套餐店铺上限", planLimits.limitsFor("starter@test.local"));
ok(add("starter@test.local", 2).ok === true && add("starter@test.local", 3).ok === true, "加购 2 家后可再建 2 家店");
const extraOver = add("starter@test.local", 4);
ok(extraOver.ok === false && extraOver.code === "PLAN_LIMIT_STORES", "额外店铺用完后仍被拒绝", extraOver);

fs.rmSync(tmp, { recursive: true, force: true });
console.log("\n结果：PASS " + pass + " / FAIL " + fail);
process.exit(fail ? 1 : 0);

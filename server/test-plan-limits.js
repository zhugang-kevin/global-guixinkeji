/* 店铺数套餐硬约束：starter=3 / pro=10 / flagship=30，超出必须拒绝。
   不依赖真实服务器；用临时数据目录和真实 store-core。 */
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
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; console.log("  ✗ " + name + (extra !== undefined ? "   [" + JSON.stringify(extra) + "]" : "")); }
}

function add(owner, i) {
  return stores.addStore({ name: "店" + i, platform: "amazon", status: "active" }, owner);
}

for (const [owner, limit] of [["starter@test.local", 3], ["pro@test.local", 10], ["flagship@test.local", 30]]) {
  console.log("\n── " + owner + " 上限 " + limit + " ──");
  for (let i = 1; i <= limit; i++) {
    const r = add(owner, i);
    if (!r.ok) ok(false, "第 " + i + " 家店应成功", r);
  }
  const over = add(owner, limit + 1);
  ok(over.ok === false && over.code === "PLAN_LIMIT_STORES", "第 " + (limit + 1) + " 家店被拒绝", over);
}

for (let i = 1; i <= 3; i++) {
  const r = add("unknown@test.local", i);
  if (!r.ok) ok(false, "未登记套餐第 " + i + " 家应成功", r);
}
const unknown4 = add("unknown@test.local", 4);
ok(unknown4.ok === false && unknown4.code === "PLAN_LIMIT_STORES", "未登记套餐第 4 家被拒绝", unknown4);

fs.rmSync(tmp, { recursive: true, force: true });
console.log("\n结果：PASS " + pass + " / FAIL " + fail);
process.exit(fail ? 1 : 0);

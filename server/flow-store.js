// flow-store.js — 经营流程数据持久化（owner 隔离）
"use strict";
const store = require('./store');
const FILE = 'business_flow.json';

function empty() { return { products: [], inquiries: [], quotes: [], acceptances: [], orders: [], refs: [] }; }
function load() {
  const d = store.load(FILE, empty());
  return Object.assign(empty(), d && typeof d === 'object' ? d : {});
}
function save(d) { store.save(FILE, d); return d; }
module.exports = { FILE, empty, load, save };

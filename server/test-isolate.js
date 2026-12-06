// ============================================================
// test-isolate.js — 测试数据隔离（每个套件一个独立数据目录）
// ------------------------------------------------------------
// 为什么需要它：
//   旧做法是每个套件启动时 **删除** server/data/ 下的公共数据文件。
//   三个问题：
//     1) 破坏性 —— 一跑测试就把开发/演示环境的数据清掉；
//     2) 串扰 —— 套件之间共用同一个 data 目录，顺序一变结果就变；
//     3) 累积 —— 反复跑测试会不断触发批量删除，触发安全钩子拦截。
//   现在每个套件在 **系统临时目录** 里拥有自己的数据目录：
//     - 不再删除任何项目内文件（零破坏性）
//     - 套件之间完全隔离，可并行、可乱序
//     - 不污染仓库，也不累积
// 必须在 require 任何业务模块（会加载 store.js）之前调用。
// ============================================================
const fs = require('fs');
const os = require('os');
const path = require('path');

const suiteName = path.basename(process.argv[1] || 'suite', '.js').replace(/[^\w.-]/g, '_');
const dataDir = path.join(os.tmpdir(), 'tibet-opc-test-' + suiteName + '-' + process.pid + '-' + Date.now());
fs.mkdirSync(dataDir, { recursive: true });
process.env.OPC_DATA_DIR = dataDir;

// 套件退出时清理自己的临时目录。Windows 上哈希链持有追加 fd，
// 必须先显式关闭再删目录，否则 rmSync 静默失败、每次跑测试都累积一个垃圾目录。
function cleanup() {
  try {
    const cached = require.cache[require.resolve('./hashchain')];
    if (cached && cached.exports && typeof cached.exports.closeChainFd === 'function') {
      cached.exports.closeChainFd();
    }
  } catch (e) { /* 未加载则无需关闭 */ }
  for (let i = 0; i < 3; i++) {
    try { fs.rmSync(dataDir, { recursive: true, force: true }); break; }
    catch (e) {
      if (process.env.OPC_TMP_DEBUG) console.error('[test-isolate cleanup] ' + e.message);
    }
  }
  if (process.env.OPC_TMP_DEBUG && fs.existsSync(dataDir)) {
    console.error('[test-isolate cleanup] 仍存在：' + dataDir);
  }
}
process.on('exit', cleanup);
// observability.js / platform-api.js 在业务模块被 require 时才注册自己的 exit flush，
// 顺序上晚于本文件。若 cleanup 先跑，它们会在目录被删后重新写出 metrics.json，
// 造成「删了又重建」的假清理。同步 require 链结束后把 cleanup 挪到监听器末尾。
setImmediate(() => {
  process.removeListener('exit', cleanup);
  process.on('exit', cleanup);
});
// 同步套件会在 setImmediate 触发前就调用 process.exit()：此时 cleanup 仍排在
// observability / platform-api 的 exit flush 之前，会被「删了又重建」。
// 在真正退出的瞬间再重挂一次，保证 cleanup 永远是最后一个 exit 监听器。
const realExit = process.exit;
process.exit = function () {
  try { process.removeListener('exit', cleanup); process.on('exit', cleanup); }
  catch (e) { /* ignore */ }
  return realExit.apply(process, arguments);
};

module.exports = { dataDir, suiteName };

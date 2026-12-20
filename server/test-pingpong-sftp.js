// ============================================================
// test-pingpong-sftp.js — PingPong 官方 SFTP 拉取 / zip+xlsx 解析 / 幂等入账
// ============================================================
'use strict';
require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'pp-sftp-test-sso';
const { dataDir: DATA } = require('./test-isolate');
const fs = require('fs');
const os = require('os');
const path = require('path');
const xlsx = require('../tools/xlsx-lite');
const sftp = require('./pingpong-sftp');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n[' + t + ']'); }

const HEADER = ['交易时间', '交易类型', '交易币种', '交易金额(原币)', '手续费(原币)', '入账金额(原币)', '备注'];
function makeZip() {
  const wb = xlsx.writeWorkbook([
    { name: 'Purchase', rows: [
      HEADER,
      ['2026-12-18', '收款', 'USD', '120.00', '1.20', '118.80', 'ORDER-1'],
      ['2026-12-19', '收款', 'USD', '80.00', '0.80', '79.20', 'ORDER-2']
    ] },
    { name: 'Refund', rows: [
      HEADER,
      ['2026-12-19', '退款', 'USD', '30.00', '0.30', '29.70', 'REFUND-1']
    ] }
  ]);
  return xlsx.writeZip(new Map([['statement.xlsx', wb]]));
}

(async function main() {
  const ENV_KEYS = ['PINGPONG_SFTP_ENVIRONMENT', 'PINGPONG_SFTP_HOST', 'PINGPONG_SFTP_PORT', 'PINGPONG_SFTP_USER', 'PINGPONG_SFTP_PRIVATE_KEY_PATH', 'PINGPONG_SFTP_REMOTE_ROOT', 'PINGPONG_SFTP_CLIENT_ID', 'PINGPONG_SFTP_KNOWN_HOSTS', 'PINGPONG_SFTP_BIN', 'PINGPONG_SFTP_TIMEOUT_MS'];
  const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-pp-sftp-test-'));
  const keyFile = path.join(tmpDir, 'id_rsa');
  fs.writeFileSync(keyFile, '-----BEGIN OPENSSH PRIVATE KEY-----\nTEST\n-----END OPENSSH PRIVATE KEY-----\n');
  try {
    section('A. 目录规则 / 配置状态');
    const daily = sftp.folderList({ from: '2026-12-18', to: '2026-12-20', cycle: 'daily' });
    ok(daily.ok && daily.folders.join(',') === '20261218,20261219,20261220', '日账单目录按 YYYYMMDD 连续生成', daily.folders);
    const weekly = sftp.folderList({ from: '2026-12-14', to: '2026-12-20', cycle: 'weekly' });
    ok(weekly.ok && weekly.folders.length === 1 && weekly.folders[0] === '20261214-20261220', '周账单目录为 YYYYMMDD-YYYYMMDD');
    const monthly = sftp.folderList({ from: '2026-11-20', to: '2027-01-05', cycle: 'monthly' });
    ok(monthly.ok && monthly.folders.join(',') === '202611,202612,202701', '月账单目录按 YYYYMM 跨年生成', monthly.folders);
    ok(sftp.folderList({ from: '2026-12-20', to: '2026-12-18' }).code === 'INVALID', 'from 晚于 to 被拒绝');
    ok(sftp.folderList({ from: 'bad', to: '2026-12-18' }).code === 'INVALID', '非法日期被拒绝');
    const stEmpty = sftp.status({});
    ok(stEmpty.ready === false && stEmpty.missing.length >= 3, '未配置时状态诚实返回缺少项');

    section('B. zip 内 xlsx 解析（只导入 Purchase，排除 Refund）');
    const zip = makeZip();
    const parsed = sftp.parseZipStatements(zip, '20261218.zip');
    ok(parsed.ok && parsed.rows.length === 2 && parsed.xlsxNames.includes('statement.xlsx'), '解析 zip 内 xlsx 并得到 2 条收款流水', parsed.rows);
    ok(parsed.rows.every(r => r.type === '收款') && parsed.sheets.some(s => s.sheet === 'Refund' && s.imported === 0), '退款表只统计不入账');
    const csv = sftp.rowsToCsv(parsed.rows);
    const check = require('./pingpong-sync').parseStatementCsv(csv);
    ok(check.ok && check.rows.length === 2 && check.rows[0].gross === 120 && check.rows[1].credit === 79.2, '解析结果可转为标准 CSV 行');
    const badZip = sftp.parseZipStatements(Buffer.from('not a zip'), 'bad.zip');
    ok(badZip.ok === false && badZip.code === 'SFTP_ARCHIVE_INVALID', '无效 zip 返回 SFTP_ARCHIVE_INVALID');

    section('C. 配置校验 / 缺少汇率不发请求');
    const broken = sftp.pullStatements({ from: '2026-12-18', to: '2026-12-18', fxRate: 7.2, env: {} });
    ok(broken.ok === false && broken.code === 'SFTP_CONFIG_INCOMPLETE', '未配置 SFTP 返回 SFTP_CONFIG_INCOMPLETE');
    process.env.PINGPONG_SFTP_ENVIRONMENT = 'test';
    process.env.PINGPONG_SFTP_USER = 'sftp-user';
    process.env.PINGPONG_SFTP_PRIVATE_KEY_PATH = keyFile;
    process.env.PINGPONG_SFTP_REMOTE_ROOT = 'client/login';
    process.env.OPC_DATA_DIR = DATA;
    let spawned = 0;
    const fake = () => { spawned++; return { status: 0, stdout: '', stderr: '' }; };
    const noFx = sftp.pullStatements({ from: '2026-12-18', to: '2026-12-18', owner: 'a@example.test', spawnSync: fake, env: process.env });
    ok(noFx.ok === false && noFx.code === 'FX_RATE_REQUIRED' && spawned === 0, '缺少或非法 fxRate 时不启动 SFTP 客户端');

    section('D. 官方路径拉取 → 生成结算单 → 幂等跳过');
    const folders = ['20261218', '20261219'];
    const fakeSpawn = (bin, args, options) => {
      spawned++;
      const input = String(options.input || '');
      if (/^ls -1 /m.test(input)) {
        const m = /ls -1 "([^"]+)"/.exec(input);
        const dir = m ? m[1] : '';
        if (/20261218$/.test(dir)) return { status: 0, stdout: 'statement.zip\nreadme.txt\n', stderr: '' };
        return { status: 1, stdout: '', stderr: 'No such file or directory' };
      }
      const gm = /get "([^"]+)" "([^"]+)"/.exec(input);
      if (gm) {
        const local = gm[2].replace(/\\\\/g, '\\');
        try { fs.mkdirSync(path.dirname(local), { recursive: true }); fs.writeFileSync(local, zip); return { status: 0, stdout: 'Fetching done\n', stderr: '' }; }
        catch (e) { return { status: 1, stdout: '', stderr: e.message }; }
      }
      return { status: 1, stdout: '', stderr: 'unexpected sftp batch: ' + input.slice(0, 80) };
    };
    spawned = 0;
    const owner = 'sftp-owner@example.test';
    const pulled = sftp.pullStatements({ from: '2026-12-18', to: '2026-12-19', cycle: 'daily', owner, fxRate: 7.2, platform: 'Shopify', spawnSync: fakeSpawn, env: process.env });
    ok(pulled.ok && pulled.foldersScanned === 2 && pulled.files.length === 1 && pulled.files[0].name === 'statement.zip', '按目录拉取到 1 个 zip 文件且缺失目录被跳过', pulled);
    ok(pulled.imported === 2 && pulled.settlements.length === 2 && pulled.settlements.every(s => s.paymentProvider === 'PingPong' && s.owner === owner && s.platform === 'Shopify'), '解析出 2 条流水并生成归属正确的结算单', pulled.settlements);
    ok(pulled.source === 'pingpong-sftp' && pulled.warnings.some(w => /20261219/.test(w)), '来源标记为 pingpong-sftp，缺失目录只作为警告');
    ok(spawned >= 2, '真实调用了 SFTP 批量命令（ls/get）');
    const again = sftp.pullStatements({ from: '2026-12-18', to: '2026-12-19', cycle: 'daily', owner, fxRate: 7.2, platform: 'Shopify', spawnSync: fakeSpawn, env: process.env });
    ok(again.ok && again.imported === 0 && again.skippedFiles === 1 && again.files[0].skipped === true, '重复拉取同一文件按幂等跳过，不重复生成结算单');
    const dry = sftp.pullStatements({ from: '2026-12-18', to: '2026-12-18', cycle: 'daily', owner: 'dry@example.test', fxRate: 7.2, platform: 'Shopify', dryRun: true, spawnSync: fakeSpawn, env: process.env });
    ok(dry.ok && dry.dryRun === true && dry.imported === 0 && dry.settlements.length === 0, 'dryRun 只预览不写结算单');
    const empty = sftp.pullStatements({ from: '2026-12-25', to: '2026-12-25', cycle: 'daily', owner, fxRate: 7.2, spawnSync: fakeSpawn, env: process.env });
    ok(empty.ok && empty.files.length === 0 && empty.imported === 0 && /未找到/.test(empty.note || ''), '目录无官方文件时诚实返回 0 条，不伪造结果');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
  console.log('\n============================================');
  console.log('PingPong 官方 SFTP 自动拉取：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
})();

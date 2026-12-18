// ============================================================
// test-data-recovery.js — P0-10 隔离演练：双店同账号、旧密钥备份、
// 密钥轮换、删除、恢复备份、重放删除台账，确认已删资料不复活。
// 只在系统临时目录运行，不读写任何生产/交付数据。
// ============================================================
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let pass = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { console.error('  ✗ ' + name + (extra === undefined ? '' : ' :: ' + JSON.stringify(extra))); process.exitCode = 1; throw new Error('FAIL ' + name); }
}
function abs(name) { return JSON.stringify(path.join(__dirname, name)); }
function run(env, code) {
  const r = spawnSync(process.execPath, ['-e', code], { cwd: __dirname, env: Object.assign({}, process.env, env), encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error('child failed: ' + (r.stderr || r.stdout || r.status).slice(0, 1200));
  const lines = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  try { return JSON.parse(lines[lines.length - 1]); }
  catch (e) { throw new Error('child output invalid: ' + String(r.stdout || '').slice(0, 800)); }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-recovery-drill-'));
const oldKey = 'drill-old-key-a1';
const newKey = 'drill-new-key-b2';
const ring = JSON.stringify({ v1: oldKey });
const owner = 'drill-owner@example.test';
const shopA = 'drill-a.myshopify.com';
const shopB = 'drill-b.myshopify.com';

try {
  console.log('\n== 数据密钥轮换与恢复删除演练（隔离临时目录）==\n');

  const created = run({ OPC_DATA_DIR: work, OPC_DATA_KEY: oldKey }, `
    const fs=require('fs'),path=require('path');
    const store=require(${abs('store.js')});
    const svc=require(${abs('shopify-service.js')});
    const nodes=require(${abs('ecosystem-nodes.js')});
    const growth=require(${abs('growth-service.js')});
    const backup=require(${abs('backup-core.js')});
    const owner=${JSON.stringify(owner)}, shopA=${JSON.stringify(shopA)}, shopB=${JSON.stringify(shopB)};
    svc.ensureShop(owner, shopA); svc.ensureShop(owner, shopB);
    store.save('stores.json', [
      {id:'stA',owner,name:'Drill A',platform:'Shopify',shopifyDomain:shopA,status:'active'},
      {id:'stB',owner,name:'Drill B',platform:'Shopify',shopifyDomain:shopB,status:'active'}
    ]);
    function payload(id, email, customerId, name, addr) {
      return { id, name:'#'+id, email, customer:{id:customerId,email}, phone:'+1555000'+id,
        shipping_address:{first_name:name,last_name:'Buyer',address1:addr,city:'City',zip:'10001',country:'US'},
        created_at:'2026-12-17T10:00:00Z', total_price:'50.00', currency:'USD', financial_status:'paid', line_items:[] };
    }
    svc.ingestWebhook(owner,{shopDomain:shopA,topic:'orders/create',eventId:'evt-a-9001',payload:payload(9001,'keep-a@example.test',55,'Keep','11 Keep Road')});
    svc.ingestWebhook(owner,{shopDomain:shopA,topic:'orders/create',eventId:'evt-a-9100',payload:payload(9100,'redact-a@example.test',77,'Redact','77 Redact Road')});
    svc.ingestWebhook(owner,{shopDomain:shopB,topic:'orders/create',eventId:'evt-b-9002',payload:payload(9002,'gone-b@example.test',88,'Gone','88 Gone Road')});
    nodes.addOrder({orderNo:shopA+'/#9001',externalId:'9001',customerId:'55',buyerName:'Keep A',email:'keep-a@example.test',phone:'+15551110001',address1:'11 Keep Road',qty:1,amountUsd:50,platform:'Shopify',storeId:'stA'}, owner);
    nodes.addOrder({orderNo:shopA+'/#9100',externalId:'9100',customerId:'77',buyerName:'Redact A',email:'redact-a@example.test',phone:'+15551119100',address1:'77 Redact Road',qty:1,amountUsd:50,platform:'Shopify',storeId:'stA'}, owner);
    nodes.addOrder({orderNo:shopB+'/#9002',externalId:'9002',customerId:'88',buyerName:'Gone B',email:'gone-b@example.test',phone:'+15551119002',address1:'88 Gone Road',qty:1,amountUsd:50,platform:'Shopify',storeId:'stB'}, owner);
    growth.addInquiry(owner,{productId:'prd-drill',buyer:'Keep Buyer',text:'keep secret inquiry',source:'manual'});
    const raw=fs.readFileSync(path.join(process.env.OPC_DATA_DIR,'orders.json'),'utf8');
    const b=backup.run('drill-old-key');
    process.stdout.write(JSON.stringify({ok:b.ok, snapshot:b.backup&&b.backup.dir, encrypted:raw.includes('piiEnc')&&raw.includes('v1.'), noPlain:!raw.includes('keep-a@example.test')}));
  `);
  ok(created.ok && created.snapshot && created.snapshot.length > 0, '旧密钥创建双店同账号数据并完成快照', created);
  ok(created.encrypted && created.noPlain, '快照来源数据为旧密钥密文，磁盘无明文 PII');

  const rotatedAndDeleted = run({ OPC_DATA_DIR: work, OPC_DATA_KEY: newKey, OPC_DATA_KEY_VERSION: 'v2', OPC_DATA_KEY_RING: ring }, `
    const fs=require('fs'),path=require('path');
    const pii=require(${abs('pii-crypto.js')});
    const mig=require(${abs('data-key-migration.js')});
    const comp=require(${abs('shopify-compliance.js')});
    const nodes=require(${abs('ecosystem-nodes.js')});
    const svc=require(${abs('shopify-service.js')});
    const led=require(${abs('deletion-ledger.js')});
    const owner=${JSON.stringify(owner)}, shopA=${JSON.stringify(shopA)}, shopB=${JSON.stringify(shopB)};
    const before=fs.readFileSync(path.join(process.env.OPC_DATA_DIR,'orders.json'),'utf8');
    const m=mig.migrateDir(process.env.OPC_DATA_DIR);
    const after=fs.readFileSync(path.join(process.env.OPC_DATA_DIR,'orders.json'),'utf8');
    const cipherMatch=after.match(/"piiEnc":\\s*"([^"]+)"/);
    const cipher=cipherMatch&&cipherMatch[1];
    const redact=comp.handleCustomerRedact(shopA,{customer:{id:77,email:'redact-a@example.test'},orders_to_redact:['9100']});
    const purge=comp.handleShopRedact(shopB);
    const ordersA=nodes.listOrders(owner);
    const svcOrders=svc.load().orders;
    // 仅用旧密钥不能解开新密文
    const savedKey=process.env.OPC_DATA_KEY, savedRing=process.env.OPC_DATA_KEY_RING, savedVer=process.env.OPC_DATA_KEY_VERSION;
    process.env.OPC_DATA_KEY='drill-wrong-key'; delete process.env.OPC_DATA_KEY_RING; delete process.env.OPC_DATA_KEY_VERSION;
    let oldFail=false; try { pii.decryptText(cipher); } catch(e) { oldFail=true; }
    process.env.OPC_DATA_KEY=savedKey; process.env.OPC_DATA_KEY_RING=savedRing; process.env.OPC_DATA_KEY_VERSION=savedVer;
    process.stdout.write(JSON.stringify({
      ok:m.ok, values:m.valuesRekeyed, hadV1:before.includes('v1.'), nowV2:after.includes('v2.v2.') && !after.includes('"v1.'),
      redact:redact.redacted, purge:purge.purged, ledger:led.load().entries.length,
      aLeft:ordersA.filter(o=>o.orderNo.startsWith(shopA)).length,
      bLeft:ordersA.filter(o=>o.orderNo.startsWith(shopB)).length,
      keepReadable:ordersA.some(o=>o.orderNo===shopA+'/#9001'&&o.email==='keep-a@example.test'),
      redacted:ordersA.some(o=>o.orderNo===shopA+'/#9100'&&!o.email&&o.piiRedactedAt),
      svcA:svcOrders.some(o=>String(o.shopifyId)==='9001'&&o.email==='keep-a@example.test'),
      svcB:svcOrders.some(o=>String(o.shopifyId)==='9002'), oldFail
    }));
  `);
  ok(rotatedAndDeleted.ok && rotatedAndDeleted.hadV1 && rotatedAndDeleted.nowV2 && rotatedAndDeleted.values >= 6, '旧密钥密文版本化迁移到新密钥', rotatedAndDeleted);
  ok(rotatedAndDeleted.oldFail === true, '仅持有旧密钥无法解开迁移后的新密文');
  ok(rotatedAndDeleted.keepReadable && rotatedAndDeleted.svcA && rotatedAndDeleted.aLeft === 2, '未删除的店铺 A 数据完整可读');
  ok(rotatedAndDeleted.redacted && rotatedAndDeleted.redact >= 1, '客户删除请求抹除指定订单 PII');
  ok(rotatedAndDeleted.purge && rotatedAndDeleted.bLeft === 0 && rotatedAndDeleted.svcB === false, '店铺 B 删除后服务层与台账均无残留');
  ok(rotatedAndDeleted.ledger >= 2, '删除台账记录店铺级与客户级删除');

  const restored = run({ OPC_DATA_DIR: work, OPC_DATA_KEY: newKey, OPC_DATA_KEY_VERSION: 'v2', OPC_DATA_KEY_RING: ring }, `
    const fs=require('fs'),path=require('path');
    const backup=require(${abs('backup-core.js')});
    const mig=require(${abs('data-key-migration.js')});
    const bad1=backup.restore('../escape',{targetDir:'/tmp/x'});
    const bad2=backup.restore(${JSON.stringify(created.snapshot)},{});
    const snapshotDir=path.join(backup.BACKUP_DIR,${JSON.stringify(created.snapshot)});
    const tamperedName='20990101-000000-000', tamperedDir=path.join(backup.BACKUP_DIR,tamperedName);
    fs.cpSync(snapshotDir,tamperedDir,{recursive:true});
    fs.writeFileSync(path.join(tamperedDir,'orders.json'),'{"tampered":true}');
    const bad3=backup.restore(tamperedName,{targetDir:path.join(process.env.OPC_DATA_DIR,'tampered-restore')});
    fs.rmSync(tamperedDir,{recursive:true,force:true});
    const target=path.join(process.env.OPC_DATA_DIR,'restored');
    const res=backup.restore(${JSON.stringify(created.snapshot)},{targetDir:target});
    let m=null; if(res.ok) m=mig.migrateDir(target);
    process.stdout.write(JSON.stringify({bad1:bad1.code,bad2:bad2.code,bad3:bad3.code,res,m}));
  `);
  ok(restored.bad1 === 'BACKUP_NAME_INVALID' && restored.bad2 === 'RESTORE_TARGET_REQUIRED' && restored.bad3 === 'BACKUP_FILE_SIZE_MISMATCH', '恢复拒绝非法备份名、未指定目标和被篡改的备份', restored);
  ok(restored.res && restored.res.ok && restored.res.deletionEntries >= 2 && restored.res.deletionResults.length >= 2, '备份恢复到隔离目录并重放删除台账', restored.res && restored.res.code);

  const verify = run({ OPC_DATA_DIR: path.join(work, 'restored'), OPC_DATA_KEY: newKey, OPC_DATA_KEY_VERSION: 'v2' }, `
    const fs=require('fs'),path=require('path');
    const store=require(${abs('store.js')});
    const nodes=require(${abs('ecosystem-nodes.js')});
    const svc=require(${abs('shopify-service.js')});
    const led=require(${abs('deletion-ledger.js')});
    const owner=${JSON.stringify(owner)}, shopA=${JSON.stringify(shopA)}, shopB=${JSON.stringify(shopB)};
    const orders=nodes.listOrders(owner);
    const svcOrders=svc.load().orders;
    const stores=store.load('stores.json',[]);
    const rawOrders=fs.readFileSync(path.join(process.env.OPC_DATA_DIR,'orders.json'),'utf8');
    const rawShopify=fs.readFileSync(path.join(process.env.OPC_DATA_DIR,'shopify.json'),'utf8');
    const entries=led.load().entries;
    process.stdout.write(JSON.stringify({
      aOrders:orders.filter(o=>o.orderNo.startsWith(shopA)).length,
      bOrders:orders.filter(o=>o.orderNo.startsWith(shopB)).length,
      keepReadable:orders.some(o=>o.orderNo===shopA+'/#9001'&&o.email==='keep-a@example.test'),
      redacted:orders.some(o=>o.orderNo===shopA+'/#9100'&&!o.email&&o.piiRedactedAt),
      svcA:svcOrders.some(o=>String(o.shopifyId)==='9001'&&o.email==='keep-a@example.test'),
      svcB:svcOrders.some(o=>String(o.shopifyId)==='9002'),
      stores:stores.map(s=>s.id),
      ledgerTypes:entries.map(e=>e.type).sort(),
      noV1:!rawOrders.includes('"v1.')&&!rawShopify.includes('"v1.'),
      noPlain:!rawOrders.includes('keep-a@example.test')&&!rawShopify.includes('keep-a@example.test')&&!rawOrders.includes('gone-b@example.test')
    }));
  `);
  ok(verify.bOrders === 0 && verify.svcB === false && verify.stores.join(',') === 'stA', '恢复旧备份后店铺 B 数据不复活，店铺 A 仍在', verify);
  ok(verify.keepReadable && verify.svcA && verify.aOrders === 2, '恢复后仅用新密钥即可读取店铺 A 保留数据', verify);
  ok(verify.redacted === true && verify.ledgerTypes.includes('customer') && verify.ledgerTypes.includes('shop'), '恢复后客户删除仍保持生效，删除台账补齐', verify);
  ok(verify.noV1 && verify.noPlain, '恢复并迁移后的磁盘只有新密文，不含明文或旧版本密文');

  console.log('\n数据恢复演练：' + pass + ' 项通过 / 0 失败\n');
} finally {
  try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}
if (process.exitCode) process.exit(process.exitCode);

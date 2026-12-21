'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' :: ' + JSON.stringify(d).slice(0, 240) : '')); } };
function makeCtx(mode) {
  const state = { draw: null, painted: false, changed: false };
  const ctx = {
    fillStyle: '', fillRect() { state.painted = true; },
    drawImage(b, x, y, w, h) { state.draw = { x, y, w, h, bw: b.width, bh: b.height }; },
    getImageData(x, y, w, h) {
      const arr = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < arr.length; i += 4) {
        const j = i / 4; const cx = x + (j % w); const v = mode === 'wide' ? Math.round((cx / w) * 240) : 120;
        arr[i] = v; arr[i + 1] = v; arr[i + 2] = v; arr[i + 3] = 255;
      }
      return { data: arr };
    },
    putImageData(img) { state.changed = true; state.data = img.data; },
    _state: state
  };
  return ctx;
}
function sandboxWith(source, width, height, ctx, dataUrl) {
  const sandbox = {
    window: null, console,
    Uint8ClampedArray, Math, Number, String, Array, Error, JSON, Promise,
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, toDataURL: () => dataUrl || ('data:image/jpeg;base64,' + 'A'.repeat(120000)) }) },
    createImageBitmap: async () => ({ width, height, close() {} }),
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox;
}
(async () => {
  console.log('\n== 本地图片自动优化 ==\n');
  const source = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'image-optimizer.js'), 'utf8');
  const widePixels = [];
  for (let i = 0; i < 64; i++) widePixels.push(i % 2 ? 230 : 20, i % 2 ? 230 : 20, i % 2 ? 230 : 20, 255);
  const ctx = makeCtx('wide');
  const sb = sandboxWith(source, 2000, 1000, ctx);
  const opt = sb.OPCImageOptimizer;
  ok(opt && typeof opt.optimizeFile === 'function', '模块导出 optimizeFile');
  const out = await opt.optimizeFile({ type: 'image/jpeg', size: 3000000 }, { ratio: '1:1', maxBytes: 500000 });
  ok(out.width === 1600 && out.height === 1600 && out.ratio === '1:1' && out.whiteBackground === true, '默认生成 1600×1600 白底方形图', out);
  ok(ctx._state.draw && ctx._state.draw.x > 0 && ctx._state.draw.y > 0, '图片居中留白绘制，不裁切主体', ctx._state.draw);
  ok(ctx._state.draw && Math.abs(ctx._state.draw.w / ctx._state.draw.h - 2) < 0.02, '保持原始宽高比');
  ok(out.autoContrast === true && ctx._state.changed === true && out.steps.some(x => /自动对比度/.test(x)), '自动对比度实际执行');
  ok(out.bytes > 0 && out.bytes <= 500000 && out.data.startsWith('data:image/jpeg;base64,'), '输出 JPEG 且满足体积上限', { bytes: out.bytes });
  const out45 = await opt.optimizeFile({ type: 'image/png', size: 100000 }, { ratio: '4:5' });
  ok(out45.width === 1280 && out45.height === 1600, '支持 4:5 画布');

  const flat = []; for (let i = 0; i < 64; i++) flat.push(120, 120, 120, 255);
  const ctx2 = makeCtx('flat');
  const sb2 = sandboxWith(source, 800, 800, ctx2);
  const out2 = await sb2.OPCImageOptimizer.optimizeFile({ type: 'image/webp', size: 50000 }, {});
  ok(out2.autoContrast === false, '低对比图不强行拉爆，保留原始色调');

  const sb3 = sandboxWith(source, 320, 320, makeCtx('wide'));
  let err = '';
  try { await sb3.OPCImageOptimizer.optimizeFile({ type: 'image/jpeg', size: 1000 }, {}); } catch (e) { err = e.message; }
  ok(/480/.test(err), '原图短边低于 480 时拒绝');
  let badType = '';
  try { await sb3.OPCImageOptimizer.optimizeFile({ type: 'image/gif', size: 1000 }, {}); } catch (e) { badType = e.message; }
  ok(/JPG|WebP/.test(badType), '拒绝 GIF 等不支持格式');
  let bigErr = '';
  try { await sb3.OPCImageOptimizer.optimizeFile({ type: 'image/jpeg', size: 21 * 1024 * 1024 }, {}); } catch (e) { bigErr = e.message; }
  ok(/20 MB/.test(bigErr), '拒绝超过 20MB 原图');

  const photoSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'photo.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  ok(photoSrc.includes('OPCImageOptimizer') && photoSrc.includes('optimizeFile') && indexSrc.indexOf('image-optimizer.js') < indexSrc.indexOf('photo.js'), '原图建品/体验流程接入图片自动优化，脚本先于 photo.js 加载');

  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e.stack || e); process.exit(1); });

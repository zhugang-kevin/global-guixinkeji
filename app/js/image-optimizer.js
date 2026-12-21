/* 本地图片自动优化：白底方形/4:5 画布、居中留白、自动对比度、缩图、JPEG 压缩、去 EXIF。
   不做抠图/换背景/图内文字翻译；需要这类能力时应明确选择外部服务，不能用本模块冒充已完成。 */
(function (root) {
  'use strict';
  const MAX_INPUT_BYTES = 20 * 1024 * 1024;
  function bytesOfDataUrl(dataUrl) {
    const s = String(dataUrl || '');
    const i = s.indexOf(',');
    if (i < 0) return 0;
    const b64 = s.slice(i + 1);
    const pad = /==$/.test(b64) ? 2 : (/=$/.test(b64) ? 1 : 0);
    return Math.max(0, Math.floor(b64.length * 3 / 4) - pad);
  }
  function validate(file) {
    if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw Error('图片仅支持 JPG、PNG 或 WebP');
    if (file.size > MAX_INPUT_BYTES) throw Error('图片不能超过 20 MB');
  }
  function dimensions(w, h, ratio) {
    const maxDim = 1600;
    if (ratio === '4:5') {
      let ch = Math.min(maxDim, Math.max(800, Math.round(Math.max(h, w * 1.25) * 1.04)));
      let cw = Math.round(ch * 4 / 5);
      if (cw < 480) { cw = 480; ch = 600; }
      return { width: cw, height: ch };
    }
    const side = Math.min(maxDim, Math.max(800, Math.round(Math.max(w, h) * 1.04)));
    return { width: side, height: side };
  }
  function autoContrast(ctx, width, height) {
    try {
      if (!ctx.getImageData || !ctx.putImageData) return false;
      const img = ctx.getImageData(0, 0, width, height);
      if (!img || !img.data) return false;
      const d = img.data;
      const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 60000)));
      let lo = 255, hi = 0;
      for (let y = 0; y < height; y += step) {
        for (let x = 0; x < width; x += step) {
          const i = (y * width + x) * 4;
          if (d[i + 3] === 0) continue;
          const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
          if (lum < lo) lo = lum;
          if (lum > hi) hi = lum;
        }
      }
      if (hi - lo < 24 || (lo <= 12 && hi >= 243)) return false;
      const scale = 255 / (hi - lo);
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        d[i] = Math.max(0, Math.min(255, Math.round((d[i] - lo) * scale)));
        d[i + 1] = Math.max(0, Math.min(255, Math.round((d[i + 1] - lo) * scale)));
        d[i + 2] = Math.max(0, Math.min(255, Math.round((d[i + 2] - lo) * scale)));
      }
      ctx.putImageData(img, 0, 0);
      return true;
    } catch (e) { return false; }
  }
  async function loadBitmap(file) {
    if (root.createImageBitmap) return await root.createImageBitmap(file, { imageOrientation: 'from-image' });
    return await new Promise((resolve, reject) => {
      const url = root.URL && root.URL.createObjectURL ? root.URL.createObjectURL(file) : '';
      if (!url) return reject(Error('当前浏览器不能读取图片'));
      const img = new root.Image();
      img.onload = () => { try { root.URL.revokeObjectURL(url); } catch (e) { /* ignore */ } resolve(img); };
      img.onerror = () => { try { root.URL.revokeObjectURL(url); } catch (e) { /* ignore */ } reject(Error('无法读取图片，请换一张清晰的原图')); };
      img.src = url;
    });
  }
  async function optimizeFile(file, opts) {
    validate(file);
    const o = opts || {};
    const bitmap = await loadBitmap(file);
    try {
      const w = Number(bitmap.width || 1), h = Number(bitmap.height || 1);
      if (w < 480 || h < 480) throw Error('原图短边至少需要 480 像素');
      const size = dimensions(w, h, o.ratio === '4:5' ? '4:5' : '1:1');
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw Error('当前浏览器不能处理图片');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const maxRatio = o.fill === true ? 1 : 0.92;
      const scale = Math.min((canvas.width * maxRatio) / w, (canvas.height * maxRatio) / h);
      const dw = Math.max(1, Math.round(w * scale)), dh = Math.max(1, Math.round(h * scale));
      const dx = Math.round((canvas.width - dw) / 2), dy = Math.round((canvas.height - dh) / 2);
      if (typeof ctx.drawImage !== 'function') throw Error('当前浏览器不能绘制图片');
      ctx.drawImage(bitmap, dx, dy, dw, dh);
      const contrasted = o.autoContrast === false ? false : autoContrast(ctx, canvas.width, canvas.height);
      const maxBytes = Math.max(50000, Math.min(Number(o.maxBytes) || 900000, 1050000));
      let quality = 0.92, data = '';
      let bytes = 0;
      const qualities = [0.92, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.52];
      for (const q of qualities) {
        quality = q;
        data = canvas.toDataURL('image/jpeg', q);
        bytes = bytesOfDataUrl(data);
        if (bytes <= maxBytes) break;
      }
      if (!String(data).startsWith('data:image/jpeg;base64,')) throw Error('图片处理失败，未生成 JPEG');
      if (bytes > 1050000) throw Error('压缩后仍超过平台上传上限，请换小一点的原图');
      return {
        data, width: canvas.width, height: canvas.height, bytes, originalBytes: Number(file.size) || 0,
        quality, format: 'image/jpeg', ratio: o.ratio === '4:5' ? '4:5' : '1:1',
        whiteBackground: true, autoContrast: contrasted,
        label: canvas.width + ' × ' + canvas.height,
        steps: ['白底画布', '居中构图', contrasted ? '自动对比度' : '保留原始色调', '尺寸 ' + canvas.width + '×' + canvas.height, 'JPEG 质量 ' + quality]
      };
    } finally { if (bitmap && bitmap.close) bitmap.close(); }
  }
  root.OPCImageOptimizer = { optimizeFile, bytesOfDataUrl, dimensions, autoContrast };
})(typeof window !== 'undefined' ? window : globalThis);

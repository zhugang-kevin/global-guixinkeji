'use strict';
/* 商品结构化数据预览：生成 Product JSON-LD（不含虚假评论/评分），供 SEO 检查与主题模板使用。
   注意：Shopify 商品页最终 JSON-LD 由商家主题输出，本模块生成可核对的期望结构。 */
function text(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}
function buildProductSchema(listing, opts) {
  const L = listing || {};
  const o = opts || {};
  const title = String(L.title || '').trim();
  if (!title) return { ok: false, code: 'SCHEMA_TITLE_REQUIRED', msg: '生成商品结构化数据需要标题' };
  const url = String(o.url || L.shopifyUrl || '').trim();
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    description: text(L.desc || L.description || ''),
    sku: String(L.shopifySku || (L.variants && L.variants[0] && L.variants[0].sku) || L.sku || '').trim() || undefined,
    category: String(L.type || L.productType || '').trim() || undefined,
    image: Array.isArray(L.shopifyImages) ? L.shopifyImages.map(x => x && x.url).filter(Boolean) : undefined
  };
  if (url) schema.url = url;
  const brand = String(L.brand || (L.facts && L.facts.brand) || L.vendor || o.brand || '').trim();
  if (brand) schema.brand = { '@type': 'Brand', name: brand };
  if (L.material) schema.material = String(L.material);
  const tags = Array.isArray(L.tags) ? L.tags.map(x => String(x).trim()).filter(Boolean) : (typeof L.keywords === 'string' ? [L.keywords.trim()].filter(Boolean) : []);
  if (tags.length) schema.keywords = tags.join(', ');
  const props = [];
  const facts = L.facts && typeof L.facts === 'object' ? L.facts : {};
  const measurements = String(L.size || L.measurements || facts.size || facts.measurements || '').trim();
  if (measurements) props.push({ '@type': 'PropertyValue', name: 'Measurements', value: measurements });
  const craft = String(L.craft || facts.craft || '').trim();
  if (craft) props.push({ '@type': 'PropertyValue', name: 'Production method', value: craft });
  const use = String(L.use || facts.use || '').trim();
  if (use) props.push({ '@type': 'PropertyValue', name: 'Use', value: use });
  const origin = String(facts.origin || facts.countryOfOrigin || L.origin || '').trim();
  if (origin) props.push({ '@type': 'PropertyValue', name: 'Origin', value: origin });
  if (props.length) schema.additionalProperty = props;
  const price = L.priceUsd !== undefined && L.priceUsd !== null && L.priceUsd !== '' ? Number(L.priceUsd) : (L.price !== undefined && L.price !== null && L.price !== '' ? Number(L.price) : null);
  if (price !== null && Number.isFinite(price) && price >= 0) {
    schema.offers = {
      '@type': 'Offer',
      price: String(price),
      priceCurrency: String(L.currency || o.currency || 'USD'),
      url: url || undefined,
      availability: L.availability === 'in_stock' ? 'https://schema.org/InStock' : (L.availability === 'out_of_stock' ? 'https://schema.org/OutOfStock' : undefined)
    };
    if (!schema.offers.url) delete schema.offers.url;
    if (!schema.offers.availability) delete schema.offers.availability;
  }
  for (const k of Object.keys(schema)) if (schema[k] === undefined) delete schema[k];
  if (schema.offers) for (const k of Object.keys(schema.offers)) if (schema.offers[k] === undefined) delete schema.offers[k];
  const warnings = [];
  if (!schema.description) warnings.push('缺少商品描述，schema.description 为空');
  if (!schema.image || !schema.image.length) warnings.push('缺少商品图片，schema.image 为空');
  if (!schema.offers) warnings.push('缺少有效价格，未生成 Offer');
  return { ok: true, schema, warnings, note: '不含 review/aggregateRating；评论与评分只有在商家有真实评价数据时才可添加。' };
}

module.exports = { buildProductSchema };

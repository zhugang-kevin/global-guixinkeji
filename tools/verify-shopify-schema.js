'use strict';
// Offline verifier of public Shopify documentation. Does not access a store, vault or network.
// Supply a directory containing <type>.md, or use --list to obtain the public document URLs.
const fs = require('node:fs');
const path = require('node:path');
const version = '2026-10';
const definitions = {
  'input-objects': {
    PageCreateInput: 'handle title body isPublished metafields !seo',
    PageUpdateInput: 'handle title body isPublished metafields !seo',
    MetafieldInput: 'namespace key type value', MetafieldsSetInput: 'ownerId namespace key type value',
    ProductSetInput: 'title handle descriptionHtml status tags productType productOptions variants files seo metafields',
    ProductSetIdentifiers: 'id handle', ProductIdentifierInput: 'handle',
    ProductVariantSetInput: 'sku price taxable inventoryItem inventoryQuantities optionValues',
    ProductSetInventoryInput: 'locationId name quantity', InventoryItemInput: 'requiresShipping tracked',
    FileSetInput: 'originalSource alt contentType', OptionSetInput: 'name values', OptionValueSetInput: 'name',
    ProductCreateInput: 'title descriptionHtml status seo', SEOInput: 'title description',
    CreateMediaInput: 'mediaContentType originalSource alt', StagedUploadInput: 'filename mimeType httpMethod resource',
    ArticleCreateInput: 'title body blogId summary tags isPublished author',
    AuthorInput: 'name', WebhookSubscriptionInput: 'uri format'
  },
  objects: {
    Page: 'id title handle isPublished metafield !seo',
    Product: 'id title handle status variants media metafield metafields seo publishedOnPublication descriptionHtml tags productType images updatedAt legacyResourceId',
    Order: 'id legacyResourceId name createdAt currencyCode totalPriceSet displayFinancialStatus displayFulfillmentStatus totalRefundedSet refunds lineItems fulfillments cancelledAt !financialStatus !fulfillmentStatus',
    LineItem: 'id sku title quantity originalUnitPriceSet', Fulfillment: 'id status displayStatus trackingInfo',
    AppInstallation: 'app', Refund: 'id', StagedMediaUploadTarget: 'url resourceUrl parameters',
    ProductVariant: 'id sku price taxable inventoryQuantity inventoryItem selectedOptions',
    InventoryItem: 'inventoryLevel', InventoryLevel: 'quantities', InventoryQuantity: 'name quantity',
    Metafield: 'id namespace key value', SEO: 'title description',
    Article: 'id handle isPublished title blog', Blog: 'id handle title', Shop: 'name id myshopifyDomain primaryDomain',
    WebhookSubscription: 'id uri topic format', Publication: 'id name catalog', Location: 'id isActive'
  },
  mutations: {
    pageCreate: 'page', pageUpdate: 'id page', productSet: 'identifier input synchronous',
    stagedUploadsCreate: 'input', productCreate: 'product media', articleCreate: 'article', metafieldsSet: 'metafields',
    webhookSubscriptionCreate: 'topic webhookSubscription'
  },
  queries: {
    productByIdentifier: 'identifier', pages: 'first after', blogs: 'first after', webhookSubscriptions: 'first topics uri'
  },
  enums: { WebhookSubscriptionTopic: '', StagedUploadTargetGenerateUploadResource: 'IMAGE' }
};
const entries = Object.entries(definitions).flatMap(([kind, types]) =>
  Object.entries(types).map(([type, spec]) => ({ type, spec, url: 'https://shopify.dev/docs/api/admin-graphql/' + version + '/' + kind + '/' + type + '.md' })));
if (process.argv.includes('--list')) {
  for (const {url} of entries) console.log(url);
  process.exit(0);
}
const [dir, prefix = ''] = process.argv.slice(2);
if (!dir || !/^[\w-]*$/.test(prefix)) throw Error('Usage: node tools/verify-shopify-schema.js <dir> [filename-prefix] | --list');
const { TOPIC_ENUM, DEFAULT_TOPICS } = require('../server/shopify-webhook');
const issues = [];
let checks = 0;
function check(condition, label) { checks++; if (!condition) issues.push(label); }
const docs = {};
for (const {type,spec} of entries) {
  const file = path.join(dir, prefix + type + '.md');
  if (!fs.existsSync(file)) { issues.push(type + ': missing'); continue; }
  const text = fs.readFileSync(file,'utf8').replace(/\r/g, '').replace(/\\_/g,'_');
  docs[type] = text;
  check(text.includes('api_version: ' + version + '\n') && text.includes('/' + type + '.md'), type + ': version or source');
  const fields = new Set([...text.matchAll(/^\* ([A-Za-z][A-Za-z0-9_]*)[ \t]*$/gm)].map(m => m[1]));
  const requested = type === 'WebhookSubscriptionTopic' ? DEFAULT_TOPICS.map(t => TOPIC_ENUM[t]) : spec.split(' ');
  for (const field of requested) {
    check(field && (field.startsWith('!') ? !fields.has(field.slice(1)) : fields.has(field)), type + ': ' + field);
  }
}
check(DEFAULT_TOPICS.length === 13 && new Set(DEFAULT_TOPICS.map(t => TOPIC_ENUM[t])).size === 13, '13 distinct business topics');
check(/maximum of 25 metafields/i.test(docs.metafieldsSet) && /10MB/.test(docs.metafieldsSet), 'metafieldsSet limits');
check(/available.{1,20}on_hand/.test(docs.ProductSetInventoryInput), 'inventory quantity names');
check(/\* author\s+\[AuthorInput!?]/.test(docs.ArticleCreateInput), 'ArticleCreateInput.author');
check(/\* identifier\s+\[ProductSetIdentifiers\]/.test(docs.productSet), 'productSet.identifier optional');
const server = name => fs.readFileSync(path.resolve(__dirname, '../server/' + name + '.js'), 'utf8');
check(server('shopify-client').includes("apiVersion || '" + version + "'"), 'client default version');
const orders = server('shopify-client').match(/const ORDERS_QUERY = '(.+)';/)[1];
check(/\bdisplayFinancialStatus\b/.test(orders) && /\bdisplayFulfillmentStatus\b/.test(orders) &&
  !/\b(financialStatus|fulfillmentStatus|email|phone|shippingAddress)\b/.test(orders), 'Order status and minimized selection');
check(server('shopify-partner').includes('/api/' + version + '/graphql.json'), 'Partner version');
const pages = server('merchant-landing');
check(/seoTitle:\s*metafield\(/.test(pages) && /seoDescription:\s*metafield\(/.test(pages) && !/\bseo\s*\{/.test(pages), 'page SEO response selection');
console.log(JSON.stringify({version, documents: Object.keys(docs).length, expected: entries.length, checks, issues}));
if (issues.length) process.exitCode = 1;

'use strict';

function productDraft(entry) {
  const isThangka = /thangka/i.test(entry.taxonomyName || entry.title || '');
  const lines = [
    '# ' + (entry.name || entry.h1),
    entry.aieoSummary,
    '## What it is',
    entry.description,
    '## Provenance',
    'Origin, workshop and batch: pending verification before publication.',
    '## ' + (isThangka ? 'Method' : 'Materials'),
    isThangka
      ? 'Method, pigment/material and mounting must be stated per work. No hand-painted claim is allowed unless verified.'
      : 'The final ingredient list will be published before sale. No ingredient claim is made in this draft.',
    '## Use',
    isThangka
      ? 'Display away from direct sunlight and moisture. Mounting and care instructions will be published per work.'
      : 'Use in a ventilated room and never leave incense unattended.',
    '## Questions',
    entry.answerBlocks.map((block) => 'Q: ' + block.question + '\nA: ' + block.answer).join('\n\n')
  ];
  return {
    type: 'product',
    handle: entry.id.replace(/^product-/, ''),
    title: entry.name || entry.h1,
    seoTitle: entry.title,
    metaDescription: entry.description,
    h1: entry.h1,
    body: lines.join('\n\n'),
    primaryKeyword: entry.primaryKeyword,
    secondaryKeywords: entry.secondaryKeywords,
    searchIntent: entry.searchIntent,
    buyerProblem: entry.buyerProblem,
    answerBlocks: entry.answerBlocks,
    faq: entry.faq,
    schemaTypes: entry.schemaTypes,
    source: 'seo-registry',
    status: 'draft',
    priceCny: null,
    offers: false,
    evidenceRequired: isThangka ? ['origin', 'method', 'materials', 'size', 'mounting'] : ['origin', 'materials', 'artisan', 'batch', 'testing']
  };
}

function collectionDraft(entry) {
  return {
    type: 'collection',
    handle: entry.id.replace(/^collection-/, ''),
    title: entry.name || entry.h1,
    seoTitle: entry.title,
    metaDescription: entry.description,
    h1: entry.h1,
    body: [
      '# ' + entry.h1,
      entry.aieoSummary,
      '## What belongs here',
      entry.description,
      '## How it is organised',
      'Products are placed by verified method and collection rules; no unverified cultural claim is added to the collection copy.',
      '## Questions',
      entry.answerBlocks.map((block) => 'Q: ' + block.question + '\nA: ' + block.answer).join('\n\n')
    ].join('\n\n'),
    primaryKeyword: entry.primaryKeyword,
    secondaryKeywords: entry.secondaryKeywords,
    searchIntent: entry.searchIntent,
    answerBlocks: entry.answerBlocks,
    faq: entry.faq,
    schemaTypes: entry.schemaTypes,
    source: 'seo-registry',
    status: 'draft',
    priceCny: null,
    offers: false
  };
}

function pageDraft(entry) {
  return {
    type: 'page',
    handle: entry.id.replace(/^page-/, ''),
    title: entry.name || entry.h1,
    seoTitle: entry.title,
    metaDescription: entry.description,
    h1: entry.h1,
    body: [
      '# ' + entry.h1,
      entry.aieoSummary,
      '## What this page covers',
      entry.description,
      '## Questions',
      entry.answerBlocks.map((block) => 'Q: ' + block.question + '\nA: ' + block.answer).join('\n\n'),
      'This draft is not published. Final claims, policies and contact details require the real evidence and approval.'
    ].join('\n\n'),
    primaryKeyword: entry.primaryKeyword,
    secondaryKeywords: entry.secondaryKeywords,
    searchIntent: entry.searchIntent,
    answerBlocks: entry.answerBlocks,
    faq: entry.faq,
    schemaTypes: entry.schemaTypes,
    source: 'seo-registry',
    status: 'draft'
  };
}

function articleDraft(entry) {
  return {
    type: 'article',
    handle: entry.id.replace(/^article-/, ''),
    title: entry.name || entry.h1,
    seoTitle: entry.title,
    metaDescription: entry.description,
    h1: entry.h1,
    body: [
      '# ' + entry.h1,
      entry.aieoSummary,
      '## Draft note',
      'This is a draft editorial. It is not medical advice and not a final product claim.',
      '## Questions',
      entry.answerBlocks.map((block) => 'Q: ' + block.question + '\nA: ' + block.answer).join('\n\n')
    ].join('\n\n'),
    primaryKeyword: entry.primaryKeyword,
    secondaryKeywords: entry.secondaryKeywords,
    searchIntent: entry.searchIntent,
    answerBlocks: entry.answerBlocks,
    faq: entry.faq,
    schemaTypes: entry.schemaTypes,
    source: 'seo-registry',
    status: 'draft',
    indexable: false
  };
}

function draftFor(entry) {
  if (!entry || !entry.contentType) {
    const error = new Error('content entry is required');
    error.code = 'ENTRY_REQUIRED';
    throw error;
  }
  if (entry.contentType === 'product') return productDraft(entry);
  if (entry.contentType === 'collection') return collectionDraft(entry);
  if (entry.contentType === 'article') return articleDraft(entry);
  if (entry.contentType === 'page') return pageDraft(entry);
  const error = new Error('unknown content type: ' + entry.contentType);
  error.code = 'CONTENT_TYPE_INVALID';
  throw error;
}

module.exports = { productDraft, collectionDraft, pageDraft, articleDraft, draftFor };

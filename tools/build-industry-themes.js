// ============================================================
// build-industry-themes.js — 从通过检查的 OS 2.0 基础主题生成行业主题包
// ------------------------------------------------------------
// 所有主题共享同一套经过验证的 Liquid/CSS/JS 架构，但拥有独立配色、字体、
// 首页内容、产品/集合/页面默认设置和行业文案；每个页面都可在 Shopify
// Theme Editor 中通过 section/block 设置继续深度定制。
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(ROOT, 'shopify-3c-v1');

const VARIANTS = [
  {
    id: 'home-living-v1', dir: 'shopify-home-living-v1',
    name: '家居木作 · Warm Craft', brandName: 'Your Home Brand', brandMark: 'H',
    accent: '#b4532a', bg: '#f7f2e8', surface: '#fffdf8', text: '#2a1e16', muted: '#7a685c', border: '#e4d8c8', night: '#231812',
    headingFont: 'serif', radius: 14, width: 1240, columns: 3,
    announcement: 'Handmade home and wood craft essentials. Product facts are supplied by the merchant.',
    hero: {
      eyebrow: 'WARM CRAFT · EVERYDAY HOME',
      heading: 'Objects that make', heading_accent: 'a house feel like home.',
      subheading: 'Timber, textile and handmade home goods with clear materials, dimensions and care notes from the maker.',
      primary_label: 'Shop the collection', secondary_label: 'Our workshop',
      card_chip: 'WARM CRAFT', card_chip_soft: 'MADE FOR LIVING',
      spec_1_label: 'Material', spec_1_value: 'Supplied by maker',
      spec_2_label: 'Care', spec_2_value: 'Shown when provided',
      float_1_title: 'Handmade', float_1_text: 'small batch',
      float_2_title: 'Natural', float_2_text: 'materials',
      stat_1_value: 'Wood', stat_1_label: 'Craft focus',
      stat_2_value: 'Materials', stat_2_label: 'Facts source',
      stat_3_value: 'Care guide', stat_3_label: 'After purchase'
    },
    values: {
      settings: { eyebrow: 'WHY SHOP HERE', heading: 'Made slowly. Described honestly.', intro: 'Every material, size and care note comes from the maker.' },
      items: [
        ['Real materials', 'Wood species, finish and dimensions are listed only when supplied by the maker.'],
        ['Small-batch craft', 'Each piece is described as it is; no invented certification or origin claims.'],
        ['Clear care & shipping', 'Care notes and published policies help you buy with confidence.']
      ]
    },
    story: {
      eyebrow: 'THE WORKSHOP', heading: 'A calmer way to furnish everyday life.',
      body: '<p>Warm materials, practical forms and honest descriptions. Use this section to tell your workshop story, show how each piece is made and link to your care guide.</p>',
      tone: 'paper', reverse: true, fallback_title: 'From the workshop', fallback_label: 'TIMBER · TEXTILE · HOME', link_label: 'Read our story', link_url: '/pages/about',
      points: ['Materials and finishes are listed from actual product data.', 'Dimensions and care instructions stay easy to find.', 'Shipping and return policies are published before checkout.']
    },
    collections: {
      eyebrow: 'SHOP BY ROOM', heading: 'Find pieces for the way you live.',
      intro: 'Browse by room or material. Missing product details remain visible as not provided.',
      tiles: [
        ['Shop all home goods', 'Browse every piece with supplied materials, dimensions and care notes.', '/collections/all'],
        ['About the workshop', 'Learn how our small-batch pieces are made and cared for.', '/pages/about'],
        ['Care & FAQ', 'Answers about materials, cleaning, delivery and returns.', '/pages/faq']
      ]
    },
    faq: [
      ['How do I care for wooden and textile items?', 'Care instructions are located in the product description and the care page. Follow the instructions supplied for each material.'],
      ['Are dimensions exact?', 'Dimensions are supplied by the maker. Small handmade variations may occur; message us if you need exact measurements.']
    ],
    storyPage: '<p>Replace this text with your workshop story, materials, production methods and verified facts. Do not add certifications or origin claims you cannot support.</p>',
    productPoints: ['Materials, size and care notes are supplied by the maker.', 'Read the published shipping and return policies before checkout.']
  },
  {
    id: 'apparel-jewelry-v1', dir: 'shopify-apparel-jewelry-v1',
    name: '服饰珠宝 · Atelier', brandName: 'Your Atelier', brandMark: 'A',
    accent: '#b3536e', bg: '#f8f3f4', surface: '#ffffff', text: '#2a1820', muted: '#7c6670', border: '#ead8de', night: '#201017',
    headingFont: 'serif', radius: 6, width: 1240, columns: 4,
    announcement: 'Atelier apparel and jewelry. Size, material and care details are supplied by the brand.',
    hero: {
      eyebrow: 'ATELIER COLLECTION', heading: 'Considered pieces,', heading_accent: 'made for every day.',
      subheading: 'Apparel and jewelry with clear size charts, materials and care guidance.',
      primary_label: 'Shop collection', secondary_label: 'Size & care',
      card_chip: 'ATELIER EDIT', card_chip_soft: 'FIT & FABRIC',
      spec_1_label: 'Fit', spec_1_value: 'See size guide',
      spec_2_label: 'Material', spec_2_value: 'Shown when provided',
      float_1_title: 'Fabric', float_1_text: 'clear details',
      float_2_title: 'Fit', float_2_text: 'size guide',
      stat_1_value: 'Size guide', stat_1_label: 'Fit focus',
      stat_2_value: 'Materials', stat_2_label: 'Facts source',
      stat_3_value: 'Care', stat_3_label: 'After purchase'
    },
    values: {
      settings: { eyebrow: 'WHY SHOP HERE', heading: 'Style that comes with real details.', intro: 'Size, material and care facts are shown from your product data.' },
      items: [
        ['Know the fit', 'Size charts and measurements are shown when supplied by the brand.'],
        ['Know the fabric', 'Material composition and care notes stay easy to find.'],
        ['Easy returns', 'Published shipping and return policies are linked before checkout.']
      ]
    },
    story: {
      eyebrow: 'THE ATELIER', heading: 'Fewer pieces. Better considered.',
      body: '<p>Tell the story behind your collection: design approach, fabric sourcing and how to choose the right size. Keep claims specific and verifiable.</p>',
      tone: 'night', reverse: false, fallback_title: 'Inside the atelier', fallback_label: 'FIT · FABRIC · FINISH', link_label: 'Size & care guide', link_url: '/pages/faq',
      points: ['Size and fabric details come from your actual product data.', 'Lookbook imagery should show the product accurately.', 'Policy links are shown before checkout.']
    },
    collections: {
      eyebrow: 'SHOP THE EDIT', heading: 'Build your everyday wardrobe.',
      intro: 'Switch between apparel and jewelry; use filters to find size, material and color.',
      tiles: [
        ['Shop all pieces', 'Browse the full collection with supplied size and material details.', '/collections/all'],
        ['About the atelier', 'Share the design principles behind your label.', '/pages/about'],
        ['Size & care FAQ', 'Help customers choose the right fit and care for each piece.', '/pages/faq']
      ]
    },
    faq: [
      ['How do I choose the right size?', 'Check the size chart and product measurements supplied on each product page. If you are between sizes, contact us before ordering.'],
      ['How should I care for my piece?', 'Care instructions are shown in the product description and care page for each fabric or material.']
    ],
    storyPage: '<p>Describe your design approach, materials and production partners using verified facts. Update this page whenever a claim or certification changes.</p>',
    productPoints: ['Size, material and care facts are supplied by the brand.', 'Review the published shipping and return policies before ordering.']
  },
  {
    id: 'outdoor-pet-v1', dir: 'shopify-outdoor-pet-v1',
    name: '户外宠物 · Trail & Paws', brandName: 'Your Outdoor Brand', brandMark: 'T',
    accent: '#c96a16', bg: '#f4f7f1', surface: '#ffffff', text: '#15211a', muted: '#5f6f63', border: '#d8e0d4', night: '#0c1a13',
    headingFont: 'humanist', radius: 12, width: 1260, columns: 3,
    announcement: 'Outdoor and pet gear for real adventures. Specs and sizing are supplied by the brand.',
    hero: {
      eyebrow: 'TRAIL & PAWS', heading: 'Gear for the road,', heading_accent: 'the trail and the tail.',
      subheading: 'Durable outdoor and pet essentials with clear materials, sizes and usage notes.',
      primary_label: 'Shop outdoor gear', secondary_label: 'Size & usage',
      card_chip: 'TRAIL SERIES', card_chip_soft: 'FIELD TESTED FACTS',
      spec_1_label: 'Best for', spec_1_value: 'See product details',
      spec_2_label: 'Material', spec_2_value: 'Shown when provided',
      float_1_title: 'Trail', float_1_text: 'ready',
      float_2_title: 'Pet', float_2_text: 'friendly',
      stat_1_value: 'Outdoor', stat_1_label: 'Use focus',
      stat_2_value: 'Materials', stat_2_label: 'Facts source',
      stat_3_value: 'Care guide', stat_3_label: 'After purchase'
    },
    values: {
      settings: { eyebrow: 'WHY SHOP HERE', heading: 'Built for real use, described clearly.', intro: 'Materials, sizing and usage details come from your actual product data.' },
      items: [
        ['Real specs', 'Dimensions, weight, material and pet sizing are shown when supplied.'],
        ['Useful guidance', 'Product pages explain how to use, clean and store each item.'],
        ['Published policies', 'Shipping, returns and privacy policies are linked before checkout.']
      ]
    },
    story: {
      eyebrow: 'BUILT FOR OUTSIDE', heading: 'From city walks to weekend trails.',
      body: '<p>Use this section to explain your materials, durability details and how to choose the right size for people or pets.</p>',
      tone: 'night', reverse: false, fallback_title: 'Outdoor ready', fallback_label: 'SPECS · SIZING · CARE', link_label: 'Read size guide', link_url: '/pages/faq',
      points: ['Product facts come from your real specs.', 'Size and weight guidance is easy to find.', 'Published policies are visible before checkout.']
    },
    collections: {
      eyebrow: 'SHOP BY ADVENTURE', heading: 'Find gear for every outing.',
      intro: 'Filter by use, size or material to find the right item for your trip or your pet.',
      tiles: [
        ['Shop all gear', 'Browse every outdoor and pet product with supplied details.', '/collections/all'],
        ['About our gear', 'Explain your materials and design approach with verified facts.', '/pages/about'],
        ['Size & usage FAQ', 'Answer common questions about fit, care and delivery.', '/pages/faq']
      ]
    },
    faq: [
      ['How do I choose the right size?', 'Use the size and dimension details supplied on each product page. For pet items, measure before ordering and contact us if unsure.'],
      ['How do I clean and store the gear?', 'Care and storage instructions are shown in the product description when provided by the brand.']
    ],
    storyPage: '<p>Describe your materials, testing process and intended use with verifiable facts. Do not invent field-test results or certifications.</p>',
    productPoints: ['Specs, sizing and materials are supplied by the brand.', 'Review the published shipping and return policies before ordering.']
  },
  {
    id: 'handmade-art-v1', dir: 'shopify-handmade-art-v1',
    name: '手工艺文创 · Studio Craft', brandName: 'Your Studio', brandMark: 'S',
    accent: '#b8892d', bg: '#f8f4ec', surface: '#fffdf9', text: '#231c15', muted: '#786b5e', border: '#e6dccb', night: '#1b1610',
    headingFont: 'serif', radius: 18, width: 1220, columns: 2,
    announcement: 'Small-batch craft and cultural goods. Materials and provenance are supplied by the studio.',
    hero: {
      eyebrow: 'STUDIO CRAFT · SMALL BATCH', heading: 'Made by hand,', heading_accent: 'made to be kept.',
      subheading: 'Handcrafted objects and cultural goods with clear materials, dimensions and maker notes.',
      primary_label: 'Explore the studio', secondary_label: 'Our craft story',
      card_chip: 'STUDIO EDITION', card_chip_soft: 'SMALL BATCH',
      spec_1_label: 'Material', spec_1_value: 'Supplied by studio',
      spec_2_label: 'Size', spec_2_value: 'Shown when provided',
      float_1_title: 'Handmade', float_1_text: 'in small batches',
      float_2_title: 'Story', float_2_text: 'of the maker',
      stat_1_value: 'Craft', stat_1_label: 'Craft focus',
      stat_2_value: 'Materials', stat_2_label: 'Facts source',
      stat_3_value: 'Care guide', stat_3_label: 'After purchase'
    },
    values: {
      settings: { eyebrow: 'WHY SHOP HERE', heading: 'Slow made. Clearly described.', intro: 'Every material, size and care note is shown from the studio product data.' },
      items: [
        ['Maker notes', 'Each piece explains what it is made from and how it should be cared for.'],
        ['Honest details', 'Natural variations and small-batch differences are described honestly.'],
        ['Secure checkout', 'Published shipping and return policies are linked before checkout.']
      ]
    },
    story: {
      eyebrow: 'THE STUDIO', heading: 'Objects with a sense of place.',
      body: '<p>Tell the story of your craft, the materials you work with and the people who make each piece. Share only facts you can verify.</p>',
      tone: 'paper', reverse: true, fallback_title: 'Studio journal', fallback_label: 'HANDMADE · CULTURE · CRAFT', link_label: 'Read the studio story', link_url: '/pages/about',
      points: ['Materials and dimensions come from real product data.', 'Natural variation and care notes are stated clearly.', 'Shipping and return policies are easy to find.']
    },
    collections: {
      eyebrow: 'SHOP THE STUDIO', heading: 'Explore handcrafted editions.',
      intro: 'Use filters to explore by craft, material or collection.',
      tiles: [
        ['Shop all pieces', 'Browse every studio piece with materials and dimensions.', '/collections/all'],
        ['About the studio', 'Share the makers, methods and materials behind your work.', '/pages/about'],
        ['Care & FAQ', 'Answers about care, variation, delivery and returns.', '/pages/faq']
      ]
    },
    faq: [
      ['Are handmade items identical?', 'Small-batch handmade pieces may vary slightly in color, grain or finish. Specific materials and dimensions are listed on each product page.'],
      ['How do I care for my piece?', 'Care notes are supplied on the product page. Follow them for cleaning, storage and handling.']
    ],
    storyPage: '<p>Share your studio story, methods and materials with verified facts. Avoid claiming spiritual, medical or cultural effects you cannot support.</p>',
    productPoints: ['Materials, dimensions and handmade variation notes come from the studio.', 'Review the published shipping and return policies before ordering.']
  },
  {
    id: 'b2b-factory-v1', dir: 'shopify-b2b-factory-v1',
    name: '工厂精品 B2B · Factory Direct', brandName: 'Your Factory Brand', brandMark: 'F',
    accent: '#2563eb', bg: '#f2f6fb', surface: '#ffffff', text: '#101b2d', muted: '#5f6e84', border: '#d5deea', night: '#0b1526',
    headingFont: 'humanist', radius: 8, width: 1280, columns: 4,
    announcement: 'Factory direct B2B and wholesale. MOQ, lead time and certifications are shown when supplied.',
    hero: {
      eyebrow: 'FACTORY DIRECT · WHOLESALE', heading: 'Reliable manufacturing,', heading_accent: 'ready for your brand.',
      subheading: 'Show your production capabilities, product range and inquiry process with verifiable facts.',
      primary_label: 'View product range', secondary_label: 'Factory profile',
      card_chip: 'FACTORY DIRECT', card_chip_soft: 'OEM / ODM INQUIRY',
      spec_1_label: 'MOQ', spec_1_value: 'Shown when provided',
      spec_2_label: 'Lead time', spec_2_value: 'Shown when provided',
      float_1_title: 'Factory', float_1_value: '',
      float_1_text: 'direct supply',
      float_2_title: 'OEM / ODM',
      float_2_text: 'inquiry ready',
      stat_1_value: 'Factory', stat_1_label: 'Supply focus',
      stat_2_value: 'Specs', stat_2_label: 'Facts source',
      stat_3_value: 'Inquiry', stat_3_label: 'Next step'
    },
    values: {
      settings: { eyebrow: 'WHY WORK WITH US', heading: 'Clear capabilities. Straight answers.', intro: 'Share only verified factory capabilities, certifications and lead times.' },
      items: [
        ['Product capability', 'List real product categories, materials and production processes.'],
        ['Quality & compliance', 'Show only certifications and test reports you actually hold.'],
        ['Inquiry process', 'Explain how sampling, MOQ, lead time and shipping work.']
      ]
    },
    story: {
      eyebrow: 'FACTORY PROFILE', heading: 'From production line to your brand.',
      body: '<p>Use this section for your factory profile: location, workshop size, production lines, quality process and verified certifications. Keep every claim factual.</p>',
      tone: 'night', reverse: false, fallback_title: 'Inside the factory', fallback_label: 'CAPACITY · QUALITY · DELIVERY', link_label: 'View factory profile', link_url: '/pages/about',
      points: ['Production facts and certifications are supplied by the factory.', 'MOQ and lead times are answered per product or inquiry.', 'Shipping and return terms are confirmed before order.']
    },
    collections: {
      eyebrow: 'PRODUCT RANGE', heading: 'Browse products and request a quote.',
      intro: 'Use product pages to review specs, then contact us for samples, MOQ and lead time.',
      tiles: [
        ['View all products', 'Browse the product range with supplied specifications.', '/collections/all'],
        ['Factory profile', 'Share verified production capabilities and certifications.', '/pages/about'],
        ['Inquiry & FAQ', 'Explain sampling, MOQ, payment terms and delivery.', '/pages/contact']
      ]
    },
    faq: [
      ['How do I request samples or a quote?', 'Use the contact page to send your target product, quantity and destination market. We will reply with sample and quotation details.'],
      ['Can you support OEM or ODM?', 'Tell us the product specification, packaging needs and target quantity. We confirm scope and lead time based on your requirements.']
    ],
    storyPage: '<p>Describe your factory location, production processes, quality control and verified certifications. Update this page when facts change.</p>',
    productPoints: ['Product specifications are supplied by the factory.', 'Contact us for MOQ, lead time and shipping terms before ordering.']
  }
];

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function writeJson(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf8'); }
function setDefaults(settings, values) {
  for (const s of settings) if (Object.prototype.hasOwnProperty.call(values, s.id)) s.default = values[s.id];
}
function buildVariant(v) {
  const dest = path.join(ROOT, v.dir);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(BASE, dest, { recursive: true });
  // settings_schema
  const schemaFile = path.join(dest, 'config/settings_schema.json');
  const schema = readJson(schemaFile);
  schema[0].theme_name = v.name;
  schema[0].theme_version = '1.0.0';
  schema[0].theme_documentation_url = 'https://global.guixinkeji.cn/';
  const brand = schema.find(s => s.name === '品牌设置') || schema[1];
  setDefaults(brand.settings, {
    brand_name: v.brandName, brand_mark: v.brandMark, accent_color: v.accent, background_color: v.bg,
    surface_color: v.surface, text_color: v.text, muted_color: v.muted, border_color: v.border, night_color: v.night,
    heading_font: v.headingFont, corner_radius: v.radius, content_width: v.width,
    announcement: v.announcement,
    footer_text: 'Product facts, materials and prices are provided by the merchant. Unverified claims are not displayed.'
  });
  writeJson(schemaFile, schema);
  // settings_data
  const dataFile = path.join(dest, 'config/settings_data.json');
  const data = readJson(dataFile);
  Object.assign(data.current, {
    brand_name: v.brandName, brand_mark: v.brandMark, accent_color: v.accent, background_color: v.bg,
    surface_color: v.surface, text_color: v.text, muted_color: v.muted, border_color: v.border, night_color: v.night,
    heading_font: v.headingFont, corner_radius: v.radius, content_width: v.width, announcement: v.announcement
  });
  writeJson(dataFile, data);

  const hero = Object.assign({ featured_product: '', hero_image: '', primary_url: '/collections/all', secondary_url: '/pages/about', show_stats: true }, v.hero);
  if (v.id === 'b2b-factory-v1') { delete hero.float_1_value; hero.primary_url = '/collections/all'; hero.secondary_url = '/pages/about'; }
  const index = {
    sections: {
      hero: { type: 'main-hero', settings: hero },
      values: {
        type: 'value-props',
        settings: v.values.settings,
        blocks: Object.fromEntries(v.values.items.map((it, i) => ['b' + (i + 1), { type: 'item', settings: { title: it[0], text: it[1] } }])),
        block_order: v.values.items.map((_, i) => 'b' + (i + 1))
      },
      featured: { type: 'featured-collection', settings: { eyebrow: 'SHOP', heading: 'Popular right now', limit: 6, columns: v.columns, show_vendor: true, show_type: true, show_desc: false, show_quick_add: true, show_second_image: true } },
      story: {
        type: 'editorial-story',
        settings: { eyebrow: v.story.eyebrow, heading: v.story.heading, body: v.story.body, tone: v.story.tone, reverse: v.story.reverse, fallback_title: v.story.fallback_title, fallback_label: v.story.fallback_label, link_label: v.story.link_label, link_url: v.story.link_url },
        blocks: Object.fromEntries(v.story.points.map((t, i) => ['p' + (i + 1), { type: 'point', settings: { text: t } }])),
        block_order: v.story.points.map((_, i) => 'p' + (i + 1))
      },
      collections: {
        type: 'collection-showcase',
        settings: { eyebrow: v.collections.eyebrow, heading: v.collections.heading, intro: v.collections.intro },
        blocks: Object.fromEntries(v.collections.tiles.map((t, i) => ['c' + (i + 1), { type: 'tile', settings: { title: t[0], text: t[1], link: t[2], link_label: 'Explore' } }])),
        block_order: v.collections.tiles.map((_, i) => 'c' + (i + 1))
      },
      faq: {
        type: 'faq-accordion',
        settings: { eyebrow: 'FAQ', heading: 'Frequently asked questions' },
        blocks: Object.fromEntries(v.faq.map((q, i) => ['q' + (i + 1), { type: 'qa', settings: { question: q[0], answer: q[1] } }])),
        block_order: v.faq.map((_, i) => 'q' + (i + 1))
      }
    },
    order: ['hero', 'values', 'featured', 'story', 'collections', 'faq']
  };
  writeJson(path.join(dest, 'templates/index.json'), index);

  const product = {
    sections: {
      main: {
        type: 'product-specs',
        settings: {
          show_breadcrumb: true, show_vendor: true, show_sku: true, gallery_layout: 'standard', show_thumbnails: true,
          show_highlights: false, show_description: true, show_assurances: true,
          show_specifications: true, show_spec_table: false, show_compatibility: false, show_sticky_atc: true,
          eyebrow_override: '', specs_heading: 'Product specifications',
          specs_fallback: 'Detailed product specifications are supplied by the merchant. Contact us if you need a full data sheet.',
          add_to_cart_label: 'Add to cart'
        },
        blocks: {
          b1: { type: 'assurance', settings: { text: v.productPoints[0] } },
          b2: { type: 'assurance', settings: { text: v.productPoints[1] } },
          b3: { type: 'assurance', settings: { text: 'Questions? Contact us before ordering.' } }
        },
        block_order: ['b1', 'b2', 'b3']
      },
      faq: {
        type: 'faq-accordion',
        settings: { eyebrow: 'PRODUCT FAQ', heading: 'Questions before you buy' },
        blocks: Object.fromEntries(v.faq.map((q, i) => ['q' + (i + 1), { type: 'qa', settings: { question: q[0], answer: q[1] } }])),
        block_order: v.faq.map((_, i) => 'q' + (i + 1))
      }
    },
    order: ['main', 'faq']
  };
  writeJson(path.join(dest, 'templates/product.json'), product);

  const collection = {
    sections: {
      main: {
        type: 'collection-grid',
        settings: {
          show_breadcrumb: true, eyebrow: 'COLLECTION', show_count: true, show_filters: true, show_sort: true,
          columns: v.columns, products_per_page: 24, card_show_vendor: true, card_show_type: true,
          card_show_desc: v.columns <= 2, card_show_quick_add: true, card_show_second_image: true
        }
      },
      story: {
        type: 'editorial-story',
        settings: { eyebrow: v.story.eyebrow, heading: v.story.heading, body: v.story.body, tone: 'paper', reverse: false, fallback_title: v.story.fallback_title, fallback_label: v.story.fallback_label, link_label: v.story.link_label, link_url: v.story.link_url },
        blocks: Object.fromEntries(v.story.points.map((t, i) => ['p' + (i + 1), { type: 'point', settings: { text: t } }])),
        block_order: v.story.points.map((_, i) => 'p' + (i + 1))
      }
    },
    order: ['main', 'story']
  };
  writeJson(path.join(dest, 'templates/collection.json'), collection);

  // About page with variant story
  const about = readJson(path.join(BASE, 'templates/page.about.json'));
  if (about.sections && about.sections.story) {
    about.sections.story.settings.heading = v.story.heading;
    about.sections.story.settings.body = v.storyPage;
  }
  writeJson(path.join(dest, 'templates/page.about.json'), about);

  // FAQ / contact pages use variant FAQ
  const faqPage = readJson(path.join(BASE, 'templates/page.faq.json'));
  if (faqPage.sections && faqPage.sections.faq) {
    faqPage.sections.faq.blocks = Object.fromEntries(v.faq.map((q, i) => ['q' + (i + 1), { type: 'qa', settings: { question: q[0], answer: q[1] } }]));
    faqPage.sections.faq.block_order = v.faq.map((_, i) => 'q' + (i + 1));
  }
  writeJson(path.join(dest, 'templates/page.faq.json'), faqPage);
  // Ensure page templates exist
  for (const name of ['page.json', 'page.contact.json']) {
    writeJson(path.join(dest, 'templates', name), readJson(path.join(BASE, 'templates', name)));
  }
  console.log('Built ' + v.id + ' -> ' + v.dir);
}
for (const v of VARIANTS) buildVariant(v);
console.log('Done: ' + (1 + VARIANTS.length) + ' industry theme packages (base 3c-v1 + ' + VARIANTS.length + ' generated).');

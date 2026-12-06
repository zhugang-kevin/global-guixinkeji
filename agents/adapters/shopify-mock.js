'use strict';

const { ShopifyDryRunAdapter } = require('./shopify-dry-run');

class ShopifyMockAdapter extends ShopifyDryRunAdapter {}

module.exports = { ShopifyMockAdapter };

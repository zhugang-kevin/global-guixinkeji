'use strict';
// The preview, signoff and queue must resolve missing identifiers identically.
function slugify(v) {
  return String(v || '').toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
}
function defaultHandle(listing) {
  const base = slugify(listing.title) || 'item';
  const suffix = String(listing.id || '').replace(/[^a-z0-9]/gi, '').slice(-6).toLowerCase() || 'x';
  return base + '-' + suffix;
}
function defaultSku(listing) { return String(listing.id || '').trim(); }
module.exports = { slugify, defaultHandle, defaultSku };

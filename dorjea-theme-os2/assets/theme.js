(function () {
  'use strict';

  var mobileMenu = document.querySelector('[data-mobile-menu]');
  var menuToggle = document.querySelector('[data-menu-toggle]');
  var menuOverlay = document.querySelector('[data-menu-overlay]');
  var menuClose = document.querySelector('[data-menu-close]');
  var lastFocused = null;

  function openMenu() {
    if (!mobileMenu || !menuOverlay) return;
    lastFocused = document.activeElement;
    mobileMenu.hidden = false;
    menuOverlay.hidden = false;
    window.requestAnimationFrame(function () {
      mobileMenu.classList.add('is-open');
      menuOverlay.classList.add('is-open');
    });
    document.body.classList.add('menu-open');
    if (menuToggle) menuToggle.setAttribute('aria-expanded', 'true');
    if (menuClose) menuClose.focus();
  }

  function closeMenu(restoreFocus) {
    if (!mobileMenu || !menuOverlay) return;
    mobileMenu.classList.remove('is-open');
    menuOverlay.classList.remove('is-open');
    document.body.classList.remove('menu-open');
    if (menuToggle) menuToggle.setAttribute('aria-expanded', 'false');
    window.setTimeout(function () {
      if (!mobileMenu.classList.contains('is-open')) mobileMenu.hidden = true;
      if (!menuOverlay.classList.contains('is-open')) menuOverlay.hidden = true;
    }, 230);
    if (restoreFocus && lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
  }

  if (menuToggle) {
    menuToggle.addEventListener('click', openMenu);
  }
  if (menuClose) {
    menuClose.addEventListener('click', function () {
      closeMenu(true);
    });
  }
  if (menuOverlay) {
    menuOverlay.addEventListener('click', function () {
      closeMenu(true);
    });
  }
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && mobileMenu && mobileMenu.classList.contains('is-open')) {
      closeMenu(true);
    }
  });
  window.addEventListener('resize', function () {
    if (window.innerWidth >= 990 && mobileMenu && mobileMenu.classList.contains('is-open')) {
      closeMenu(false);
    }
  });

  function clampQuantity(input, next) {
    var min = parseInt(input.getAttribute('min') || '1', 10);
    var max = parseInt(input.getAttribute('max') || '9999', 10);
    if (isNaN(min)) min = 1;
    if (isNaN(max)) max = 9999;
    return Math.min(Math.max(next, min), max);
  }

  document.querySelectorAll('.quantity').forEach(function (quantity) {
    var input = quantity.querySelector('[data-qty-input]');
    var minus = quantity.querySelector('[data-qty-minus]');
    var plus = quantity.querySelector('[data-qty-plus]');
    if (!input) return;

    function setValue(next) {
      input.value = clampQuantity(input, next);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    if (minus) {
      minus.addEventListener('click', function () {
        setValue(parseInt(input.value || '0', 10) - 1);
      });
    }
    if (plus) {
      plus.addEventListener('click', function () {
        setValue(parseInt(input.value || '0', 10) + 1);
      });
    }
    input.addEventListener('blur', function () {
      input.value = clampQuantity(input, parseInt(input.value || '1', 10));
    });
  });

  function initProduct(root) {
    var dataNode = root.querySelector('[data-product-variants]');
    if (!dataNode) return;

    var variants;
    try {
      variants = JSON.parse(dataNode.textContent);
    } catch (error) {
      return;
    }
    if (!Array.isArray(variants) || variants.length === 0) return;

    var form = root.querySelector('.product-form');
    var selects = Array.from(root.querySelectorAll('[data-option-position]'));
    var idInput = root.querySelector('[data-variant-id]');
    var priceNode = root.querySelector('[data-price]');
    var compareNode = root.querySelector('[data-compare-price]');
    var priceWrap = root.querySelector('[data-price-wrap]');
    var addButton = root.querySelector('[data-add-to-cart]');
    var addButtonText = root.querySelector('[data-add-to-cart-text]');
    var dynamicCheckout = root.querySelector('[data-dynamic-checkout]');
    var stockNode = root.querySelector('[data-stock]');
    var skuNode = root.querySelector('[data-sku]');
    var mediaItems = Array.from(root.querySelectorAll('[data-media-id]'));
    var thumbs = Array.from(root.querySelectorAll('[data-media-thumb]'));
    var addLabel = root.getAttribute('data-add-label') || 'Add to cart';
    var soldOutLabel = root.getAttribute('data-sold-out-label') || 'Sold out';
    var unavailableLabel = root.getAttribute('data-unavailable-label') || 'Unavailable';
    var inStockLabel = root.getAttribute('data-in-stock-label') || 'In stock';
    var outOfStockLabel = root.getAttribute('data-out-of-stock-label') || 'Out of stock';
    var skuLabel = skuNode ? (skuNode.getAttribute('data-sku-label') || 'SKU') : 'SKU';

    function selectedOptions() {
      return selects.map(function (select) {
        return select.value;
      });
    }

    function findVariant() {
      // Shopify still sends options: ["Default Title"] when no selector exists.
      if (!selects.length && variants.length === 1) return variants[0];
      var selected = selectedOptions();
      for (var i = 0; i < variants.length; i += 1) {
        var options = variants[i].options || [];
        var match = options.length === selected.length;
        for (var j = 0; j < options.length && match; j += 1) {
          if (options[j] !== selected[j]) match = false;
        }
        if (match) return variants[i];
      }
      return null;
    }

    function showMedia(mediaId) {
      if (!mediaId) return;
      if (!mediaItems.some(function (item) { return item.getAttribute('data-media-id') === String(mediaId); })) return;
      mediaItems.forEach(function (item) {
        var active = String(item.getAttribute('data-media-id')) === String(mediaId);
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-hidden', String(!active));
        if (!active) item.querySelectorAll('video').forEach(function (video) { video.pause(); });
      });
      thumbs.forEach(function (thumb) {
        var selected = thumb.getAttribute('data-media-thumb') === String(mediaId);
        thumb.classList.toggle('is-active', selected);
        thumb.setAttribute('aria-pressed', String(selected));
      });
    }

    function update(event) {
      var variant = findVariant();
      // Keep the canonical landing URL on load and preserve attribution on changes.
      if (event && window.history && window.history.replaceState) {
        var url = new URL(window.location.href);
        if (variant) url.searchParams.set('variant', String(variant.id));
        else url.searchParams.delete('variant');
        window.history.replaceState(window.history.state, '', url.href);
      }
      if (!variant) {
        if (idInput) { idInput.value = ''; idInput.disabled = true; }
        if (priceNode) priceNode.textContent = '';
        if (compareNode) { compareNode.hidden = true; compareNode.textContent = ''; }
        if (priceWrap) priceWrap.classList.remove('price--sale');
        if (addButton) addButton.disabled = true;
        if (addButtonText) addButtonText.textContent = unavailableLabel;
        if (dynamicCheckout) dynamicCheckout.hidden = true;
        if (stockNode) {
          stockNode.textContent = unavailableLabel;
          stockNode.classList.add('is-out');
        }
        if (skuNode) skuNode.textContent = '';
        return;
      }

      if (idInput) { idInput.value = String(variant.id); idInput.disabled = false; }
      if (priceNode) priceNode.textContent = variant.price;
      if (compareNode) {
        if (variant.compare_at_price) {
          compareNode.textContent = variant.compare_at_price;
          compareNode.hidden = false;
        } else {
          compareNode.textContent = '';
          compareNode.hidden = true;
        }
      }
      if (priceWrap) priceWrap.classList.toggle('price--sale', Boolean(variant.compare_at_price));

      if (addButton) addButton.disabled = !variant.available;
      if (addButtonText) addButtonText.textContent = variant.available ? addLabel : soldOutLabel;
      if (dynamicCheckout) dynamicCheckout.hidden = !variant.available;

      if (stockNode) {
        stockNode.textContent = variant.available ? inStockLabel : outOfStockLabel;
        stockNode.classList.toggle('is-out', !variant.available);
      }

      if (skuNode) {
        skuNode.textContent = variant.sku ? skuLabel + ': ' + variant.sku : '';
      }

      showMedia(variant.featured_media_id);

    }

    if (form) form.addEventListener('submit', function (event) {
      var selection = findVariant();
      if (!selection || !selection.available) event.preventDefault();
    });

    selects.forEach(function (select) {
      select.addEventListener('change', update);
    });

    thumbs.forEach(function (thumb) {
      thumb.addEventListener('click', function () {
        showMedia(thumb.getAttribute('data-media-thumb'));
      });
    });

    update();
  }

  document.querySelectorAll('[data-product]').forEach(initProduct);

  var sortSelect = document.querySelector('[data-sort-select]');
  if (sortSelect) {
    sortSelect.addEventListener('change', function () {
      var form = sortSelect.closest('form');
      if (form) form.submit();
    });
  }

  var filterToggle = document.querySelector('[data-filter-toggle]');
  var filterPanel = document.querySelector('[data-filter-panel]');
  if (filterToggle && filterPanel) {
    filterToggle.addEventListener('click', function () {
      var open = filterPanel.classList.toggle('is-open');
      filterToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  document.querySelectorAll('[data-address-toggle]').forEach(function (button) {
    button.addEventListener('click', function () {
      var target = document.querySelector(button.getAttribute('data-address-toggle'));
      if (!target) return;
      target.classList.add('is-open');
      var firstInput = target.querySelector('input, select, textarea');
      if (firstInput) firstInput.focus();
    });
  });

  document.querySelectorAll('[data-address-cancel]').forEach(function (button) {
    button.addEventListener('click', function () {
      var target = document.querySelector(button.getAttribute('data-address-cancel'));
      if (target) target.classList.remove('is-open');
    });
  });
})();

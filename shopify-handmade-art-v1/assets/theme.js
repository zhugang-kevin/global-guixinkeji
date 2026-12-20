(function () {
  'use strict';

  var cfg = window.c3ThemeConfig || {};
  var root = cfg.routesRoot || '/';
  function qs(sel, ctx) { return (ctx || document).querySelector(sel); }
  function qsa(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function formatMoney(cents, format) {
    if (typeof cents === 'string') cents = cents.replace('.', '');
    var formatString = format || cfg.moneyFormat || '{{amount}}';
    var placeholder = /\{\{\s*(\w+)\s*\}\}/;
    function withDelimiters(number, precision, thousands, decimal) {
      precision = precision == null ? 2 : precision;
      thousands = thousands || ',';
      decimal = decimal || '.';
      if (isNaN(number) || number == null) return '0';
      number = (number / 100).toFixed(precision);
      var parts = number.split('.');
      var whole = parts[0].replace(/(\d)(?=(\d\d\d)+(?!\d))/g, '$1' + thousands);
      var rest = parts[1] ? decimal + parts[1] : '';
      return whole + rest;
    }
    var key = (formatString.match(placeholder) || [])[1];
    var value;
    if (key === 'amount_no_decimals') value = withDelimiters(cents, 0);
    else if (key === 'amount_with_comma_separator') value = withDelimiters(cents, 2, '.', ',');
    else if (key === 'amount_no_decimals_with_comma_separator') value = withDelimiters(cents, 0, '.', ',');
    else value = withDelimiters(cents, 2);
    return formatString.replace(placeholder, value);
  }

  var header = qs('[data-header]');
  var toggle = qs('[data-menu-toggle]');
  var menu = qs('[data-mobile-menu]');
  var overlay = qs('[data-menu-overlay]');
  var closeBtn = qs('[data-menu-close]');

  function setOpen(open) {
    if (!menu || !toggle) return;
    menu.hidden = !open;
    if (overlay) overlay.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.classList.toggle('c3-menu-open', open);
    if (open && closeBtn) closeBtn.focus();
    else if (!open) toggle.focus();
  }

  if (toggle && menu) {
    toggle.addEventListener('click', function () { setOpen(menu.hidden); });
    if (closeBtn) closeBtn.addEventListener('click', function () { setOpen(false); });
    if (overlay) overlay.addEventListener('click', function () { setOpen(false); });
  }

  var searchModal = qs('[data-search-modal]');
  var searchInput = qs('[data-search-input]');
  var searchOpenBtn = qs('[data-search-open]');
  var lastFocused = null;
  function setSearchOpen(open) {
    if (!searchModal) return;
    searchModal.hidden = !open;
    document.body.classList.toggle('c3-search-open', open);
    if (searchOpenBtn) searchOpenBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      lastFocused = document.activeElement;
      if (searchInput) setTimeout(function () { searchInput.focus(); }, 30);
    } else if (lastFocused && lastFocused.focus) {
      lastFocused.focus();
    }
  }
  if (searchOpenBtn && searchModal) {
    searchOpenBtn.addEventListener('click', function () { setSearchOpen(true); });
    qsa('[data-search-close]', searchModal).forEach(function (btn) {
      btn.addEventListener('click', function () { setSearchOpen(false); });
    });
  }

  var cartDrawer = qs('[data-cart-drawer]');
  var cartOpenButtons = qsa('[data-cart-open]');
  var cartCloseButtons = qsa('[data-cart-close]');
  var lastCartFocus = null;
  function setCartOpen(open) {
    if (!cartDrawer) return;
    cartDrawer.hidden = !open;
    document.body.classList.toggle('c3-cart-open', open);
    cartOpenButtons.forEach(function (b) { b.setAttribute('aria-expanded', open ? 'true' : 'false'); });
    if (open) {
      lastCartFocus = document.activeElement;
      var panelClose = qs('.c3-drawer-close', cartDrawer);
      if (panelClose) panelClose.focus();
    } else if (lastCartFocus && lastCartFocus.focus) {
      lastCartFocus.focus();
    }
  }
  cartOpenButtons.forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      if (!cartDrawer) return;
      e.preventDefault();
      setCartOpen(true);
    });
  });
  cartCloseButtons.forEach(function (btn) {
    btn.addEventListener('click', function () { setCartOpen(false); });
  });

  function updateCartCount(count) {
    qsa('[data-cart-count]').forEach(function (el) { el.textContent = String(count || 0); });
  }
  function renderCart(cart) {
    var box = qs('[data-cart-items]');
    if (box) {
      if (!cart || !cart.items || !cart.items.length) {
        box.innerHTML = '<p class="c3-empty-cart">Your cart is empty.</p>';
      } else {
        box.innerHTML = cart.items.map(function (item) {
          var img = item.image ? '<img src="' + esc(item.image) + '" alt="' + esc(item.product_title) + '" loading="lazy" width="76" height="90">' : '';
          var variant = item.variant_title && item.variant_title !== 'Default Title' ? '<p class="c3-small">' + esc(item.variant_title) + '</p>' : '';
          return '<div class="c3-cart-line" data-cart-line="' + esc(item.key) + '">' + img +
            '<div><h3><a href="' + esc(item.url) + '">' + esc(item.product_title) + '</a></h3>' + variant +
            '<p class="c3-small">Qty ' + esc(item.quantity) + '</p>' +
            '<div class="c3-cart-line-meta"><span class="c3-cart-line-price">' + esc(formatMoney(item.final_line_price)) + '</span>' +
            '<button class="c3-cart-remove" type="button" data-cart-remove="' + esc(item.key) + '">Remove</button></div></div></div>';
        }).join('');
      }
    }
    var sub = qs('[data-cart-subtotal]');
    if (sub) sub.textContent = formatMoney(cart.total_price);
    updateCartCount(cart.item_count || 0);
  }
  function refreshCart() {
    return fetch(root + 'cart.js', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (cart) { renderCart(cart); return cart; });
  }
  function addToCart(fields) {
    var body = new URLSearchParams();
    if (fields && typeof fields.forEach === 'function') {
      fields.forEach(function (value, key) { body.append(key, value); });
    } else if (fields && typeof fields === 'object') {
      Object.keys(fields).forEach(function (key) { body.append(key, fields[key]); });
    }
    return fetch(root + 'cart/add.js', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: body.toString()
    }).then(function (r) {
      return r.text().then(function (t) {
        var data = null;
        try { data = JSON.parse(t); } catch (e) { data = null; }
        if (!r.ok) throw new Error((data && (data.description || data.message)) || 'Could not add this item to the cart.');
        return data;
      });
    });
  }

  var toastTimer = null;
  function showToast(message, isError) {
    var el = qs('[data-c3-toast]');
    if (!el) return;
    el.textContent = message;
    el.style.borderColor = isError ? 'rgba(248,113,113,.6)' : 'rgba(57,229,208,.5)';
    el.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-visible'); }, 2800);
  }

  document.addEventListener('submit', function (e) {
    var form = e.target && e.target.closest ? e.target.closest('form.c3-quick-add-form, form.c3-product-form') : null;
    if (!form) return;
    if (!cartDrawer) return;
    if (typeof fetch !== 'function' || typeof FormData !== 'function') return;
    e.preventDefault();
    var btn = form.querySelector('button[type="submit"], button[name="add"]');
    if (btn) btn.disabled = true;
    addToCart(new FormData(form))
      .then(function () { return refreshCart(); })
      .then(function () { setCartOpen(true); showToast('Added to cart'); })
      .catch(function (err) { showToast(String((err && err.message) || 'Could not add this item to the cart.'), true); })
      .then(function () { if (btn) btn.disabled = false; });
  });

  document.addEventListener('click', function (e) {
    var removeBtn = e.target && e.target.closest ? e.target.closest('[data-cart-remove]') : null;
    if (removeBtn) {
      e.preventDefault();
      removeBtn.disabled = true;
      fetch(root + 'cart/change.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id: removeBtn.getAttribute('data-cart-remove'), quantity: 0 })
      }).then(refreshCart).catch(function () { showToast('Could not update the cart.', true); removeBtn.disabled = false; });
    }
  });

  var mainProductForm = qs('form.c3-product-form');
  var stickyBar = qs('[data-sticky-atc]');
  var buyRow = qs('[data-c3-buy-row]');
  if (stickyBar && buyRow && 'IntersectionObserver' in window) {
    var stickyObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        stickyBar.hidden = entry.isIntersecting && entry.boundingClientRect.top >= 0;
      });
    }, { threshold: 0 });
    stickyObs.observe(buyRow);
  }
  var stickyButton = qs('[data-sticky-atc-button]');
  if (stickyButton && mainProductForm) {
    stickyButton.addEventListener('click', function () {
      if (mainProductForm.requestSubmit) mainProductForm.requestSubmit();
      else mainProductForm.submit();
    });
  }

  document.addEventListener('click', function (e) {
    var thumb = e.target && e.target.closest ? e.target.closest('[data-c3-gallery-thumb]') : null;
    if (!thumb) return;
    var main = qs('[data-c3-gallery-main]');
    if (!main) return;
    main.src = thumb.getAttribute('data-full') || main.src;
    main.alt = thumb.getAttribute('data-alt') || main.alt;
    qsa('[data-c3-gallery-thumb]').forEach(function (b) {
      b.setAttribute('aria-pressed', b === thumb ? 'true' : 'false');
    });
  });

  var filterForm = qs('[data-c3-filter-form]');
  if (filterForm) {
    filterForm.addEventListener('change', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.matches('[data-c3-sort], .c3-filter-option input[type="checkbox"]')) filterForm.submit();
    });
  }
  var filterToggle = qs('[data-c3-filter-toggle]');
  var filterPanel = qs('[data-c3-filter-panel]');
  if (filterToggle && filterPanel) {
    var syncFilterPanel = function () {
      if (window.matchMedia && window.matchMedia('(max-width: 900px)').matches) {
        if (!filterToggle.dataset.c3Init) {
          filterPanel.hidden = true;
          filterToggle.dataset.c3Init = '1';
        }
      } else {
        filterPanel.hidden = false;
      }
    };
    syncFilterPanel();
    window.addEventListener('resize', syncFilterPanel);
    filterToggle.addEventListener('click', function () {
      var showing = filterPanel.hidden;
      filterPanel.hidden = !showing;
      filterToggle.setAttribute('aria-expanded', showing ? 'true' : 'false');
    });
  }

  var revealNodes = qsa('[data-reveal]');
  if (revealNodes.length) {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if ('IntersectionObserver' in window && !reduce) {
      var revealObs = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            revealObs.unobserve(entry.target);
          }
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
      document.documentElement.classList.add('c3-js');
      revealNodes.forEach(function (el) { revealObs.observe(el); });
    } else {
      revealNodes.forEach(function (el) { el.classList.add('is-visible'); });
    }
  }

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (searchModal && !searchModal.hidden) setSearchOpen(false);
      else if (cartDrawer && !cartDrawer.hidden) setCartOpen(false);
      else if (menu && !menu.hidden) setOpen(false);
    }
  });

  function onScroll() {
    if (!header) return;
    header.classList.toggle('is-scrolled', window.scrollY > 8);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();

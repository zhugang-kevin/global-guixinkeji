(function () {
  'use strict';

  var reveals = Array.prototype.slice.call(document.querySelectorAll('.dj-reveal'));
  if (!reveals.length) return;

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) {
    reveals.forEach(function (element) {
      element.classList.add('is-visible');
    });
    return;
  }

  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.12 });

  reveals.forEach(function (element) {
    observer.observe(element);
  });

  window.setTimeout(function () {
    reveals.forEach(function (element) {
      element.classList.add('is-visible');
    });
  }, 2500);

  // Build a table of contents from article/page headings.
  document.querySelectorAll('[data-toc]').forEach(function (toc) {
    var layout = toc.closest('.dj-article-layout, .dj-page-layout');
    var source = layout ? layout.querySelector('[data-toc-source]') : null;
    var target = toc.querySelector('[data-toc-links]');
    if (!source || !target) return;
    var headings = Array.prototype.slice.call(source.querySelectorAll('h2, h3'));
    headings.forEach(function (heading, index) {
      if (!heading.id) heading.id = 'section-' + (index + 1);
      var link = document.createElement('a');
      link.href = '#' + heading.id;
      link.textContent = heading.textContent.trim();
      if (heading.tagName === 'H3') link.style.paddingLeft = '12px';
      target.appendChild(link);
    });
    if (!headings.length) {
      var empty = document.createElement('p');
      empty.textContent = 'No sections yet.';
      empty.style.color = 'var(--dj-muted)';
      empty.style.fontSize = '12px';
      target.appendChild(empty);
    }
  });

})();

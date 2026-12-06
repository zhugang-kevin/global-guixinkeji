from pathlib import Path

p = Path('sections/dorjea-incense-home.liquid')
s = p.read_text(encoding='utf-8')

old_hero = '''  <section class="dih-hero-v3" aria-labelledby="dih-title">
    <img
      class="dih-hero-v3__bg"
      src="{{ 'dorjea-potala.jpg' | asset_url }}"
      srcset="{{ 'dorjea-potala-960.jpg' | asset_url }} 960w, {{ 'dorjea-potala-1280.jpg' | asset_url }} 1280w, {{ 'dorjea-potala.jpg' | asset_url }} 1600w"
      sizes="100vw"
      width="1600" height="1000"
      alt="The Potala Palace in Lhasa, Tibet"
      loading="eager"
      decoding="async">
    <div class="dih-wrap dih-hero-v3__inner">
      <p class="dih-eyebrow">DORJEA · MADE IN TIBET</p>
      <h1 id="dih-title">The Living Heritage<br><em>of Tibetan Handicraft.</em></h1>
      <p class="dih-lede">From incense and thangka to the stories of the artisans who create them. Documented origin, stated materials, no invented heritage.</p>
      <div class="dih-actions">
        <a class="dih-btn" href="#dih-collection">Explore the Collection</a>
        <a class="dih-text-link" href="/pages/artisans">Meet the Artisans</a>
      </div>
      <p class="dih-micro">First incense collection in development. Thangka and artisan programs follow documented evidence.</p>
    </div>
    <p class="dih-hero-v3__credit">Potala Palace, Lhasa · <a href="https://www.rawpixel.com/image/6030933/photo-image-public-domain-nature-free" target="_blank" rel="noopener">CC0 / Rawpixel</a></p>
  </section>'''

new_hero = '''  <section class="dih-hero-v3" aria-labelledby="dih-title">
    <img
      class="dih-hero-v3__bg"
      src="{{ 'dorjea-hero-1200.jpg' | asset_url }}"
      srcset="{{ 'dorjea-hero-720.jpg' | asset_url }} 720w, {{ 'dorjea-hero-960.jpg' | asset_url }} 960w, {{ 'dorjea-hero-1200.jpg' | asset_url }} 1200w"
      sizes="100vw"
      width="1200" height="1200"
      alt="Incense burning in a low ceramic holder — illustrative image"
      loading="eager"
      fetchpriority="high"
      decoding="async">
    <div class="dih-wrap dih-hero-v3__inner">
      <p class="dih-eyebrow">DORJEA · TIBETAN INCENSE</p>
      <h1 id="dih-title">The Living Heritage<br><em>of Tibetan Handicraft.</em></h1>
      <p class="dih-lede">Tibetan incense, with materials, origin and process stated plainly. First collection in development; evidence before sale.</p>
      <div class="dih-hero-v3__waitlist" id="dih-waitlist">
        {% form 'customer', id: 'DihHeroWaitlist', class: 'dih-hero-waitlist' %}
          <input type="hidden" name="contact[tags]" value="newsletter, waitlist">
          <label class="visually-hidden" for="DihHeroWaitlistEmail">Email</label>
          <input id="DihHeroWaitlistEmail" type="email" name="contact[email]" value="{{ form.email }}" placeholder="Your email" autocomplete="email" required>
          <button type="submit">Join the waitlist</button>
          {% if form.posted_successfully? %}<p class="dih-form-note">You are on the list. We will write when the first batch is ready.</p>{% endif %}
          {% if form.errors %}<p class="dih-form-note">That email does not look right. Please try again.</p>{% endif %}
        {% endform %}
        <p class="dih-hero-waitlist-note">First collection and material notes. No advertising list.</p>
      </div>
      <div class="dih-actions">
        <a class="dih-text-link" href="/collections/coming-soon">Explore the collection directions</a>
      </div>
      <p class="dih-micro">Illustrative image. Real batch and workshop photography will replace it when available.</p>
    </div>
    <p class="dih-hero-v3__credit">Illustrative image · <a href="https://www.flickr.com/photos/7450164@N08/8593441014" target="_blank" rel="noopener">Wesley Peyton, CC BY 2.0</a></p>
  </section>'''

if old_hero not in s:
    raise SystemExit('hero block not found')
s = s.replace(old_hero, new_hero)

old_cards_start = s.index('    <div class="dih-cards">')
old_cards_end = s.index('    <p class="dih-fineprint">These are collection directions. Final blends, names and prices are published only when the real products are listed.</p>', old_cards_start)
old_cards_end += len('    <p class="dih-fineprint">These are collection directions. Final blends, names and prices are published only when the real products are listed.</p>')
new_cards = "    {% render 'dorjea-coming-soon-cards' %}\n    <p class=\"dih-fineprint\">Join the list for the direction you want to follow. No price or purchase button goes live until the batch and evidence exist.</p>"
s = s[:old_cards_start] + new_cards + s[old_cards_end:]

s = s.replace('<p class="dih-note">These are collection directions, not live products. Blends, names and prices follow the real products; no purchase until they are listed.</p>', '<p class="dih-note">These are collection directions, not live products. Join the list for the direction you want to follow.</p>')

s = s.replace('<div class="dih-trust__item"><span>01</span><b>Made in Tibet</b><p>Production site and batch records are documented; origin details are published with each product.</p></div>', '<div class="dih-trust__item"><span>01</span><b>Origin records</b><p>Production site and batch records are published when they exist; otherwise origin stays pending.</p></div>')
s = s.replace('<div class="dih-trust__item"><span>03</span><b>Hand-blended</b><p>Selection, grinding, blending and slow drying, following the workshop’s real process.</p></div>', '<div class="dih-trust__item"><span>03</span><b>Method stated</b><p>The workshop’s real process is described; no “handmade” claim without a record.</p></div>')
s = s.replace('<div class="dih-trust__item"><span>03</span><b>Hand-blended</b><p>Selection, grinding, blending and slow drying, following the workshop\'s real process.</p></div>', '<div class="dih-trust__item"><span>03</span><b>Method stated</b><p>The workshop\'s real process is described; no “handmade” claim without a record.</p></div>')

s = s.replace('<p>Tibetan incense is often described with atmosphere and very little evidence: “Himalayan”, “ancient”, “sacred”, with no production site, material list or batch record. DORJEA exists to make the opposite normal — a Tibetan incense brand that can show where it is made, what is in it and who did the work, without turning a living craft into a museum prop.</p>', '<p>Tibetan incense is often described with atmosphere and very little evidence. DORJEA exists to state what is known, mark what is pending, and never turn a living craft into a prop.</p>')

s = s.replace('<h2 id="dih-origin-title">Made in Tibet.<br>Documented, not decorative.</h2>', '<h2 id="dih-origin-title">Tibetan incense.<br>Stated plainly.</h2>')
s = s.replace('<p>The production site and batch records are documented. Origin, material and process details are published with each product, not hidden behind a landscape.</p>', '<p>Production site, materials and batch records are published only when they exist. Until then, the field stays pending — not filled with a landscape.</p>')

start = s.find('  <div class="dih-wrap dih-prov">')
if start != -1:
    end = s.index('\n  </div>', start) + len('\n  </div>')
    s = s[:start] + s[end:]

start = s.find('  <section class="dih-wrap dih-waitlist" id="dih-waitlist"')
if start != -1:
    end = s.index('\n  </section>', start) + len('\n  </section>')
    s = s[:start] + s[end:]

s = s.replace('''  } else {
    revealTargets.forEach(function (el) { el.classList.add('is-visible'); });
  }
})();''', '''  } else {
    revealTargets.forEach(function (el) { el.classList.add('is-visible'); });
  }
  window.setTimeout(function () {
    revealTargets.forEach(function (el) { el.classList.add('is-visible'); });
  }, 2500);
})();''')

p.write_text(s, encoding='utf-8')
print('homepage patched')

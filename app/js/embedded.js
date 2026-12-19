'use strict';
// App Bridge is the only sign-in surface. Keep both sessions in memory.
(function (global) {
  const root = document.getElementById('home');
  if (!root) return;
  const byId = id => root.querySelector('#' + id);
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  let zh = /^zh\b/i.test(new URLSearchParams(global.location.search).get('locale') || '');
  const t = (en, cn) => zh ? cn : en;
  const date = value => new Date(value).toLocaleString(zh ? 'zh-CN' : 'en-US');
  const btn = (id, label, kind = '', attrs = '') => '<button type="button" id="' + id + '" class="' + kind + '"' + (attrs ? ' ' + attrs : '') + '>' + label + '</button>';
  const msg = (text, kind = '') => '<div role="status" class="notice ' + kind + '">' + text + '</div>';
  let session, connectedShop, data, drafts = {}, templates = [], pages = [], tab = 'overview';
  let busy = false, syncIssue = false, notice = '', issue = '', productLimit = 10, orderLimit = 8;
  let likes = [], likedOnly = false, reviewAsked = false;
  const editing = {}, receipts = {};
  let picture = null, pictureVersion = 0, privacy = null;
  const admin = () => 'https://admin.shopify.com/store/' + session.shop.split('.')[0] + '/';
  function openAdmin(url) {
    if (url && url.startsWith(admin())) global.open(url, '_top');
  }
  async function api(path, body, access) {
    const idToken = access || await global.shopify.idToken();
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken };
    if (!access) headers['X-Guixin-Session'] = session.token;
    const res = await global.fetch('/api/' + path, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json = await res.json();
    if (!res.ok || !json?.ok) throw Object.assign(Error('Shopify'), { code: json?.code, status: res.status, result: json });
    return json;
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    notice = issue = '';
    root.setAttribute('aria-busy', 'true');
    root.querySelectorAll('button,input,textarea,select').forEach(el => { el.disabled = true; });
    const live = byId('live');
    if (live) live.textContent = t('Working…', '正在处理…');
    try { await task(); }
    catch (err) {
      if (err.status === 401) session = null;
      if (err.status === 402 && session) session.billing = err.result.billing;
      if (err.code === 'BILLING_VERIFY_FAILED' && session) session.billing = null;
      issue = err.code || 'FAILED';
    } finally {
      busy = false;
      render();
      if (issue || notice) byId('live')?.focus();
    }
  }
  async function connect() {
    const shop = session?.shop || connectedShop;
    session = data = privacy = null;
    const start = Date.now();
    while (!global.shopify?.idToken && Date.now() - start < 8000) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const token = await global.shopify?.idToken?.();
    if (!token) throw Error('App Bridge');
    const next = await api('shopify/app/session', {}, token);
    if (!next.token || (shop && shop !== next.shop)) throw Error('Shop changed');
    connectedShop = next.shop;
    session = next;
    if (session.billing?.entitled && !session.billingError) await load();
  }
  async function load() {
    const [snapshot, copy, layouts, landing, liked] = await Promise.all([
      api('stores/overview'), api('copy/drafts'), api('landing/templates'), api('landing/pages'), api('shopify/app/likes')
    ]);
    data = snapshot;
    drafts = copy.drafts;
    pages = landing.pages;
    templates = layouts.templates;
    likes = Array.isArray(liked.ids) ? liked.ids : [];
    syncIssue = data.connection.syncFailed;
    if (!data.connection.lastSyncAt && !syncIssue) await sync();
  }
  async function sync() {
    let response;
    try { response = await api('shopify/reconcile', { dryRun: false }); }
    catch (err) {
      if (err.status !== 409) throw err;
      response = err.result;
    }
    data = await api('stores/overview');
    syncIssue = !response.ok || !response.total || data.connection.syncFailed;
    if (!syncIssue) notice = t('Sync complete. Your store snapshot is up to date.', '同步完成，已刷新店铺数据。');
  }
  function gate() {
    const billing = session?.billing;
    const available = billing?.verified && !session.billingError && !billing.entitled;
    let text;
    if (issue === 'SHOPIFY_SHOP_ALREADY_BOUND' || issue === 'SHOPIFY_SCOPES_MISSING') text = errorMessage();
    else if (!session) text = t('Open Guixin Connector from Apps in your Shopify admin. If it is already open, retry the connection.', '请从 Shopify 后台的「应用」打开 Guixin Connector，或重试连接。');
    else if (!billing?.verified || session.billingError) text = t('We cannot verify your plan right now. No new purchase is needed. Retry or contact support.', '目前不能核实套餐，不要重复订购。请重试或联系支持。');
    else if (!available) text = t('We could not finish connecting your store. Check the app permissions and retry.', '店铺尚未连接完成。请检查应用权限后重试。');
    else text = t('Sync products and orders, prepare search listings and send unpublished drafts to Shopify for your review.', '同步商品和订单，准备搜索信息，把未发布的草稿送到 Shopify 复核。');
    return '<section class="panel gate"><h2>' + (available ? 'Guixin Monthly' : t('Connection paused', '连接暂停')) +
      '</h2><p>' + text + '</p>' + (available ? '<p class="price">$' + esc(billing.plan.amount) + ' USD ' +
      t('every 30 days', ' / 30 天') + '</p><p>' + t('30-day free trial for eligible stores. The trial starts when you approve the plan in Shopify and ends 30 days later; after that USD $5.00 renews every 30 days unless you cancel in Shopify before the trial ends. Shopify confirms eligibility and the exact trial dates before approval. Price excludes applicable taxes and other charges.', '符合条件的店铺可免费试用 30 天。试用从你在 Shopify 批准套餐当天开始，30 天后结束；之后每 30 天续费 5.00 美元，除非你在试用结束前于 Shopify 取消。资格与准确试用日期以 Shopify 确认页为准。价格不含适用税费及其他费用。') + '</p>' +
      '<p><small>' + t('Subscriptions, cancellations, and refunds are handled only by Shopify App Pricing; no charges are taken inside this app.', '订阅、取消与退款只由 Shopify App Pricing 处理；本应用内不会收取任何费用。') + '</small></p>' : '') +
      '<div class="row">' + (available && billing.planSelectionUrl ? btn('plan', t('Subscribe in Shopify', '在 Shopify 订阅套餐'), 'primary') : '') +
      btn('retry', available ? t('I approved it · Check again', '已批准，重新核实') : t('Retry connection', '重试连接')) + '</div></section>';
  }

  function inventory(p) {
    const variants = p.shopifyVariants || [];
    if (!variants.length || variants.some(v => v.inventoryQuantity == null)) return t('Inventory unavailable', '暂无库存数据');
    const qty = variants.reduce((sum, v) => sum + Number(v.inventoryQuantity), 0);
    return esc(qty) + t(' in stock', ' 件库存');
  }
  function money(amount, currency) {
    if (amount == null || !currency || !Number.isFinite(Number(amount))) return '—';
    return esc(currency) + ' ' + Number(amount).toFixed(2);
  }
  function shownProducts() {
    const list = data && Array.isArray(data.products) ? data.products : [];
    return likedOnly ? list.filter(p => likes.includes(String(p.shopifyProductId))) : list;
  }
  function overview() {
    const { connection: c, total, orders, products } = data;
    const b = session.billing;
    const showIssue = syncIssue || c.syncFailed;
    const done = 1 + Number(c.webhooksReady) + Number(!!c.lastSyncAt && !showIssue);
    const net = Object.entries(total.netByCurrency || {}).map(([cur, amount]) => money(amount, cur)).join(' · ');
    const metric = (label, value) => '<div><span>' + label + '</span><strong>' + value + '</strong></div>';
    const shown = shownProducts();
    const productRows = shown.slice(0, productLimit).map((p, i) => {
      const id = p.shopifyProductId;
      const liked = likes.includes(String(id));
      const photo = p.shopifyImages?.[0]?.url;
      const image = /^https:\/\/cdn\.shopify\.com\//i.test(photo) ? '<img loading="lazy" width="44" height="44" alt="" src="' + esc(photo) + '">' : '';
      return '<li>' + image + '<div class="grow"><b>' + esc(p.title) + '</b><small>' + inventory(p) + '</small></div>' +
        (/^\d+$/.test(id) ? btn('like-' + i, liked ? t('♥ Liked', '♥ 已喜欢') : t('♡ Like', '♡ 喜欢'), liked ? 'liked' : '', 'aria-pressed="' + (liked ? 'true' : 'false') + '"') : '') +
        btn('use-' + i, t('Use for article', '用作文章素材')) +
        (/^\d+$/.test(id) ? btn('item-' + i, t('View', '查看')) : '') + '</li>';
    }).join('');
    const orderRows = orders.slice(0, orderLimit).map((o, i) => {
      const refund = Number(o.refundedAmount) > 0 ? ' · ' + t('Refund ', '退款 ') + money(o.refundedAmount, o.currency) : '';
      const state = o.status === 'cancelled' ? t('Cancelled', '已取消') :
        o.fulfillmentStatus === 'fulfilled' ? t('Fulfilled', '已履约') :
        /partial/i.test(o.fulfillmentStatus) ? t('Partially fulfilled', '部分履约') : t('Awaiting fulfillment', '待履约');
      return '<li><div class="grow"><b>' + money(o.amount, o.currency) + '</b>' + refund + '<small>' + state +
        '</small></div>' + (/^\d+$/.test(o.externalId) ? btn('order-' + i, t('Order ', '订单 ') + esc(o.externalId)) : '') + '</li>';
    }).join('');
    const list = (heading, rows, more, id, empty, tools) => '<section class="panel"><div class="row between"><h2>' + heading + '</h2>' + (tools || '') + '</div>' +
      (rows ? '<ul>' + rows + '</ul>' : '<p>' + empty + '</p>') + (more ? btn(id, t('Show more', '查看更多')) : '') + '</section>';
    const trialStart = b.trialStartedAt ? date(b.trialStartedAt) : null;
    const trialEnd = b.trialEndsAt ? date(b.trialEndsAt) : null;
    const periodEnd = b.currentPeriodEnd ? date(b.currentPeriodEnd) : null;
    const subStatus = b.cancelAtEndOfCycle ? t('Cancellation scheduled', '已安排在周期末取消') :
      b.status === 'TRIAL' ? (b.noCharge ? t('30-day free trial · no charge (test store)', '30 天免费试用 · 测试店免费') : t('30-day free trial', '30 天免费试用')) :
      t('Active', '已生效');
    const accessEnd = b.cancelAtEndOfCycle ? periodEnd : (b.status === 'TRIAL' ? trialEnd : periodEnd);
    const likeTools = products.length ? btn('toggleLiked', likedOnly ? t('Show all', '显示全部') : t('Liked only', '只看已喜欢'), likedOnly ? 'primary' : '') : '';
    const productsHeading = t('Products & inventory', '商品与库存') + (likes.length ? ' · ' + likes.length + t(' liked', ' 已喜欢') : '');
    return '<section class="panel"><div class="row between"><h2>' + t('Store setup', '店铺连接进度') + ' · ' + done + '/3</h2>' +
      btn('sync', t('Sync now', '立即同步'), 'primary') + '</div>' +
      '<progress aria-label="' + t('Store setup', '店铺连接进度') + '" max="3" value="' + done + '"></progress>' +
      '<p>' + t('Connected', '已授权') + ' · ' + (c.webhooksReady ? t('Store updates on', '店铺事件已接入') : t('Store updates incomplete', '店铺事件未全部接入')) +
      ' · ' + (c.lastSyncAt ? t('Last full sync: ', '上次完整同步：') + esc(date(c.lastSyncAt)) : t('No complete sync yet', '尚未完成首次同步')) + '</p>' +
      (!c.webhooksReady || session.warnings?.length ? msg(t('Some store updates may be delayed. Retry setup to reconnect.', '部分更新可能延迟，请重试连接。') +
        ' ' + btn('retry', t('Retry setup', '重试连接')), 'warn') : '') +
      (showIssue ? '<div class="notice warn" id="syncIssue" role="alert">' +
        t('Sync incomplete. Counts may be out of date. Check access to orders and products, then sync again.', '同步不完整，统计可能过时。请检查商品和订单权限，再重新同步。') + '</div>' : '') +
      (!c.channelReady || !c.locationReady ? msg(t('Check your Online Store channel and stocking location in Shopify before publishing.', '发布前请在 Shopify 确认在线商店渠道和库存地点。'), 'warn') : '') +
      '<div class="stats">' + metric(t('Products', '商品'), total.products) + metric(t('Recorded orders', '已记录订单'), showIssue ? '—' : total.orders) +
      metric(t('Order value after refunds', '扣除退款的订单金额'), showIssue ? '—' : net || '—') + '</div>' +
      '<small>' + t('Synced orders only, excluding cancellations. Not profit or a Shopify payout.', '只统计已同步的非取消订单金额，不代表利润或 Shopify 实际结算额。') + '</small></section>' +
      list(productsHeading, productRows, shown.length > productLimit, 'moreProducts',
        likedOnly ? t('No liked products yet. Tap Like on a product to save it here.', '还没有喜欢的商品。点击商品上的“喜欢”即可收藏至此。') :
          t('No products loaded. Create a product draft or sync your store.', '尚无已导入商品。创建商品草稿或同步店铺。'), likeTools) +
      list(t('Order activity', '订单动态'), orderRows, orders.length > orderLimit, 'moreOrders',
        showIssue ? t('Order data unavailable.', '订单数据暂不可用。') : t('No orders recorded yet.', '尚未记录订单。')) +
      '<section class="panel" id="subscriptionPolicy"><div class="row between"><h2>Guixin Monthly</h2><div class="row">' +
      btn('plan', t('Manage subscription in Shopify', '在 Shopify 管理订阅')) +
      btn('cancelPlan', t('Unsubscribe / cancel in Shopify', '在 Shopify 取消订阅')) + '</div></div>' +
      '<div class="stats">' + metric(t('Plan status', '套餐状态'), subStatus) +
      metric(t('Trial start', '试用开始'), trialStart || t('Not in trial', '当前不在试用期')) +
      metric(t('Trial end', '试用结束'), trialEnd || '—') + '</div>' +
      '<p><b>' + t('Next billing / access end: ', '下个账期 / 可用截止：') + '</b>' + esc(accessEnd || '—') + '</p>' +
      '<ul class="policy-list">' +
      '<li>' + t('Subscription: USD $5.00 every 30 days after a 30-day free trial. Price excludes applicable taxes and other charges; Shopify confirms the exact trial start and end dates.', '订阅：30 天免费试用结束后每 30 天 5.00 美元。价格不含适用税费及其他费用；准确试用起止日期以 Shopify 为准。') + '</li>' +
      '<li>' + t('Trial and renewal: the 30-day trial starts when Shopify records your approved subscription. Unless you cancel in Shopify before the trial ends, it renews automatically every 30 days.', '试用与续费：30 天试用从 Shopify 记录你批准的订阅时开始。除非你在试用结束前于 Shopify 取消，否则每 30 天自动续费。') + '</li>' +
      '<li>' + t('Cancel / unsubscribe: use Unsubscribe / cancel in Shopify before the trial or current period ends. A scheduled cancellation keeps access until the end of the paid/trial period; no further charge after that. Uninstalling in Shopify ends access and cancels the app subscription.', '取消订阅：请在试用或当前周期结束前使用“在 Shopify 取消订阅”。已安排的取消会保留权限至当前试用/付费周期结束，之后不再扣费。在 Shopify 卸载应用会停止访问并取消应用订阅。') + '</li>' +
      '<li>' + t('Billing and refunds: all charges are handled by Shopify App Pricing and appear in Shopify admin. No charges happen inside this app. Refunds follow Shopify policy and applicable law.', '账单与退款：所有扣费均由 Shopify App Pricing 处理并显示在 Shopify 后台；本应用内不收费。退款遵循 Shopify 政策与适用法律。') + '</li>' +
      '</ul>' + (b.pendingChange ? '<p><small>' + t('A plan change is scheduled in Shopify.', 'Shopify 中已安排套餐变更。') + '</small></p>' : '') + '</section>';
  }

  function field(key, label, limit, area = false) {
    const value = esc(editing[tab]?.[key]);
    const attrs = ' id="' + key + '" maxlength="' + limit + '"';
    return '<label>' + label + (area ? '<textarea rows="7"' + attrs + '>' + value + '</textarea>' :
      '<input' + attrs + ' value="' + value + '">') + '</label>';
  }
  function remember() {
    if (!byId('title')) return;
    const fields = editing[tab];
    root.querySelectorAll('input,textarea').forEach(el => { if (el.type !== 'file') fields[el.id] = el.value; });
  }
  function editor() {
    const page = tab === 'page', article = tab === 'article';
    const last = drafts[tab];
    if (!editing[tab]) editing[tab] = { ...(last?.output || {}) };
    const receipt = receipts[tab];
    const completed = receipt && receipt.key === fingerprint();
    const title = page ? t('Landing page', '落地页') : article ? t('Blog article', '博客文章') : t('Product', '商品');
    const prompt = page ? t('Save a page privately, then send it to Shopify as a hidden page.', '先保存页面，再以隐藏状态发送到 Shopify。') :
      article ? t('Enter your blog handle, not a URL. Leave blank to use Journal or your first blog.', '填写博客栏目的短名，而非网址。留空使用 Journal 或首个栏目。') :
      t('Create a new product draft. Set price, inventory and sales channels in Shopify before publishing.', '新建商品草稿。发布前请在 Shopify 核对价格、库存和销售渠道。');
    const pageList = page && pages.length ? '<div class="row">' + btn('newPage', t('New page', '新建页面')) +
      pages.slice(0, 12).map((p, i) => btn('page-' + i, esc(p.title))).join('') + '</div>' : '';
    return '<section class="panel editor"><h2>' + title + '</h2><p>' + prompt + '</p>' + pageList +
      (page ? field('brandName', t('Brand', '品牌'), 80) : '') +
      field('title', t('Title', '标题'), page ? 140 : 230) +
      field('content', t('Description or verified facts', '正文或已核实的事实'), page ? 600 : 20000, true) +
      (page ? field('imageUrl', t('Public image link', '公开主图网址'), 1000) +
        field('ctaUrl', t('Button destination', '按钮网址'), 1000) +
        field('ctaLabel', t('Button label', '按钮文字'), 40) : '') +
      (article ? field('blog_handle', t('Blog handle', '博客栏目短名'), 100) +
        field('tags', t('Tags · separate with commas', '标签 · 逗号分隔'), 1000) : '') +
      (!page && !article ? '<label>' + t('Product photo · JPG, PNG or WebP · up to 4 MB', '商品原图 · 支持 JPG、PNG、WebP · 最大 4 MB') +
        '<input id="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>' +
        '<small id="photoState">' + (picture ? t('Photo selected. It stays in this tab until you send the draft.', '已选原图，仅保留在本页，发送草稿时才上传。') :
          t('Select a photo or use a public image link. Local photos are not saved with the text.', '可选择原图或填写公开图片网址。保存文案时不保存本地图片。')) + '</small>' +
        (picture ? btn('clearPhoto', t('Remove photo', '移除图片')) : field('imageUrl', t('Public product photo link', '商品主图 · 公开图片网址'), 1000)) : '') +
      (!page ? field('question', t('Customer question · optional', '顾客问题 · 可选'), 200) +
        field('answer', t('Verified answer · optional', '已核实的答复 · 可选'), 600) : '') +
      '<div class="row between"><h3>' + t('Search preview', '搜索预览') + '</h3>' +
      btn('prepare', t('Fill from facts', '从事实补全搜索信息')) + '</div>' +
      field('meta_title', t('Search title · 70 characters', '搜索标题 · 70 字符'), 70) +
      field('meta_description', t('Search description · 200 characters', '搜索描述 · 200 字符'), 200) +
      '<div class="preview" id="preview"></div><div id="quality"></div><div class="row">' + btn('save', t('Save draft', '保存草稿')) +
      btn('push', t('Send unpublished draft', '发送为未发布草稿'), 'primary') +
      (receipt ? btn('review', t('Review in Shopify', '去 Shopify 复核')) : '') + '</div>' +
      (completed ? msg(t('Draft received by Shopify. Nothing has been published.', 'Shopify 已接收草稿，未执行发布。')) : '') +
      '<small>' + t('Saving updates your private draft only. Publishing is a separate decision in Shopify.', '保存只更新工作区草稿。最终发布需要在 Shopify 单独确认。') + '</small></section>';
  }
  function fingerprint() { return JSON.stringify(editing[tab]) + (tab === 'product' ? pictureVersion : ''); }
  function preview() {
    const f = editing[tab];
    byId('preview').innerHTML = '<b>' + esc(f.meta_title || f.title || '—') + '</b><p>' + esc(f.meta_description || f.content?.slice(0, 160) || '—') + '</p>';
    const checks = [[f.title?.trim(), t('title', '标题')], [f.content?.trim(), t('description', '正文')],
      [f.meta_title?.trim(), t('search title', '搜索标题')], [f.meta_description?.trim(), t('search description', '搜索描述')]];
    if (tab === 'product') checks.push([picture || f.imageUrl, t('photo', '主图')]);
    if (tab === 'page') checks.push([f.brandName?.trim(), t('brand', '品牌')]);
    const missing = checks.filter(([done]) => !done);
    const pct = Math.round(100 * (checks.length - missing.length) / checks.length);
    byId('quality').innerHTML = '<b>' + t('Draft completeness', '草稿完整度') + ' · ' + pct + '%</b>' +
      '<progress aria-label="' + t('Draft completeness', '草稿完整度') + '" max="' + checks.length + '" value="' +
      (checks.length - missing.length) + '" class="' + (pct === 100 ? 'ready' : 'partial') + '"></progress><p>' +
      (missing.length ? t('Next: add ', '下一步补充：') + missing.map(([, label]) => label).join(' · ') :
        t('Review facts before publication. This is not a search ranking.', '请在发布前核对事实。完整度不代表搜索排名。')) + '</p>';
    byId('push').disabled = receipts[tab]?.key === fingerprint();
  }
  function prepare() {
    remember();
    const f = editing[tab];
    if (!f.meta_title) f.meta_title = f.title.trim().slice(0, 70);
    if (!f.meta_description) f.meta_description = f.content.trim().replace(/\s+/g, ' ').slice(0, 160);
    byId('meta_title').value = f.meta_title;
    byId('meta_description').value = f.meta_description;
    preview();
  }
  async function save(send) {
    const f = editing[tab];
    const page = tab === 'page';
    if (!f.title.trim() || (send && !f.content.trim()) || (page && !f.brandName.trim())) {
      issue = 'MISSING'; return;
    }
    if (send && !!f.question?.trim() !== !!f.answer?.trim()) { issue = 'PAIR'; return; }
    if (send && !(tab === 'product' && picture) && f.imageUrl && !/^https:\/\/[^/]+\//i.test(f.imageUrl)) { issue = 'IMAGE'; return; }
    if (page) {
      const out = await api('landing/pages', {
        id: f.id, templateSlug: f.templateSlug || templates[0]?.slug,
        shopDomain: session.shop, title: f.title, brandName: f.brandName, subtitle: f.content,
        ctaLabel: f.ctaLabel, ctaUrl: f.ctaUrl, imageUrl: f.imageUrl,
        seoTitle: f.meta_title, seoDescription: f.meta_description, lang: f.lang || 'en'
      });
      f.id = out.page.id;
      pages = [out.page, ...pages.filter(p => p.id !== f.id)];
    } else {
      const out = await api('copy/drafts', { type: tab, draft: { ...(drafts[tab] || {}),
        shop: session.shop, output: f, status: 'draft', origin: 'Shopify App Home' } });
      drafts[tab] = out.draft;
    }
    if (!send) { notice = t('Draft saved in your workspace.', '草稿已保存在工作区。'); return; }
    const out = page ? await api('landing/pages/publish-shopify', { id: f.id, shopDomain: session.shop, publish: false }) :
      await api('copy/push-draft', { shop: session.shop, type: tab, fields: f, photo: tab === 'product' ? picture : undefined });
    const item = page ? out.shopify : out;
    if (!item?.adminUrl?.startsWith(admin()) || (tab === 'product' ? item.status !== 'DRAFT' : item.isPublished !== false)) {
      issue = 'CHECK'; return;
    }
    receipts[tab] = { key: fingerprint(), url: item.adminUrl };
    notice = item.warnings?.length ? t('Draft created. Check search fields and media in Shopify.', '已创建草稿，请在 Shopify 核对搜索信息及媒体。') :
      t('Ready for review in Shopify.', '可以在 Shopify 复核。');
    maybeAskReview();
  }

  function reviewMessage(code) {
    const messages = {
      'recently-installed': t('Shopify lets merchants review an app after 24 hours of installation. Please try again later.', 'Shopify 要求安装满 24 小时后才能评价，请稍后再试。'),
      'already-reviewed': t('You have already reviewed Guixin Connector. Thank you for your feedback.', '你已经评价过 Guixin Connector，感谢反馈。'),
      'cooldown-period': t('A review prompt was shown recently. Shopify limits prompts to once every 60 days.', '近期已展示过评价提示，Shopify 限制每 60 天最多一次。'),
      'annual-limit-reached': t('Shopify has reached its annual review prompt limit for this store.', '该店铺已达到 Shopify 年度评价提示上限。'),
      'merchant-ineligible': t('This store is not eligible to submit a review right now.', '当前店铺暂不符合提交评价的条件。'),
      'mobile-app': t('Open Guixin Connector on a desktop browser to leave a review.', '请在桌面浏览器打开 Guixin Connector 后评价。'),
      'already-open': t('The review window is already open.', '评价窗口已经打开。'),
      'open-in-progress': t('The review window is opening.', '评价窗口正在打开。'),
      'cancelled': t('Review prompt was cancelled.', '已取消评价提示。')
    };
    return messages[code] || t('Review prompt is not available right now. You can leave a review later from the Shopify App Store.', '当前无法打开评价窗口，可稍后在 Shopify App Store 评价。');
  }
  async function requestReview() {
    const reviews = global.shopify && global.shopify.reviews;
    if (!reviews || typeof reviews.request !== 'function') {
      notice = reviewMessage('unavailable');
      render();
      return;
    }
    let result;
    try { result = await reviews.request(); }
    catch (_) { result = { success: false }; }
    notice = result && result.success ? t('Review window opened in Shopify. Thank you for your feedback.', '已在 Shopify 打开评价窗口，感谢你的反馈。') : reviewMessage(result && result.code);
    render();
  }
  function maybeAskReview() {
    if (reviewAsked) return;
    const reviews = global.shopify && global.shopify.reviews;
    if (!reviews || typeof reviews.request !== 'function') return;
    reviewAsked = true;
    Promise.resolve(reviews.request()).catch(function () {});
  }

  function errorMessage() {
    if (issue === 'SHOPIFY_SHOP_ALREADY_BOUND') return t('This store already has a workspace. Contact support to recover access.', '该店铺已有工作区，请联系支持恢复访问。');
    if (issue === 'SHOPIFY_SCOPES_MISSING') return t('Review and accept the pending app permissions in Shopify.', '请在 Shopify 复核并同意应用所需权限。');
    if (issue === 'MISSING') return t('Add a title and description. Pages also need a brand.', '请补充标题和正文；落地页还需品牌。');
    if (issue === 'PAIR') return t('Add both the question and its answer, or leave both blank.', '请同时填写问题和答案，或都留空。');
    if (issue === 'IMAGE') return t('Use a JPG, PNG or WebP under 4 MB, or a secure image link.', '请使用 4 MB 内的 JPG、PNG、WebP 图片或安全图片链接。');
    if (issue === 'LANDING_URL_INVALID') return t('Use public, secure links for the image and button.', '请使用安全且公开的图片及按钮链接。');
    if (issue === 'BLOG_NOT_FOUND') return t('Blog not found. Check the handle or create a blog in Shopify first.', '未找到博客栏目。请核对栏目短名或先在 Shopify 创建。');
    if (issue === 'REDLINE_BLOCKED') return t('Check the claims in this draft against your product facts.', '草稿包含待核实的说法，请按商品事实修改。');
    if (issue === 'RATE_LIMITED') return t('Too many requests. Wait a moment and try again.', '请求较多，请稍后重试。');
    return t('Could not confirm the result. Check the draft in Shopify before retrying, or contact support.', '结果尚未核实，请先去 Shopify 检查草稿，再重试或联系支持。');
  }
  function bind(id, handler) {
    byId(id)?.addEventListener('click', () => {
      if (busy || byId(id).disabled) return;
      remember();
      handler();
    });
  }
  function change(next) {
    tab = next;
    notice = issue = '';
    render();
    byId(next)?.focus();
  }
  function privacyPanel() {
    if (!session) return '';
    return '<section class="panel"><div class="row between"><h2>' + t('Customer data requests', '顾客数据请求') + '</h2>' +
      btn('privacyRequests', privacy ? t('Refresh requests', '刷新请求') : t('View requests', '查看请求')) +
      '</div>' + (privacy ? (privacy.length ? '<p>' + t('Download only to respond to the verified requester. Do not share this file publicly.', '仅为已核实的请求人下载答复，不要公开文件。') +
        '</p><ul>' + privacy.map((r, i) => '<li><div class="grow">' + esc(date(r.receivedAt)) +
          ' · ' + esc(r.ordersCount) + t(' orders', ' 单') + '</div>' + btn('export-' + i, t('Download', '下载')) + '</li>').join('') +
        '</ul>' : '<p>' + t('No data requests received.', '暂未收到数据请求。') + '</p>') : '') + '</section>';
  }
  async function downloadRequest(row) {
    const out = await api('shopify/compliance/requests/' + encodeURIComponent(row.id) + '/export');
    const file = new Blob([JSON.stringify({ requestId: out.request.requestId, orders: out.request.orders }, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = 'shopify-data-request.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function render() {
    const active = !!(session?.billing?.verified && session.billing.entitled && !session.billingError && data);
    const tabs = { overview: t('Overview', '概览'), product: t('Product draft', '商品草稿'),
      article: t('Blog article', '博客文章'), page: t('Landing page', '落地页') };
    document.documentElement.lang = zh ? 'zh-CN' : 'en';
    root.setAttribute('aria-busy', 'false');
    const settingsUrl = session?.shop ? admin() + 'settings/apps/app_installations/app/guixin-connector' : 'https://admin.shopify.com/';
    root.innerHTML = '<header class="row"><div class="mark" aria-hidden="true">G</div><div class="grow"><h1>Guixin Connector</h1>' +
      '<small>' + esc(session?.shop) + '</small></div>' + btn('language', zh ? 'English' : '中文') + '</header>' +
      (active ? '<nav class="row">' + Object.keys(tabs).map(id => btn(id, tabs[id], id === tab ? 'current' : '')).join('') + '</nav>' : '') +
      '<div id="live" role="status" tabindex="-1" aria-live="polite">' +
      (session && issue && issue !== 'SHOPIFY_SCOPES_MISSING' ? msg(errorMessage(), 'warn') : notice ? msg(notice) : '') + '</div>' +
      (active ? tab === 'overview' ? overview() : editor() : gate()) +
      (!active || tab === 'overview' ? privacyPanel() : '') +
      '<footer class="row"><div class="row">' + [['support', t('Get help', '获取帮助')], ['privacy', t('Privacy', '隐私')], ['terms', t('Terms', '条款')]]
        .map(([path, label]) => '<a target="_blank" rel="noopener noreferrer" href="/' + path + '">' + label + '</a>').join('') + '</div>' +
      '<div class="row">' + btn('reviewApp', t('Review this app', '评价此应用')) +
      '<a target="_blank" rel="noopener noreferrer" href="' + esc(settingsUrl) + '">' + t('Manage or uninstall in Shopify', '在 Shopify 管理或卸载') + '</a>' +
      '</div></footer>';
    bind('language', () => { zh = !zh; notice = ''; render(); });
    bind('plan', () => openAdmin(session.billing.planSelectionUrl));
    bind('cancelPlan', () => openAdmin(session.billing.planSelectionUrl));
    bind('reviewApp', requestReview);
    bind('retry', () => run(connect));
    bind('privacyRequests', () => run(async () => {
      privacy = (await api('shopify/compliance/requests')).requests;
    }));
    privacy?.forEach((r, i) => bind('export-' + i, () => run(() => downloadRequest(r))));
    if (!active) return;
    byId(tab).setAttribute('aria-current', 'page');
    Object.keys(tabs).forEach(id => bind(id, () => change(id)));
    if (tab === 'overview') {
      bind('sync', () => run(sync));
      bind('moreProducts', () => { productLimit += 20; render(); });
      bind('moreOrders', () => { orderLimit += 20; render(); });
      bind('toggleLiked', () => { likedOnly = !likedOnly; productLimit = 10; render(); });
      shownProducts().slice(0, productLimit).forEach((p, i) => {
        bind('like-' + i, () => run(async () => {
          const id = String(p.shopifyProductId);
          const result = await api('shopify/app/likes', { productId: id, liked: !likes.includes(id) });
          likes = Array.isArray(result.ids) ? result.ids : likes;
          notice = result.liked ? t('Saved to liked products.', '已加入喜欢。') : t('Removed from liked products.', '已取消喜欢。');
        }));
        bind('item-' + i, () => openAdmin(admin() + 'products/' + p.shopifyProductId));
        bind('use-' + i, () => {
          const current = editing.article || drafts.article?.output;
          if ((current?.title || current?.content) && !global.confirm(t('Replace the article in this editor? Saved content stays unchanged until you save.', '替换此编辑器的内容？保存前不会修改已存草稿。'))) return;
          editing.article = { title: p.title, content: p.desc || '' };
          change('article');
        });
      });
      data.orders.slice(0, orderLimit).forEach((o, i) => bind('order-' + i, () => openAdmin(admin() + 'orders/' + o.externalId)));
      return;
    }
    root.querySelectorAll('input,textarea').forEach(el => {
      if (el.type === 'file') return;
      el.value = editing[tab][el.id] || '';
      el.addEventListener('input', () => { remember(); preview(); });
    });
    remember();
    preview();
    byId('photo')?.addEventListener('change', () => {
      const file = byId('photo').files[0];
      if (!file || busy) return;
      remember();
      run(async () => {
        if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 4194304) { issue = 'IMAGE'; return; }
        picture = await new Promise((resolve, reject) => {
          const reader = new global.FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        pictureVersion++;
        editing.product.imageUrl = '';
      });
    });
    bind('clearPhoto', () => { picture = null; pictureVersion++; render(); });
    bind('prepare', prepare);
    bind('save', () => run(() => save(false)));
    bind('push', () => { prepare(); run(() => save(true)); });
    bind('review', () => openAdmin(receipts[tab].url));
    bind('newPage', () => { editing.page = {}; delete receipts.page; change('page'); });
    pages.slice(0, 12).forEach((p, i) => bind('page-' + i, () => {
      editing.page = { id: p.id, templateSlug: p.templateSlug, lang: p.lang, brandName: p.brandName,
        title: p.title, content: p.subtitle, imageUrl: p.imageUrl, ctaUrl: p.ctaUrl, ctaLabel: p.ctaLabel,
        meta_title: p.seoTitle, meta_description: p.seoDescription };
      delete receipts.page;
      change('page');
    }));
  }
  run(connect);
})(window);

// ============================================================
// mini-dom.js — 轻量 DOM 垫片（零依赖）
// ------------------------------------------------------------
// 为什么不用现成库：本项目坚持零依赖（只用 Node 内置模块），
// 离线可跑、不装 npm 就能测。
//
// 能力边界（够用即可，不追求完整实现）：
//   - 标签 / 属性 / 文本 / 注释 的 HTML 解析（innerHTML 赋值会真的建树）
//   - querySelector / querySelectorAll：支持 tag / #id / .class / [attr] / [attr="v"]
//     以及逗号分组和 :not(...)
//   - 事件：addEventListener / dispatchEvent / click / 冒泡
//   - 元素属性：id / className / value / textContent / innerHTML / style / dataset
//     / attributes / children / parentNode / options / disabled / type
//
// 为什么必须真的建树：桌面化改造后前端用 innerHTML 渲染表格、
// 用 querySelectorAll 绑定事件、用 data-* 做事件委托。
// 假垫片（innerHTML 存字符串不解析）会**让这些路径测不到**，
// 正是我们要消灭的那类"看起来绿、实际没跑"的问题。
// ============================================================

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr']);

let nodeSeq = 0;

class Node {
  constructor(type) {
    this.nodeType = type;               // 1=element 3=text 8=comment
    this.childNodes = [];
    this.parentNode = null;
    this.ownerDocument = null;
    this._id = ++nodeSeq;
  }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.childNodes.indexOf(child);
    if (i >= 0) this.childNodes.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(el) {
    if (el === this) return true;
    return this.childNodes.some(c => c.contains && c.contains(el));
  }
  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this._text || '';
    return this.childNodes.map(c => c.textContent).join('');
  }
  set textContent(v) {
    this.childNodes = [];
    if (v !== '' && v !== null && v !== undefined) {
      const t = new Node(3); t._text = String(v); t.parentNode = this; this.childNodes.push(t);
    }
  }
}

class TextNode extends Node {
  constructor(text) { super(3); this._text = text; }
}

class CommentNode extends Node {
  constructor(text) { super(8); this._text = text; }
}

class Element extends Node {
  constructor(tagName, doc) {
    super(1);
    this.tagName = String(tagName).toUpperCase();
    this.localName = String(tagName).toLowerCase();
    this.attributes = {};
    this.style = {};
    this.dataset = {};
    this._listeners = {};
    this.ownerDocument = doc || null;
    this._value = undefined;
    this._options = [];
    this.disabled = false;
    this.checked = false;
  }

  get id() { return this.attributes.id || ''; }
  set id(v) { this.attributes.id = v; }

  get className() { return this.attributes.class || ''; }
  set className(v) { this.attributes.class = v; }

  get classList() {
    const self = this;
    const list = () => (self.attributes.class || '').split(/\s+/).filter(Boolean);
    return {
      add(...c) { const s = list(); c.forEach(x => { if (s.indexOf(x) < 0) s.push(x); }); self.attributes.class = s.join(' '); },
      remove(...c) { self.attributes.class = list().filter(x => c.indexOf(x) < 0).join(' '); },
      toggle(c, force) {
        const has = list().indexOf(c) >= 0;
        const want = force === undefined ? !has : !!force;
        if (want) this.add(c); else this.remove(c);
        return want;
      },
      contains(c) { return list().indexOf(c) >= 0; },
      get length() { return list().length; }
    };
  }

  getAttribute(n) { return Object.prototype.hasOwnProperty.call(this.attributes, n) ? this.attributes[n] : null; }
  setAttribute(n, v) {
    this.attributes[n] = String(v);
    if (n === 'id') { /* id 直接读写 attributes */ }
    if (n.startsWith('data-')) {
      const key = n.slice(5).replace(/-([a-z])/g, (m, c) => c.toUpperCase());
      this.dataset[key] = String(v);
    }
  }
  removeAttribute(n) { delete this.attributes[n]; }
  hasAttribute(n) { return Object.prototype.hasOwnProperty.call(this.attributes, n); }

  get value() { return this._value !== undefined ? this._value : (this.getAttribute('value') || ''); }
  set value(v) { this._value = v; }
  get type() { return this.getAttribute('type') || 'text'; }
  set type(v) { this.setAttribute('type', v); }
  get checked() { return !!this._checked; }
  set checked(v) { this._checked = !!v; }
  get selected() { return !!this._selected; }
  set selected(v) { this._selected = !!v; }
  get disabled() { return !!this._disabled; }
  set disabled(v) { this._disabled = !!v; }

  get options() { return this._options; }

  get innerHTML() { return serialize(this.childNodes); }
  set innerHTML(html) {
    this.childNodes = [];
    const doc = this.ownerDocument || globalThis.__miniDoc;
    parseInto(String(html === null || html === undefined ? '' : html), this, doc);
  }
  get outerHTML() { return '<' + this.localName + '>' + this.innerHTML + '</' + this.localName + '>'; }

  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  }
  removeEventListener(type, fn) {
    const l = this._listeners[type];
    if (l) this._listeners[type] = l.filter(x => x !== fn);
  }
  dispatchEvent(evt) {
    evt.target = evt.target || this;
    let node = this;
    while (node) {
      const l = node._listeners && node._listeners[evt.type];
      if (l) l.slice().forEach(fn => { try { fn.call(node, evt); } catch (e) { /* 冒泡中异常不阻断 */ } });
      if (evt._stopped) break;
      node = node.parentNode;
    }
    return !evt.defaultPrevented;
  }
  click() {
    this.dispatchEvent(makeEvent('click', this));
  }
  focus() { if (globalThis.__miniDoc) globalThis.__miniDoc.activeElement = this; }
  blur() { if (globalThis.__miniDoc && globalThis.__miniDoc.activeElement === this) globalThis.__miniDoc.activeElement = null; }
  closest(sel) {
    let n = this;
    while (n && n.nodeType === 1) {
      if (matches(n, sel)) return n;
      n = n.parentNode;
    }
    return null;
  }
  querySelector(sel) { const r = query(this, sel, true); return r[0] || null; }
  querySelectorAll(sel) { return query(this, sel, false); }
  get offsetParent() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get offsetWidth() { return 100; }
  get offsetHeight() { return 20; }
  setSelectionRange() { }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get nextElementSibling() {
    if (!this.parentNode) return null;
    const sib = this.parentNode.children;
    const i = sib.indexOf(this);
    return sib[i + 1] || null;
  }
  get text() { return this.textContent; }
}

// ---------- HTML 解析 ----------
function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'").replace(/&#96;/g, '`')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

function parseInto(html, root, doc) {
  const stack = [root];
  const re = /<!--([\s\S]*?)-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m[1] !== undefined) {                       // 注释
      const c = new CommentNode(m[1]); c.parentNode = stack[stack.length - 1];
      stack[stack.length - 1].childNodes.push(c);
      continue;
    }
    if (m[2] !== undefined) {                       // 闭合标签
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].localName === m[2].toLowerCase()) { stack.length = i; break; }
      }
      continue;
    }
    if (m[3] !== undefined) {                       // 开始标签
      const tag = m[3].toLowerCase();
      const el = new Element(tag, doc);
      const attrStr = m[4] || '';
      const are = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
      let a;
      while ((a = are.exec(attrStr)) !== null) {
        const name = a[1];
        const val = a[2] !== undefined ? a[2] : (a[3] !== undefined ? a[3] : (a[4] !== undefined ? a[4] : ''));
        el.setAttribute(name, decodeEntities(val));
      }
      const parent = stack[stack.length - 1];
      el.parentNode = parent;
      parent.childNodes.push(el);
      if (tag === 'select') { /* options 由 select 初始化子 option */ }
      if (tag === 'option') {
        const sel = parent && parent.localName === 'select' ? parent : null;
        if (sel) {
          const o = new Element('option', doc);
          o.value = el.getAttribute('value') || el.textContent;
          o.textContent = el.textContent;
          o._selected = el.hasAttribute('selected');
          sel._options.push(o);
          el._isOptionProxy = true;
        }
      }
      if (!VOID_TAGS.has(tag) && !m[5]) stack.push(el);
      continue;
    }
    if (m[6] !== undefined) {                       // 文本
      const txt = decodeEntities(m[6]);
      if (txt.trim() === '' && !txt.includes(' ')) continue;
      const t = new TextNode(txt);
      const parent = stack[stack.length - 1];
      t.parentNode = parent;
      parent.childNodes.push(t);
    }
  }
}

function serialize(nodes) {
  return nodes.map(n => {
    if (n.nodeType === 3) return n._text;
    if (n.nodeType === 8) return '<!--' + n._text + '-->';
    const attrs = Object.keys(n.attributes).map(k => ' ' + k + '="' + n.attributes[k] + '"').join('');
    if (VOID_TAGS.has(n.localName)) return '<' + n.localName + attrs + '>';
    return '<' + n.localName + attrs + '>' + serialize(n.childNodes) + '</' + n.localName + '>';
  }).join('');
}

// ---------- 选择器匹配 ----------
function parseSimple(part) {
  // 返回 {tag, id, classes:[], attrs:[{name,value}], nots:[...]}
  const out = { tag: null, id: null, classes: [], attrs: [], nots: [] };
  let rest = part.trim();
  const notRe = /:not\(([^)]*)\)/g;
  let nm;
  while ((nm = notRe.exec(rest)) !== null) { out.nots.push(nm[1].trim()); rest = rest.replace(nm[0], ''); }
  const tokenRe = /([#.]?[\w-]+|\[[^\]]+\]|[\w-]+)/g;
  let t;
  while ((t = tokenRe.exec(rest)) !== null) {
    const tok = t[1];
    if (tok[0] === '#') out.id = tok.slice(1);
    else if (tok[0] === '.') out.classes.push(tok.slice(1));
    else if (tok[0] === '[') {
      const m = /^\[([^\]=]+)(?:\s*=\s*"?([^"\]]*)"?)?\]$/.exec(tok);
      if (m) out.attrs.push({ name: m[1], value: m[2] === undefined ? null : m[2] });
    } else out.tag = tok.toLowerCase();
  }
  return out;
}
function matchSimple(el, sel) {
  if (el.nodeType !== 1) return false;
  const s = parseSimple(sel);
  if (s.tag && el.localName !== s.tag) return false;
  if (s.id && el.id !== s.id) return false;
  for (const c of s.classes) if (!el.classList.contains(c)) return false;
  for (const a of s.attrs) {
    if (!el.hasAttribute(a.name)) return false;
    if (a.value !== null && el.getAttribute(a.name) !== a.value) return false;
  }
  for (const nt of s.nots) if (matchSimple(el, nt)) return false;
  return true;
}
function match(el, sel) {
  return String(sel).split(',').map(x => x.trim()).filter(Boolean).some(part => matchSequence(el, part));
}

/**
 * 匹配一条「后代 / 子代」组合序列，如 "#nav [data-view]"、".main > .card"
 * 逐段从右往左匹配；右段必须命中，左段必须是其祖先。
 */
function matchSequence(el, seq) {
  const parts = seq.split(/\s+/).filter(Boolean);
  if (!parts.length) return false;
  if (!matchSimple(el, parts[parts.length - 1])) return false;
  let node = el.parentNode;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (node && node.nodeType === 1) {
      if (matchSimple(node, parts[i])) { found = true; node = node.parentNode; break; }
      node = node.parentNode;
    }
    if (!found) return false;
  }
  return true;
}

function query(root, sel, firstOnly) {
  const out = [];
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 1) {
        if (match(c, sel)) {
          out.push(c);
          if (firstOnly) return true;
        }
        if (walk(c)) return true;
      }
    }
    return false;
  };
  walk(root);
  return out;
}

// ---------- 事件对象 ----------
function makeEvent(type, target) {
  return {
    type, target,
    key: '', code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false,
    button: 0, clientX: 0, clientY: 0,
    defaultPrevented: false, _stopped: false,
    preventDefault() { this.defaultPrevented = true; this._stopped = true; },
    stopPropagation() { this._stopped = true; },
    stopImmediatePropagation() { this._stopped = true; }
  };
}

// ---------- Document ----------
class Document extends Node {
  constructor() {
    super(9);
    this.nodeType = 9;
    this.body = new Element('body', this);
    this.body.parentNode = this;
    this.childNodes.push(this.body);
    this.documentElement = new Element('html', this);
    this.documentElement.parentNode = this;
    this.childNodes.push(this.documentElement);
    this.readyState = 'complete';
    this.title = '';
    this.activeElement = null;
    this._listeners = {};
    this._byId = {};
  }
  createElement(tag) { return new Element(tag, this); }
  createTextNode(t) { return new TextNode(t); }
  createDocumentFragment() { return new Element('fragment', this); }
  getElementById(id) {
    // 每次都重新查询：innerHTML 赋值会替换子树，缓存会指向已脱离文档的旧节点，
    // 从而让测试"看起来通过"但实际测的是陈旧元素 —— 与我们要消灭的假象同类。
    const found = query(this, '#' + id, true)[0];
    if (found) this._byId[id] = found; else delete this._byId[id];
    return found || null;
  }
  querySelector(sel) { return query(this, sel, true)[0] || null; }
  querySelectorAll(sel) { return query(this, sel, false); }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { const l = this._listeners[type]; if (l) this._listeners[type] = l.filter(x => x !== fn); }
  dispatchEvent(evt) {
    evt.target = evt.target || this;
    const l = this._listeners && this._listeners[evt.type];
    if (l) l.slice().forEach(fn => { try { fn.call(this, evt); } catch (e) { } });
    return !evt.defaultPrevented;
  }
  getElementByIdFresh(id) { delete this._byId[id]; return this.getElementById(id); }
}

/**
 * 创建一套完整的浏览器垫片
 */
function createDocument() {
  const doc = new Document();
  globalThis.__miniDoc = doc;
  return doc;
}

/**
 * 创建沙箱全局对象（浏览器 API 的最小可用集）
 */
function createSandbox() {
  const doc = createDocument();
  const storage = {};
  const ls = {};

  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Number, String, Array, Object, Boolean, RegExp, Error, Promise,
    isNaN, parseInt, parseFloat, Symbol, Map, Set, WeakMap, URLSearchParams,
    fetch: (url, opts) => fetch(url, opts),
    document: doc,
    location: { href: 'http://127.0.0.1:3000/index.html', origin: 'http://127.0.0.1:3000', protocol: 'http:' },
    navigator: { userAgent: 'node-test', clipboard: null },
    alert() { }, confirm() { return true; },
    prompt() { return ''; },
    Blob: class { constructor() { } },
    FileReader: class { readAsText() { } },
    File: class { constructor() { } },
    URL: { createObjectURL: () => '', revokeObjectURL() { } },
    localStorage: {
      getItem: k => (k in ls ? ls[k] : null),
      setItem: (k, v) => { ls[k] = String(v); },
      removeItem: k => { delete ls[k]; },
      clear: () => { Object.keys(ls).forEach(k => delete ls[k]); }
    },
    sessionStorage: {
      getItem: k => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: k => { delete storage[k]; }
    },
    _els: doc._byId,
    _storage: storage,
    _ls: ls,
    _doc: doc
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  return sandbox;
}

module.exports = {
  createSandbox, createDocument, Element, Node, makeEvent, matches: match, query
};

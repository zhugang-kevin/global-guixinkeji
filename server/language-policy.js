'use strict';
/* 平台唯一语言白名单：只允许联合国六种官方语言。
   Arabic / Chinese / English / French / Russian / Spanish。
   任何用户可选语言、模型生成语言、落地页语言都必须经过本模块，其他语种一律拒绝。 */

const LANGUAGES = Object.freeze([
  { code: 'ar', htmlLang: 'ar', label: '阿拉伯语', english: 'Arabic' },
  { code: 'zh-CN', htmlLang: 'zh-CN', label: '中文', english: 'Chinese' },
  { code: 'en', htmlLang: 'en', label: '英语', english: 'English' },
  { code: 'fr', htmlLang: 'fr', label: '法语', english: 'French' },
  { code: 'ru', htmlLang: 'ru', label: '俄语', english: 'Russian' },
  { code: 'es', htmlLang: 'es', label: '西班牙语', english: 'Spanish' }
]);

const BY_CODE = new Map(LANGUAGES.map(x => [x.code.toLowerCase(), x]));
const ALIASES = Object.freeze({
  ar: 'ar', 'ar-sa': 'ar', 'ar-eg': 'ar', 'ar-ae': 'ar', 'ar-001': 'ar',
  zh: 'zh-CN', 'zh-cn': 'zh-CN', 'zh-hans': 'zh-CN', 'zh-hans-cn': 'zh-CN', cn: 'zh-CN', chinese: 'zh-CN',
  en: 'en', 'en-us': 'en', 'en-gb': 'en', 'en-au': 'en', 'en-ca': 'en', english: 'en',
  fr: 'fr', 'fr-fr': 'fr', 'fr-ca': 'fr', 'fr-be': 'fr', french: 'fr',
  ru: 'ru', 'ru-ru': 'ru', russian: 'ru',
  es: 'es', 'es-es': 'es', 'es-mx': 'es', 'es-419': 'es', spanish: 'es'
});

function clean(value) {
  return String(value == null ? '' : value).trim();
}

/* 空值使用 fallback；给了不支持的语种返回 null，由调用方明确拒绝。 */
function normalizeLocale(value, fallback) {
  const raw = clean(value);
  if (!raw) return fallback === undefined ? null : fallback;
  const hit = ALIASES[raw.toLowerCase().replace(/_/g, '-')];
  if (hit && BY_CODE.has(hit.toLowerCase())) return BY_CODE.get(hit.toLowerCase()).code;
  return null;
}

function isSupported(value) {
  return !!normalizeLocale(value, null);
}

function getLanguage(value) {
  const code = normalizeLocale(value, null);
  return code ? BY_CODE.get(code.toLowerCase()) : null;
}

function promptName(value) {
  const lang = getLanguage(value);
  return lang ? lang.english : '';
}

function label(value) {
  const lang = getLanguage(value);
  return lang ? lang.label : '';
}

function instruction(value) {
  const lang = getLanguage(value);
  if (!lang) return '';
  return 'Write the final output in ' + lang.english + ' (' + lang.code + '). Do not switch to any other language.';
}

function publicList() {
  return LANGUAGES.map(x => ({ code: x.code, htmlLang: x.htmlLang, label: x.label, english: x.english }));
}

module.exports = { LANGUAGES, normalizeLocale, isSupported, getLanguage, promptName, label, instruction, publicList };

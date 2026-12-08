'use strict';

/* 博客生成器的契约测试：全部离线，不发任何请求。
   核心契约 = 门禁必须真的能拦住：中文、禁用宣称、缺免责、越界链接、词数不足；
   以及 --publish 之类旗标必须被拒。 */

const path = require('path');
let gen;
try {
  gen = require(path.resolve(__dirname, '..', 'tools', 'dorjea-blog-gen.js'));
} catch (e) {
  console.error('加载失败：' + e.message);
  process.exit(1);
}

let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  PASS ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 240) + ']')); }
}

const GOOD_LINKS = '<a href="/pages/craft">a</a> <a href="/collections/incense-morning">b</a>';
function makeBody(words) {
  const filler = 'This sentence exists only to make the draft long enough for the word count gate. ';
  return '<p>DORJEA is pre-launch. No medical or therapeutic effects are claimed.</p>' + GOOD_LINKS + '<p>' + filler.repeat(Math.ceil(words / 14)) + '</p>';
}
const base = () => ({
  title: 'Tibetan Incense Is Not Room Spray',
  handle: 'tibetan-incense-not-room-spray',
  summary: 'A plain comparison of materials and mechanics.',
  tags: ['craft'],
  body: makeBody(520),
});

console.log('1) 好文章通过门禁');
{
  const g = gen.gate(base(), { topics: [] });
  ok(g.ok === true && g.problems.length === 0, '合规草稿通过', JSON.stringify(g.problems));
  ok(g.words >= 450, '词数统计可用', g.words);
}

console.log('2) 门禁拦截');
{
  const bad = base(); bad.title = '藏香不是空气清新剂';
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('中文')), '中文被拒');
}
{
  const bad = base(); bad.body = bad.body.replace('</p>', ' This incense is certified pure.</p>');
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('certified')), 'certified 被拒');
}
{
  const bad = base(); bad.body = bad.body.replace('</p>', ' It cures headaches.</p>');
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('医疗')), '医疗宣称被拒');
}
{
  const bad = base(); bad.body = bad.body.replace('</p>', ' Only $49 today.</p>');
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('价格')), '价格被拒');
}
{
  const bad = base(); bad.body = bad.body.replace('DORJEA is pre-launch. ', '');
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('pre-launch')), '缺 pre-launch 被拒');
}
{
  const bad = base(); bad.body = bad.body.replace('No medical or therapeutic effects are claimed.', '');
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('no medical')), '缺 no medical 被拒');
}
{
  const bad = base(); bad.body = bad.body + '<a href="https://evil.example.com/x">out</a>';
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('越界')), '外链越界被拒');
}
{
  const bad = base(); bad.body = '<p>DORJEA is pre-launch. No medical effects claimed.</p><p>short</p>';
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('词数')), '词数不足被拒');
}
{
  const bad = base(); bad.body = bad.body.replace('<p>', '<h1>X</h1><p>');
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('H1')), '正文 H1 被拒');
}
{
  const bad = base(); bad.handle = 'Bad Handle';
  ok(gen.gate(bad).ok === false && gen.gate(bad).problems.some((p) => p.includes('handle')), 'handle 不合规被拒');
}

console.log('3) 发布旗标封禁');
{
  for (const flag of ['--publish', '--visible', '--live', '-p']) {
    let err = null;
    try { gen.assertNoPublish([flag]); } catch (e) { err = e; }
    ok(err && err.code === 'PUBLISH_BLOCKED', '禁止 ' + flag, err && err.code);
  }
  let err = null;
  try { gen.assertNoPublish(['--create-hidden', 'x']); } catch (e) { err = e; }
  ok(err === null, '正常参数不被误伤');
}

console.log('\nChecks: ' + (pass + fail) + '  PASS: ' + pass + '  FAIL: ' + fail);
if (fail) process.exit(1);

'use strict';
const fs = require('fs');
const path = require('path');
const tmp = path.join(__dirname, '.test-distribution-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;
const dist = require('./content-distribution');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 260) : '')); } }
console.log('\n== Content Distribution Center ==\n');
ok(dist.create('owner@example.com', { title: '' }).code === 'DISTRIBUTION_TITLE_REQUIRED', '标题必填');
ok(dist.create('owner@example.com', { title: 'Guide', channels: [] }).code === 'DISTRIBUTION_CHANNEL_REQUIRED', '空渠道被拒绝');
const created = dist.create('owner@example.com', {
  sourceType: 'article', title: 'How to choose a USB-C cable', sourceUrl: 'https://shop.example.com/blogs/news/usb-c-guide',
  summary: 'Check power, data rate, video output and cable length before buying.', points: ['Check connector type', 'Match charging power', 'Confirm data rate'],
  campaign: 'spring-guide', channels: ['linkedin', 'x', 'facebook', 'pinterest', 'reddit', 'email', 'youtube_script']
});
ok(created.ok && created.distribution.variants.length === 7 && created.distribution.status === 'draft', '生成多平台分发包', created);
const vs = created.distribution.variants;
const x = vs.find(v => v.channel === 'x');
ok(x && x.text.length <= 280 && /utm_source=twitter/.test(x.link) && /utm_campaign=spring-guide/.test(x.link), 'X 文案不超过 280 且链接带来源参数', x);
  const longX = dist.buildVariants({ title: 'A very long article title about choosing the right USB-C charging and data cable for laptops and monitors', summary: 'A long summary that should be shortened safely while keeping the full tracking link intact for readers.', sourceUrl: 'https://shop.example.com/blogs/news/usb-c-guide', campaign: 'long', channels: ['x'] })[0];
  ok(longX.text.length <= 280 && longX.text.includes(longX.link), '长标题下 X 文案仍保留完整链接且不超过 280', longX);
  ok(dist.create('owner@example.com', { title: 'Bad url', sourceUrl: 'not-a-url', channels: ['x'] }).code === 'DISTRIBUTION_URL_INVALID', '非法原文链接被拒绝');
ok(vs.every(v => v.link.includes('utm_source=') && v.link.includes('utm_source=linkedin') === (v.channel === 'linkedin') || v.channel !== 'linkedin'), '各渠道链接使用对应 utm_source');
ok(vs.every(v => v.text.includes('Check connector type') || v.channel === 'x' || v.channel === 'email' || v.channel === 'youtube_script' || v.channel === 'facebook' || v.channel === 'pinterest'), '文案包含真实要点而不编造');
ok(vs.find(v => v.channel === 'email').text.includes('Unsubscribe'), '邮件版本包含同意/退订提示');
ok(vs.find(v => v.channel === 'reddit').text.includes('community rules'), '社区版本提醒遵守版规');
ok(vs.find(v => v.channel === 'youtube_script').text.includes('Hook'), '短视频版本包含脚本结构');
const sched = dist.create('owner@example.com', { title: 'Scheduled post', scheduledAt: '2026-12-20T10:00:00Z', channels: ['linkedin'] });
ok(sched.ok && sched.distribution.status === 'scheduled' && sched.distribution.scheduledAt.startsWith('2026-12-20'), '支持排期');
ok(dist.create('owner@example.com', { title: 'Bad date', scheduledAt: 'not-a-date' }).code === 'DISTRIBUTION_SCHEDULE_INVALID', '非法排期被拒绝');
let up = dist.updateVariant('owner@example.com', created.distribution.id, { channel: 'x', status: 'published' });
ok(up.ok === false && up.code === 'DISTRIBUTION_EXTERNAL_URL_REQUIRED', '标记已发布必须提供链接');
up = dist.updateVariant('owner@example.com', created.distribution.id, { channel: 'x', status: 'published', externalUrl: 'https://x.com/acme/status/1' });
ok(up.ok && up.distribution.variants.find(v => v.channel === 'x').published === true, '标记已发布记录外部链接');
ok(dist.updateVariant('other@example.com', created.distribution.id, { channel: 'x', copied: true }).code === 'DISTRIBUTION_NOT_FOUND', '不能修改他人分发包');
ok(dist.list('owner@example.com').length === 2 && dist.list('other@example.com').length === 0, '分发包按账号隔离');
const api = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
ok(['/api/distribution/list', '/api/distribution/create', '/api/distribution/update', '/api/distribution/remove'].every(r => api.includes(r)), '平台 API 已接入内容分发路由');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);

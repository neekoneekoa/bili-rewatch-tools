const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../bili-rewatch-tools.user.js');
test('safe defaults and exact speed presets', () => {
  assert.equal(h.DEFAULTS.rewatch, false);
  assert.equal(h.DEFAULTS.intro, 0);
  assert.equal(h.DEFAULTS.outro, 0);
  assert.deepEqual(h.RATES, [0.1,0.2,0.5,1,1.25,1.5,2,3,5,10,16]);
});
test('invalid persisted settings cannot cause invalid seeks or rates', () => {
  const c = h.normalize({ intro: -30, outro: Infinity, jump: 99999, rate: 99, rewatch: 'yes', jumpKey: 'KeyC', subtitleKey: 'KeyC' });
  assert.equal(c.intro, 0); assert.equal(c.outro, 0); assert.equal(c.jump, 7200);
  assert.equal(c.rate, 1); assert.equal(c.rewatch, false); assert.notEqual(c.jumpKey, c.subtitleKey);
});
test('short videos and overlapping skips do not loop into their tail', () => {
  assert.equal(h.introTarget(30, 90), 0);
  assert.equal(h.tailReached(25, 30, {intro:20,outro:15}), false);
  assert.equal(h.tailReached(95, 100, {intro:10,outro:5}), true);
  assert.equal(h.tailReached(94.9, 100, {intro:10,outro:5}), false);
  assert.equal(h.tailReached(100, 100, {intro:0,outro:0}), false);
  assert.equal(h.tailReached(100, Infinity, {intro:0,outro:5}), false);
});
test('subtitle export keeps timestamps and cue text', () => {
  assert.equal(h.srtTime(3661.125), '01:01:01,125');
  assert.equal(h.toSrt([{from:0,to:1.5,content:'你好\n世界'}]), '1\n00:00:00,000 --> 00:00:01,500\n你好\n世界\n');
});

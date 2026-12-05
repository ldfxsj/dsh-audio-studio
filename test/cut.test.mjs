import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cutArgs, encodeArgs, outputName, parseTime, planSplit } from '../lib/cut.mjs';
import { parseAdjustLine, timesOf } from '../lib/adjust.mjs';

test('parseTime：秒、m:ss、毫秒边界', () => {
  assert.equal(parseTime(6.5), 6.5);
  assert.equal(parseTime('6.5'), 6.5);
  assert.equal(parseTime('6.5s'), 6.5);
  assert.equal(parseTime('1:02.3'), 62.3);
  assert.equal(parseTime('0:08'), 8);
  assert.equal(parseTime(''), null);
  assert.equal(parseTime('abc'), null);
  assert.equal(parseTime(-1), null);
});

test('planSplit：切成两段', () => {
  const plan = planSplit({ durationMs: 12000, mode: 'split', at: 6.5 });
  assert.equal(plan.parts.length, 2);
  assert.deepEqual(plan.parts[0], { startMs: 0, endMs: 6500, label: '前段' });
  assert.deepEqual(plan.parts[1], { startMs: 6500, endMs: 12000, label: '后段' });
});

test('planSplit：取一段与剪掉一段', () => {
  assert.deepEqual(planSplit({ durationMs: 12000, mode: 'extract', start: 3, end: 8 }).parts, [
    { startMs: 3000, endMs: 8000, label: '片段' },
  ]);
  assert.deepEqual(planSplit({ durationMs: 12000, mode: 'cutout', start: 3, end: 8 }).parts, [
    { startMs: 0, endMs: 3000, label: '前段' },
    { startMs: 8000, endMs: 12000, label: '后段' },
  ]);
  // 剪掉开头 / 剪掉结尾，各自只剩一段。
  assert.deepEqual(planSplit({ durationMs: 12000, mode: 'cutout', start: 0, end: 8 }).parts, [
    { startMs: 8000, endMs: 12000, label: '后段' },
  ]);
  assert.deepEqual(planSplit({ durationMs: 12000, mode: 'cutout', start: 3, end: 12 }).parts, [
    { startMs: 0, endMs: 3000, label: '前段' },
  ]);
});

test('planSplit：坏输入给中文原因，不抛异常', () => {
  assert.match(planSplit({ durationMs: 0, mode: 'split', at: 1 }).error, /读不出/);
  assert.match(planSplit({ durationMs: 12000, mode: 'split' }).error, /要给切点/);
  assert.match(planSplit({ durationMs: 12000, mode: 'split', at: 20 }).error, /落在 0–12\.00s 之外/);
  assert.match(planSplit({ durationMs: 12000, mode: 'extract', start: 8, end: 3 }).error, /区间不对/);
  assert.match(planSplit({ durationMs: 12000, mode: 'cutout', start: 0, end: 12 }).error, /没东西/);
  assert.match(planSplit({ durationMs: 12000, mode: 'weird', start: 1, end: 2 }).error, /不认识/);
});

test('outputName：同目录同扩展名，加中文标签', () => {
  assert.equal(outputName('D:\\a\\b.wav', '前段'), 'D:\\a\\b_前段.wav');
  assert.equal(outputName('D:\\a\\b.mp3', '后段'), 'D:\\a\\b_后段.mp3');
  assert.equal(outputName('/tmp/x.flac', '片段', { ext: '.wav' }), '/tmp/x_片段.wav');
  assert.equal(outputName('noext', '前段'), 'noext_前段.wav');
});

test('cutArgs / encodeArgs：精确到毫秒，且带 -vn 与音轨映射', () => {
  const args = cutArgs({ input: 'in.wav', output: 'D:\\a\\b_前段.wav', startMs: 3000, endMs: 8000 });
  assert.equal(args[args.indexOf('-ss') + 1], '3.000');
  assert.equal(args[args.indexOf('-t') + 1], '5.000');
  assert.ok(args.includes('-vn'));
  assert.deepEqual(args.slice(args.indexOf('-map'), args.indexOf('-map') + 2), ['-map', '0:a:0']);
  assert.deepEqual(encodeArgs('.mp3'), ['-c:a', 'libmp3lame', '-b:a', '192k']);
  assert.deepEqual(encodeArgs('.wav'), ['-c:a', 'pcm_s16le']);
});

test('timesOf / parseAdjustLine：三条裁剪命令的写法', () => {
  assert.deepEqual(timesOf('3 0:08', 2), [3, 8]);
  assert.deepEqual(parseAdjustLine('split at 6.5'), { action: 'split', mode: 'split', adjust: null, at: 6.5, path: null });
  assert.deepEqual(parseAdjustLine('切成两段 6.5'), { action: 'split', mode: 'split', adjust: null, at: 6.5, path: null });
  assert.deepEqual(parseAdjustLine('cut 3 8'), { action: 'cut', mode: 'extract', adjust: null, start: 3, end: 8, path: null });
  assert.deepEqual(parseAdjustLine('cutout 3 8'), { action: 'cut', mode: 'cutout', adjust: null, start: 3, end: 8, path: null });
  assert.deepEqual(parseAdjustLine('剪掉 0:03 0:08'), { action: 'cut', mode: 'cutout', adjust: null, start: 3, end: 8, path: null });
});

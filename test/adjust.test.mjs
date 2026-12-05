import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  adjustLabel,
  adjustOps,
  adjustOutput,
  audioCommand,
  isProcessed,
  normalizeAdjust,
  parseAdjustLine,
} from '../lib/adjust.mjs';

test('normalizeAdjust：夹在范围内、丢掉 0 与空值', () => {
  assert.deepEqual(normalizeAdjust({ pitch: '2', gain: '-3', tempo: '5' }), { pitch: 2, gain: -3, tempo: 5 });
  assert.deepEqual(normalizeAdjust({ pitch: 99, gain: -99, tempo: 999 }), { pitch: 12, gain: -24, tempo: 100 });
  assert.equal(normalizeAdjust({ pitch: 0, gain: 0, tempo: 0 }), null);
  assert.equal(normalizeAdjust({}), null);
  assert.equal(normalizeAdjust({ pitch: 'abc' }), null);
});

test('adjustOps：先变调，再变速，最后音量', () => {
  const ops = adjustOps({ pitch: 2, tempo: 5, gain: -3 });
  assert.deepEqual(ops.map((op) => op.type), ['pitch', 'tempo', 'gain']);
  assert.equal(ops[0].semitones, 2);
  assert.equal(ops[1].rate, 1.05);
  assert.equal(ops[2].db, -3);
});

test('adjustLabel 与 adjustOutput：后缀拼在文件名上，扩展名保持不变', () => {
  const adjust = { pitch: 2, tempo: null, gain: -3 };
  assert.equal(adjustLabel(adjust), 'p+2_g-3');
  const out = adjustOutput('D:\\audio\\demo.wav', 'p+2_g-3');
  assert.equal(out, 'D:\\audio\\demo_p+2_g-3.wav');
  assert.equal(adjustOutput('D:\\audio\\demo', 'p+1'), 'D:\\audio\\demo_p+1.wav');
});

test('parseAdjustLine：中英文写法、叠加、on 指定文件', () => {
  const adjustOf = (line) => parseAdjustLine(line).adjust;
  assert.deepEqual(adjustOf('pitch +2'), { pitch: 2, gain: null, tempo: null });
  assert.deepEqual(adjustOf('音高 -1 音量 +3'), { pitch: -1, gain: 3, tempo: null });
  assert.deepEqual(adjustOf('gain -3 tempo +5'), { pitch: null, gain: -3, tempo: 5 });
  assert.deepEqual(parseAdjustLine('pitch +2 on D:\\a\\b.wav'), {
    action: 'adjust',
    adjust: { pitch: 2, gain: null, tempo: null },
    path: 'D:\\a\\b.wav',
  });
  assert.deepEqual(parseAdjustLine('随便说点什么'), { action: 'adjust', adjust: null, path: null });
});

test('parseAdjustLine：delete 与中英文别名', () => {
  assert.deepEqual(parseAdjustLine('delete'), { action: 'delete', adjust: null, path: null });
  assert.deepEqual(parseAdjustLine('删除 on D:\\a\\b.wav'), { action: 'delete', adjust: null, path: 'D:\\a\\b.wav' });
  assert.deepEqual(parseAdjustLine('rm on C:\\x.mp3'), { action: 'delete', adjust: null, path: 'C:\\x.mp3' });
});

test('audioCommand：用面板那份文件，调成功后回文件名与新文件路径', () => {
  const calls = [];
  const result = audioCommand({
    rawInput: 'pitch +2',
    sessionId: 'session-1',
    current: 'D:\\audio\\demo.wav',
    apply: (args) => {
      calls.push(args);
      return { label: 'p+2', target: 'D:\\audio\\demo_p+2.wav', summary: '时长 0:03.10' };
    },
  });
  assert.equal(result.kind, 'success');
  assert.deepEqual(calls[0], {
    sessionId: 'session-1',
    path: 'D:\\audio\\demo.wav',
    adjust: { pitch: 2, gain: null, tempo: null },
  });
  assert.match(result.text, /demo_p\+2\.wav/);
  assert.match(result.text, /0:03\.10/);
});

test('audioCommand：没有面板文件也没给 on 时报错；执行失败把原因带回来', () => {
  const missing = audioCommand({ rawInput: 'pitch +2', current: null, apply: () => ({}) });
  assert.equal(missing.kind, 'error');
  assert.match(missing.text, /面板上还没有音频/);

  const garbage = audioCommand({ rawInput: '弄一下', current: 'D:\\a.wav', apply: () => ({}) });
  assert.equal(garbage.kind, 'error');
  assert.match(garbage.text, /没听懂/);

  const failed = audioCommand({
    rawInput: 'gain +3',
    current: 'D:\\a.wav',
    apply: () => {
      throw new Error('ffmpeg 处理失败（exit 1）：boom');
    },
  });
  assert.equal(failed.kind, 'error');
  assert.match(failed.text, /exit 1/);
});

test('audioCommand：on 指定的文件优先于面板那份', () => {
  let seen = null;
  audioCommand({
    rawInput: 'tempo +5 on D:\\other\\x.wav',
    current: 'D:\\audio\\demo.wav',
    apply: (args) => {
      seen = args.path;
      return { label: 't+5', target: 'D:\\other\\x_t+5.wav' };
    },
  });
  assert.equal(seen, 'D:\\other\\x.wav');
});

test('isProcessed：有 ops 或文件名带处理后缀才算"可删"', () => {
  assert.equal(isProcessed({ path: 'D:\\a\\x.wav', ops: ['pitch'] }), true);
  assert.equal(isProcessed({ path: 'D:\\a\\x_p+2.wav', ops: [] }), true);
  assert.equal(isProcessed({ path: 'D:\\a\\x_g-3.wav', ops: [] }), true);
  assert.equal(isProcessed({ path: 'D:\\a\\x_t+5.wav', ops: [] }), true);
  assert.equal(isProcessed({ path: 'D:\\a\\丝竹小样.mp3', ops: [] }), false);
  assert.equal(isProcessed({ path: 'D:\\a\\x.wav' }), false);
});

test('parseAdjustLine：probe 的中英文写法与 on 指定文件', () => {
  assert.deepEqual(parseAdjustLine('probe on D:\\a\\b.wav'), { action: 'probe', adjust: null, path: 'D:\\a\\b.wav' });
  assert.deepEqual(parseAdjustLine('分析 D:\\a\\b.wav'), { action: 'probe', adjust: null, path: 'D:\\a\\b.wav' });
  assert.deepEqual(parseAdjustLine('probe'), { action: 'probe', adjust: null, path: null });
});

test('audioCommand：probe 走 probe 注入，缺参数/缺通道时给可操作的话', () => {
  let asked = null;
  const ok = audioCommand({
    rawInput: 'probe on D:\\a\\b.wav',
    probe: (args) => {
      asked = args;
      return { summary: '时长 0:01.00' };
    },
  });
  assert.equal(ok.kind, 'success');
  assert.match(ok.text, /已分析/);
  assert.equal(asked.path, 'D:\\a\\b.wav');

  const noPath = audioCommand({ rawInput: 'probe' });
  assert.equal(noPath.kind, 'error');
  assert.match(noPath.text, /要给个文件/);

  const noChannel = audioCommand({ rawInput: 'probe', current: 'D:\\a\\b.wav' });
  assert.equal(noChannel.kind, 'error');
  assert.match(noChannel.text, /探测通道/);
});

test('audioCommand：delete 走 remove 注入，没记录/是原文件时把原因带回来', () => {
  let asked = null;
  const ok = audioCommand({
    rawInput: 'delete on D:\\audio\\demo_p+2.wav',
    remove: (args) => {
      asked = args;
      return { changed: true };
    },
  });
  assert.equal(ok.kind, 'success');
  assert.match(ok.text, /已删除/);
  assert.equal(asked.path, 'D:\\audio\\demo_p+2.wav');

  const refused = audioCommand({
    rawInput: '删除',
    current: 'D:\\audio\\demo.wav',
    remove: () => ({ changed: false, reason: '这是原文件（没有处理步骤），不删' }),
  });
  assert.equal(refused.kind, 'error');
  assert.match(refused.text, /原文件/);

  const noChannel = audioCommand({ rawInput: 'delete', current: 'D:\\audio\\demo.wav' });
  assert.equal(noChannel.kind, 'error');
  assert.match(noChannel.text, /删除通道/);

  const nothing = audioCommand({ rawInput: 'delete', current: null, remove: () => ({ changed: true }) });
  assert.equal(nothing.kind, 'error');
  assert.match(nothing.text, /没东西可删/);
});

test('parseAdjustLine / audioCommand：preview 只加载试听，不新增历史', () => {
  assert.deepEqual(parseAdjustLine('preview on D:\\a\\b.wav'), { action: 'preview', adjust: null, path: 'D:\\a\\b.wav' });
  assert.deepEqual(parseAdjustLine('试听 D:\\a\\b.wav'), { action: 'preview', adjust: null, path: 'D:\\a\\b.wav' });

  let asked = null;
  const ok = audioCommand({
    rawInput: 'preview on D:\\a\\b.wav',
    preview: (args) => {
      asked = args;
      return { ok: true, bytes: 1024 };
    },
  });
  assert.equal(ok.kind, 'success');
  assert.match(ok.text, /已加载试听/);
  assert.equal(asked.path, 'D:\\a\\b.wav');

  const failed = audioCommand({
    rawInput: 'preview',
    current: 'D:\\a\\b.wav',
    preview: () => ({ ok: false, reason: '太大' }),
  });
  assert.equal(failed.kind, 'error');
  assert.match(failed.text, /太大/);

  const noChannel = audioCommand({ rawInput: 'preview', current: 'D:\\a\\b.wav' });
  assert.equal(noChannel.kind, 'error');
  assert.match(noChannel.text, /试听通道/);
});


test('scan：解析目录、列出成功与失败两种结果', () => {
  assert.deepEqual(parseAdjustLine('scan on D:\\music'), { action: 'scan', adjust: null, path: 'D:\\music' });
  assert.deepEqual(parseAdjustLine('选目录 D:\\music'), { action: 'scan', adjust: null, path: 'D:\\music' });

  let asked = null;
  const ok = audioCommand({
    rawInput: 'scan on D:\\music',
    scan: (args) => {
      asked = args;
      return { dir: args.path, files: [{ name: 'a.wav', path: args.path + '\\a.wav' }], summary: '扫描 D:\\music：1 个可分析的音频' };
    },
  });
  assert.equal(ok.kind, 'success');
  assert.match(ok.text, /1 个可分析的音频/);
  assert.equal(asked.path, 'D:\\music');

  // 目录没给：要提示写法，而不是静默什么都不做。
  const noTarget = audioCommand({ rawInput: 'scan', current: null });
  assert.equal(noTarget.kind, 'error');
  assert.match(noTarget.text, /要给个目录/);

  const noChannel = audioCommand({ rawInput: 'scan on D:\\music' });
  assert.equal(noChannel.kind, 'error');
  assert.match(noChannel.text, /目录扫描通道/);
});

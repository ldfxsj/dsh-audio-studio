import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath } from '../lib/bins.mjs';
import { encodeWav } from '../lib/wav.mjs';
import {
  BANDS,
  bandLevel,
  bandLevels,
  compareFiles,
  describeCompare,
  lraOf,
  parseCompareLine,
  parseLra,
} from '../lib/compare.mjs';
import { audioCommand, parseAdjustLine } from '../lib/adjust.mjs';

const hasFfmpeg = spawnSync(ffmpegPath(), ['-version'], { encoding: 'utf8' }).status === 0;

function toneWav(path, { seconds = 1, gain = 0.5, rate = 44100 } = {}) {
  const total = Math.floor(seconds * rate);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const value = Math.sin((2 * Math.PI * 440 * i) / rate) * gain;
    left[i] = value;
    right[i] = value;
  }
  writeFileSync(path, encodeWav([left, right], rate));
}

test('parseLra 取最后一次 LRA（ebur128 会按窗口刷行）', () => {
  const stderr = 'LRA:   3.1 LU\nLRA:   7.4 LU\n  Peak: -1.2 dBFS';
  assert.equal(parseLra(stderr), 7.4);
  assert.equal(parseLra('nothing here'), null);
});

test('bandLevel 用的是「夹出这条带 + volumedetect」', () => {
  const calls = [];
  const fakeRun = (args) => {
    calls.push(args.join(' '));
    return { status: 0, stdout: '', stderr: 'mean_volume: -21.5 dB\nmax_volume: -9.0 dB' };
  };
  const level = bandLevel('x.wav', BANDS[1], { run: fakeRun });
  assert.equal(level, -21.5);
  assert.match(calls[0], /highpass=f=60,lowpass=f=250,volumedetect/);
  assert.match(calls[0], /-f null -/);
});

test('bandLevels 按给定顺序返回，不认识的带等于没给', () => {
  const fakeRun = () => ({ status: 0, stdout: '', stderr: 'mean_volume: -10 dB' });
  const rows = bandLevels('x.wav', { bands: BANDS, run: fakeRun });
  assert.deepEqual(rows.map((row) => row.id), BANDS.map((band) => band.id));
  assert.equal(rows[0].meanDb, -10);
});

test('lraOf 用 ebur128=peak=true 跑一遍', () => {
  const calls = [];
  const value = lraOf('x.wav', {
    run: (args) => {
      calls.push(args.join(' '));
      return { status: 0, stdout: '', stderr: 'LRA:   5.5 LU' };
    },
  });
  assert.equal(value, 5.5);
  assert.match(calls[0], /ebur128=peak=true/);
});

test('parseCompareLine 认 on 写法与两段引号写法', () => {
  assert.deepEqual(parseCompareLine('compare on D:\\ref\\a.wav'), { a: 'D:\\ref\\a.wav', b: null });
  assert.deepEqual(parseCompareLine('compare "D:\\ref\\a.wav" "D:\\mine.wav"'), { a: 'D:\\ref\\a.wav', b: 'D:\\mine.wav' });
  assert.equal(parseCompareLine(''), null);
});

test('/audio compare 解析成 compare 动作，路径是参考文件', () => {
  const parsed = parseAdjustLine('compare on D:\\ref\\a.wav');
  assert.equal(parsed.action, 'compare');
  assert.equal(parsed.path, 'D:\\ref\\a.wav');
});

test('compare 命令：缺参考、缺当前、通道缺失都给中文原因', () => {
  assert.match(audioCommand({ rawInput: 'compare', current: 'D:\\mine.wav' }).text, /要给个参考文件/);
  assert.match(audioCommand({ rawInput: 'compare on D:\\ref.wav', current: null }).text, /面板上还没有/);
  const noChannel = audioCommand({ rawInput: 'compare on D:\\ref.wav', current: 'D:\\mine.wav' });
  assert.match(noChannel.text, /没有可用的对比通道/);
});

test('compare 命令：注入的通道能跑通，回的是摘要', () => {
  const done = audioCommand({
    rawInput: 'compare on D:\\ref.wav',
    current: 'D:\\mine.wav',
    compare: ({ a, b }) => ({ ok: true, summary: `参考 ${a} 我的 ${b}` }),
  });
  assert.equal(done.kind, 'success');
  assert.equal(done.text, '参考 D:\\ref.wav 我的 D:\\mine.wav');
});

test('compare 命令：通道抛错时把原因带回来', () => {
  const done = audioCommand({
    rawInput: 'compare on D:\\ref.wav',
    current: 'D:\\mine.wav',
    compare: () => {
      throw new Error('文件不存在：D:\\ref.wav');
    },
  });
  assert.equal(done.kind, 'error');
  assert.match(done.text, /文件不存在/);
});

test('compareFiles 真跑两个 wav：差值为 B−A，五段带都在', { skip: !hasFfmpeg }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-compare-'));
  try {
    const quiet = join(dir, 'quiet.wav');
    const loud = join(dir, 'loud.wav');
    toneWav(quiet, { gain: 0.2 });
    toneWav(loud, { gain: 0.8 });
    const result = compareFiles({ a: quiet, b: loud });
    assert.equal(result.a.name, 'quiet.wav');
    assert.equal(result.b.name, 'loud.wav');
    assert.ok(result.delta.peakDb > 0, `响度应该更大，实际 ${result.delta.peakDb}`);
    assert.ok(result.delta.lufs > 0);
    assert.equal(result.bands.length, BANDS.length);
    const mid = result.bands.find((band) => band.id === 'mid');
    assert.ok(mid.deltaDb > 0);
    const text = describeCompare(result);
    assert.match(text, /参考：quiet\.wav/);
    assert.match(text, /中频 250–1k/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

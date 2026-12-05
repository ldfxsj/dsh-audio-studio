import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath } from '../lib/bins.mjs';
import { encodeWav } from '../lib/wav.mjs';
import { runFfmpeg, measure, probe } from '../lib/probe.mjs';
import { DUCK_DEFAULTS, dbToLinear, duckArgs, duckName, normalizeDuck, parseDuckLine } from '../lib/duck.mjs';
import { audioCommand, parseAdjustLine } from '../lib/adjust.mjs';

const hasFfmpeg = spawnSync(ffmpegPath(), ['-version'], { encoding: 'utf8' }).status === 0;

function toneWav(path, { seconds = 1, gain = 0.5, hz = 440, rate = 44100 } = {}) {
  const total = Math.floor(seconds * rate);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const value = Math.sin((2 * Math.PI * hz * i) / rate) * gain;
    left[i] = value;
    right[i] = value;
  }
  writeFileSync(path, encodeWav([left, right], rate));
}

test('dbToLinear：0 dB 是 1，−6 dB 约 0.5，并且被夹在 0.001–1', () => {
  assert.equal(dbToLinear(0), 1);
  assert.ok(Math.abs(dbToLinear(-6) - 0.501) < 0.01);
  assert.equal(dbToLinear(-200), 0.001);
  assert.equal(dbToLinear(20), 1);
});

test('normalizeDuck：缺省用默认值，越界夹回来', () => {
  assert.deepEqual(normalizeDuck({}), DUCK_DEFAULTS);
  const wide = normalizeDuck({ thresholdDb: -100, ratio: 99, attackMs: 0, releaseMs: 99999 });
  assert.equal(wide.thresholdDb, -60);
  assert.equal(wide.ratio, 20);
  assert.equal(wide.attackMs, 1);
  assert.equal(wide.releaseMs, 2000);
});

test('duckArgs：两个输入 + sidechaincompress 的线性阈值 + 只取音频', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-duck-'));
  try {
    const bed = join(dir, 'bed.wav');
    const key = join(dir, 'key.wav');
    toneWav(bed);
    toneWav(key);
    const { args, settings } = duckArgs({ bed, key, output: join(dir, 'out.wav'), options: { thresholdDb: -20 } });
    const line = args.join(' ');
    assert.match(line, /-filter_complex \[0:a\]\[1:a\]sidechaincompress=threshold=0\.1000:ratio=6:attack=15:release=250\[out\]/);
    assert.ok(line.includes('-map [out]'));
    assert.match(line, /-c:a pcm_s16le/);
    assert.equal(settings.thresholdDb, -20);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('duckArgs：文件不存在时直接报中文错误', () => {
  assert.throws(() => duckArgs({ bed: 'nope.wav', key: 'nope2.wav', output: 'out.wav' }), /文件不存在/);
});

test('duckName：原名后面加 _duck', () => {
  assert.match(duckName('D:\\a\\伴奏.wav'), /伴奏_duck\.wav$/);
  assert.match(duckName('C:/x/track.mp3'), /track_duck\.mp3$/);
});

test('parseDuckLine：on 写法给 key、key 关键字写法给两条', () => {
  assert.deepEqual(parseDuckLine('duck on D:\\vocal.wav'), { bed: null, key: 'D:\\vocal.wav', options: {} });
  assert.deepEqual(parseDuckLine('duck D:\\bed.wav key D:\\vocal.wav'), { bed: 'D:\\bed.wav', key: 'D:\\vocal.wav', options: {} });
  assert.equal(parseDuckLine(''), null);
});

test('/audio duck 解析成 duck 动作，path 是 key', () => {
  const parsed = parseAdjustLine('duck on D:\\vocal.wav');
  assert.equal(parsed.action, 'duck');
  assert.equal(parsed.path, 'D:\\vocal.wav');
});

test('duck 命令：缺 key / 缺当前 / 无通道 / 成功四条', () => {
  assert.match(audioCommand({ rawInput: 'duck', current: 'D:\\bed.wav' }).text, /要给 key/);
  assert.match(audioCommand({ rawInput: 'duck on D:\\v.wav', current: null }).text, /面板上还没有/);
  assert.match(audioCommand({ rawInput: 'duck on D:\\v.wav', current: 'D:\\bed.wav' }).text, /没有可用的侧链通道/);
  const ok = audioCommand({
    rawInput: 'duck on D:\\v.wav',
    current: 'D:\\bed.wav',
    duck: ({ path, key }) => ({ ok: true, summary: `压了 ${path} ← ${key}` }),
  });
  assert.equal(ok.kind, 'success');
  assert.equal(ok.text, '压了 D:\\bed.wav ← D:\\v.wav');
});

test('真跑一次 sidechaincompress：输出存在且有音频', { skip: !hasFfmpeg }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-duck-run-'));
  try {
    const bed = join(dir, 'bed.wav');
    const key = join(dir, 'key.wav');
    const out = join(dir, 'out.wav');
    toneWav(bed, { gain: 0.5, hz: 220 });
    toneWav(key, { gain: 0.9, hz: 880 });
    const { args } = duckArgs({ bed, key, output: out });
    const run = runFfmpeg(args);
    assert.equal(run.status, 0, String(run.stderr).slice(-400));
    assert.ok(existsSync(out));
    const info = probe(out);
    assert.ok(info.duration > 0.5);
    const levels = measure(out);
    assert.ok(levels.peakDb !== null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

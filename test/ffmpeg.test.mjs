import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { runFfmpeg, probe, measure } from '../lib/probe.mjs';
import { applyOps } from '../lib/edit.mjs';
import { mixdown } from '../lib/mix.mjs';
import { encodeWav } from '../lib/wav.mjs';
import { renderEvents } from '../lib/compose.mjs';

function ffmpegReady() {
  const result = runFfmpeg(['-hide_banner', '-version'], { timeoutMs: 20000 });
  return result.status === 0;
}

const ready = ffmpegReady();
const skip = ready ? false : '这台机器上没有可用的 ffmpeg';

function tone(dir, seconds = 1, freq = 440) {
  const path = join(dir, `tone-${freq}.wav`);
  const result = runFfmpeg(
    ['-hide_banner', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}`, '-ar', '44100', path],
    { timeoutMs: 60000 },
  );
  assert.equal(result.status, 0, result.stderr);
  return path;
}

test('probe 读出一个真实 wav 的时长与采样率', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ff-'));
  const path = tone(dir, 1.25);
  const info = probe(path);
  assert.ok(Math.abs(info.duration - 1.25) < 0.05, `duration=${info.duration}`);
  assert.equal(info.sampleRate, 44100);
  assert.equal(info.channels, 1);
});

test('measure 给出峰值与响度', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ff-'));
  const levels = measure(tone(dir, 0.6));
  assert.ok(Number.isFinite(levels.peakDb));
  assert.ok(Number.isFinite(levels.lufs));
  assert.ok(levels.peakDb < 0);
});

test('applyOps 真的裁短了文件', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ff-'));
  const input = tone(dir, 2);
  const output = join(dir, 'trimmed.wav');
  applyOps(input, output, [{ type: 'trim', start: 0.5, end: 1.25 }, { type: 'gain', db: -3 }]);
  const info = probe(output);
  assert.ok(Math.abs(info.duration - 0.75) < 0.06, `duration=${info.duration}`);
});

test('mixdown 把两轨叠在一起，长度覆盖最晚结束的那轨', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ff-'));
  const a = tone(dir, 0.6, 220);
  const b = tone(dir, 0.6, 660);
  const output = join(dir, 'mix.wav');
  mixdown([{ path: a }, { path: b, at: 0.5, gainDb: -6 }], output, { limiter: true });
  const info = probe(output);
  assert.ok(Math.abs(info.duration - 1.1) < 0.08, `duration=${info.duration}`);
  assert.equal(info.channels, 2);
});

test('合成 → 写盘 → 探测 这条链是通的', { skip }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ff-'));
  const samples = renderEvents(
    [
      { instrument: 'dizi', note: 'A4', start: 0, dur: 0.5, vel: 0.8 },
      { instrument: 'suona', note: 'A4', start: 0.5, dur: 0.5, vel: 0.6 },
    ],
    { sampleRate: 44100 },
  );
  const path = join(dir, 'score.wav');
  writeFileSync(path, encodeWav(samples, 44100));
  assert.ok(statSync(path).size > 44);
  const info = probe(path);
  assert.ok(Math.abs(info.duration - 1.05) < 0.06, `duration=${info.duration}`);
});

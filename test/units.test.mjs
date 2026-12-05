import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { parseInfo, parseLoudness, parseVolumes } from '../lib/probe.mjs';
import { scanMedia } from '../lib/scan.mjs';
import { buildChain } from '../lib/edit.mjs';
import { amixMakeupDb, buildMixGraph } from '../lib/mix.mjs';
import { encodeWav, dbToGain } from '../lib/wav.mjs';
import { noteToMidi, midiToHz, synthNote, DEFAULT_VOICES } from '../lib/synth.mjs';
import { renderEvents } from '../lib/compose.mjs';
import { importFile, listEntries, addTags, removeEntry, readEntry } from '../lib/library.mjs';

const SAMPLE_STDERR = `Input #0, wav, from 'D:\\deepseek\\a.wav':
  Duration: 00:00:12.34, start: 0.000000, bitrate: 1411 kb/s
    Stream #0:0: Audio: pcm_s16le ([1][0][0][0] / 0x0001), 44100 Hz, stereo, s16, 1411 kb/s`;

test('parseInfo 从 stderr 读出时长/采样率/声道/编码', () => {
  const info = parseInfo(SAMPLE_STDERR);
  assert.equal(info.duration, 12.34);
  assert.equal(info.sampleRate, 44100);
  assert.equal(info.channels, 2);
  assert.equal(info.codec, 'pcm_s16le');
  assert.equal(info.bitrate, 1411);
});

test('parseInfo 认出 mono 与多声道', () => {
  assert.equal(parseInfo('Stream #0:0: Audio: aac, 48000 Hz, mono, fltp, 96 kb/s').channels, 1);
  assert.equal(parseInfo('Stream #0:0: Audio: flac, 96000 Hz, 6 channels, s32').channels, 6);
  assert.equal(parseInfo('no audio here').duration, 0);
});

test('parseVolumes / parseLoudness 读电平与响度', () => {
  const volumes = parseVolumes('[Parsed_volumedetect_0] mean_volume: -21.0 dB\nmax_volume: -3.2 dB');
  assert.deepEqual(volumes, { peakDb: -3.2, meanDb: -21 });
  const loud = parseLoudness('[Parsed_ebur128_0] I: -14.2 LUFS\n  Peak: -1.4 dBFS');
  assert.deepEqual(loud, { lufs: -14.2, truePeakDb: -1.4 });
});

test('buildChain 按顺序拼出滤镜，认出参数', () => {
  const chain = buildChain([
    { type: 'trim', start: 1, end: 3 },
    { type: 'denoise', noiseFloorDb: -28 },
    { type: 'highpass', freq: 90 },
    { type: 'eq', bands: [{ freq: 3000, width: 1.2, gain: 4 }] },
    { type: 'fade', in: 0.5, out: 1, duration: 2 },
    { type: 'gain', db: -3 },
    { type: 'normalize', targetLufs: -16 },
    { type: 'limiter' },
  ]);
  assert.deepEqual(chain, [
    'atrim=start=1:end=3',
    'asetpts=PTS-STARTPTS',
    'afftdn=nr=12:nf=-28',
    'highpass=f=90',
    'equalizer=f=3000:t=q:w=1.2:g=4',
    'afade=t=in:st=0:d=0.5',
    'afade=t=out:st=1:d=1',
    'volume=-3dB',
    'loudnorm=I=-16:TP=-1.5:LRA=11',
    'alimiter=limit=0.95',
  ]);
});

test('buildChain 拒绝坏参数与不认识的 op', () => {
  assert.throws(() => buildChain([{ type: 'trim', start: 5, end: 2 }]), /end > start/);
  assert.throws(() => buildChain([{ type: 'fade', out: 2 }]), /duration/);
  assert.throws(() => buildChain([{ type: 'teleport' }]), /不认识的 op/);
});

test('echo 不衰减干声，电平单独用 volume 控制', () => {
  assert.deepEqual(buildChain([{ type: 'echo', delayMs: 150, decay: 0.4 }]), ['aecho=1:1:150:0.4']);
  assert.deepEqual(buildChain([{ type: 'echo', delayMs: 150, decay: 0.4, inGain: 0.5 }]), [
    'aecho=1:1:150:0.4',
    'volume=0.5',
  ]);
});

test('pitch 用 asetrate + atempo 保持时长', () => {
  const chain = buildChain([{ type: 'pitch', semitones: 12, sampleRate: 44100 }]);
  assert.deepEqual(chain, ['asetrate=88200', 'aresample=44100', 'atempo=0.500000']);
});

test('tempo 超过 2 倍会拆成多段 atempo', () => {
  const chain = buildChain([{ type: 'tempo', rate: 4 }]);
  assert.deepEqual(chain, ['atempo=2', 'atempo=2.000000']);
});

test('amix 的增益补偿与 4 轨图形', () => {
  assert.equal(amixMakeupDb(1), 0);
  assert.ok(Math.abs(amixMakeupDb(4) - 12.041) < 0.01);
  const graph = buildMixGraph(
    [
      { path: 'a.wav', at: 1.5, gainDb: -3, fadeIn: 0.5, fadeOut: 1, duration: 10 },
      { path: 'b.wav' },
    ],
    { targetLufs: -14 },
  );
  assert.match(graph.filter, /\[0:a\]aformat=channel_layouts=stereo,volume=-3dB,afade=t=in:st=0:d=0\.5,afade=t=out:st=9:d=1,adelay=1500\|1500\[a0\]/);
  assert.match(graph.filter, /\[a0\]\[a1\]amix=inputs=2,volume=6\.02dB,loudnorm=I=-14:TP=-1\.5:LRA=11,alimiter=limit=0\.95\[mix\]/);
  assert.deepEqual(graph.inputs, ['a.wav', 'b.wav']);
});

test('buildMixGraph 拒绝空轨道列表', () => {
  assert.throws(() => buildMixGraph([]), /没有轨道/);
  assert.throws(() => buildMixGraph([{}]), /缺 path/);
});

test('encodeWav 写出的头与采样数对得上', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const buffer = encodeWav(samples, 8000);
  assert.equal(buffer.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(buffer.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(buffer.readUInt16LE(22), 1);
  assert.equal(buffer.readUInt32LE(24), 8000);
  assert.equal(buffer.readUInt16LE(34), 16);
  assert.equal(buffer.readUInt32LE(40), samples.length * 2);
  assert.equal(buffer.length, 44 + samples.length * 2);
  assert.equal(buffer.readInt16LE(44 + 2 * 3), 32767);
});

test('dbToGain 与 6dB 的常识值', () => {
  assert.ok(Math.abs(dbToGain(-6) - 0.5012) < 0.001);
  assert.equal(dbToGain(0), 1);
});

test('noteToMidi / midiToHz', () => {
  assert.equal(noteToMidi('C4'), 60);
  assert.equal(noteToMidi('A4'), 69);
  assert.equal(noteToMidi('D#5'), 75);
  assert.equal(noteToMidi('Bb3'), 58);
  assert.equal(noteToMidi(69), 69);
  assert.throws(() => noteToMidi('H4'), /不认识的音名/);
  assert.equal(midiToHz(69), 440);
  assert.ok(Math.abs(midiToHz(60) - 261.6255) < 0.01);
});

test('synthNote 每个内置音色都出声、长度正确、可复现', () => {
  assert.deepEqual(DEFAULT_VOICES, ['dizi', 'suona', 'guzheng', 'sine', 'bass', 'pad']);
  for (const instrument of DEFAULT_VOICES) {
    const samples = synthNote({ instrument, note: 'A4', seconds: 0.25, sampleRate: 8000 });
    assert.equal(samples.length, 2000);
    const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    assert.ok(peak > 0.01, `${instrument} 没出声（peak=${peak}）`);
    assert.ok(peak <= 1.01, `${instrument} 超过满刻度（peak=${peak}）`);
  }
  const a = synthNote({ instrument: 'dizi', note: 69, seconds: 0.2, sampleRate: 8000 });
  const b = synthNote({ instrument: 'dizi', note: 69, seconds: 0.2, sampleRate: 8000 });
  assert.deepEqual(a, b);
  assert.throws(() => synthNote({ instrument: 'theremin' }), /没有这个内置音色/);
});

test('renderEvents 长度覆盖最后一个音，空数组报错', () => {
  const samples = renderEvents(
    [
      { instrument: 'sine', note: 69, start: 0, dur: 0.5 },
      { instrument: 'sine', note: 72, start: 1, dur: 0.5 },
    ],
    { sampleRate: 8000 },
  );
  assert.ok(Math.abs(samples.length / 8000 - 1.55) < 0.02);
  assert.throws(() => renderEvents([]), /没有音符事件/);
});

test('音频库：按内容去重、检索、加标签、删除', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-lib-'));
  const source = join(dir, 'take.wav');
  const buffer = encodeWav(new Float32Array([0, 1, 0, -1]), 8000);
  writeFileSync(source, buffer);

  const first = importFile(source, { title: '笛子试录', tags: ['笛子', 'demo'], source: '导入' }, { dir });
  assert.equal(first.duration, 0);
  const second = importFile(source, { title: '同一个文件' }, { dir });
  assert.equal(second.id, first.id, '同样内容应得到同一个 id');

  assert.equal(listEntries({ dir }).length, 1);
  assert.equal(listEntries({ dir, query: '笛子' }).length, 1);
  assert.equal(listEntries({ dir, query: '不存在' }).length, 0);
  assert.equal(listEntries({ dir, tag: 'demo' }).length, 1);
  assert.equal(listEntries({ dir, tag: '其他' }).length, 0);

  const tagged = addTags(dir, first.id, ['新标签']);
  assert.deepEqual(tagged.tags.sort(), ['demo', '新标签', '笛子'].sort());

  const entry = readEntry(dir, first.id);
  assert.ok(existsSync(entry.file));
  removeEntry(dir, first.id);
  assert.equal(listEntries({ dir }).length, 0);
  assert.throws(() => readEntry(dir, first.id), /库里没有这条/);
});

test('parseInfo：视频容器只认音轨，并标出 hasVideo', () => {
  const stderr = [
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'D:\\a\\clip.mp4':",
    '  Duration: 00:00:12.03, start: 0.000000, bitrate: 129 kb/s',
    '    Stream #0:0(und): Video: h264 (High), yuv420p, 640x360, 10 fps',
    '    Stream #0:1(und): Audio: aac (LC), 44100 Hz, stereo, fltp, 96 kb/s',
  ].join('\n');
  const info = parseInfo(stderr);
  assert.equal(info.hasVideo, true);
  assert.equal(info.codec, 'aac');
  assert.equal(info.sampleRate, 44100);
  assert.equal(info.channels, 2);
  assert.equal(Math.round(info.duration), 12);
});


test('scanMedia：只收音频与视频容器，按名排序，能限制数量', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'dsh-scan-')), 'media');
  mkdirSync(join(dir, 'sub'), { recursive: true });
  for (const name of ['b.wav', 'a.mp3', 'note.txt', 'c.mp4', 'd.flac', 'e.ogg', 'f.mov']) {
    writeFileSync(join(dir, name), Buffer.alloc(4));
  }
  writeFileSync(join(dir, 'sub', 'g.wav'), Buffer.alloc(4));

  const all = scanMedia(dir, { maxDepth: 1 });
  assert.deepEqual(all.files.map((f) => f.name), ['a.mp3', 'b.wav', 'c.mp4', 'd.flac', 'e.ogg', 'f.mov', 'g.wav']);
  assert.equal(all.truncated, false);

  const limited = scanMedia(dir, { maxDepth: 1, maxFiles: 3 });
  assert.equal(limited.files.length, 3);
  assert.equal(limited.truncated, true);

  // 不存在的目录不抛，直接回空表——面板里要能显示「这个目录里没找到音频」。
  const missing = scanMedia(join(dir, 'nope'));
  assert.deepEqual(missing.files, []);
});

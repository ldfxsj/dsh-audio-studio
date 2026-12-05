import assert from 'node:assert/strict';
import { test } from 'node:test';

import { audioCommand } from '../lib/adjust.mjs';
import { exportArgs, exportCodec, exportName, normalizePreset, parseExportLine, presetLabel } from '../lib/export.mjs';

test('预设归一化：中英文别名都认，空的当 streaming，乱写的回 null', () => {
  assert.equal(normalizePreset(''), 'streaming');
  assert.equal(normalizePreset('流媒体'), 'streaming');
  assert.equal(normalizePreset('Podcast'), 'podcast');
  assert.equal(normalizePreset('广播'), 'broadcast');
  assert.equal(normalizePreset('copy'), 'none');
  assert.equal(normalizePreset('原样'), 'none');
  assert.equal(normalizePreset('lofi'), null);
  assert.equal(presetLabel('broadcast'), '广播');
  assert.equal(presetLabel('none'), '原样');
});

test('导出的 ffmpeg 参数：先归一响度、只取音轨、按扩展名编码', () => {
  const { args, codec } = exportArgs({ input: 'D:\\a.mp3', output: 'D:\\out\\a_streaming.wav' });
  assert.equal(codec, 'pcm_s24le');
  assert.deepEqual(args.slice(0, 6), ['-hide_banner', '-y', '-i', 'D:\\a.mp3', '-vn', '-map']);
  const af = args[args.indexOf('-af') + 1];
  assert.match(af, /loudnorm=I=-14:TP=-1:LRA=11/);
  assert.equal(args.at(-1), 'D:\\out\\a_streaming.wav');
});

test('none 不加响度；16 位 wav 加抖动；mp3 走 320k；不认识的扩展名报错', () => {
  const none = exportArgs({ input: 'a.wav', output: 'b.wav', preset: 'none' });
  assert.equal(none.args.includes('-af'), false, 'none 不该有滤镜');

  const sixteen = exportArgs({ input: 'a.wav', output: 'b.wav', bitDepth: 16 });
  assert.equal(sixteen.codec, 'pcm_s16le');
  assert.match(sixteen.args[sixteen.args.indexOf('-af') + 1], /dither_method=shibata/);

  const mp3 = exportArgs({ input: 'a.wav', output: 'b.mp3' });
  assert.equal(mp3.codec, 'libmp3lame');
  assert.deepEqual(mp3.args.slice(-5), ['-c:a', 'libmp3lame', '-b:a', '320k', 'b.mp3']);

  assert.throws(() => exportCodec('.xyz'), /不支持的导出格式/);
});

test('导出文件名：原名_预设.扩展名；none 用「导出」', () => {
  assert.equal(exportName('D:\\music\\丝竹小样.mp3', { preset: 'streaming' }), '丝竹小样_streaming.wav');
  assert.equal(exportName('D:\\music\\a.wav', { preset: 'none', ext: '.flac' }), 'a_导出.flac');
  assert.equal(exportName('D:\\music\\podcast.播客.wav', { preset: 'podcast' }), 'podcast.播客_podcast.wav');
});

test('/audio export 的解析：目录与预设', () => {
  assert.deepEqual(parseExportLine('export on D:\\交付'), { dir: 'D:\\交付', preset: 'streaming' });
  assert.deepEqual(parseExportLine('export D:\\交付 preset 播客'), { dir: 'D:\\交付', preset: 'podcast' });
  assert.equal(parseExportLine('export').dir, null);
});

test('命令处置：导出需要目标文件与目录，成功时回 summary', () => {
  const withCurrent = { current: 'D:\\a.wav' };

  assert.equal(audioCommand({ rawInput: 'export on D:\\out', current: null, exportTo: () => ({}) }).kind, 'error');
  assert.equal(audioCommand({ rawInput: 'export', current: 'D:\\a.wav', exportTo: () => ({}) }).kind, 'error');
  assert.equal(audioCommand({ rawInput: 'export on D:\\out', ...withCurrent }).kind, 'error', '没有通道时也要明确说');

  const ok = audioCommand({
    rawInput: 'export on D:\\交付 preset podcast',
    ...withCurrent,
    exportTo: ({ path, dir, preset }) => ({ summary: `已导出 ${path} → ${dir} (${preset})` }),
  });
  assert.equal(ok.kind, 'success');
  assert.match(ok.text, /已导出 D:\\a\.wav → D:\\交付 \(podcast\)/);

  const boom = audioCommand({
    rawInput: 'export on D:\\out',
    ...withCurrent,
    exportTo: () => {
      throw new Error('磁盘满了');
    },
  });
  assert.equal(boom.kind, 'error');
  assert.match(boom.text, /磁盘满了/);
});

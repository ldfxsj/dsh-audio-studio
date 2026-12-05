import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  analysisOf,
  createAudioUi,
  emptyAnalysis,
  plainAnalysisSchema,
} from '../lib/audio-ui.mjs';

const track = (path, ops = []) =>
  analysisOf({ path, ops, note: 'x', info: { duration: 1, codec: 'wav' }, levels: {}, at: 1 });

test('publish：preview 挂在会话状态上，不写进历史条目', () => {
  const ui = createAudioUi({ now: () => 10 });
  const preview = { mediaType: 'audio/mpeg', bytes: 1234, dataUrl: 'data:audio/mpeg;base64,AAA' };
  const state = ui.publish('s1', { ...track('D:\\a.wav', ['pitch']), at: 10 }, { preview });
  assert.equal(state.preview.dataUrl, preview.dataUrl);
  assert.equal(state.preview.path, 'D:\\a.wav');
  assert.equal(state.history[0].preview, undefined);
  assert.deepEqual(emptyAnalysis('s1').preview, null);
});

test('remove：删历史条目，当前那条被删就退回剩下最新的，并清掉预览', () => {
  const ui = createAudioUi({ now: () => 20 });
  ui.publish('s1', { ...track('D:\\a.wav'), at: 1 });
  ui.publish('s1', { ...track('D:\\a_p+2.wav', ['pitch']), at: 2 }, { preview: { dataUrl: 'data:x', bytes: 1 } });

  const missing = ui.remove('s1', 'D:\\nope.wav');
  assert.equal(missing.changed, false);

  const result = ui.remove('s1', 'D:\\a_p+2.wav');
  assert.equal(result.changed, true);
  assert.equal(result.state.current.path, 'D:\\a.wav');
  assert.equal(result.state.history.length, 1);
  assert.equal(result.state.preview, null);
});

test('remove：删的不是当前条目时，当前条目与预览都不动', () => {
  const ui = createAudioUi({ now: () => 30 });
  ui.publish('s1', { ...track('D:\\a.wav'), at: 1 });
  ui.publish('s1', { ...track('D:\\b.wav', ['gain']), at: 2 }, { preview: { dataUrl: 'data:y', bytes: 2 } });
  const result = ui.remove('s1', 'D:\\a.wav');
  assert.equal(result.changed, true);
  assert.equal(result.state.current.path, 'D:\\b.wav');
  assert.equal(result.state.preview.dataUrl, 'data:y');
});

test('plainAnalysisSchema：preview 允许 null 与对象，坏形状要报错', () => {
  const base = { id: 's', version: 1, updatedAt: 0, current: null, history: [], preview: null };
  assert.equal(plainAnalysisSchema.parse(base).preview, null);
  assert.equal(
    plainAnalysisSchema.parse({ ...base, preview: { path: 'p', mediaType: 'audio/mpeg', bytes: 1, dataUrl: 'data:z' } }).preview
      .dataUrl,
    'data:z',
  );
  assert.throws(() => plainAnalysisSchema.parse({ ...base, preview: { dataUrl: 5 } }), /preview/);
});

test('setPreview：只换试听那一段，不动 current 与 history', () => {
  const store = createAudioUi({ now: () => 1000 });
  store.publish('s1', { path: 'D:\\a\\x.wav', ops: ['gain'], at: 1 });
  const before = store.stateOf('s1');
  const next = store.setPreview('s1', { path: 'D:\\a\\y.wav', bytes: 2048, dataUrl: 'data:audio/mpeg;base64,AA' });
  assert.equal(next.history.length, before.history.length);
  assert.equal(next.current.path, before.current.path);
  assert.equal(next.preview.path, 'D:\\a\\y.wav');
  assert.equal(store.setPreview('s1', null).preview, null);
});

test('setFiles：记下目录与清单，并把目录记进「最近」的前面（去重、最多 5 个）', () => {
  const store = createAudioUi({ now: () => 2000 });
  const first = store.setFiles('s1', 'D:\\m\\demo', [{ name: 'a.wav', path: 'D:\\m\\demo\\a.wav' }]);
  assert.equal(first.folder, 'D:\\m\\demo');
  assert.deepEqual(first.recent, ['D:\\m\\demo']);
  assert.equal(first.files.length, 1);

  const second = store.setFiles('s1', 'D:\\m\\b', [{ name: 'b.wav', path: 'D:\\m\\b\\b.wav' }]);
  assert.deepEqual(second.recent, ['D:\\m\\b', 'D:\\m\\demo']);

  // 同一个目录再来一次：不重复，只是回到最前面。
  const again = store.setFiles('s1', 'D:\\m\\demo', []);
  assert.deepEqual(again.recent, ['D:\\m\\demo', 'D:\\m\\b']);
  assert.equal(again.files.length, 0);

  for (const name of ['c', 'd', 'e', 'f', 'g', 'h']) store.setFiles('s1', `D:\\m\\${name}`, []);
  const capped = store.stateOf('s1');
  assert.equal(capped.recent.length, 5);
  assert.equal(capped.recent[0], 'D:\\m\\h');
  assert.equal(capped.recent.at(-1), 'D:\\m\\d');

  // 不给目录（空值）时，最近列表原样保留，只把 files 清空。
  const kept = store.setFiles('s1', null, []);
  assert.equal(kept.folder, null);
  assert.deepEqual(kept.recent, capped.recent);
});

test('plainAnalysisSchema：recent 只接受字符串数组', () => {
  const base = emptyAnalysis('s');
  assert.deepEqual(plainAnalysisSchema.parse({ ...base, recent: ['D:\\m\\a'] }).recent, ['D:\\m\\a']);
  assert.throws(() => plainAnalysisSchema.parse({ ...base, recent: 'D:\\m\\a' }), /recent/);
  assert.throws(() => plainAnalysisSchema.parse({ ...base, recent: [1] }), /recent/);
});

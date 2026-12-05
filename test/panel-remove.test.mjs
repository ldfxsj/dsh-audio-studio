import { test } from 'node:test';
import assert from 'node:assert/strict';

import { analysisOf, createAudioUi } from '../lib/audio-ui.mjs';
import { removeFromPanel } from '../lib/panel.mjs';

const record = (path, ops, at) =>
  analysisOf({ path, ops, note: 'x', info: { duration: 1, codec: 'wav' }, levels: {}, at });

function seeded() {
  const ui = createAudioUi({ now: () => 5 });
  ui.publish('s1', record('D:\\audio\\demo.wav', [], 1));
  ui.publish('s1', record('D:\\audio\\demo_p+2.wav', ['pitch'], 2));
  ui.publish('s1', record('D:\\audio\\demo_p+2_g-3.wav', ['pitch', 'gain'], 3));
  return ui;
}

test('removeFromPanel：删掉处理过的文件后，历史里那条也消失、当前退回上一份', () => {
  const ui = seeded();
  const removed = [];
  const result = removeFromPanel({
    ui,
    sessionId: 's1',
    path: 'D:\\audio\\demo_p+2_g-3.wav',
    remove: (target) => removed.push(target),
  });

  assert.equal(result.changed, true);
  assert.deepEqual(removed, ['D:\\audio\\demo_p+2_g-3.wav']);
  const state = ui.stateOf('s1');
  assert.equal(state.history.length, 2);
  assert.equal(state.current.path, 'D:\\audio\\demo_p+2.wav');
  assert.equal(
    state.history.some((row) => row.path === 'D:\\audio\\demo_p+2_g-3.wav'),
    false,
  );
});

test('removeFromPanel：原文件拒删，文件没被删、历史也没少', () => {
  const ui = seeded();
  const removed = [];
  const result = removeFromPanel({ ui, sessionId: 's1', path: 'D:\\audio\\demo.wav', remove: (t) => removed.push(t) });

  assert.equal(result.changed, false);
  assert.match(result.reason, /原文件/);
  assert.equal(removed.length, 0);
  assert.equal(ui.stateOf('s1').history.length, 3);
});

test('removeFromPanel：不在面板记录里的路径不动任何东西', () => {
  const ui = seeded();
  const result = removeFromPanel({ ui, sessionId: 's1', path: 'D:\\audio\\other.wav', remove: () => {} });
  assert.equal(result.changed, false);
  assert.match(result.reason, /没有这个文件的记录/);
  assert.equal(ui.stateOf('s1').history.length, 3);
});

test('removeFromPanel：靠文件名后缀也认得出「处理过的」', () => {
  const ui = createAudioUi({ now: () => 6 });
  ui.publish('s2', record('D:\\audio\\plain_t+5.wav', [], 1));
  const removed = [];
  const result = removeFromPanel({ ui, sessionId: 's2', path: 'D:\\audio\\plain_t+5.wav', remove: (t) => removed.push(t) });
  assert.equal(result.changed, true);
  assert.equal(removed.length, 1);
  assert.equal(ui.stateOf('s2').history.length, 0);
});

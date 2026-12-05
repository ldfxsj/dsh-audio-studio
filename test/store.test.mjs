import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createAudioUi, emptyAnalysis } from '../lib/audio-ui.mjs';
import { PANEL_HISTORY, compactForDisk, panelFile, prunePanels, readPanel, writePanel } from '../lib/store.mjs';

function tempBase() {
  return mkdtempSync(join(tmpdir(), 'dsh-audio-panel-'));
}

function track(name, at = Date.now()) {
  return { id: `${at}`, path: `D:\\music\\${name}.wav`, name: `${name}.wav`, ops: [], note: name, at };
}

test('落盘再读回来：关键字段都在，试听不落盘', () => {
  const base = tempBase();
  try {
    const state = {
      ...emptyAnalysis('s1'),
      updatedAt: 1700000000000,
      current: track('current', 1700000000000),
      history: [track('a', 1699999999000), track('current', 1700000000000)],
      preview: { path: 'D:\\music\\current.wav', mediaType: 'audio/mpeg', bytes: 90000, dataUrl: 'data:audio/mpeg;base64,AAAA' },
      folder: 'D:\\music',
      files: [{ name: 'a.wav', path: 'D:\\music\\a.wav' }],
    };
    assert.equal(writePanel(base, 's1', state), true);

    const raw = JSON.parse(readFileSync(panelFile(base, 's1'), 'utf8'));
    assert.equal(raw.preview.dataUrl, '', 'data URL 不该写进磁盘');
    assert.equal(raw.current.name, 'current.wav');

    const loaded = readPanel(base, 's1');
    assert.equal(loaded.updatedAt, 1700000000000);
    assert.equal(loaded.current.name, 'current.wav');
    assert.equal(loaded.history.length, 2);
    assert.equal(loaded.folder, 'D:\\music');
    assert.equal(loaded.files.length, 1);
    assert.equal(loaded.preview, null, '恢复后当成「还没加载试听」');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('坏文件、版本不符、不存在都回 null', () => {
  const base = tempBase();
  try {
    assert.equal(readPanel(base, 'nope'), null);

    mkdirSync(join(base, 'panel'), { recursive: true });
    writeFileSync(panelFile(base, 'broken'), '{ not json', 'utf8');
    assert.equal(readPanel(base, 'broken'), null);

    writePanel(base, 'old', { ...emptyAnalysis('old'), version: 1 });
    const file = panelFile(base, 'old');
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...raw, version: 99 }), 'utf8');
    assert.equal(readPanel(base, 'old'), null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('历史裁到上限再落盘', () => {
  const history = Array.from({ length: PANEL_HISTORY + 10 }, (_, index) => track(`t${index}`, index));
  const compact = compactForDisk({ ...emptyAnalysis('s2'), history });
  assert.equal(compact.history.length, PANEL_HISTORY);
  assert.equal(compact.history.at(-1).name, `t${PANEL_HISTORY + 9}.wav`);
  assert.equal(compact.preview, null);
  assert.equal(compact.version, 1);
});

test('面板文件超过 keep 个就删最旧的', async () => {
  const base = tempBase();
  try {
    for (let index = 0; index < 5; index += 1) {
      writePanel(base, `s${index}`, { ...emptyAnalysis(`s${index}`), updatedAt: index });
      // 让 mtime 有先后
      await new Promise((resolve) => setTimeout(resolve, 12));
    }
    const removed = prunePanels(base, { keep: 2 });
    assert.equal(removed, 3);
    assert.equal(readPanel(base, 's4') !== null, true, '最新的留着');
    assert.equal(readPanel(base, 's0'), null, '最旧的被删');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('createAudioUi 会落盘，新实例能恢复（模拟插件重载）', () => {
  const base = tempBase();
  try {
    const writes = [];
    const first = createAudioUi({
      restore: (id) => readPanel(base, id),
      persist: (id, state) => {
        writes.push(id);
        writePanel(base, id, state);
      },
    });
    first.publish('session-x', track('cut'), { preview: { path: 'D:\\music\\cut.wav', bytes: 1024, dataUrl: 'data:audio/mpeg;base64,BBBB' } });
    first.setFiles('session-x', 'D:\\music', [{ name: 'cut.wav', path: 'D:\\music\\cut.wav' }]);
    assert.deepEqual(writes, ['session-x', 'session-x']);

    const second = createAudioUi({ restore: (id) => readPanel(base, id) });
    const restored = second.stateOf('session-x');
    assert.equal(restored.current.name, 'cut.wav');
    assert.equal(restored.folder, 'D:\\music');
    assert.equal(restored.files.length, 1);
    assert.equal(restored.preview, null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('restore 抛异常时退回空状态，不影响使用', () => {
  const ui = createAudioUi({ restore: () => { throw new Error('boom'); } });
  const state = ui.stateOf('s3');
  assert.equal(state.version, 1);
  assert.equal(state.current, null);
  assert.equal(state.history.length, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { explorerArgs, keepFile, revealFile } from '../lib/actions.mjs';

test('explorerArgs：/select, 与路径是两个参数', () => {
  assert.deepEqual(explorerArgs('D:\\a\\b.wav'), ['/select,', 'D:\\a\\b.wav']);
});

test('revealFile：Windows 上调 explorer 并用注入的 spawn', () => {
  const calls = [];
  const fakeSpawn = (bin, args, options) => {
    calls.push({ bin, args, options });
    return { unref() {} };
  };
  const done = revealFile({ path: 'D:\\a\\b.wav', spawn: fakeSpawn, platform: 'win32' });
  assert.equal(done.ok, true);
  assert.match(done.summary, /b\.wav/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].bin, 'explorer.exe');
  assert.deepEqual(calls[0].args, ['/select,', 'D:\\a\\b.wav']);
  assert.equal(calls[0].options.detached, true);
});

test('revealFile：非 Windows 与空路径都给原因，不调用 spawn', () => {
  const fakeSpawn = () => {
    throw new Error('不该被调用');
  };
  assert.equal(revealFile({ path: 'D:\\a.wav', spawn: fakeSpawn, platform: 'linux' }).ok, false);
  assert.match(revealFile({ path: '', spawn: fakeSpawn, platform: 'linux' }).reason, /没有文件路径/);
});

test('keepFile：转给 importFile，并区分「新收进来」与「已经在了」', () => {
  const fresh = keepFile({
    path: 'D:\\a\\b.wav',
    importFile: (path, options) => ({ id: 'abc', title: options.title, again: false }),
  });
  assert.equal(fresh.ok, true);
  assert.match(fresh.summary, /已收进素材库/);
  const again = keepFile({
    path: 'D:\\a\\b.wav',
    importFile: (path, options) => ({ id: 'abc', title: options.title, again: true }),
  });
  assert.match(again.summary, /已经在素材库里/);
});

test('keepFile：没有素材库实现时报不可用', () => {
  const done = keepFile({ path: 'D:\\a.wav' });
  assert.equal(done.ok, false);
  assert.match(done.reason, /素材库不可用/);
});

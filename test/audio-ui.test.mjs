import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ANALYSIS_KEY,
  ANALYSIS_VERSION,
  analysisOf,
  analysisSchemas,
  createAnalysisDefinition,
  createAudioUi,
  emptyAnalysis,
  plainAnalysisSchema,
} from '../lib/audio-ui.mjs';
import { apply } from '../index.js';

test('analysisOf：把 probe/measure 的结果压成可 JSON 化的记录', () => {
  const record = analysisOf({
    path: 'D:\\deepseek\\demo\\笛子.wav',
    info: { duration: 12.3456, sampleRate: 44100, channels: 2, codec: 'pcm_s16le', size: 2048 },
    levels: { peakDb: -6.25, meanDb: -18.5, lufs: -14.02, truePeakDb: -3.4 },
    ops: ['highpass', 'eq', null],
    spectrum: true,
    note: '  处理：highpass → eq   ',
    at: 1700000000000,
  });
  assert.equal(record.name, '笛子.wav');
  assert.equal(record.durationMs, 12346);
  assert.equal(record.sampleRate, 44100);
  assert.equal(record.channels, 2);
  assert.equal(record.peakDb, -6.25);
  assert.equal(record.lufs, -14.02);
  assert.deepEqual(record.ops, ['highpass', 'eq']);
  assert.equal(record.spectrum, true);
  assert.equal(record.note, '处理：highpass → eq');
  assert.equal(record.at, 1700000000000);
});

test('analysisOf：缺字段给 null 而不是 NaN（JSON 会把 NaN 变成 null，但这里先保证形状）', () => {
  const record = analysisOf({ path: 'a.wav', at: 1 });
  assert.equal(record.sampleRate, null);
  assert.equal(record.peakDb, null);
  assert.equal(record.durationMs, 0);
  assert.deepEqual(record.ops, []);
  assert.equal(JSON.parse(JSON.stringify(record)).lufs, null);
});

test('createAudioUi：发布、去重、历史上限、忘记', () => {
  const ui = createAudioUi();
  assert.equal(ui.size, 0, '惰性：没用过之前不占位置');
  assert.deepEqual(ui.stateOf('s1'), emptyAnalysis('s1'));
  assert.equal(ui.size, 1);

  ui.publish('s1', analysisOf({ path: 'a.wav', levels: { peakDb: -3 }, at: 10 }));
  ui.publish('s1', analysisOf({ path: 'a.wav', levels: { peakDb: -5 }, at: 20 }));
  let state = ui.stateOf('s1');
  assert.equal(state.current.peakDb, -5);
  assert.equal(state.history.length, 1, '同一文件同一处理链只留最后一次');
  assert.equal(state.updatedAt, 20);

  ui.publish('s1', analysisOf({ path: 'b.wav', at: 30 }));
  state = ui.stateOf('s1');
  assert.equal(state.history.length, 2);
  assert.deepEqual(state.history.map((row) => row.name), ['a.wav', 'b.wav']);

  for (let index = 0; index < 40; index += 1) {
    ui.publish('s1', analysisOf({ path: `t${index}.wav`, at: 100 + index }));
  }
  state = ui.stateOf('s1');
  assert.equal(state.history.length, 30, '历史最多留 30 条');
  assert.equal(state.current.name, 't39.wav');

  ui.forget('s1');
  assert.equal(ui.stateOf('s1').history.length, 0);
});

test('plainAnalysisSchema：挡住版本不符与坏形状，放行自己的状态', () => {
  const good = emptyAnalysis('s1');
  assert.equal(plainAnalysisSchema.parse(good), good);
  assert.equal(plainAnalysisSchema.safeParse(good).success, true);
  assert.equal(plainAnalysisSchema.safeParse(null).success, false);
  assert.equal(plainAnalysisSchema.safeParse({ ...good, version: 99 }).success, false);
  assert.equal(plainAnalysisSchema.safeParse({ ...good, history: {} }).success, false);
  assert.equal(plainAnalysisSchema.safeParse({ ...good, current: 'x' }).success, false);
});

test('analysisSchemas：没有 zod 时退回内置校验器，有 zod 时也能用', () => {
  const plain = analysisSchemas(null);
  assert.equal(plain.stateSchema, plainAnalysisSchema);
  assert.equal(plain.viewSchema, plainAnalysisSchema);
  const fake = analysisSchemas({
    object: () => ({ nullable: () => 'nullable' }),
    // 这一版 schema 里 string 也会接 .nullable()（folder 可能是 null），桩得跟得上。
    string: () => ({ nullable: () => 'str-null' }),
    number: () => ({ int: () => ({ nullable: () => 'int' }), nullable: () => 'num' }),
    boolean: () => 'bool',
    array: () => 'array',
  });
  assert.equal(typeof fake.stateSchema, 'object');
  assert.equal(typeof fake.viewSchema, 'object');
});

test('createAnalysisDefinition：init 给空状态，apply 只在有新数据时换引用', () => {
  const store = createAudioUi();
  const definition = createAnalysisDefinition({ store, stateSchema: plainAnalysisSchema, viewSchema: plainAnalysisSchema });
  assert.equal(definition.key, ANALYSIS_KEY);
  assert.equal(definition.stateVersion, ANALYSIS_VERSION);
  assert.equal(typeof definition.wire.view, 'function');

  const state = definition.init({ id: 's1' });
  assert.equal(state.updatedAt, 0);
  assert.equal(definition.apply(state, { type: 'turn/start' }), state, '没有新数据必须返回同一引用');

  store.publish('s1', analysisOf({ path: 'a.wav', levels: { lufs: -14 }, at: 42 }));
  const next = definition.apply(state, { type: 'tool/result' });
  assert.notEqual(next, state);
  assert.equal(next.updatedAt, 42);
  assert.equal(next.current.lufs, -14);
  assert.equal(definition.apply(next, { type: 'assistant/message' }), next);
  assert.equal(definition.wire.view(next), next);
});

test('插件装配：注册 5 个工具 + 一个 audio-analysis 投影', async () => {
  const tools = [];
  const registered = [];
  const ctx = {
    tools: { register: (definition) => { tools.push(definition); return () => {}; } },
    on: () => () => {},
    get: (key) => (key === 'sessionProjections' ? { register: (definition) => { registered.push(definition); return Promise.resolve({ dispose() {} }); } } : null),
  };
  const dispose = apply(ctx, {});
  assert.equal(typeof dispose, 'function');
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    'audio_compare',
    'audio_compose',
    'audio_duck',
    'audio_edit',
    'audio_export',
    'audio_library',
    'audio_mix',
    'audio_probe',
    'audio_split',
  ]);
  for (const tool of tools) {
    assert.equal(tool.output.schema.type, 'object');
    assert.equal(typeof tool.output.render, 'function');
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(registered.length, 1);
  assert.equal(registered[0].key, 'audio-analysis');
  assert.equal(registered[0].stateVersion, ANALYSIS_VERSION);
  dispose();
});

test('插件装配：enabled 关掉时什么都不注册', () => {
  const tools = [];
  const ctx = { tools: { register: (definition) => { tools.push(definition); return () => {}; } }, on: () => () => {}, get: () => null };
  apply(ctx, { enabled: false });
  assert.equal(tools.length, 0);
});

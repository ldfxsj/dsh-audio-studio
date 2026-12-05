import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { encodeWav, dbToGain, softClip } from './lib/wav.mjs';
import { renderEvents } from './lib/compose.mjs';
import { applyOps } from './lib/edit.mjs';
import { mixdown } from './lib/mix.mjs';
import { measure, probe, runFfmpeg } from './lib/probe.mjs';
import { DEFAULT_VOICES, SYNTH_VOICES } from './lib/synth.mjs';
import { addTags, dshHome, importFile, libraryDir, listEntries, readEntry, removeEntry } from './lib/library.mjs';
import { analysisOf, analysisSchemas, createAnalysisDefinition, createAudioUi } from './lib/audio-ui.mjs';
import { adjustLabel, adjustOps, adjustOutput, audioCommand } from './lib/adjust.mjs';
import { removeFromPanel } from './lib/panel.mjs';
import { audioDataUrl } from './lib/preview.mjs';
import { cutArgs, outputName, planSplit } from './lib/cut.mjs';
import { scanMedia } from './lib/scan.mjs';
import { prunePanels, readPanel, writePanel } from './lib/store.mjs';
import { EXPORT_FORMATS, exportArgs, exportName, normalizePreset, presetLabel } from './lib/export.mjs';
import { compareFiles, describeCompare } from './lib/compare.mjs';
import { explorerArgs, keepFile as keepInLibrary, revealFile as revealFileInExplorer } from './lib/actions.mjs';
import { duckArgs, duckName } from './lib/duck.mjs';

let Schema = null;
try {
  Schema = (await import('@deepseek-ai/schemastery')).default;
} catch {
  Schema = null;
}

export const Config = Schema
  ? Schema.object({
      enabled: Schema.boolean().default(true).description('关掉后不注册任何工具。'),
      libraryDir: Schema.string().default('').description('音频库目录；留空用 ~/.dsh/audio-library。'),
      outputDir: Schema.string().default('').description('渲染产物目录；留空用 ~/.dsh/audio-studio/out。'),
      sampleRate: Schema.number().default(44100).description('合成与混音的采样率。'),
    })
  : undefined;

export const inject = ['tools', 'attachments'];

// 音频容器 + 视频容器：视频容器只取其中音轨（mp4/mkv/mov… 是最常见的"声音在视频里"的情况）。
const AUDIO_EXT = new Set(['.wav', '.mp3', '.flac', '.m4a', '.ogg', '.aac', '.opus', '.wma']);
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.mov', '.m4v', '.webm', '.avi', '.wmv', '.flv', '.ts']);

/** 视频容器里的音轨，分析/处理都只碰音频；输出默认转成音频容器。 */
function isVideoContainer(path) {
  return VIDEO_EXT.has(extname(path).toLowerCase());
}

function readConfig(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const number = (input, fallback) => (Number.isFinite(Number(input)) && Number(input) > 0 ? Number(input) : fallback);
  return {
    enabled: value.enabled !== false,
    libraryDir: typeof value.libraryDir === 'string' && value.libraryDir.trim() ? value.libraryDir.trim() : '',
    outputDir: typeof value.outputDir === 'string' && value.outputDir.trim() ? value.outputDir.trim() : '',
    sampleRate: number(value.sampleRate, 44100),
  };
}

function outDir(cfg) {
  return cfg.outputDir || join(dshHome(), 'audio-studio', 'out');
}

function ensureAudio(path) {
  if (!path) throw new Error('需要 input/path：给一个音频（或带音轨的视频）文件路径。');
  if (!existsSync(path)) throw new Error(`文件不存在：${path}`);
  const ext = extname(path).toLowerCase();
  if (!AUDIO_EXT.has(ext) && !VIDEO_EXT.has(ext)) {
    throw new Error(
      `不太像有音轨的文件（${ext || '无扩展名'}）：支持音频 ${[...AUDIO_EXT].join(' ')}，或视频容器 ${[...VIDEO_EXT].join(' ')}（只取其中音轨）`,
    );
  }
  return path;
}

/** 音频处理产物的扩展名：视频容器进来的，默认落成 .wav（音轨分离）。 */
function audioOutExt(path) {
  const ext = extname(path).toLowerCase();
  return VIDEO_EXT.has(ext) ? '.wav' : ext || '.wav';
}

function outputPath(cfg, given, suffix) {
  const dir = outDir(cfg);
  mkdirSync(dir, { recursive: true });
  if (given) {
    mkdirSync(dirname(given), { recursive: true });
    return given;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return join(dir, `${suffix}-${stamp}.wav`);
}

function humanSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '——';
  const mm = Math.floor(seconds / 60);
  const ss = (seconds % 60).toFixed(2).padStart(5, '0');
  return `${mm}:${ss}`;
}

function formatDb(value) {
  return Number.isFinite(value) ? `${value.toFixed(1)} dB` : '——';
}

function describeFile(path, info, extra = {}) {
  const lines = [
    `文件：${path}`,
    `时长 ${humanSeconds(info.duration)} · ${info.sampleRate || '?'} Hz · ${info.channels || '?'} 声道 · ${info.codec || '?'}`,
  ];
  if (info.hasVideo) lines.push('容器里有视频轨道——这里只分析/处理音轨，画面不碰。');
  if (Number.isFinite(extra.peakDb)) lines.push(`峰值 ${formatDb(extra.peakDb)} · 均值 ${formatDb(extra.meanDb)}`);
  if (Number.isFinite(extra.lufs)) lines.push(`整体响度 ${extra.lufs.toFixed(1)} LUFS（真峰值 ${formatDb(extra.truePeakDb)}）`);
  return lines.join('\n');
}

/** 把产物作为文件附件带回对话；宿主没有 attachments 能力时只给路径。 */
async function attach(ctx, path) {
  if (!ctx.attachments || typeof ctx.attachments.saveFile !== 'function') return null;
  try {
    const data = new Uint8Array(readFileSync(path));
    const ref = await ctx.attachments.saveFile({ data, name: basename(path) });
    return { type: 'file', attachment: ref };
  } catch {
    return null;
  }
}

/** 频谱图：我听不见，但可以看。 */
async function spectrogram(ctx, path, dir) {
  if (!ctx.attachments || typeof ctx.attachments.saveImage !== 'function') return null;
  const png = join(dir, `spectrum-${Date.now()}.png`);
  const result = runFfmpeg([
    '-hide_banner', '-y', '-i', path, '-vn',
    '-filter_complex', 'showspectrumpic=s=1024x512:legend=1:scale=log',
    '-frames:v', '1', png,
  ], { timeoutMs: 120000 });
  if (result.status !== 0 || !existsSync(png)) return null;
  try {
    const data = new Uint8Array(readFileSync(png));
    const ref = await ctx.attachments.saveImage({ data, mediaType: 'image/png', name: basename(png) });
    return { type: 'image', attachment: ref };
  } catch {
    return null;
  }
}

const textOutput = {
  schema: { type: 'object' },
  render: (_args, value) => {
    const blocks = [];
    const blocksList = Array.isArray(value?.blocks) ? value.blocks : [];
    for (const block of blocksList) blocks.push(block);
    blocks.push({ type: 'text', text: String(value?.text ?? '') });
    return blocks;
  },
};

export function apply(ctx, config) {
  const cfg = readConfig(config);
  const handled = [];
  if (!cfg.enabled) {
    return () => {};
  }

  const libDir = () => (cfg.libraryDir ? cfg.libraryDir : libraryDir());
  const tempRoot = () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-audio-'));
    return dir;
  };

  // 右边栏面板的数据：Host 记账，会话投影把它送到浏览器（client.js）。
  // 同时落盘到 ~/.dsh/audio-studio/panel/<session>.json——插件重载、DSH 重启后不丢。
  const panelBase = join(dshHome(), 'audio-studio');
  let panelWrites = 0;
  const ui = createAudioUi({
    // 恢复时把磁盘上已经不存在的记录剔掉：面板不该显示一份「文件早被删了」的数据。
    restore: (sessionId) => {
      const saved = readPanel(panelBase, sessionId);
      if (!saved) return null;
      const alive = (record) => Boolean(record && record.path && existsSync(record.path));
      const history = (Array.isArray(saved.history) ? saved.history : []).filter(alive);
      const current = alive(saved.current) ? saved.current : history[history.length - 1] || null;
      const preview = saved.preview && alive(saved.preview) ? saved.preview : null;
      return { ...saved, current, history, preview };
    },
    persist: (sessionId, state) => {
      writePanel(panelBase, sessionId, state);
      panelWrites += 1;
      if (panelWrites % 20 === 0) prunePanels(panelBase, { keep: 80 });
    },
  });
  const { stateSchema, viewSchema } = analysisSchemas(null);
  let projection = null;
  let projectionDisposed = false;
  let projectionState = 'absent';
  let projectionError = '';
  const projections = typeof ctx.get === 'function' ? ctx.get('sessionProjections') : null;
  if (projections && typeof projections.register === 'function') {
    projectionState = 'pending';
    Promise.resolve(projections.register(createAnalysisDefinition({ store: ui, stateSchema, viewSchema })))
      .then((handle) => {
        projection = handle;
        projectionState = 'ready';
        if (projectionDisposed) handle?.dispose?.();
      })
      .catch((error) => {
        projectionState = 'failed';
        projectionError = error instanceof Error ? error.message : String(error);
        projection = null;
      });
  }

  /** 记一次分析给面板看；它只是附加品，失败不能影响工具结果。 */
  function publish(exec, record) {
    try {
      ui.publish(exec?.agent?.id ?? '', record, { preview: previewFor(record?.path) });
    } catch {
      /* 忽略 */
    }
  }

  /** 面板里能直接播的那一小段 mp3（data URL）。按路径缓存，重复分析同一文件不重压。 */
  const previewCache = new Map();
  function previewFor(path) {
    if (!path) return null;
    const key = String(path).toLowerCase();
    if (previewCache.has(key)) return previewCache.get(key);
    let value = null;
    try {
      value = audioDataUrl(path);
    } catch {
      value = null;
    }
    if (previewCache.size >= 16) previewCache.clear();
    previewCache.set(key, value);
    return value;
  }

  /** 只给某一条记录加载试听（不新增历史、不动当前那条）：面板「加载试听」用。 */
  function previewOnly({ sessionId, path }) {
    const input = ensureAudio(path);
    const preview = previewFor(input);
    if (!preview || !preview.dataUrl) {
      return { ok: false, reason: '这段音频没做成试听（太大或转码失败）' };
    }
    ui.setPreview(sessionId ?? '', {
      path: input,
      mediaType: preview.mediaType ?? 'audio/mpeg',
      bytes: preview.bytes ?? 0,
      dataUrl: preview.dataUrl,
    });
    return { ok: true, bytes: preview.bytes ?? 0 };
  }

  /** 删掉一个「调节出来的」文件；原文件与不在面板记录里的路径都不动。 */
  function removeAnalysed({ sessionId, path }) {
    const result = removeFromPanel({
      ui,
      sessionId,
      path,
      remove: (target) => {
        if (existsSync(target)) rmSync(target, { force: true });
        previewCache.delete(String(target).toLowerCase());
      },
    });
    return result;
  }

  const offDisposed = typeof ctx.on === 'function'
    ? ctx.on('session/disposed', (session) => {
        const id = session?.header?.id ?? session?.id ?? session?.sessionId ?? '';
        if (id) ui.forget(id);
      })
    : null;

  /** 面板上那份（最近一次分析过的文件）。 */
  function currentPath(sessionId) {
    return ui.stateOf(sessionId ?? '').current?.path ?? null;
  }

  /**
   * 面板上「最新那条还在磁盘上」的路径。
   * 产物可能被用户删掉（面板上还留着记录），这时别拿一个不存在的路径去执行。
   */
  function currentExisting(sessionId) {
    const state = ui.stateOf(sessionId ?? '');
    const candidates = [state.current, ...(Array.isArray(state.history) ? state.history : [])];
    for (const item of candidates) {
      if (item && item.path && existsSync(item.path)) return item.path;
    }
    return currentPath(sessionId);
  }

  /** 直接调节：音高 / 音量 / 速度，输出到同目录的新文件，原文件不动。 */
  function applyAdjust({ sessionId, path, adjust }) {
    const input = ensureAudio(path);
    const ops = adjustOps(adjust, { sampleRate: cfg.sampleRate });
    const label = adjustLabel(adjust);
    const target = adjustOutput(input, label, { ext: audioOutExt(input) });
    applyOps(input, target, ops, { sampleRate: cfg.sampleRate });
    const info = probe(target);
    const levels = measure(target, { withLoudness: true });
    ui.publish(sessionId ?? '', analysisOf({
      path: target,
      info,
      levels,
      ops: ops.map((op) => op.type),
      note: `直接调节：${label}`,
      at: Date.now(),
    }));
    return { target, info, levels, label };
  }

  /** 裁剪：切两段 / 取一段 / 剪掉一段。产物都记进面板（当前停在前段）。 */
  function cutParts({ sessionId, path, mode = 'split', at, start, end }) {
    const input = ensureAudio(path);
    const info = probe(input);
    // probe 给的是秒（duration），planSplit 要毫秒。
    const durationMs = Math.round(Number(info.duration) * 1000);
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      throw new Error(`读不出时长（${basename(input)}），没法切。`);
    }
    const plan = planSplit({ durationMs, mode, at, start, end });
    if (plan.error) throw new Error(plan.error);

    const ext = audioOutExt(input);
    const made = [];
    for (const part of plan.parts) {
      let target = outputName(input, part.label, { ext });
      // 同名已存在就加一位时间戳，绝不静默覆盖别人剪过的文件。
      if (existsSync(target)) {
        target = outputName(input, `${part.label}-${Date.now().toString().slice(-4)}`, { ext });
      }
      runFfmpeg(cutArgs({ input, output: target, startMs: part.startMs, endMs: part.endMs }));
      const partInfo = probe(target);
      const levels = measure(target, { withLoudness: true });
      made.push({ ...part, path: target, info: partInfo, levels });
    }

    // 倒着发布：最后发「前段」，面板就停在前段上（接着处理前半是最常见的动作）。
    for (const part of [...made].reverse()) {
      ui.publish(
        sessionId ?? '',
        analysisOf({
          path: part.path,
          info: part.info,
          levels: part.levels,
          ops: ['cut'],
          note: `裁剪：${part.label} ${(part.startMs / 1000).toFixed(2)}–${(part.endMs / 1000).toFixed(2)}s`,
          at: Date.now(),
        }),
      );
    }

    const summary = made
      .map((part) => `${part.label} ${basename(part.path)}（${((part.endMs - part.startMs) / 1000).toFixed(2)}s）`)
      .join('；');
    return { parts: made, summary: `裁剪完成 · ${summary}` };
  }

  /** 导出：写到指定目录，按预设定响度、按扩展名定编码（16 位时加抖动）。 */
  function exportFile({ sessionId, path, dir, preset = 'streaming', format = null }) {
    const input = ensureAudio(path);
    const source = probe(input);
    const targetDir = String(dir ?? '').trim();
    if (!targetDir) throw new Error('要给个目录。写法：/audio export on D:\\交付（可加 preset podcast）。');
    mkdirSync(targetDir, { recursive: true });
    const name = normalizePreset(preset);
    if (!name) throw new Error(`不认识的预设 ${preset}（可用：streaming / podcast / broadcast / none）。`);
    const ext = format ? (String(format).startsWith('.') ? String(format) : `.${format}`) : '.wav';
    const plain = exportName(input, { preset: name, ext });
    let target = join(targetDir, plain);
    if (existsSync(target)) {
      // 撞名时在文件名尾部加 4 位时间戳（不覆盖别人已经导出的东西）。
      target = join(targetDir, `${plain.slice(0, -ext.length)}-${Date.now().toString().slice(-4)}${ext}`);
    }
    const { args } = exportArgs({
      input,
      output: target,
      preset: name,
      sampleRate: Number(source.sampleRate) || 48000,
      channels: Number(source.channels) || 2,
    });
    const run = runFfmpeg(args);
    if (run.status !== 0) {
      const tail = String(run.stderr ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-3)
        .join(' / ');
      rmSync(target, { force: true });
      throw new Error(`导出失败：${tail || `ffmpeg 退出码 ${run.status}`}`);
    }
    const info = probe(target);
    const levels = measure(target, { withLoudness: true });
    ui.publish(
      sessionId ?? '',
      analysisOf({
        path: target,
        info,
        levels,
        ops: ['export'],
        note: `导出：${presetLabel(name)}${levels.lufs === null ? '' : ` · ${levels.lufs.toFixed(1)} LUFS`}`,
        at: Date.now(),
      }),
      { preview: previewFor(target) },
    );
    const summary = `已导出 · ${presetLabel(name)} · ${basename(target)}\n${describeFile(target, info, levels)}`;
    return { path: target, info, levels, summary };
  }

  /** 扫一个目录（面板「选目录」）：客户端的 listDirectory 只给子目录，文件得由宿主列。 */
  function scanFolder({ sessionId, path }) {
    const result = scanMedia(path, { maxFiles: 100, maxDepth: 1 });
    ui.setFiles(sessionId ?? '', result.dir, result.files.map((file) => ({ name: file.name, path: file.path })));
    const summary = result.files.length
      ? `扫描 ${result.dir}：${result.files.length} 个可分析的音频${result.truncated ? '（只取前 100 个）' : ''}`
      : `扫描 ${result.dir}：这一层和下一层都没有音频（.wav/.mp3/.flac/.m4a/.mp4…）`;
    return { ...result, summary };
  }

  /** 只分析一个文件（面板「选择文件」用）：跑探测 + 量电平，然后写进面板。 */
  function probeFile({ sessionId, path }) {
    const input = ensureAudio(path);
    const info = probe(input);
    const levels = measure(input, { withLoudness: true });
    ui.publish(sessionId ?? '', analysisOf({
      path: input,
      info,
      levels,
      ops: [],
      note: '面板选择文件',
      at: Date.now(),
    }));
    return { path: input, info, levels, summary: describeFile(input, info, levels) };
  }

  /** 参考 vs 我这版：把所有差值算出来，顺手记进面板（对比那块）。 */
  function compareTo({ sessionId, a, b }) {
    if (!a) return { ok: false, reason: '要给个参考文件。' };
    const mine = b ? ensureAudio(b) : currentExisting(sessionId);
    if (!mine) {
      return { ok: false, reason: '面板上还没有「我这版」——先分析一个文件，再来比。' };
    }
    const ref = ensureAudio(a);
    const result = compareFiles({ a: ref, b: mine });
    ui.setCompare(sessionId ?? '', {
      a: result.a.name,
      b: result.b.name,
      at: Date.now(),
      delta: result.delta,
      bands: result.bands,
    });
    return { ok: true, result, summary: describeCompare(result) };
  }

  /** 侧链：用 key 这条把 bed 这条压低（key 越响，bed 让得越多）。 */
  function duckTrack({ sessionId, path, key, options = {} }) {
    const bed = ensureAudio(path);
    if (!key) throw new Error('要给 key：拿什么去压（例如人声）。');
    const trigger = ensureAudio(key);
    let output = duckName(bed, { dir: dirname(bed) });
    if (existsSync(output)) {
      const dot = output.lastIndexOf('.');
      output = `${output.slice(0, dot)}-${String(Date.now()).slice(-4)}${output.slice(dot)}`;
    }
    const { args, settings } = duckArgs({ bed, key: trigger, output, options });
    const run = runFfmpeg(args);
    if (run.status !== 0) {
      rmSync(output, { force: true });
      const tail = String(run.stderr ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-3)
        .join(' / ');
      throw new Error(`侧链压缩失败：${tail || `ffmpeg 退出码 ${run.status}`}`);
    }
    const info = probe(output);
    const levels = measure(output);
    ui.publish(sessionId ?? '', analysisOf({
      path: output,
      info,
      levels,
      ops: ['duck'],
      note: `侧链：被 ${basename(trigger)} 以 ${settings.ratio}:1 压低（阈值 ${settings.thresholdDb} dB）`,
      at: Date.now(),
    }));
    return { path: output, info, levels, summary: describeFile(output, info, levels) };
  }

  /** 在资源管理器里定位这个文件（只 Windows；打不开就报原因，不装作成功）。 */
  function revealFile({ path }) {
    const target = ensureAudio(path);
    const done = revealFileInExplorer({ path: target, platform: process.platform });
    if (!done.ok) throw new Error(`${done.reason}文件在这里：${target}`);
    return { summary: done.summary };
  }

  /** 把这条收进素材库（同内容去重，标签可后加）。 */
  function keepFile({ path }) {
    const target = ensureAudio(path);
    const done = keepInLibrary({ path: target, importFile });
    if (!done.ok) throw new Error(done.reason);
    return { summary: done.summary, entry: done.entry };
  }

  /** 面板按钮走这里：同一个操作，命令和工具两条路都能调。 */
  let offCommand = null;
  const commands = typeof ctx.get === 'function' ? ctx.get('commands') : null;
  if (commands && typeof commands.register === 'function') {
    offCommand = commands.register({
      name: 'audio',
      description:
        '调节、裁剪、导出、对比、分析或浏览音频：/audio pitch +2 gain -3 tempo +5（可叠加），/audio split at 6.5 切成两段，/audio cut 3 8 取 3–8 秒，/audio cutout 3 8 剪掉 3–8 秒（前后各存一条），/audio export on <目录> 导出当前这条（可加 preset streaming|podcast|broadcast|none），/audio compare on <参考文件> 把当前这条和参考比（响度/峰值/五段频带差值），/audio reveal on <路径> 在资源管理器里定位，/audio keep on <路径> 收进素材库，/audio duck on <key路径> 用 key 把当前这条压低，/audio scan on <目录> 列出目录里的音频，/audio probe on <路径> 只分析一个文件，/audio preview on <路径> 加载试听，/audio delete on <路径> 删掉不满意的调节结果；末尾都可带 on <路径> 指定目标',
      handler: (invocation) => {
        const sessionId = invocation?.agent?.id ?? '';
        return audioCommand({
          rawInput: invocation?.rawInput ?? '',
          sessionId,
          current: currentPath(sessionId),
          apply: (args) => {
            const done = applyAdjust(args);
            return { ...done, summary: describeFile(done.target, done.info, done.levels) };
          },
          remove: removeAnalysed,
          probe: probeFile,
          preview: previewOnly,
          scan: scanFolder,
          cut: cutParts,
          exportTo: exportFile,
          compare: compareTo,
          reveal: revealFile,
          keep: keepFile,
          duck: duckTrack,
        });
      },
    });
  }

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_probe',
        description:
          '看一个音频或带音轨的视频文件（mp4/mkv/mov… 只看音轨）：时长、采样率、声道、编码、峰值、均值、整体响度（LUFS），可选出频谱图（我看不见声音，但能看这张图）。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '音频文件路径' },
            image: { type: 'boolean', description: 'true 时额外生成一张频谱图' },
            panel: { type: 'boolean', description: 'true 时只返回右边栏面板当前的数据（调试用，不读文件）' },
          },
          required: [],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const sessionId = exec?.agent?.id ?? '';
          if (args.panel === true) {
            const state = ui.stateOf(sessionId);
            return {
              text: JSON.stringify(
                {
                  projection: projectionState,
                  error: projectionError || undefined,
                  command: typeof offCommand === 'function' ? 'registered' : 'absent',
                  sessionId,
                  updatedAt: state.updatedAt,
                  current: state.current,
                  history: state.history.length,
                  preview: state.preview
                    ? {
                        path: state.preview.path,
                        mediaType: state.preview.mediaType,
                        bytes: state.preview.bytes,
                        dataUrl: `${String(state.preview.dataUrl).slice(0, 32)}…`,
                      }
                    : null,
                },
                null,
                2,
              ),
              blocks: [],
            };
          }
          const path = ensureAudio(args.path);
          const info = probe(path);
          const levels = measure(path);
          const blocks = [];
          if (args.image === true) {
            const dir = tempRoot();
            try {
              const image = await spectrogram(ctx, path, dir);
              if (image) blocks.push(image);
            } finally {
              rmSync(dir, { recursive: true, force: true });
            }
          }
          publish(exec, analysisOf({
            path,
            info,
            levels,
            spectrum: blocks.some((block) => block.type === 'image'),
            note: '音频探测',
            at: Date.now(),
          }));
          return { text: describeFile(path, info, levels), blocks };
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_split',
        description:
          '裁剪一段音频：mode="split" 在 at 秒处切成两段（前段+后段），mode="extract" 取出 start–end 这一小段，mode="cutout" 剪掉 start–end（剩下的前段/后段各存一条，不拼接）。时间单位是秒。产物写在原文件旁边（原名_前段.wav…），原文件不动。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '输入音频（也可以是带音轨的视频）' },
            mode: { type: 'string', enum: ['split', 'extract', 'cutout'], description: '裁剪方式，默认 split' },
            at: { type: 'number', description: 'split 的切点，单位秒' },
            start: { type: 'number', description: 'extract/cutout 的起点，单位秒' },
            end: { type: 'number', description: 'extract/cutout 的终点，单位秒' },
          },
          required: ['path'],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const done = cutParts({
            sessionId: exec?.agent?.id ?? '',
            path: args.path,
            mode: args.mode ?? 'split',
            at: args.at,
            start: args.start,
            end: args.end,
          });
          const blocks = [];
          for (const part of done.parts) {
            const file = await attach(ctx, part.path);
            if (file) blocks.push(file);
          }
          const lines = done.parts.map(
            (part) =>
              `${part.label}：${basename(part.path)} · ${((part.endMs - part.startMs) / 1000).toFixed(2)}s · 峰值 ${part.levels.peakDb ?? '-'} dB · ${part.levels.lufs ?? '-'} LUFS`,
          );
          return { text: [`裁剪完成（原文件未动）`, ...lines].join('\n'), blocks };
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_export',
        description: `把一条音频导出到指定目录，按预设定响度（streaming −14 / podcast −16 / broadcast −23 LUFS，none 不动），按扩展名定编码（${EXPORT_FORMATS.join(' / ')}）。适合把调好的东西交出去，而不是继续堆在原文件旁边。`,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '要导出的音频（也可以是带音轨的视频）' },
            dir: { type: 'string', description: '目标目录（不存在会创建）' },
            preset: {
              type: 'string',
              enum: ['streaming', 'podcast', 'broadcast', 'none'],
              description: '响度预设，默认 streaming',
            },
            format: { type: 'string', description: '输出格式：wav（默认，24-bit） / flac / mp3 / m4a / ogg' },
          },
          required: ['path', 'dir'],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const done = exportFile({
            sessionId: exec?.agent?.id ?? '',
            path: args.path,
            dir: args.dir,
            preset: args.preset ?? 'streaming',
            format: args.format ?? null,
          });
          const file = await attach(ctx, done.path);
          return { text: done.summary, blocks: file ? [file] : [] };
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_compare',
        description:
          '把「我这版」和一段参考音频放在一起量：整体响度、峰值、均值、响度范围，以及超低/低频/中频/中高/高频五段的平均电平差值（都是 B−A，正数表示我这版更大）。适合回答「我听不出差在哪、但想知道差在哪」。',
        parameters: {
          type: 'object',
          properties: {
            a: { type: 'string', description: '参考音频（也可以是带音轨的视频）' },
            b: { type: 'string', description: '我这版；省略就用面板上当前那条' },
          },
          required: ['a'],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const done = compareTo({
            sessionId: exec?.agent?.id ?? '',
            a: args.a,
            b: args.b ?? null,
          });
          if (done.ok === false) return { text: done.reason };
          return { text: done.summary };
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_duck',
        description:
          '侧链压缩（ducking）：用 key 这条（人声、鼓）把 path 这条（伴奏、铺底）压低——key 越响，path 让得越多。用来回答「人声进来时伴奏该让多少」。产物写在原文件旁边（原名_duck.wav）。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: '被压的那条（伴奏/铺底）' },
            key: { type: 'string', description: '用来触发的那条（人声/鼓）' },
            thresholdDb: { type: 'number', description: '触发阈值，dB，默认 -25' },
            ratio: { type: 'number', description: '压缩比，默认 6' },
            attackMs: { type: 'number', description: '起始时间 ms，默认 15' },
            releaseMs: { type: 'number', description: '释放时间 ms，默认 250' },
          },
          required: ['path', 'key'],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const done = duckTrack({
            sessionId: exec?.agent?.id ?? '',
            path: args.path,
            key: args.key,
            options: {
              thresholdDb: args.thresholdDb,
              ratio: args.ratio,
              attackMs: args.attackMs,
              releaseMs: args.releaseMs,
            },
          });
          const file = await attach(ctx, done.path);
          return { text: done.summary, blocks: file ? [file] : [] };
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_edit',
        description:
          '处理一个音频文件（也可以是视频容器：只处理音轨，输出音频）：trim/denoise/highpass/lowpass/eq/bass/treble/echo/vibrato/reverse/silenceTrim/tempo/pitch/fade/gain/normalize/limiter。ops 按数组顺序作用（echo 用 {type:"echo",delayMs,decay,inGain}，不改干声音量）。',
        parameters: {
          type: 'object',
          properties: {
            input: { type: 'string', description: '输入音频路径' },
            output: { type: 'string', description: '输出路径；省略就写到渲染目录' },
            ops: {
              type: 'array',
              description:
                '处理步骤，例如 [{type:"trim",start:0,end:20},{type:"denoise"},{type:"eq",bands:[{freq:8000,width:1,gain:3}]},{type:"normalize",targetLufs:-14}]',
            },
          },
          required: ['input'],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const input = ensureAudio(args.input);
          const target = outputPath(cfg, args.output, 'edit');
          applyOps(input, target, Array.isArray(args.ops) ? args.ops : [], { sampleRate: cfg.sampleRate });
          const info = probe(target);
          const levels = measure(target, { withLoudness: true });
          const blocks = [];
          const file = await attach(ctx, target);
          if (file) blocks.push(file);
          const steps = (args.ops ?? []).map((op) => op?.type).filter(Boolean).join(' → ') || '原样转码';
          publish(exec, analysisOf({
            path: target,
            info,
            levels,
            ops: (args.ops ?? []).map((op) => op?.type).filter(Boolean),
            note: `处理：${steps}`,
            at: Date.now(),
          }));
          return {
            text: `${describeFile(target, info, levels)}\n处理：${steps}`,
            blocks,
          };
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_library',
        description:
          '音频素材库：import 收进库（按内容哈希去重，元数据写边车），list/find 检索，tag 加标签，remove 删除。适合把别处生成的声音（AI 语音、音乐片段）打标签存档。',
        parameters: {
          type: 'object',
          properties: {
            op: { type: 'string', enum: ['import', 'list', 'tag', 'remove'], description: '要做什么' },
            path: { type: 'string', description: 'import 时的音频文件' },
            title: { type: 'string', description: 'import 时的标题（默认用文件名）' },
            tags: { type: 'array', description: '标签，如 ["笛子","demo","AI语音"]' },
            source: { type: 'string', description: '来源，如 "AI 生成 / 外部导入 / 本地合成"' },
            note: { type: 'string', description: '备注（提示词、参数、用途）' },
            query: { type: 'string', description: 'list 时的关键词（匹配标题/备注/标签）' },
            tag: { type: 'string', description: 'list 时按单个标签过滤' },
            id: { type: 'string', description: 'tag/remove 时的条目 id' },
            limit: { type: 'number', description: 'list 最多返回几条，默认 20' },
          },
          required: ['op'],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const dir = libDir();
          const op = String(args.op);
          if (op === 'import') {
            const path = ensureAudio(args.path);
            const info = probe(path);
            const levels = measure(path, { withLoudness: true });
            const entry = importFile(
              path,
              {
                title: args.title,
                name: basename(path),
                tags: args.tags,
                source: args.source || '导入',
                note: args.note,
                session: '',
                duration: info.duration,
                sampleRate: info.sampleRate,
                channels: info.channels,
                lufs: levels.lufs,
                peakDb: levels.peakDb,
              },
              { dir },
            );
            publish(exec, analysisOf({
              path: entry.file,
              info,
              levels,
              note: `已收进库：${entry.title}`,
              at: Date.now(),
            }));
            return {
              text: [
                `已收进库：${entry.title}`,
                `id：${entry.id} · ${humanSeconds(entry.duration)} · ${entry.sampleRate} Hz · ${entry.channels} 声道`,
                `标签：${entry.tags.length ? entry.tags.join('、') : '（无）'}`,
                `文件：${entry.file}`,
              ].join('\n'),
              blocks: [],
            };
          }
          if (op === 'list') {
            const rows = listEntries({ dir, query: args.query, tag: args.tag, limit: args.limit || 20 });
            if (!rows.length) return { text: `库是空的（或没有匹配）。库目录：${dir}`, blocks: [] };
            const lines = [`素材库 ${dir} —— ${rows.length} 条：`];
            for (const row of rows) {
              lines.push(
                `  ${row.id}  ${row.title}  ${humanSeconds(row.duration)}  ${row.tags?.length ? `[${row.tags.join('/')}]` : ''}`,
              );
            }
            return { text: lines.join('\n'), blocks: [] };
          }
          if (op === 'tag') {
            if (!args.id) throw new Error('tag 需要 id');
            const entry = addTags(dir, args.id, args.tags ?? []);
            return { text: `已更新标签：${entry.title} → ${entry.tags.join('、') || '（无）'}`, blocks: [] };
          }
          if (op === 'remove') {
            if (!args.id) throw new Error('remove 需要 id');
            const entry = removeEntry(dir, args.id);
            return { text: `已删除：${entry.title}（${entry.id}）`, blocks: [] };
          }
          throw new Error(`不认识的 op：${op}`);
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_compose',
        description:
          '把音符事件渲染成音频。内置音色：dizi（笛子，合成近似）、suona（唢呐，合成近似）、guzheng、sine、bass、pad。事件 {instrument, note, start, dur, vel}。',
        parameters: {
          type: 'object',
          properties: {
            events: { type: 'array', description: '音符事件数组' },
            output: { type: 'string', description: '输出路径；省略写渲染目录' },
          },
          required: ['events'],
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const events = Array.isArray(args.events) ? args.events : [];
          const target = outputPath(cfg, args.output, 'score');
          const samples = renderEvents(events, { sampleRate: cfg.sampleRate });
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, encodeWav(samples, cfg.sampleRate));
          const info = probe(target);
          const levels = measure(target, { withLoudness: false });
          const file = await attach(ctx, target);
          const used = [...new Set(events.map((event) => event?.instrument ?? 'sine'))].join('、');
          publish(exec, analysisOf({
            path: target,
            info,
            levels,
            ops: ['compose'],
            note: `音色：${used}（${events.length} 个音）`,
            at: Date.now(),
          }));
          return {
            text: `${describeFile(target, info, levels)}\n音色：${used}（共 ${events.length} 个音）`,
            blocks: file ? [file] : [],
          };
        },
      },
      {},
    ),
  );

  handled.push(
    ctx.tools.register(
      {
        name: 'audio_mix',
        description:
          '多轨混音（每条可以是音频或带音轨的视频）：tracks 里每条 {path, at(秒), gainDb, fadeIn, fadeOut}；也可以直接给 events（内置音色）当一轨实时合成。可选 loudnorm 统一响度。',
        parameters: {
          type: 'object',
          properties: {
            tracks: { type: 'array', description: '文件轨道数组' },
            events: { type: 'array', description: '可选：用内置音色合成一条轨再混进去' },
            output: { type: 'string', description: '输出路径；省略写渲染目录' },
            targetLufs: { type: 'number', description: '统一响度目标，如 -14' },
            limiter: { type: 'boolean', description: '末尾加限幅，默认 true' },
          },
          additionalProperties: false,
        },
        output: textOutput,
        async execute(args = {}, exec = {}) {
          const tracks = Array.isArray(args.tracks) ? [...args.tracks] : [];
          const temp = tempRoot();
          try {
            if (Array.isArray(args.events) && args.events.length) {
              const samples = renderEvents(args.events, { sampleRate: cfg.sampleRate });
              const scorePath = join(temp, 'score.wav');
              writeFileSync(scorePath, encodeWav(samples, cfg.sampleRate));
              tracks.push({ path: scorePath, at: Number(args.events?.[0]?.start) || 0 });
            }
            if (!tracks.length) throw new Error('没有东西可混：给 tracks（文件）或 events（内置音色）。');
            for (const track of tracks) ensureAudio(track?.path);
            const target = outputPath(cfg, args.output, 'mix');
            mixdown(tracks, target, {
              sampleRate: cfg.sampleRate,
              targetLufs: args.targetLufs ?? null,
              limiter: args.limiter !== false,
            });
            const info = probe(target);
            const levels = measure(target, { withLoudness: true });
            const file = await attach(ctx, target);
            publish(exec, analysisOf({
              path: target,
              info,
              levels,
              ops: ['mix'],
              note: `轨道 ${tracks.length} 条：${tracks.map((track) => basename(track.path)).join('、')}`,
              at: Date.now(),
            }));
            return {
              text: [
                describeFile(target, info, levels),
                `轨道：${tracks.length} 条（${tracks.map((track) => basename(track.path)).join('、')}）`,
                '混音是离线渲染：我听不到结果，只能读它的电平与响度；听感要你自己判断。',
              ].join('\n'),
              blocks: file ? [file] : [],
            };
          } finally {
            rmSync(temp, { recursive: true, force: true });
          }
        },
      },
      {},
    ),
  );

  return () => {
    projectionDisposed = true;
    try {
      projection?.dispose?.();
    } catch {
      /* 忽略 */
    }
    try {
      offDisposed?.();
    } catch {
      /* 忽略 */
    }
    try {
      offCommand?.();
    } catch {
      /* 忽略 */
    }
    ui.dispose();
    for (const entry of handled) {
      try {
        entry?.();
      } catch {
        /* disposer 不该抛 */
      }
    }
  };
}

export const __internals = { readConfig, outputPath, humanSeconds, dbToGain, softClip, DEFAULT_VOICES, SYNTH_VOICES };

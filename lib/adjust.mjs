import { extname, basename, dirname, join } from 'node:path';

/**
 * 面板上的「直接调节」：只动三样最基础的东西——音高、音量、速度。
 * 三样都是可叠加的，输出到同一个目录、文件名带后缀，原文件不覆盖。
 */

const PITCH_MIN = -12;
const PITCH_MAX = 12;
const GAIN_MIN = -24;
const GAIN_MAX = 24;
const TEMPO_MIN = -50;
const TEMPO_MAX = 100;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function toNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 从面板按钮或命令行收集出一次调节。返回 null 表示没有任何调节量。 */
export function normalizeAdjust(input = {}) {
  const pitch = toNumber(input.pitch);
  const gain = toNumber(input.gain);
  const tempo = toNumber(input.tempo);
  const adjust = {
    pitch: pitch === null ? null : clamp(pitch, PITCH_MIN, PITCH_MAX),
    gain: gain === null ? null : clamp(gain, GAIN_MIN, GAIN_MAX),
    tempo: tempo === null ? null : clamp(tempo, TEMPO_MIN, TEMPO_MAX),
  };
  if (adjust.pitch === 0) adjust.pitch = null;
  if (adjust.gain === 0) adjust.gain = null;
  if (adjust.tempo === 0) adjust.tempo = null;
  const empty = adjust.pitch === null && adjust.gain === null && adjust.tempo === null;
  return empty ? null : adjust;
}

/** 调节 → ops（顺序：先变调，再变速，最后音量）。 */
export function adjustOps(adjust, { sampleRate = 44100 } = {}) {
  const ops = [];
  if (!adjust) return ops;
  if (adjust.pitch !== null) ops.push({ type: 'pitch', semitones: adjust.pitch, sampleRate });
  if (adjust.tempo !== null) ops.push({ type: 'tempo', rate: 1 + adjust.tempo / 100 });
  if (adjust.gain !== null) ops.push({ type: 'gain', db: adjust.gain });
  return ops;
}

/** 给文件名加后缀：p+2 / g-3 / t+5，多个用 _ 连。 */
export function adjustLabel(adjust) {
  if (!adjust) return '';
  const parts = [];
  if (adjust.pitch !== null) parts.push(`p${adjust.pitch > 0 ? '+' : ''}${adjust.pitch}`);
  if (adjust.tempo !== null) parts.push(`t${adjust.tempo > 0 ? '+' : ''}${adjust.tempo}`);
  if (adjust.gain !== null) parts.push(`g${adjust.gain > 0 ? '+' : ''}${adjust.gain}`);
  return parts.join('_');
}

/** 输出路径：同目录、同扩展名（没有就用 .wav）。 */
export function adjustOutput(input, label, { ext = null } = {}) {
  const suffix = label ? `_${label}` : '';
  const source = extname(input);
  const extension = ext || source || '.wav';
  const stem = basename(input, source);
  return join(dirname(input), `${stem}${suffix}${extension}`);
}

const PITCH_RE = /(?:pitch|音高|变调)\s*([+-]?\d+(?:\.\d+)?)/i;
const GAIN_RE = /(?:gain|vol(?:ume)?|音量|响度)\s*([+-]?\d+(?:\.\d+)?)/i;
const TEMPO_RE = /(?:tempo|speed|速度|变速)\s*([+-]?\d+(?:\.\d+)?)/i;
// 注意：不能写 `\b`——"删除" 后面跟空格时中文字符与空格都不是 ASCII 词字符，`\b` 匹配不上。
const DELETE_RE = /^\s*(?:delete|rm|del|删除|删掉)(?=\s|$)/i;
const PROBE_RE = /^\s*(?:probe|analyse|analyze|分析|探测|查看|看一下)(?=\s|$)/i;
const PREVIEW_RE = /^\s*(?:preview|listen|试听|播放)(?=\s|$)/i;
const SCAN_RE = /^\s*(?:scan|list|files|ls|列目录|选目录|扫描|列出文件|这个目录|文件夹)(?=\s|$)/i;
const EXPORT_RE = /^\s*(?:export|导出|另存|输出到)(?=\s|$)/i;
const COMPARE_RE = /^\s*(?:compare|ab|对比|比较|reference|参考)(?=\s|$)/i;
const REVEAL_RE = /^\s*(?:reveal|folder|open|打开|打开目录|定位|所在目录)(?=\s|$)/i;
const KEEP_RE = /^\s*(?:keep|save|library|收藏|收进|入库|存进)(?=\s|$)/i;
const DUCK_RE = /^\s*(?:duck|sidechain|压低|躲闪)(?=\s|$)/i;
// 裁剪三种：切两段 / 取一段 / 剪掉一段。中文说法各记两种，免得用户猜写法。
const SPLIT_RE = /^\s*(?:split|切成两段|切两段|一分为二|对半切)(?=\s|$)/i;
const CUTOUT_RE = /^\s*(?:cutout|cut\s+out|剪掉|去掉|删掉中间)(?=\s|$)/i;
const CUT_RE = /^\s*(?:cut|trim|裁剪|剪出|截取|取一段)(?=\s|$)/i;
// 时间写法：`6.5`、`1:02.3`
const TIME_RE = /\d+:\d+(?:\.\d+)?|\d+(?:\.\d+)?/g;

/** 从一段文字里取前 N 个时间（秒或 m:ss）。 */
export function timesOf(text, count = 2) {
  const found = String(text ?? '').match(TIME_RE) ?? [];
  return found.slice(0, count).map((piece) => (/^\d+:/.test(piece) ? parseClock(piece) : Number(piece)));
}

function parseClock(text) {
  const [m, s] = String(text).split(':');
  return Number(m) * 60 + Number(s);
}


// 我们自己产出的文件名形如 `原名_p+2.wav` / `_g-3` / `_t+5`；没有 ops 记录时用文件名兜底判断。
const PROCESSED_NAME = /_[ptg][+-]\d/i;

/**
 * 这个文件是不是"处理过的"（可以删）。有 ops 记录就算；否则看文件名有没有处理后缀。
 * @param {{ path?: string, ops?: string[] }} row
 * @returns {boolean}
 */
export function isProcessed(row) {
  if (Array.isArray(row?.ops) && row.ops.length > 0) return true;
  const name = String(row?.path ?? '').split(/[\\/]/).pop() ?? '';
  return PROCESSED_NAME.test(name);
}

/**
 * 命令行的写法：`pitch +2`、`gain -3`、`tempo +5`，可以叠着写；
 * `delete` 删掉某个文件；末尾可以带 `on D:\path\to.wav` 指定文件（不带就用面板上那份）。
 */
export function parseAdjustLine(rawInput = '') {
  const text = String(rawInput ?? '');
  const picked = text.match(/\bon\s+(.+)$/i);
  const path = picked ? picked[1].trim() : null;
  const body = picked ? text.slice(0, picked.index) : text;
  if (SCAN_RE.test(body)) {
    // `scan on D:\music` 或 `scan D:\music`
    const rest = body.replace(SCAN_RE, '').trim();
    return { action: 'scan', adjust: null, path: path ?? (rest || null) };
  }
  if (PROBE_RE.test(body)) {
    // `probe on D:\x.wav` 或者 `probe D:\x.wav`（后者由下面把整段当路径处理）。
    const rest = body.replace(PROBE_RE, '').trim();
    return { action: 'probe', adjust: null, path: path ?? (rest || null) };
  }
  if (PREVIEW_RE.test(body)) {
    const rest = body.replace(PREVIEW_RE, '').trim();
    return { action: 'preview', adjust: null, path: path ?? (rest || null) };
  }
  if (DELETE_RE.test(body)) {
    return { action: 'delete', adjust: null, path };
  }
  if (REVEAL_RE.test(body)) {
    const rest = body.replace(REVEAL_RE, '').trim();
    return { action: 'reveal', adjust: null, path: path ?? (rest || null) };
  }
  if (KEEP_RE.test(body)) {
    const rest = body.replace(KEEP_RE, '').trim();
    return { action: 'keep', adjust: null, path: path ?? (rest || null) };
  }
  if (DUCK_RE.test(body)) {
    // `duck on <key>`：on 后面是被用来压的那条（key），bed 用面板当前这条。
    return { action: 'duck', adjust: null, path };
  }
  if (COMPARE_RE.test(body)) {
    // `compare on D:\参考.mp3`：on 后面是**参考**，比自己这版用面板上当前那条。
    const rest = body.replace(COMPARE_RE, '').trim();
    return { action: 'compare', adjust: null, path: path ?? (rest || null) };
  }
  if (EXPORT_RE.test(body)) {
    // 导出时 `on` 后面是**目录**，被导的文件用面板上当前那份。
    // 用原文而不是 body：body 已经被上面「取 on 之后的路径」截掉了。
    const rest = text.replace(EXPORT_RE, '').trim();
    const presetHit = rest.match(/(?:preset|预设)\s*([a-zA-Z\u4e00-\u9fa5]+)/);
    const cleaned = rest.replace(/(?:preset|预设)\s*[a-zA-Z\u4e00-\u9fa5]+/g, '').trim();
    const pickedDir = cleaned.match(/\bon\s+(.+)$/i);
    const dir = (pickedDir ? pickedDir[1] : cleaned).trim() || null;
    return { action: 'export', adjust: null, path: null, dir, preset: presetHit ? presetHit[1] : 'streaming' };
  }
  if (SPLIT_RE.test(body)) {
    const rest = body.replace(SPLIT_RE, '').trim();
    const [at] = timesOf(rest, 1);
    return { action: 'split', mode: 'split', adjust: null, at: at ?? null, path };
  }
  if (CUTOUT_RE.test(body)) {
    const rest = body.replace(CUTOUT_RE, '').trim();
    const [start, end] = timesOf(rest, 2);
    return { action: 'cut', mode: 'cutout', adjust: null, start: start ?? null, end: end ?? null, path };
  }
  if (CUT_RE.test(body)) {
    const rest = body.replace(CUT_RE, '').trim();
    const [start, end] = timesOf(rest, 2);
    return { action: 'cut', mode: 'extract', adjust: null, start: start ?? null, end: end ?? null, path };
  }
  const adjust = normalizeAdjust({
    pitch: PITCH_RE.exec(body)?.[1],
    gain: GAIN_RE.exec(body)?.[1],
    tempo: TEMPO_RE.exec(body)?.[1],
  });
  return { action: 'adjust', adjust, path };
}

export const ADJUST_LIMITS = {
  pitch: { min: PITCH_MIN, max: PITCH_MAX, step: 1, unit: '半音' },
  gain: { min: GAIN_MIN, max: GAIN_MAX, step: 3, unit: 'dB' },
  tempo: { min: TEMPO_MIN, max: TEMPO_MAX, step: 5, unit: '%' },
};

/**
 * 一条 /audio 命令的完整处置（纯函数，便于单测）：
 * `apply({ sessionId, path, adjust })` 与 `remove({ sessionId, path })` 由调用方注入。
 */
export function audioCommand({ rawInput, sessionId = '', current = null, apply, remove, probe, preview, scan, cut, exportTo, compare, reveal, keep, duck }) {
  const parsed = parseAdjustLine(rawInput);
  const target = parsed.path ?? current;

  if (parsed.action === 'duck') {
    const trigger = parsed.path;
    if (!trigger) return { kind: 'error', text: '要给 key（拿什么去压）：/audio duck on D:\\人声.wav（被压的是面板当前这条）。' };
    if (!current) return { kind: 'error', text: '面板上还没有「被压的那条」——先分析它，再用 /audio duck on <key>。' };
    if (typeof duck !== 'function') return { kind: 'error', text: '这个版本没有可用的侧链通道。' };
    try {
      const done = duck({ sessionId, path: current, key: trigger }) ?? {};
      return { kind: 'success', text: done.summary || `已压低：${current}` };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  if (parsed.action === 'reveal' || parsed.action === 'keep') {
    if (!target) {
      return { kind: 'error', text: '要给个文件，或在面板上先分析一个。' };
    }
    const handler = parsed.action === 'reveal' ? reveal : keep;
    if (typeof handler !== 'function') {
      return { kind: 'error', text: parsed.action === 'reveal' ? '这个版本没有可用的「打开目录」通道。' : '这个版本没有可用的「收进素材库」通道。' };
    }
    try {
      const done = handler({ sessionId, path: target }) ?? {};
      return { kind: 'success', text: done.summary || '完成。' };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  if (parsed.action === 'compare') {
    if (!parsed.path) {
      return { kind: 'error', text: '要给个参考文件。写法：/audio compare on D:\\参考.mp3（比自己这版用面板上当前那条）。' };
    }
    if (!current) {
      return { kind: 'error', text: '面板上还没有「我这版」——先分析一个文件，或用 /audio compare on <参考> on <我的> 里的第二种写法。' };
    }
    if (typeof compare !== 'function') {
      return { kind: 'error', text: '这个版本没有可用的对比通道。' };
    }
    try {
      const done = compare({ sessionId, a: parsed.path, b: current }) ?? {};
      if (done.ok === false) return { kind: 'error', text: done.reason || '没法比。' };
      return { kind: 'success', text: done.summary || '对比完成。' };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  if (parsed.action === 'split' || parsed.action === 'cut') {
    if (!target) {
      return { kind: 'error', text: '要给个文件。/audio split at 6.5 on D:\\path\\to.wav，或在面板上先分析一个文件。' };
    }
    if (typeof cut !== 'function') {
      return { kind: 'error', text: '这个版本没有可用的裁剪通道。' };
    }
    try {
      const done = cut({
        sessionId,
        path: target,
        mode: parsed.mode,
        at: parsed.at ?? undefined,
        start: parsed.start ?? undefined,
        end: parsed.end ?? undefined,
      }) ?? {};
      return { kind: 'success', text: done.summary || `已裁剪：${target}` };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  if (parsed.action === 'scan') {
    if (!target) {
      return { kind: 'error', text: '要给个目录。写法：/audio scan on D:\\music（或在面板里点「选目录」）。' };
    }
    if (typeof scan !== 'function') {
      return { kind: 'error', text: '这个版本没有可用的目录扫描通道。' };
    }
    try {
      const done = scan({ sessionId, path: target }) ?? {};
      return { kind: 'success', text: done.summary || `已扫描：${target}` };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  if (parsed.action === 'preview') {
    if (!target) {
      return { kind: 'error', text: '要给个文件。写法：/audio preview on D:\\path\\to.wav。' };
    }
    if (typeof preview !== 'function') {
      return { kind: 'error', text: '这个版本没有可用的试听通道。' };
    }
    try {
      const done = preview({ sessionId, path: target }) ?? {};
      if (done.ok === false) return { kind: 'error', text: done.reason ?? '这段音频没做成试听' };
      return { kind: 'success', text: `已加载试听：${target}` };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  if (parsed.action === 'probe') {
    if (!target) {
      return { kind: 'error', text: '要给个文件。写法：/audio probe on D:\\path\\to.wav（或在面板里点「选择文件」。' };
    }
    if (typeof probe !== 'function') {
      return { kind: 'error', text: '这个版本没有可用的探测通道。' };
    }
    try {
      const done = probe({ sessionId, path: target }) ?? {};
      const head = `已分析：${target}`;
      return { kind: 'success', text: done.summary ? `${head}\n${done.summary}` : head };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  if (parsed.action === 'delete') {
    if (!target) {
      return { kind: 'error', text: '面板上还没有音频，没东西可删。用 /audio delete on D:\\path\\to.wav 指定文件。' };
    }
    if (typeof remove !== 'function') {
      return { kind: 'error', text: '这个版本没有可用的删除通道。' };
    }
    try {
      const done = remove({ sessionId, path: target }) ?? {};
      if (done.changed === false) {
        return { kind: 'error', text: `${done.reason ?? '为了安全没有删'}：${target}` };
      }
      return { kind: 'success', text: `已删除：${target}` };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }

  const adjust = parsed.adjust;
  if (parsed.action === 'export') {
    if (!target) {
      return { kind: 'error', text: '面板上还没有音频。先探一个文件，再 /audio export on D:\\交付。' };
    }
    if (!parsed.dir) {
      return { kind: 'error', text: '要给个目录。写法：/audio export on D:\\交付（可加 preset podcast）。' };
    }
    if (typeof exportTo !== 'function') {
      return { kind: 'error', text: '这个版本没有可用的导出通道。' };
    }
    try {
      const done = exportTo({ sessionId, path: target, dir: parsed.dir, preset: parsed.preset }) ?? {};
      return { kind: 'success', text: done.summary || `已导出：${done.target ?? parsed.dir}` };
    } catch (error) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
    }
  }
  if (!adjust) {
    return { kind: 'error', text: '没听懂要调什么。写法：pitch +2 / gain -3 / tempo +5（可叠加），或 delete' };
  }
  if (!target) {
    return { kind: 'error', text: '面板上还没有音频。先探一个文件，或用 /audio pitch +2 on D:\\path\\to.wav' };
  }
  if (typeof apply !== 'function') {
    return { kind: 'error', text: '这个版本没有可用的执行通道。' };
  }
  try {
    const done = apply({ sessionId, path: target, adjust }) ?? {};
    const head = `已调节 ${done.label ?? adjustLabel(adjust)} → ${done.target ?? target}`;
    return { kind: 'success', text: done.summary ? `${head}\n${done.summary}` : head };
  } catch (error) {
    return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
  }
}


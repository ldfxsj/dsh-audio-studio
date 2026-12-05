/**
 * 导出：把一条音频写成「能交出去」的文件。
 *
 * 与其它动作的区别是「去哪」而不是「做什么」：其它工具都写在原文件旁边，
 * 目录很快就堆满 `_p+2` / `_前段`；导出是选一个目录、按场景定响度、带位深写过去。
 *
 * 三个预设的数值不是我拍的，是各平台公开的交付口径：
 * 流媒体 −14 LUFS / −1 dBTP，播客 −16 / −1.5，广播 −23 / −2（EBU R128）。
 */

const PRESETS = {
  streaming: { lufs: -14, truePeak: -1, lra: 11, label: 'streaming' },
  podcast: { lufs: -16, truePeak: -1.5, lra: 11, label: 'podcast' },
  broadcast: { lufs: -23, truePeak: -2, lra: 7, label: 'broadcast' },
  none: null,
};

const PRESET_ALIASES = {
  streaming: 'streaming',
  stream: 'streaming',
  流媒体: 'streaming',
  网络: 'streaming',
  podcast: 'podcast',
  播客: 'podcast',
  电台: 'podcast',
  broadcast: 'broadcast',
  广播: 'broadcast',
  电视: 'broadcast',
  none: 'none',
  copy: 'none',
  原样: 'none',
  不改: 'none',
};

export const EXPORT_PRESET_NAMES = Object.keys(PRESETS);

/** 预设名归一化；空值当 streaming，不认识的回 null（调用方据此报错）。 */
export function normalizePreset(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (!key) return 'streaming';
  return PRESET_ALIASES[key] ?? null;
}

/** 预设的中文名，写日志与文件名用。 */
export function presetLabel(name) {
  if (name === 'streaming') return '流媒体';
  if (name === 'podcast') return '播客';
  if (name === 'broadcast') return '广播';
  return '原样';
}

const CODECS = {
  '.wav': { codec: 'pcm_s24le', label: 'wav 24-bit' },
  '.flac': { codec: 'flac', label: 'flac' },
  '.mp3': { codec: 'libmp3lame', extra: ['-b:a', '320k'], label: 'mp3 320k' },
  '.m4a': { codec: 'aac', extra: ['-b:a', '256k'], label: 'm4a/aac 256k' },
  '.aac': { codec: 'aac', extra: ['-b:a', '256k'], label: 'aac 256k' },
  '.ogg': { codec: 'libopus', extra: ['-b:a', '160k'], label: 'ogg/opus 160k' },
};

/** 支持的导出格式。 */
export const EXPORT_FORMATS = Object.keys(CODECS);

/**
 * 按扩展名给编码参数；16 位时加抖动（这是位深变小唯一有意义的处理）。
 * @returns {{ codec: string, args: string[], label: string }}
 */
export function exportCodec(ext = '.wav', { bitDepth = 24 } = {}) {
  const key = String(ext ?? '').toLowerCase();
  const hit = CODECS[key];
  if (!hit) throw new Error(`不支持的导出格式 ${ext}（可用：${EXPORT_FORMATS.join(' ')}）`);
  const args = ['-c:a', key === '.wav' && bitDepth === 16 ? 'pcm_s16le' : hit.codec];
  if (hit.extra) args.push(...hit.extra);
  return { codec: key === '.wav' && bitDepth === 16 ? 'pcm_s16le' : hit.codec, args, label: hit.label };
}

/**
 * 组一次导出的 ffmpeg 参数。
 * 顺序上先把响度归一，再重采样（soxr），最后按格式编码；
 * `-vn -map 0:a:0` 保证视频容器只取第一条音轨。
 */
export function exportArgs({ input, output, preset = 'streaming', sampleRate = null, bitDepth = 24, channels = 2 }) {
  const name = normalizePreset(preset) ?? 'streaming';
  const filters = [];
  const settings = PRESETS[name];
  if (settings) {
    filters.push(`loudnorm=I=${settings.lufs}:TP=${settings.truePeak}:LRA=${settings.lra}`);
  }
  const ext = String(output.slice(output.lastIndexOf('.'))).toLowerCase();
  const { args: codecArgs, codec: codecName } = exportCodec(ext, { bitDepth });
  // loudnorm 会把采样率改成 192 kHz，所以后面必须重采样回目标率（否则交出去是 192k 的巨无霸）。
  // loudnorm 之后还要显式给一次声道布局，否则 aresample 那一步会报
  // `Cannot select channel layout for the link between filters`（实测 2018 版 ffmpeg）。
  // 16 位 wav 的抖动要在重采样这一步做，不能放别处。
  if (sampleRate) {
    const layout = Number(channels) === 1 ? 'mono' : 'stereo';
    const tail = ext === '.wav' && bitDepth === 16 ? 'dither_method=shibata' : 'resampler=soxr';
    filters.push(`aformat=channel_layouts=${layout}`);
    filters.push(`aresample=${sampleRate}:${tail}`);
  } else if (ext === '.wav' && bitDepth === 16) {
    filters.push('aresample=osr:dither_method=shibata');
  }

  const args = ['-hide_banner', '-y', '-i', input, '-vn', '-map', '0:a:0'];
  if (filters.length) args.push('-af', filters.join(','));
  if (sampleRate) args.push('-ar', String(sampleRate));
  args.push(...codecArgs);
  args.push(output);
  return { args, codec: codecName };
}

/** 导出的文件名：`原名_<预设>.wav`（预设为 none 时用 `_导出`）。 */
export function exportName(input, { preset = 'streaming', ext = '.wav' } = {}) {
  const name = normalizePreset(preset) ?? 'streaming';
  const source = String(input ?? '');
  const slash = Math.max(source.lastIndexOf('\\'), source.lastIndexOf('/'));
  const base = slash >= 0 ? source.slice(slash + 1) : source;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const suffix = name === 'none' ? '导出' : name;
  return `${stem}_${suffix}${ext}`;
}

/**
 * 解析 `/audio export on D:\out [preset podcast]`。
 * @returns {{ dir: string | null, preset: string }}
 */
export function parseExportLine(text = '') {
  const body = String(text ?? '');
  const presetHit = body.match(/(?:preset|预设)\s*([a-zA-Z\u4e00-\u9fa5]+)/);
  const preset = presetHit ? normalizePreset(presetHit[1]) ?? 'streaming' : 'streaming';
  const cleaned = body.replace(/(?:preset|预设)\s*[a-zA-Z\u4e00-\u9fa5]+/g, '').trim();
  const picked = cleaned.match(/\bon\s+(.+)$/i);
  const dir = (picked ? picked[1] : cleaned.replace(/^export\b/i, '')).trim() || null;
  return { dir, preset };
}

/**
 * 裁剪：把一段音频按时间切开。
 *
 * 三种模式，都只做「切」，不做别的处理（要淡入淡出就再叠 `audio_edit` 的 fade）：
 * - `split`   在 `at` 处切成两段（前半 + 后半）
 * - `extract` 取出 `[start, end)` 这一小段
 * - `cutout`  剪掉 `[start, end)`，把剩下的前后接起来（两头都可能只剩一段）
 *
 * 时间统一用秒（浮点）；也接受 `m:ss.s` 这种写法，人在面板上输入时更自然。
 */

/** 把 `6.5` / `'6.5'` / `'1:02.3'` / `'1:02'` 都读成秒；读不出来返回 null。 */
export function parseTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  const text = String(value ?? '').trim();
  if (!text) return null;
  const colon = /^(\d+):(\d+(?:\.\d+)?)$/.exec(text);
  if (colon) {
    const minutes = Number(colon[1]);
    const seconds = Number(colon[2]);
    return Number.isFinite(minutes) && Number.isFinite(seconds) ? minutes * 60 + seconds : null;
  }
  const plain = Number(text.replace(/s$/i, ''));
  return Number.isFinite(plain) && plain >= 0 ? plain : null;
}

/** 秒 → `ms`，并夹在不超出总时长的范围内。 */
function toMs(seconds, durationMs) {
  const ms = Math.round(Number(seconds) * 1000);
  return Math.max(0, Math.min(ms, Math.round(durationMs)));
}

/**
 * 算出要切哪几段。
 * @param {{ durationMs: number, mode?: 'split'|'extract'|'cutout', at?: number, start?: number, end?: number }} plan
 * @returns {{ parts: Array<{ startMs: number, endMs: number, label: string }> } | { error: string }}
 */
export function planSplit({ durationMs, mode = 'split', at, start, end } = {}) {
  const total = Math.round(Number(durationMs));
  if (!Number.isFinite(total) || total <= 0) {
    return { error: '读不出这段音频的时长，没法切。' };
  }

  if (mode === 'split') {
    const cut = parseTime(at);
    if (cut === null) return { error: '要给切点：`at` 用秒（例如 6.5），或 `1:02.3` 这种写法。' };
    const ms = toMs(cut, total);
    if (ms <= 0 || ms >= total) {
      return { error: `切点 ${cut}s 落在 0–${(total / 1000).toFixed(2)}s 之外。` };
    }
    return {
      parts: [
        { startMs: 0, endMs: ms, label: '前段' },
        { startMs: ms, endMs: total, label: '后段' },
      ],
    };
  }

  const from = parseTime(start);
  const to = parseTime(end);
  if (from === null || to === null) {
    return { error: '要给区间：`start` 和 `end` 都用秒（例如 3 和 8）。' };
  }
  const startMs = toMs(from, total);
  const endMs = toMs(to, total);
  if (endMs <= startMs) {
    return { error: `区间不对：start ${from}s 应该小于 end ${to}s。` };
  }

  if (mode === 'extract') {
    return { parts: [{ startMs, endMs, label: '片段' }] };
  }

  if (mode !== 'cutout') {
    return { error: `不认识的模式：${mode}（split / extract / cutout）。` };
  }

  const parts = [];
  if (startMs > 0) parts.push({ startMs: 0, endMs: startMs, label: '前段' });
  if (endMs < total) parts.push({ startMs: endMs, endMs: total, label: '后段' });
  if (parts.length === 0) {
    return { error: '剪掉的区间覆盖了整段，剩下的没东西了。' };
  }
  return { parts };
}

/** 产物文件名：`原名_前段.wav`（同目录、同扩展名）。 */
export function outputName(input, label, { ext } = {}) {
  const text = String(input ?? '');
  const slash = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
  const dir = slash >= 0 ? text.slice(0, slash + 1) : '';
  const base = slash >= 0 ? text.slice(slash + 1) : text;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const own = dot > 0 ? base.slice(dot) : '';
  const suffix = ext || own || '.wav';
  return `${dir}${stem}_${label}${suffix}`;
}

/** 输出编码参数：wav 走 pcm_s16le，其它按常见编码器。 */
export function encodeArgs(ext) {
  switch (String(ext ?? '').toLowerCase()) {
    case '.wav':
      return ['-c:a', 'pcm_s16le'];
    case '.flac':
      return ['-c:a', 'flac'];
    case '.mp3':
      return ['-c:a', 'libmp3lame', '-b:a', '192k'];
    case '.m4a':
    case '.aac':
      return ['-c:a', 'aac', '-b:a', '192k'];
    case '.ogg':
    case '.opus':
      return ['-c:a', 'libopus', '-b:a', '128k'];
    default:
      return ['-c:a', 'pcm_s16le'];
  }
}

/** 给 ffmpeg 的裁剪参数：精确到采样点（`-ss` 放在 `-i` 之后，慢慢解码也不跳帧）。 */
export function cutArgs({ input, output, startMs, endMs }) {
  const start = (startMs / 1000).toFixed(3);
  const length = ((endMs - startMs) / 1000).toFixed(3);
  return [
    '-hide_banner',
    '-y',
    '-i',
    input,
    '-ss',
    start,
    '-t',
    length,
    '-vn',
    '-map',
    '0:a:0',
    ...encodeArgs(output.slice(output.lastIndexOf('.'))),
    output,
  ];
}

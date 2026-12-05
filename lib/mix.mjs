import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { runFfmpeg } from './probe.mjs';

/** 这个 ffmpeg（4.1，2018 年）的 amix 会把总和除以输入数，所以要补回来。 */
export function amixMakeupDb(count) {
  return count > 1 ? 20 * Math.log10(count) : 0;
}

/**
 * 多轨混音：每轨可以延迟（at，秒）、调增益、淡入淡出，最后可选统一响度与限幅。
 * 返回 { inputs, filter, makeupDb }，纯函数，便于单测。
 */
export function buildMixGraph(tracks, { targetLufs = null, truePeakDb = -1.5, limiter = true } = {}) {
  const list = tracks ?? [];
  if (!list.length) throw new Error('没有轨道：tracks 至少要有一条 { path }。');
  const inputs = [];
  const parts = [];
  const used = [];
  list.forEach((track, index) => {
    if (!track?.path) throw new Error(`第 ${index + 1} 条轨道缺 path`);
    const at = Math.max(0, Number(track.at) || 0);
    const gain = Number(track.gainDb) || 0;
    const chain = ['aformat=channel_layouts=stereo', `volume=${gain}dB`];
    const fadeIn = Math.max(0, Number(track.fadeIn) || 0);
    if (fadeIn > 0) chain.push(`afade=t=in:st=0:d=${fadeIn}`);
    const fadeOut = Math.max(0, Number(track.fadeOut) || 0);
    if (fadeOut > 0 && Number.isFinite(Number(track.duration))) {
      chain.push(`afade=t=out:st=${Math.max(0, Number(track.duration) - fadeOut)}:d=${fadeOut}`);
    }
    const ms = Math.round(at * 1000);
    if (ms > 0) chain.push(`adelay=${ms}|${ms}`);
    parts.push(`[${index}:a]${chain.join(',')}[a${index}]`);
    inputs.push(track.path);
    used.push(`a${index}`);
  });
  const makeup = amixMakeupDb(used.length);
  const labels = used.map((name) => `[${name}]`).join('');
  let chain = `${labels}amix=inputs=${used.length}`;
  if (makeup !== 0) chain += `,volume=${makeup.toFixed(2)}dB`;
  if (targetLufs !== null && Number.isFinite(Number(targetLufs))) {
    chain += `,loudnorm=I=${Number(targetLufs)}:TP=${truePeakDb}:LRA=11`;
  }
  if (limiter) chain += ',alimiter=limit=0.95';
  parts.push(`${chain}[mix]`);
  return { inputs, filter: parts.join(';'), makeupDb: makeup };
}

export function mixdown(tracks, output, options = {}) {
  for (const track of tracks ?? []) {
    if (track?.path && !existsSync(track.path)) throw new Error(`轨道文件不存在：${track.path}`);
  }
  const { inputs, filter } = buildMixGraph(tracks, options);
  mkdirSync(dirname(output), { recursive: true });
  const args = ['-hide_banner', '-y'];
  for (const input of inputs) args.push('-i', input);
  args.push('-filter_complex', filter, '-map', '[mix]', '-vn', '-ar', String(options.sampleRate ?? 44100), '-ac', '2', output);
  const result = runFfmpeg(args);
  if (result.status !== 0) {
    throw new Error(`混音失败（exit ${result.status}）：${result.stderr.trim().split('\n').slice(-3).join(' / ')}`);
  }
  return output;
}

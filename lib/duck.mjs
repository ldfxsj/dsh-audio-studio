import { existsSync } from 'node:fs';
import { basename } from 'node:path';

/** sidechaincompress 的 threshold 是线性幅度（0.001–1），这里从 dB 换算。 */
export function dbToLinear(db) {
  return Math.max(0.001, Math.min(1, 10 ** (Number(db) / 20)));
}

export const DUCK_DEFAULTS = { thresholdDb: -25, ratio: 6, attackMs: 15, releaseMs: 250 };

export function normalizeDuck(input = {}) {
  const number = (value, fallback, min, max) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  };
  return {
    thresholdDb: number(input.thresholdDb, DUCK_DEFAULTS.thresholdDb, -60, -1),
    ratio: number(input.ratio, DUCK_DEFAULTS.ratio, 1.5, 20),
    attackMs: number(input.attackMs, DUCK_DEFAULTS.attackMs, 1, 200),
    releaseMs: number(input.releaseMs, DUCK_DEFAULTS.releaseMs, 20, 2000),
  };
}

/**
 * 「用 key 这条去压 bed 这条」——key 声音越大，bed 让得越多。
 * sidechaincompress 输出的电平按 key 走，所以混完不用再缩放。
 */
export function duckArgs({ bed, key, output, options = {} }) {
  if (!existsSync(bed)) throw new Error(`文件不存在：${bed}`);
  if (!existsSync(key)) throw new Error(`参考（key）文件不存在：${key}`);
  const settings = normalizeDuck(options);
  const threshold = dbToLinear(settings.thresholdDb).toFixed(4);
  const filter = `[0:a][1:a]sidechaincompress=threshold=${threshold}:ratio=${settings.ratio}:attack=${settings.attackMs}:release=${settings.releaseMs}[out]`;
  const args = [
    '-hide_banner',
    '-y',
    '-i',
    bed,
    '-i',
    key,
    '-filter_complex',
    filter,
    '-map',
    '[out]',
    '-vn',
    '-c:a',
    'pcm_s16le',
    output,
  ];
  return { args, settings, filter };
}

export function duckName(bed, { dir } = {}) {
  const name = basename(String(bed ?? ''));
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const tail = dot > 0 ? name.slice(dot) : '.wav';
  const target = dir ? `${dir.replace(/[\\/]+$/, '')}\\${stem}_duck${tail}` : `${stem}_duck${tail}`;
  return target;
}

/** `/audio duck on <key>`：bed = 面板当前那条；也认 `/audio duck <bed> key <key>`。 */
export function parseDuckLine(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const keyPart = raw.match(/\bkey\s+(.+)$/i);
  const key = keyPart ? keyPart[1].trim() : null;
  const rest = keyPart ? raw.slice(0, keyPart.index).trim() : raw;
  const onPart = /\bon\s+(.+)$/i.exec(rest);
  if (onPart) {
    // `/audio duck on <key>` —— on 后面是 key，bed 用面板当前这条。
    return { bed: null, key: key ?? onPart[1].trim(), options: {} };
  }
  const cleaned = rest.replace(/^(?:duck|sidechain|压低|躲闪)(?=\s|$)\s*/i, '').trim();
  if (key) return { bed: cleaned || null, key, options: {} };
  return { bed: cleaned || null, key: null, options: {} };
}

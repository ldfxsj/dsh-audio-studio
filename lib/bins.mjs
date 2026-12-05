import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 找 ffmpeg：环境变量 > 本插件 bin 目录 > 手机之眼那份 > PATH。
 * 这台机器上 ffmpeg 是随 dsh-phone-eye 落下来的 2018 版，没有 ffprobe，
 * 所以探测走 `ffmpeg -i` 的 stderr 解析（见 lib/probe.mjs）。
 */
export function resolveFfmpeg(env = process.env) {
  const explicit = env.DSH_AUDIO_FFMPEG;
  if (explicit && existsSync(explicit)) return explicit;
  const home = env.LOCALAPPDATA || env.HOME || '';
  const candidates = [
    join(home, 'dsh-audio', 'bin', 'ffmpeg.exe'),
    join(home, 'dsh-phone-eye', 'bin', 'ffmpeg.exe'),
    join(home, 'dsh-audio', 'bin', 'ffmpeg'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return 'ffmpeg';
}

let cached = null;

export function ffmpegPath(env = process.env) {
  if (!cached) cached = resolveFfmpeg(env);
  return cached;
}

export function resetBinCache() {
  cached = null;
}

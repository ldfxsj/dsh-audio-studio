import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runFfmpeg } from './probe.mjs';

/** 面板里能直接播的上限：再大就别往会话投影里塞 base64 了。 */
export const PREVIEW_MAX_BYTES = 600 * 1024;
const PREVIEW_BITRATE = '64k';
const PREVIEW_SECONDS = 60;

/**
 * 把一个音频文件压成能放进 data URL 的小 mp3。
 * 浏览器拿不到本地路径，所以播放只能靠这段 base64；
 * 单声道 64 kbps、最多 60 秒，12 秒的曲子约 100 KB。
 * 失败或超出上限时返回 null——面板不显示播放器，但不会报错。
 */
export function audioDataUrl(input, { seconds = PREVIEW_SECONDS, bitrate = PREVIEW_BITRATE } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-audio-preview-'));
  const target = join(dir, 'preview.mp3');
  try {
    const result = runFfmpeg([
      '-hide_banner',
      '-y',
      '-i', input,
      '-t', String(seconds),
      '-vn',
      '-ac', '1',
      '-ar', '44100',
      '-b:a', bitrate,
      target,
    ]);
    if (result.status !== 0) return null;
    const bytes = readFileSync(target);
    if (!bytes.length || bytes.length > PREVIEW_MAX_BYTES) return null;
    return {
      mediaType: 'audio/mpeg',
      bytes: bytes.length,
      dataUrl: `data:audio/mpeg;base64,${bytes.toString('base64')}`,
    };
  } catch {
    return null;
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* 临时目录删不掉不影响结果 */
    }
  }
}

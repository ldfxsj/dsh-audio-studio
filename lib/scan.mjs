/**
 * 扫一个目录，列出「能分析」的文件（音频 + 带音轨的视频容器）。
 *
 * 只在 Host 侧跑：客户端的 `uiWorkspace.listDirectory` 只列**子目录**，
 * 拿不到文件名，所以面板的「选目录」必须让宿主扫。
 */
import { readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

/** 能交给 probe / edit 处理的容器。 */
export const MEDIA_EXTS = Object.freeze([
  '.wav', '.mp3', '.flac', '.m4a', '.ogg', '.aac', '.opus', '.aiff', '.aif', '.wma',
  '.mp4', '.mkv', '.mov', '.m4v', '.avi', '.wmv', '.flv', '.ts',
]);

/**
 * @param {string} dir 目录的绝对路径
 * @param {{ maxFiles?: number, maxDepth?: number, exts?: readonly string[] }} [options]
 *   `maxDepth` 是子目录递归层数：0 = 只看这一层。
 * @returns {{ dir: string, files: Array<{ name: string, path: string, size: number | null }>, truncated: boolean }}
 */
export function scanMedia(dir, { maxFiles = 100, maxDepth = 1, exts = MEDIA_EXTS } = {}) {
  const allowed = new Set(exts.map((ext) => String(ext).toLowerCase()));
  const files = [];
  const limit = Math.max(1, Number(maxFiles) || 100);
  const depthLimit = Math.max(0, Number(maxDepth) || 0);

  const walk = (current, depth) => {
    if (files.length >= limit || depth > depthLimit) return;
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= limit) break;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < depthLimit) walk(full, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!allowed.has(extname(entry.name).toLowerCase())) continue;
      let size = null;
      try {
        size = statSync(full).size;
      } catch {
        size = null;
      }
      files.push({ name: entry.name, path: full, size });
    }
  };

  walk(dir, 0);
  files.sort((left, right) => left.name.localeCompare(right.name));
  return { dir, files, truncated: files.length >= limit };
}

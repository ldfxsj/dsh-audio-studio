import { spawn } from 'node:child_process';
import { basename } from 'node:path';

/** explorer.exe 的 /select 语法：路径前面必须带这个开关，且要作为一个参数传。 */
export function explorerArgs(path) {
  return ['/select,', path];
}

/** 在资源管理器里定位一个文件。注入 spawn / platform 才能在测试里跑。 */
export function revealFile({
  path,
  spawn: spawnFn = spawn,
  platform = process.platform,
} = {}) {
  const target = String(path ?? '').trim();
  if (!target) return { ok: false, reason: '没有文件路径。' };
  if (platform !== 'win32') {
    return { ok: false, reason: '在资源管理器里定位这个功能目前只做了 Windows。' };
  }
  const child = spawnFn('explorer.exe', explorerArgs(target), {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  if (child && typeof child.unref === 'function') child.unref();
  return { ok: true, summary: `已在资源管理器里定位：${basename(target)}` };
}

/** 把一个文件收进素材库（importFile 由调用方注入，避免这里再依赖 library 的内部细节）。 */
export function keepFile({ path, importFile } = {}) {
  const target = String(path ?? '').trim();
  if (!target) return { ok: false, reason: '没有文件路径。' };
  if (typeof importFile !== 'function') return { ok: false, reason: '素材库不可用。' };
  const entry = importFile(target, {
    title: basename(target),
    tags: [],
    source: '面板收藏',
  });
  const again = entry && entry.again === true;
  return {
    ok: true,
    entry,
    summary: again
      ? `这条已经在素材库里：${entry.title ?? basename(target)}`
      : `已收进素材库：${entry?.title ?? basename(target)}`,
  };
}

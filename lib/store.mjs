/**
 * 面板状态的落盘。
 *
 * 为什么需要：面板数据原来只活在这个插件的进程内存里，插件一重载、DSH 一重启，
 * 右边栏就变回「还没有分析结果」。用户看到的不是「重启」，是「东西没了」。
 *
 * 存什么：每个会话一个 JSON（`<base>/panel/<sessionId>.json`），只存面板要显示的字段；
 * 试听用的 data URL 不落盘（一个就上百 KB，且随时能重新生成）——恢复后显示「加载试听」。
 *
 * 读的时候全程宽容：文件坏了、版本对不上、字段缺了，都当成「没有」，
 * 宁可回到空面板，也不能让一个坏文件把插件启动拖垮。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 落盘形状的版本。字段变了才加。 */
export const PANEL_VERSION = 1;
/** 落盘时历史最多留几条。 */
export const PANEL_HISTORY = 30;

/** `~/.dsh/audio-studio/panel` */
export function panelDir(base) {
  return join(base, 'panel');
}

/** 会话 id 里可能有冒号、斜杠，文件名得先洗干净。 */
export function panelFile(base, sessionId) {
  const safe = String(sessionId ?? '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120) || 'session';
  return join(panelDir(base), `${safe}.json`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 落盘前剪掉体积大的那块，并裁历史。 */
export function compactForDisk(state) {
  const preview = state?.preview
    ? { path: state.preview.path, mediaType: state.preview.mediaType, bytes: state.preview.bytes, dataUrl: '' }
    : null;
  return {
    id: String(state?.id ?? ''),
    version: PANEL_VERSION,
    updatedAt: Number(state?.updatedAt ?? 0),
    current: state?.current ?? null,
    history: Array.isArray(state?.history) ? state.history.slice(-PANEL_HISTORY) : [],
    preview,
    folder: state?.folder ?? null,
    files: Array.isArray(state?.files) ? state.files : [],
    compare: state?.compare ?? null,
  };
}

/**
 * 读回一个会话的面板状态。
 * @returns {object|null} 没有、坏了、版本不符都回 null
 */
export function readPanel(base, sessionId) {
  const file = panelFile(base, sessionId);
  try {
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    if (raw.version !== PANEL_VERSION) return null;
    const state = compactForDisk(raw);
    // data URL 不落盘：恢复后当「还没加载试听」，面板会显示按钮。
    state.preview = null;
    state.id = String(raw.id || sessionId || '');
    return state;
  } catch {
    return null;
  }
}

/**
 * 写一个会话的面板状态。先写临时文件再改名，避免写到一半被读到半个 JSON。
 * @returns {boolean} 是否写成功
 */
export function writePanel(base, sessionId, state) {
  const file = panelFile(base, sessionId);
  const tmp = `${file}.tmp`;
  try {
    mkdirSync(panelDir(base), { recursive: true });
    const body = JSON.stringify(compactForDisk(state));
    writeFileSync(tmp, body, 'utf8');
    renameSync(tmp, file);
    return true;
  } catch {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      /* 清理失败不重要 */
    }
    return false;
  }
}

/**
 * 超过 keep 个面板文件就按修改时间删最旧的（会话会越攒越多）。
 * @returns {number} 删了几个
 */
export function prunePanels(base, { keep = 80 } = {}) {
  const dir = panelDir(base);
  try {
    if (!existsSync(dir)) return 0;
    const files = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => {
        const path = join(dir, name);
        try {
          return { path, mtime: statSync(path).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtime - a.mtime);
    let removed = 0;
    for (const item of files.slice(keep)) {
      try {
        unlinkSync(item.path);
        removed += 1;
      } catch {
        /* 删不掉就留着 */
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

/** 给测试和调试用：把状态抄一份（避免调用方拿到内部引用）。 */
export function snapshotOf(state) {
  return clone(state);
}

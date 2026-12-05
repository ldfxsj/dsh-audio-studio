import { rmSync } from 'node:fs';

import { isProcessed } from './adjust.mjs';

/**
 * 删除面板里记录的某个音频：先确认它「是我们产出的」，再删文件、再把这条记录从历史里摘掉。
 * 抽成纯函数是为了能测——面板上「删除后最近一栏也跟着消失」全靠这一条链路。
 *
 * @param {{
 *   ui: { stateOf: (id: string) => any, remove: (id: string, path: string) => { changed: boolean } },
 *   sessionId?: string,
 *   path?: string,
 *   remove?: (path: string) => void,
 * }} options
 * @returns {{ changed: boolean, reason?: string }}
 */
export function removeFromPanel({ ui, sessionId, path, remove = (target) => rmSync(target, { force: true }) }) {
  const state = ui.stateOf(sessionId ?? '');
  const rows = [state.current, ...state.history].filter(Boolean);
  const target = String(path ?? '').toLowerCase();
  const row = rows.find((item) => String(item.path).toLowerCase() === target);

  if (!row) return { changed: false, reason: '面板里没有这个文件的记录' };
  if (!isProcessed(row)) {
    return { changed: false, reason: '这是原文件（没有处理步骤、文件名也没有处理后缀），不删' };
  }

  remove(row.path);
  const result = ui.remove(sessionId ?? '', row.path);
  return { changed: result.changed };
}

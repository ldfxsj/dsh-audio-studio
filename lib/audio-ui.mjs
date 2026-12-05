/**
 * 面板用的「最近一次分析」状态。
 *
 * 这台产品里面板（Client）拿不到 Host 的进程对象，所以分析结果必须走会话投影：
 * Host 侧把结果写进这个 store，投影的 apply 在后续会话事件里把它读出来，
 * wire.view 再原样送给浏览器。store 只存可 JSON 化的小字段——
 * 频谱图（base64 PNG）体积太大，不进这里，面板只显示「有/无」。
 */

export const ANALYSIS_KEY = 'audio-analysis';
export const ANALYSIS_VERSION = 1;

/** 历史列表最多留几条（落盘时同样裁到这个数）。 */
const HISTORY_MAX = 30;
/** 引文/备注截断长度。 */
const NOTE_MAX = 160;
/** 面板上「最近用过的文件夹」保留几个。 */
const RECENT_FOLDERS = 5;

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function finite(value) {
  return Number.isFinite(value) ? Number(value) : null;
}

/**
 * 把一次工具结果压成面板要的形状。
 * @param {object} input
 * @param {string} input.path 音频文件绝对路径
 * @param {object} [input.info] probe() 的结果
 * @param {object} [input.levels] measure() 的结果
 * @param {string[]} [input.ops] 处理步骤名
 * @param {boolean} [input.spectrum] 是否生成了频谱图
 * @param {string} [input.note] 一句话说明
 * @param {number} [input.at] 时间戳
 * @returns {object}
 */
export function analysisOf({ path, info = {}, levels = {}, ops = [], spectrum = false, note = '', at = 0 }) {
  const steps = Array.isArray(ops) ? ops.filter(Boolean).map(String) : [];
  return {
    id: `${at.toString(36)}-${String(path ?? '').split(/[\\/]/).pop() ?? ''}`,
    path: String(path ?? ''),
    name: String(path ?? '').split(/[\\/]/).pop() ?? '',
    format: String(info.codec ?? '') || '未知',
    durationMs: Math.round((finite(info.duration) ?? 0) * 1000),
    sampleRate: finite(info.sampleRate),
    channels: finite(info.channels),
    bitRate: finite(info.bitRate),
    size: finite(info.size),
    peakDb: finite(levels.peakDb),
    meanDb: finite(levels.meanDb),
    lufs: finite(levels.lufs),
    truePeakDb: finite(levels.truePeakDb),
    spectrum: spectrum === true,
    ops: steps,
    note: clip(note, NOTE_MAX),
    at,
  };
}

/** 空状态。 */
export function emptyAnalysis(id = '') {
  return {
    id,
    version: ANALYSIS_VERSION,
    updatedAt: 0,
    current: null,
    history: [],
    preview: null,
    folder: null,
    files: [],
    recent: [],
    compare: null,
  };
}

/**
 * 一个极简的、可 JSON 化的校验器：宿主只要求 `.parse`，
 * 所以没有 zod 也能让投影正常工作。
 */
export const plainAnalysisSchema = {
  parse(value) {
    if (!value || typeof value !== 'object') throw new Error('audio-analysis: 状态必须是对象');
    if (value.version !== ANALYSIS_VERSION) throw new Error(`audio-analysis: 状态版本不是 ${ANALYSIS_VERSION}`);
    if (!Array.isArray(value.history)) throw new Error('audio-analysis: history 必须是数组');
    if (value.current !== null && typeof value.current !== 'object') throw new Error('audio-analysis: current 必须是对象或 null');
    if (value.preview !== undefined && value.preview !== null) {
      if (typeof value.preview !== 'object' || typeof value.preview.dataUrl !== 'string') {
        throw new Error('audio-analysis: preview 必须是 { dataUrl } 或 null');
      }
    }
    if (value.files !== undefined) {
      if (!Array.isArray(value.files)) throw new Error('audio-analysis: files 必须是数组');
      for (const file of value.files) {
        if (!file || typeof file.path !== 'string') throw new Error('audio-analysis: files 的每一项都要有 path');
      }
    }
    if (value.compare !== undefined && value.compare !== null) {
      if (typeof value.compare !== 'object') throw new Error('audio-analysis: compare 必须是对象或 null');
      if (!Array.isArray(value.compare.bands)) throw new Error('audio-analysis: compare.bands 必须是数组');
    }
    if (value.recent !== undefined) {
      if (!Array.isArray(value.recent)) throw new Error('audio-analysis: recent 必须是数组');
      for (const item of value.recent) {
        if (typeof item !== 'string') throw new Error('audio-analysis: recent 里只能放路径字符串');
      }
    }
    return value;
  },
  safeParse(value) {
    try {
      return { success: true, data: this.parse(value) };
    } catch (error) {
      return { success: false, error };
    }
  },
};

/** 找不到 zod 时用这个：形状已经手写，交给宿主只会浪费依赖。 */
export function analysisSchemas(zod) {
  if (!zod || typeof zod.object !== 'function') return { stateSchema: plainAnalysisSchema, viewSchema: plainAnalysisSchema };
  const track = zod.object({
    id: zod.string(),
    path: zod.string(),
    name: zod.string(),
    format: zod.string(),
    durationMs: zod.number(),
    sampleRate: zod.number().nullable(),
    channels: zod.number().nullable(),
    bitRate: zod.number().nullable(),
    size: zod.number().nullable(),
    peakDb: zod.number().nullable(),
    meanDb: zod.number().nullable(),
    lufs: zod.number().nullable(),
    truePeakDb: zod.number().nullable(),
    spectrum: zod.boolean(),
    ops: zod.array(zod.string()),
    note: zod.string(),
    at: zod.number(),
  });
  const state = zod.object({
    id: zod.string(),
    version: zod.number().int(),
    updatedAt: zod.number(),
    current: track.nullable(),
    history: zod.array(track),
    preview: zod
      .object({ path: zod.string(), mediaType: zod.string(), bytes: zod.number(), dataUrl: zod.string() })
      .nullable(),
    folder: zod.string().nullable(),
    files: zod.array(zod.object({ name: zod.string(), path: zod.string() })),
    compare: zod
      .object({
        a: zod.string(),
        b: zod.string(),
        at: zod.number(),
        delta: zod.object({
          lufs: zod.number().nullable(),
          peakDb: zod.number().nullable(),
          meanDb: zod.number().nullable(),
          lra: zod.number().nullable(),
          duration: zod.number().nullable(),
        }),
        bands: zod.array(
          zod.object({
            id: zod.string(),
            label: zod.string(),
            aDb: zod.number().nullable(),
            bDb: zod.number().nullable(),
            deltaDb: zod.number().nullable(),
          }),
        ),
      })
      .nullable(),
  });
  return { stateSchema: state, viewSchema: state };
}

/**
 * 收集每个会话最近一次（及最近 N 次）的分析。
 *
 * 可选 `restore(id)` / `persist(id, state)`：让面板数据在插件重载、DSH 重启后还在。
 * 两者都按「尽力而为」处理——读写失败只意味着回到内存态，不能影响工具本身。
 * @param {{
 *   now?: () => number,
 *   restore?: ((sessionId: string) => object | null) | null,
 *   persist?: ((sessionId: string, state: object) => void) | null,
 * }} [options]
 */
export function createAudioUi({ now = () => Date.now(), restore = null, persist = null } = {}) {
  /** @type {Map<string, object>} */
  const sessions = new Map();
  /** @type {Set<string>} 已经尝试过从磁盘恢复的会话（失败也只试一次） */
  const restored = new Set();
  /** @type {Map<string, Set<() => void>>} */
  const listeners = new Map();

  function stateOf(sessionId) {
    const id = String(sessionId ?? '');
    const held = sessions.get(id);
    if (held) return held;
    let loaded = null;
    if (typeof restore === 'function' && !restored.has(id)) {
      restored.add(id);
      try {
        loaded = restore(id);
      } catch {
        loaded = null;
      }
    }
    const fresh = loaded && loaded.version === ANALYSIS_VERSION ? loaded : emptyAnalysis(id);
    sessions.set(id, fresh);
    return fresh;
  }

  function save(sessionId, state) {
    if (typeof persist !== 'function') return;
    try {
      persist(sessionId, state);
    } catch {
      /* 落盘失败不该让面板数据丢失在内存里 */
    }
  }

  function notify(sessionId) {
    const set = listeners.get(sessionId);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn();
      } catch {
        /* 订阅者自己出错不该打断记账 */
      }
    }
  }

  /**
   * 记一次分析。同一文件同一组 ops 重复分析只更新时间，不重复进历史。
   * @param {string} sessionId
   * @param {object} record analysisOf() 的产物
   * @param {{ preview?: object|null }} [options] 能直接播的那段（data URL）
   * @returns {object} 新的会话状态
   */
  function publish(sessionId, record, options = {}) {
    const id = String(sessionId ?? '');
    const previous = stateOf(id);
    const entry = { ...record, at: record?.at ?? now() };
    const key = `${entry.path}|${entry.ops.join(',')}`;
    const history = previous.history.filter((row) => `${row.path}|${row.ops.join(',')}` !== key);
    history.push(entry);
    const preview = options?.preview
      ? { path: entry.path, mediaType: options.preview.mediaType ?? 'audio/mpeg', bytes: options.preview.bytes ?? 0, dataUrl: options.preview.dataUrl }
      : null;
    const next = {
      ...previous,
      id,
      version: ANALYSIS_VERSION,
      updatedAt: entry.at,
      current: entry,
      history: history.slice(-HISTORY_MAX),
      preview,
    };
    sessions.set(id, next);
    save(id, next);
    notify(id);
    return next;
  }

  /** 只换试听那一段（不改 current / history）：面板上点「加载试听」时用。 */
  function setPreview(sessionId, preview) {
    const id = String(sessionId ?? '');
    const previous = stateOf(id);
    const next = {
      ...previous,
      updatedAt: now(),
      preview: preview
        ? {
            path: preview.path,
            mediaType: preview.mediaType ?? 'audio/mpeg',
            bytes: preview.bytes ?? 0,
            dataUrl: preview.dataUrl,
          }
        : null,
    };
    sessions.set(id, next);
    save(id, next);
    notify(id);
    return next;
  }

  /**
   * 记下一个目录里的音频清单（面板「选文件夹」用）：不动 current / history。
   * 顺带把这个目录记进「最近用过的文件夹」，下次点一下就回到同一个目录。
   */
  function setFiles(sessionId, folder, files) {
    const id = String(sessionId ?? '');
    const previous = stateOf(id);
    const resolved = folder ? String(folder) : null;
    const kept = (previous.recent ?? []).filter((item) => item !== resolved);
    const recent = resolved ? [resolved, ...kept].slice(0, RECENT_FOLDERS) : (previous.recent ?? []);
    const next = {
      ...previous,
      updatedAt: now(),
      folder: resolved,
      files: (files ?? []).map((file) => ({ name: String(file.name ?? ''), path: String(file.path ?? '') })),
      recent,
    };
    sessions.set(id, next);
    save(id, next);
    notify(id);
    return next;
  }

  /** 记下一次「参考 vs 我这版」的对比（面板对比那一块用）：不动 current / history。 */
  function setCompare(sessionId, compare) {
    const id = String(sessionId ?? '');
    const previous = stateOf(id);
    const next = {
      ...previous,
      updatedAt: now(),
      compare: compare
        ? {
            a: String(compare.a ?? ''),
            b: String(compare.b ?? ''),
            at: Number(compare.at ?? now()),
            delta: compare.delta ?? {},
            bands: Array.isArray(compare.bands) ? compare.bands : [],
          }
        : null,
    };
    sessions.set(id, next);
    save(id, next);
    notify(id);
    return next;
  }

  /** 删掉某个文件的分析记录（文件本身由调用方删）：当前那条被删就退回剩下最新的。 */
  function remove(sessionId, path) {
    const id = String(sessionId ?? '');
    const previous = stateOf(id);
    const target = String(path ?? '').toLowerCase();
    const history = previous.history.filter((row) => row.path.toLowerCase() !== target);
    if (history.length === previous.history.length) {
      return { changed: false, state: previous };
    }
    const current = previous.current && previous.current.path.toLowerCase() === target
      ? history[history.length - 1] ?? null
      : previous.current;
    const next = {
      ...previous,
      id,
      version: ANALYSIS_VERSION,
      updatedAt: now(),
      current,
      history,
      preview: previous.preview && previous.preview.path && previous.preview.path.toLowerCase() === target ? null : previous.preview,
    };
    sessions.set(id, next);
    save(id, next);
    notify(id);
    return { changed: true, state: next };
  }

  return {
    stateOf,
    publish,
    remove,
    setPreview,
    setFiles,
    setCompare,
    /** 丢掉一个会话（会话被销毁时用），避免长跑进程里越攒越多。 */
    forget(sessionId) {
      const id = String(sessionId ?? '');
      sessions.delete(id);
      listeners.delete(id);
    },
    subscribe(sessionId, fn) {
      const id = String(sessionId ?? '');
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id).add(fn);
      return () => listeners.get(id)?.delete(fn);
    },
    get size() {
      return sessions.size;
    },
    dispose() {
      sessions.clear();
      listeners.clear();
    },
  };
}

/**
 * 会话投影的定义：状态放在 store 里，apply 只负责把它取出来。
 * 只有 updatedAt 变了才换引用，宿主靠 Object.is 判断是否需要重发。
 * @param {{ store: ReturnType<typeof createAudioUi>, stateSchema: object, viewSchema: object }} input
 */
export function createAnalysisDefinition({ store, stateSchema, viewSchema }) {
  return {
    key: ANALYSIS_KEY,
    stateSchema,
    stateVersion: ANALYSIS_VERSION,
    init(header) {
      return store.stateOf(header?.id ?? '');
    },
    apply(state, event) {
      const next = store.stateOf(state.id);
      if (next.updatedAt !== state.updatedAt) return next;
      void event;
      return state;
    },
    wire: {
      viewSchema,
      view(state) {
        return state;
      },
    },
  };
}

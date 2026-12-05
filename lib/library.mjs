import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { homedir } from 'node:os';

export function dshHome(env = process.env) {
  return env.DSH_HOME || join(homedir(), '.dsh');
}

export function libraryDir(config = {}) {
  return config.libraryDir || join(dshHome(), 'audio-library');
}

function filesDir(dir) {
  return join(dir, 'files');
}

function sha1File(path) {
  return createHash('sha1').update(readFileSync(path)).digest('hex').slice(0, 16);
}

export function entryPath(dir, id) {
  return join(filesDir(dir), `${id}.json`);
}

export function readEntry(dir, id) {
  const file = entryPath(dir, id);
  if (!existsSync(file)) throw new Error(`库里没有这条：${id}`);
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

/**
 * 把一个音频文件收进库：按内容哈希去名（同名文件不会重复入库），
 * 元数据写进同目录的 <id>.json 边车文件，原始文件原样拷贝、不改一个字节。
 */
export function importFile(source, meta = {}, { dir = libraryDir() } = {}) {
  if (!existsSync(source)) throw new Error(`文件不存在：${source}`);
  const stat = statSync(source);
  if (!stat.isFile()) throw new Error(`不是文件：${source}`);
  mkdirSync(filesDir(dir), { recursive: true });

  const id = sha1File(source);
  const ext = (extname(source) || '.bin').toLowerCase();
  const target = join(filesDir(dir), `${id}${ext}`);
  if (!existsSync(target)) copyFileSync(source, target);

  const existingFile = entryPath(dir, id);
  let previous = null;
  if (existsSync(existingFile)) {
    try {
      previous = JSON.parse(readFileSync(existingFile, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      previous = null;
    }
  }

  const fresh = {
    id,
    file: target,
    name: meta.name || source.split(/[\\/]/).pop(),
    title: meta.title || meta.name || source.split(/[\\/]/).pop(),
    tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
    source: meta.source || 'import',
    note: meta.note || '',
    session: meta.session || '',
    bytes: stat.size,
    duration: Number(meta.duration) || 0,
    sampleRate: Number(meta.sampleRate) || 0,
    channels: Number(meta.channels) || 0,
    lufs: Number.isFinite(Number(meta.lufs)) ? Number(meta.lufs) : null,
    peakDb: Number.isFinite(Number(meta.peakDb)) ? Number(meta.peakDb) : null,
    importedAt: meta.now || new Date().toISOString(),
  };

  // 同一个文件再收一次：不要用空元数据把已有的标题/标签覆盖掉。
  const entry = previous
    ? {
        ...previous,
        ...fresh,
        title: meta.title ? fresh.title : previous.title || fresh.title,
        tags: fresh.tags.length ? [...new Set([...(previous.tags ?? []), ...fresh.tags])] : previous.tags ?? [],
        note: fresh.note || previous.note || '',
        source: meta.source ? fresh.source : previous.source || fresh.source,
        importedAt: previous.importedAt || fresh.importedAt,
        duration: fresh.duration || previous.duration || 0,
        sampleRate: fresh.sampleRate || previous.sampleRate || 0,
        channels: fresh.channels || previous.channels || 0,
        lufs: fresh.lufs ?? previous.lufs ?? null,
        peakDb: fresh.peakDb ?? previous.peakDb ?? null,
      }
    : fresh;

  writeFileSync(existingFile, `${JSON.stringify(entry, null, 2)}\n`, 'utf8');
  // again：这条之前就在库里（调用方据此回「已经在素材库里」而不是「已收进」）。
  return { ...entry, again: Boolean(previous) };
}

export function listEntries({ dir = libraryDir(), query = '', tag = '', limit = 50 } = {}) {
  if (!existsSync(filesDir(dir))) return [];
  const needle = String(query || '').trim().toLowerCase();
  const wanted = String(tag || '').trim().toLowerCase();
  const entries = [];
  for (const name of readdirSync(filesDir(dir))) {
    if (!name.endsWith('.json')) continue;
    try {
      const entry = JSON.parse(readFileSync(join(filesDir(dir), name), 'utf8'));
      if (wanted && !(entry.tags ?? []).some((item) => String(item).toLowerCase() === wanted)) continue;
      if (needle) {
        const haystack = [entry.title, entry.name, entry.note, ...(entry.tags ?? [])].join(' ').toLowerCase();
        if (!haystack.includes(needle)) continue;
      }
      entries.push(entry);
    } catch {
      // 半截的边车文件跳过，不让一条坏记录毁掉整个列表
    }
  }
  entries.sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));
  return entries.slice(0, Math.max(1, Math.min(500, limit)));
}

export function addTags(dir, id, tags) {
  const entry = readEntry(dir, id);
  const merged = new Set([...(entry.tags ?? []), ...(tags ?? []).map(String)]);
  entry.tags = [...merged];
  writeFileSync(entryPath(dir, id), `${JSON.stringify(entry, null, 2)}\n`, 'utf8');
  return entry;
}

export function removeEntry(dir, id) {
  const entry = readEntry(dir, id);
  if (existsSync(entry.file)) unlinkSync(entry.file);
  unlinkSync(entryPath(dir, id));
  return entry;
}

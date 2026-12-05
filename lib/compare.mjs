import { runFfmpeg, probe, measure, parseVolumes } from './probe.mjs';

/** 分带只看五段：够回答「我这版是不是低频多/高频糊」，又不至于跑太多趟 ffmpeg。 */
export const BANDS = [
  { id: 'sub', label: '超低 30–60', filter: 'highpass=f=30,lowpass=f=60' },
  { id: 'low', label: '低频 60–250', filter: 'highpass=f=60,lowpass=f=250' },
  { id: 'mid', label: '中频 250–1k', filter: 'highpass=f=250,lowpass=f=1000' },
  { id: 'upper', label: '中高 1k–4k', filter: 'highpass=f=1000,lowpass=f=4000' },
  { id: 'high', label: '高频 4k–12k', filter: 'highpass=f=4000,lowpass=f=12000' },
];

/** ebur128 摘要里还有一行 `LRA: x LU`（响度范围）。取最后一次匹配。 */
export function parseLra(stderr) {
  const hit = [...String(stderr ?? '').matchAll(/LRA:\s*(-?[\d.]+)\s*LU\b/g)].pop();
  return hit ? Number(hit[1]) : null;
}

export function lraOf(path, { run = runFfmpeg } = {}) {
  const out = run(
    ['-hide_banner', '-nostats', '-i', path, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { timeoutMs: 180000 },
  );
  return parseLra(out.stderr);
}

/** 一条带内的平均电平（dB）。用高低通夹出一条带再 volumedetect。 */
export function bandLevel(path, band, { run = runFfmpeg } = {}) {
  const out = run(
    [
      '-hide_banner',
      '-nostats',
      '-i',
      path,
      '-vn',
      '-af',
      `${band.filter},volumedetect`,
      '-f',
      'null',
      '-',
    ],
    { timeoutMs: 120000 },
  );
  return parseVolumes(out.stderr).meanDb;
}

export function bandLevels(path, { bands = BANDS, run = runFfmpeg } = {}) {
  return bands.map((band) => ({ id: band.id, label: band.label, meanDb: bandLevel(path, band, { run }) }));
}

function delta(a, b) {
  if (a == null || b == null) return null;
  return Number((b - a).toFixed(2));
}

function basename(path) {
  const text = String(path ?? '');
  const slash = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
  return slash >= 0 ? text.slice(slash + 1) : text;
}

/**
 * 把 a（参考）和 b（自己这版）放在一起比。
 * 约定：所有 delta 都是 **b − a**，正数说明 b 更大。低频更正、响度更正，方向本身不代表好坏。
 */
export function compareFiles({ a, b, bands = BANDS, run = runFfmpeg } = {}) {
  if (!a || !b) throw new Error('要两个文件才能比：a 是参考，b 是自己这版。');
  const infoA = probe(a);
  const infoB = probe(b);
  const levelsA = measure(a, { withLoudness: true });
  const levelsB = measure(b, { withLoudness: true });
  const bandsA = bandLevels(a, { bands, run });
  const bandsB = bandLevels(b, { bands, run });
  const lraA = lraOf(a, { run });
  const lraB = lraOf(b, { run });
  return {
    a: { path: a, name: basename(a), duration: infoA.duration, levels: levelsA, lra: lraA },
    b: { path: b, name: basename(b), duration: infoB.duration, levels: levelsB, lra: lraB },
    delta: {
      lufs: delta(levelsA.lufs, levelsB.lufs),
      peakDb: delta(levelsA.peakDb, levelsB.peakDb),
      meanDb: delta(levelsA.meanDb, levelsB.meanDb),
      lra: delta(lraA, lraB),
      duration: delta(infoA.duration, infoB.duration),
    },
    bands: bands.map((band, index) => {
      const bandA = bandsA[index]?.meanDb ?? null;
      const bandB = bandsB[index]?.meanDb ?? null;
      return { id: band.id, label: band.label, aDb: bandA, bDb: bandB, deltaDb: delta(bandA, bandB) };
    }),
  };
}

/** 给面板/命令行看的几行字。 */
export function describeCompare(result) {
  const lines = [];
  const { a, b, delta: d, bands } = result;
  lines.push(`参考：${a.name}`);
  lines.push(`我这版：${b.name}`);
  const row = (label, x, y, diff, unit) => {
    const sign = diff == null ? '' : diff > 0 ? `+${diff}` : String(diff);
    const text = diff == null ? '' : `（差 ${sign}${unit}）`;
    lines.push(`  ${label}：${x ?? '—'} / ${y ?? '—'} ${text}`);
  };
  row('整体响度', a.levels.lufs, b.levels.lufs, d.lufs, ' LUFS');
  row('峰值', a.levels.peakDb, b.levels.peakDb, d.peakDb, ' dB');
  row('均值', a.levels.meanDb, b.levels.meanDb, d.meanDb, ' dB');
  row('响度范围', a.lra, b.lra, d.lra, ' LU');
  for (const band of bands) {
    if (band.deltaDb == null) continue;
    const sign = band.deltaDb > 0 ? `+${band.deltaDb}` : String(band.deltaDb);
    lines.push(`  ${band.label}：${band.aDb} / ${band.bDb} dB（差 ${sign} dB）`);
  }
  return lines.join('\n');
}

export function parseCompareLine(text) {
  const raw = String(text ?? '')
    .trim()
    .replace(/^(?:compare|ab|对比|比较|reference|参考)(?=\s|$)\s*/i, '')
    .trim();
  if (!raw) return null;
  // `on <参考>` 最常用：on 后面是参考，前面（如果有）是我的。
  const on = /\bon\s+(.+)$/i.exec(raw);
  if (on) {
    const a = on[1].trim();
    const mine = raw.slice(0, on.index).trim();
    return { a: a || null, b: mine || null };
  }
  const pair = raw.match(/^(.+?)["']([^"']+)["']$/);
  const unquote = (value) => value.trim().replace(/^["']|["']$/g, '');
  if (pair) return { a: unquote(pair[1]), b: unquote(pair[2]) };
  return { a: unquote(raw), b: null };
}

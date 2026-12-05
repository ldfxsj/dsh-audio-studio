import { synthNote } from './synth.mjs';

/**
 * 把一串音符事件渲染成一条单声道波形。
 * event: { instrument, note, start（秒）, dur（秒）, vel }
 */
export function renderEvents(events, { sampleRate = 44100 } = {}) {
  const list = (events ?? []).map((event, index) => {
    const start = Math.max(0, Number(event.start) || 0);
    const dur = Math.max(0.05, Number(event.dur) || 0.6);
    return { index, start, dur, event };
  });
  if (!list.length) throw new Error('没有音符事件：至少要有一个 { instrument, note, start, dur }。');

  const end = list.reduce((max, item) => Math.max(max, item.start + item.dur), 0);
  const frames = Math.max(1, Math.round((end + 0.05) * sampleRate));
  const out = new Float32Array(frames);

  for (const item of list) {
    const { event } = item;
    const samples = synthNote({
      instrument: event.instrument ?? 'sine',
      note: event.note ?? 69,
      seconds: item.dur,
      sampleRate,
      velocity: Number.isFinite(Number(event.vel)) ? Number(event.vel) : 0.8,
    });
    const offset = Math.round(item.start * sampleRate);
    for (let i = 0; i < samples.length && offset + i < frames; i += 1) {
      out[offset + i] += samples[i];
    }
  }
  return out;
}

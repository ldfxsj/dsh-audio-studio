/**
 * 内置音色：不依赖任何采样文件，直接合成单音。
 *
 * 诚实说明：笛子与唢呐是「加法合成 + 呼吸噪声 / 泛音堆叠」的近似，
 * 听感像电子乐器而不像真乐器。要真音色请把 wav 采样导入 `instruments/`，
 * 用 `audio_compose { sample: ... }` 走采样路径。
 */

const TAU = Math.PI * 2;

export function midiToHz(note) {
  return 440 * 2 ** ((note - 69) / 12);
}

/** 音名 → MIDI 号：C4 = 60，可用 # / b，如 "D#5"、"Bb3"。 */
export function noteToMidi(text) {
  if (typeof text === 'number' && Number.isFinite(text)) return Math.round(text);
  const match = /^([A-Ga-g])([#b]?)(-?\d{1,2})$/.exec(String(text ?? '').trim());
  if (!match) throw new Error(`不认识的音名：${text}（用 C4、D#5、Bb3 或 MIDI 号）`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1].toUpperCase()];
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  return base + accidental + (Number(match[3]) + 1) * 12;
}

function adsr(sr, seconds, { attack = 0.01, decay = 0.05, sustain = 0.8, release = 0.08 } = {}) {
  const total = Math.max(1, Math.round(seconds * sr));
  const gain = new Float32Array(total);
  const a = Math.max(1, Math.round(attack * sr));
  const d = Math.max(1, Math.round(decay * sr));
  const r = Math.max(1, Math.round(release * sr));
  for (let i = 0; i < total; i += 1) {
    if (i < a) {
      gain[i] = i / a;
    } else if (i < a + d) {
      gain[i] = 1 - (1 - sustain) * ((i - a) / d);
    } else if (i > total - r) {
      gain[i] = sustain * Math.max(0, (total - i) / r);
    } else {
      gain[i] = sustain;
    }
  }
  return gain;
}

/** 一阶低通，用来把白噪声磨成「气息」。 */
function lowpassNoise(rng, sr, cutoffHz) {
  const alpha = Math.min(1, (TAU * cutoffHz) / sr);
  let state = 0;
  return () => {
    const white = rng() * 2 - 1;
    state += alpha * (white - state);
    return state;
  };
}

function makeRng(seed = 1) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

function diziVoiced(freq, seconds, sr, velocity) {
  const out = new Float32Array(Math.round(seconds * sr));
  const breath = lowpassNoise(makeRng(7), sr, 2400);
  const partials = [1, 0.34, 0.17, 0.08, 0.04];
  const env = adsr(sr, seconds, { attack: 0.03, decay: 0.08, sustain: 0.72, release: 0.12 });
  const vibRate = 5.4;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const vibDepth = t < 0.25 ? 0.0016 * (t / 0.25) : 0.0016;
    const drift = 1 + vibDepth * Math.sin(TAU * vibRate * t) + 0.0004 * Math.sin(TAU * 0.7 * t);
    let value = 0;
    for (let p = 0; p < partials.length; p += 1) {
      value += partials[p] * Math.sin(TAU * freq * (p + 1) * drift * t);
    }
    const air = breath() * (0.06 + 0.04 * Math.min(1, t / 0.2));
    out[i] = (value * 0.34 + air) * env[i] * velocity;
  }
  return out;
}

function suonaVoiced(freq, seconds, sr, velocity) {
  const out = new Float32Array(Math.round(seconds * sr));
  const env = adsr(sr, seconds, { attack: 0.012, decay: 0.06, sustain: 0.85, release: 0.09 });
  const harmonics = 11;
  const detune = 1.0031;
  const vibRate = 6.2;
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const vib = 1 + 0.0042 * Math.sin(TAU * vibRate * t);
    let value = 0;
    for (let h = 1; h <= harmonics; h += 1) {
      const amp = 1 / h ** 0.72;
      value += amp * Math.sin(TAU * freq * h * vib * t);
      value += 0.45 * amp * Math.sin(TAU * freq * detune * h * vib * t);
    }
    // 两个共振峰（约 1.1 kHz 与 2.6 kHz）给它「尖」的鼻音
    const formant = Math.sin(TAU * 1100 * t) * 0.05 + Math.sin(TAU * 2600 * t) * 0.03;
    out[i] = (value * 0.09 + formant * Math.sin(TAU * freq * vib * t)) * env[i] * velocity;
  }
  return out;
}

function guzhengVoiced(freq, seconds, sr, velocity) {
  const out = new Float32Array(Math.round(seconds * sr));
  const rng = makeRng(0x9e37);
  const size = Math.max(2, Math.round(sr / freq));
  const delay = new Float32Array(size);
  for (let i = 0; i < size; i += 1) delay[i] = rng() * 2 - 1;
  let index = 0;
  let last = 0;
  const decay = 0.996;
  for (let i = 0; i < out.length; i += 1) {
    const next = (index + 1) % size;
    const average = 0.5 * (delay[index] + delay[next]) * decay;
    delay[index] = average;
    last = average;
    index = next;
    out[i] = last * velocity;
  }
  return out;
}

function sineVoiced(freq, seconds, sr, velocity) {
  const out = new Float32Array(Math.round(seconds * sr));
  const env = adsr(sr, seconds, { attack: 0.01, decay: 0.1, sustain: 0.6, release: 0.15 });
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Math.sin((TAU * freq * i) / sr) * env[i] * velocity * 0.6;
  }
  return out;
}

function bassVoiced(freq, seconds, sr, velocity) {
  const out = new Float32Array(Math.round(seconds * sr));
  const env = adsr(sr, seconds, { attack: 0.006, decay: 0.2, sustain: 0.5, release: 0.12 });
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    out[i] = (Math.sin(TAU * freq * t) + 0.25 * Math.sin(TAU * freq * 2 * t)) * env[i] * velocity * 0.7;
  }
  return out;
}

function padVoiced(freq, seconds, sr, velocity) {
  const out = new Float32Array(Math.round(seconds * sr));
  const env = adsr(sr, seconds, { attack: 0.35, decay: 0.3, sustain: 0.75, release: 0.6 });
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sr;
    const value =
      Math.sin(TAU * freq * t) +
      Math.sin(TAU * freq * 1.0021 * t + 0.6) +
      Math.sin(TAU * freq * 0.5011 * t + 1.1);
    out[i] = value * 0.2 * env[i] * velocity;
  }
  return out;
}

export const SYNTH_VOICES = Object.freeze({
  dizi: { label: '笛子（合成近似）', render: diziVoiced },
  suona: { label: '唢呐（合成近似）', render: suonaVoiced },
  guzheng: { label: '古筝（Karplus-Strong）', render: guzhengVoiced },
  sine: { label: '正弦音', render: sineVoiced },
  bass: { label: '低音', render: bassVoiced },
  pad: { label: '铺底', render: padVoiced },
});

export const DEFAULT_VOICES = Object.freeze(Object.keys(SYNTH_VOICES));

/** 合成一个音，返回 Float32Array（单声道，采样率 sr）。 */
export function synthNote({ instrument = 'sine', note = 69, seconds = 1, sampleRate = 44100, velocity = 0.8 }) {
  const voice = SYNTH_VOICES[instrument];
  if (!voice) {
    throw new Error(`没有这个内置音色：${instrument}（可用：${DEFAULT_VOICES.join('、')}）`);
  }
  const freq = midiToHz(noteToMidi(note));
  const length = Math.max(0.05, Math.min(30, Number(seconds) || 1));
  return voice.render(freq, length, sampleRate, Math.max(0, Math.min(1, velocity)));
}

import { existsSync } from 'node:fs';
import { runFfmpeg } from './probe.mjs';

/**
 * 把 ops 编成一条 ffmpeg -af 滤镜链。纯函数，方便单测。
 * 顺序就是听觉上的顺序：先修音（trim/denoise），再调音色（eq/高通），
 * 再调时间（tempo/pitch），最后做动态与响度（fade/gain/loudnorm/limiter）。
 */
export function buildChain(ops, { sampleRate = 44100 } = {}) {
  const filters = [];
  for (const op of ops ?? []) {
    const type = String(op?.type ?? '');
    switch (type) {
      case 'trim': {
        const start = Math.max(0, Number(op.start) || 0);
        const end = Number(op.end);
        if (!Number.isFinite(end) || end <= start) {
          throw new Error('trim 需要 end > start（秒）');
        }
        filters.push(`atrim=start=${start}:end=${end}`, 'asetpts=PTS-STARTPTS');
        break;
      }
      case 'denoise': {
        const floor = Number.isFinite(Number(op.noiseFloorDb)) ? Number(op.noiseFloorDb) : -30;
        filters.push(`afftdn=nr=${Number.isFinite(Number(op.reduce)) ? Number(op.reduce) : 12}:nf=${floor}`);
        break;
      }
      case 'highpass':
        filters.push(`highpass=f=${Number(op.freq) || 80}`);
        break;
      case 'lowpass':
        filters.push(`lowpass=f=${Number(op.freq) || 16000}`);
        break;
      case 'eq': {
        for (const band of op.bands ?? []) {
          const freq = Number(band.freq) || 1000;
          const width = Number(band.width) || 1;
          const gain = Number(band.gain) || 0;
          filters.push(`equalizer=f=${freq}:t=q:w=${width}:g=${gain}`);
        }
        break;
      }
      case 'bass':
        filters.push(`bass=g=${Number(op.gainDb) || 0}`);
        break;
      case 'treble':
        filters.push(`treble=g=${Number(op.gainDb) || 0}`);
        break;
      case 'vibrato':
        filters.push(`vibrato=f=${Number(op.freq) || 5}:d=${Number(op.depth) || 0.5}`);
        break;
      case 'reverse':
        filters.push('areverse');
        break;
      case 'silenceTrim': {
        const threshold = Number(op.thresholdDb) || -45;
        filters.push(
          `silenceremove=start_periods=1:start_threshold=${threshold}dB:stop_periods=-1:stop_threshold=${threshold}dB`,
        );
        break;
      }
      case 'echo': {
        const delayMs = Number(op.delayMs) || 150;
        const decay = Number.isFinite(Number(op.decay)) ? Number(op.decay) : 0.35;
        const level = Number.isFinite(Number(op.inGain)) ? Number(op.inGain) : 1;
        // 这台 ffmpeg（4.1）把 out_gain 乘在干声上，写 0.3 会让整体掉 12 dB。
        // 改成固定 1:1、电平单独用 volume 控制，跨版本行为一致。
        filters.push(`aecho=1:1:${delayMs}:${decay}`);
        if (level !== 1) filters.push(`volume=${Number(level.toFixed(4))}`);
        break;
      }
      case 'tempo': {
        let rate = Number(op.rate) || 1;
        if (rate <= 0) throw new Error('tempo 的 rate 必须 > 0');
        while (rate > 2) {
          filters.push('atempo=2');
          rate /= 2;
        }
        while (rate < 0.5) {
          filters.push('atempo=0.5');
          rate /= 0.5;
        }
        filters.push(`atempo=${rate.toFixed(6)}`);
        break;
      }
      case 'pitch': {
        const semitones = Number(op.semitones);
        if (!Number.isFinite(semitones)) throw new Error('pitch 需要 semitones（半音，可为负）');
        const factor = 2 ** (semitones / 12);
        const sr = Number(op.sampleRate) || sampleRate;
        filters.push(
          `asetrate=${Math.round(sr * factor)}`,
          `aresample=${sr}`,
          `atempo=${(1 / factor).toFixed(6)}`,
        );
        break;
      }
      case 'fade': {
        const fadeIn = Math.max(0, Number(op.in) || 0);
        const fadeOut = Math.max(0, Number(op.out) || 0);
        if (fadeIn > 0) filters.push(`afade=t=in:st=0:d=${fadeIn}`);
        if (fadeOut > 0) {
          const total = Number(op.duration);
          if (!Number.isFinite(total) || total <= 0) {
            throw new Error('fade 的 out 需要同时给 duration（总时长，秒）');
          }
          filters.push(`afade=t=out:st=${Math.max(0, total - fadeOut)}:d=${fadeOut}`);
        }
        break;
      }
      case 'gain': {
        const db = Number(op.db) || 0;
        filters.push(`volume=${db}dB`);
        break;
      }
      case 'normalize': {
        const target = Number.isFinite(Number(op.targetLufs)) ? Number(op.targetLufs) : -14;
        const peak = Number.isFinite(Number(op.truePeakDb)) ? Number(op.truePeakDb) : -1.5;
        filters.push(`loudnorm=I=${target}:TP=${peak}:LRA=11`);
        break;
      }
      case 'limiter': {
        const limit = Number(op.limit) || 0.95;
        filters.push(`alimiter=limit=${limit}`);
        break;
      }
      default:
        throw new Error(`不认识的 op：${type}（可用 trim/denoise/highpass/lowpass/eq/bass/treble/vibrato/reverse/silenceTrim/tempo/pitch/fade/gain/normalize/limiter）`);
    }
  }
  return filters;
}

/** 按 ops 处理一个文件。输出格式由扩展名决定。
 *  -vn：输入可能是视频容器（mp4/mkv…），这里只要音轨，别把视频也转一遍。 */
export function applyOps(input, output, ops, { sampleRate = 44100 } = {}) {
  if (!existsSync(input)) throw new Error(`输入不存在：${input}`);
  const filters = buildChain(ops, { sampleRate });
  const args = ['-hide_banner', '-y', '-i', input, '-vn'];
  if (filters.length) args.push('-af', filters.join(','));
  args.push('-ar', String(sampleRate), output);
  const result = runFfmpeg(args);
  if (result.status !== 0) {
    throw new Error(`ffmpeg 处理失败（exit ${result.status}）：${result.stderr.trim().split('\n').slice(-3).join(' / ')}`);
  }
  return output;
}

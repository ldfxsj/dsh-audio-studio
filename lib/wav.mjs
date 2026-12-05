/**
 * 最小的 16-bit PCM WAV 写入器。只做写出：读入交给 ffmpeg（它什么都能读）。
 * samples 是 [-1, 1] 的 Float32Array，单声道；多声道用 channels 个数组交错。
 */
export function encodeWav(channels, sampleRate) {
  const list = Array.isArray(channels) ? channels : [channels];
  const channelCount = list.length;
  const frames = list[0].length;
  const dataBytes = frames * channelCount * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channelCount, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channelCount * 2, 28);
  buffer.writeUInt16LE(channelCount * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const value = Math.max(-1, Math.min(1, list[channel][frame] ?? 0));
      buffer.writeInt16LE(Math.round(value * 32767), offset);
      offset += 2;
    }
  }
  return buffer;
}

/** 分贝 → 线性增益。 */
export function dbToGain(db) {
  return 10 ** (db / 20);
}

/** 简单的软限幅，避免混音后削波成方波。 */
export function softClip(x, ceiling = 0.98) {
  const limit = Math.max(0.1, Math.min(1, ceiling));
  return Math.tanh(x / limit) * limit;
}

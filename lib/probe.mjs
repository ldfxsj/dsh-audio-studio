import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { ffmpegPath } from './bins.mjs';

/** 跑一次 ffmpeg，返回 {status, stdout, stderr}。不抛异常，错误交给调用方判断。 */
export function runFfmpeg(args, { timeoutMs = 180000 } = {}) {
  const result = spawnSync(ffmpegPath(), args, {
    encoding: 'buffer',
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: (result.stderr ?? Buffer.alloc(0)).toString('utf8'),
    error: result.error,
  };
}

/** 从 `ffmpeg -i` 的 stderr 里读出时长 / 采样率 / 声道 / 编码 / 码率。
 *  视频容器（mp4/mkv/mov…）也一样：这里只认 Audio 那一行，同时标出 hasVideo。 */
export function parseInfo(stderr) {
  const info = { duration: 0, sampleRate: 0, channels: 0, codec: '', bitrate: 0, format: '', hasVideo: false };
  info.hasVideo = /Stream #\d+:\d+.*?:\s*Video:/.test(stderr);
  const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  if (duration) {
    info.duration = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  }
  const audio = /Stream #\d+:\d+.*?Audio:\s*([a-zA-Z0-9_]+)[^\n]*?,?\s*(\d{4,6})\s*Hz[^\n]*?(mono|stereo|(\d+) channels)/.exec(stderr);
  if (audio) {
    info.codec = audio[1];
    info.sampleRate = Number(audio[2]);
    info.channels = audio[3] === 'mono' ? 1 : audio[3] === 'stereo' ? 2 : Number(audio[4] ?? 2);
  }
  const bitrate = /bitrate:\s*(\d+)\s*kb\/s/.exec(stderr);
  if (bitrate) info.bitrate = Number(bitrate[1]);
  const format = /Input #0,\s*([^,]+),/.exec(stderr);
  if (format) info.format = format[1].trim();
  return info;
}

/** 从 volumedetect 的输出里读峰值与均值。 */
export function parseVolumes(stderr) {
  const peak = /max_volume:\s*(-?[\d.]+)\s*dB/i.exec(stderr);
  const mean = /mean_volume:\s*(-?[\d.]+)\s*dB/i.exec(stderr);
  return {
    peakDb: peak ? Number(peak[1]) : null,
    meanDb: mean ? Number(mean[1]) : null,
  };
}

/** 从 ebur128 的输出里读整体响度（LUFS）与真峰值。
 *  ebur128 会按窗口刷出很多行 `I: …`，末尾才是整段汇总；所以取**最后**一次匹配，
 *  取第一个会拿到开头静音窗口（曾经报出 -70 LUFS 的假值）。 */
export function parseLoudness(stderr) {
  const integrated = [...stderr.matchAll(/I:\s*(-?[\d.]+)\s*LUFS/g)].pop();
  const peak = [...stderr.matchAll(/Peak:\s*(-?[\d.]+)\s*dBFS/g)].pop();
  return {
    lufs: integrated ? Number(integrated[1]) : null,
    truePeakDb: peak ? Number(peak[1]) : null,
  };
}

export function probe(path) {
  if (!existsSync(path)) throw new Error(`文件不存在：${path}`);
  const result = runFfmpeg(['-hide_banner', '-i', path], { timeoutMs: 30000 });
  const info = parseInfo(result.stderr);
  if (!info.duration && /Invalid data found|No such file/.test(result.stderr)) {
    throw new Error(`读不出来（不是音频文件，或损坏了）：${path}`);
  }
  return info;
}

export function measure(path, { withLoudness = true } = {}) {
  const volume = runFfmpeg(
    ['-hide_banner', '-nostats', '-i', path, '-vn', '-af', 'volumedetect', '-f', 'null', '-'],
    { timeoutMs: 120000 },
  );
  const volumes = parseVolumes(volume.stderr);
  let loudness = { lufs: null, truePeakDb: null };
  if (withLoudness) {
    const loud = runFfmpeg(
      ['-hide_banner', '-nostats', '-i', path, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
      { timeoutMs: 180000 },
    );
    loudness = parseLoudness(loud.stderr);
  }
  return { ...volumes, ...loudness };
}

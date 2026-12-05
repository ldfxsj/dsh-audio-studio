# 音频工作台

一个在本机跑的音频处理插件：读、改、存、合成、混。所有计算都交给 ffmpeg，插件只负责把参数翻译成滤镜链，并把结果量成数字。

## 工具

### audio_probe

读取容器与流信息（`ffmpeg -i` 的 stderr），再跑 `volumedetect` 测峰值/均值、`ebur128` 测整体响度与真峰值。`image: true` 时额外生成一张频谱图（`showspectrumpic`），这样模型能“看”到声音的形状——低频在哪、有没有硬切、音符是不是整齐。

### audio_edit

| op | 参数 | 说明 |
| --- | --- | --- |
| `trim` | `start`, `end` | 秒，`end` 省略就到结尾 |
| `denoise` | `strength` | `afftdn`，默认 `nr=12` |
| `highpass` / `lowpass` | `freq` | 去掉低频嗡声 / 高频毛刺 |
| `eq` | `bands: [{freq, width, gain}]` | 三段以内最稳 |
| `bass` / `treble` | `gain` | 快捷均衡 |
| `echo` | `delayMs`, `decay`, `inGain` | 空间感；**不再乘在干声上** |
| `vibrato` | `freq`, `depth` | 揉弦感 |
| `reverse` | — | 倒放 |
| `silenceTrim` | `threshold` | 掐头尾静音 |
| `tempo` | `factor` | 变速不变调 |
| `pitch` | `semitones` | 变调不变速 |
| `fade` | `in`, `out`, `duration` | 淡入淡出 |
| `gain` | `db` | 整体电平 |
| `normalize` | `targetLufs` | 两遍 loudnorm |
| `limiter` | `limit` | 末尾 `alimiter` |

### audio_library

收进来时算内容哈希做文件名，元数据写边车 `.json`。同一个文件再收一次不会把已有标题/标签覆盖成空——标签取并集，`importedAt` 保留最早的。

### audio_compose

`events: [{instrument, note, start, dur, vel}]`。音色表在 `lib/synth.mjs`：`dizi`（正弦 + 谐波 + 气声包络）、`suona`（锯齿 + 共振峰）、`guzheng`（Karplus-Strong 拨弦）、`sine`、`bass`、`pad`。

### audio_mix

`tracks: [{path, at, gainDb, fadeIn, fadeOut}]`，可选 `events` 当一条实时合成轨。内部把每条转成 44.1 kHz 立体声、按 `at` 延迟、加增益，再 `amix`。**这台 ffmpeg 的 amix 默认按输入数均分**，所以混完补一条 `volume=20·log10(N)dB` 还原，实测两路还原 +6.02 dB。

## 配置

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 关掉就不注册工具 |
| `libraryDir` | `~/.dsh/audio-library` | 素材库 |
| `outputDir` | `~/.dsh/audio-studio/out` | 不给 `output` 时的落点 |
| `sampleRate` | `44100` | 合成与混音的采样率 |

## 已知边界

1. **听不见**：判定只看电平与频谱，不说“好听”。
2. **合成音色是近似**，不是采样；真实乐器请把采样收进库再混。
3. **音频以文件附件返回**，不像图片那样直接贴在对话里。
4. **滤镜依赖 ffmpeg 版本**：4.1 没有 `adelay all=1`、`amix normalize`、`rubberband`、`speechnorm`，代码里已按可用滤镜实现等价路径。
5. `echo` 在旧版 ffmpeg 上把 `out_gain` 乘在干声上，会整体掉 12 dB；这里固定 `aecho=1:1:…`，电平单独用 `volume` 控制。


## 右边栏「音频分析」（0.2.0）

右边栏里有一页音频分析，显示最近一次分析：文件信息、峰值 / 均值 / 整体响度 / 真峰值、与上一次的差值、处理链，以及最近 12 次历史。

数据来源：`audio_probe`、`audio_edit`、`audio_compose`、`audio_mix`、`audio_library import` 成功执行后，Host 侧把结果写进内存台账，再通过会话投影 `audio-analysis`（`stateVersion 1`）送到浏览器。浏览器这一侧没有 ffmpeg 逻辑，也不缓存频谱图——面板只显示「有频谱图」。

- 打开方式：刷新页面 → 右边栏 → 指南页「音频分析」，或标签栏的添加按钮。
- 排查：`audio_probe { panel: true }` 返回 `{ projection, sessionId, updatedAt, current, history }`；`projection` 不是 `ready` 时 `error` 会给出原因。
- 已知边界：面板只给「能被数字描述的部分」（电平、响度、时长、处理链）；听感需要人判断。历史按「文件 + 处理链」去重，留最近 30 条，并落盘到 `~/.dsh/audio-studio/panel/`（见下面「面板数据落盘」）。


## 面板上的直接调节（0.3.0）

右边栏面板有「音高 / 音量 / 速度」三组按钮，范围：音高 ±12 半音（按钮给到 ±2）、音量 ±24 dB（按钮到 ±6）、速度 +100%/−50%（按钮到 ±5%）。

- 输出：同目录新文件 `<原名>_p+2_g-3.wav`，原文件不覆盖。
- 同一个操作只实现一次：按钮 → 宿主命令 `/audio …` → `applyAdjust()`，agent 侧用 `audio_edit` 的 `pitch`/`gain`/`tempo` 也是同一条 ffmpeg 链。
- 边界：按钮依赖 Client 到宿主的命令通道；拿不到时面板显示可手动执行的 `/audio …` 行，不会假装成功。
- 试听与删除（v0.4.0）：播放器读的是内嵌 64 kbps mp3 data URL（≤60 秒、≤600 KB），只用于试听；「删除」两段式确认，只删有处理记录或文件名带 `_p+数字` 后缀的文件，原文件拒删。

### 选文件 / 选目录（0.5.2）

- `/audio scan on <目录>` 会让宿主扫这个目录（`lib/scan.mjs` 的 `scanMedia()`，递归一层、最多 100 条、按名排序），结果写进投影的 `folder` 与 `files`，面板据此列文件名；点名字就是 `/audio probe on <路径>`。
- 为什么不在客户端列文件：`uiWorkspace.listDirectory()` 返回的 `DirectoryListing.entries` **只有子目录**（宿主类型声明里写着「Direct child directories」），没有文件。所以「选目录」只负责拿路径。
- 目录里没有音频时，面板显示「这个目录里没找到音频」并回显那个路径——不会静默留空。

### 裁剪（0.6.0）

- `/audio split at 6.5` 切成两段；`/audio cut 3 8` 取一段；`/audio cutout 3 8` 剪掉一段（前后各存一条，不拼接）。工具：`audio_split`。
- `-ss` 必须放在 `-i` 之后才能精确到采样点；放在前面会跳到关键帧附近，mp3 切偏几十毫秒。
- 产物写在原文件旁边、原扩展名；同名已存在时自动加一位时间戳（`_前段-5175.mp3`），不覆盖。
- 每段都会重新探测 + 量电平，并写进右边栏面板；面板当前停在前段。

## 视频容器

`.mp4`、`.mkv`、`.mov`、`.m4v`、`.webm`、`.avi`、`.wmv`、`.flv`、`.ts` 与音频文件同等对待：解析的是第一条音轨，测量与滤镜都加 `-vn`，处理产物的扩展名默认 `.wav`。画面不参与任何计算。

## 面板数据落盘（0.7.0）

- 位置 `~/.dsh/audio-studio/panel/<会话 id>.json`（会话 id 里不是 `A-Za-z0-9._-` 的字符换成 `-`）。
- 存：`current`、最近 30 条历史、`folder`/`files`（选目录扫描结果）、`preview` 的路径与大小；**不存**试听 data URL（体积大、可重生成），恢复后播放器显示「加载试听」。
- 写：先写 `.tmp` 再 `rename`；读：坏文件/版本不符/缺字段一律当「没有」，回空面板。
- 面板文件超过 80 个时按修改时间删最旧。
- 排查：`audio_probe { panel: true }` 的 `updatedAt` 非 0 且 `current` 有值，说明是从磁盘恢复的（插件刚重载、内存为空时尤其能区分）。

## 导出（0.8.0）

- 工具：`audio_export { path, dir, preset?, format? }`；命令：`/audio export on <目录> preset <预设>`；面板：导出那一行的预设按钮 + 「选目录并导出」。
- 预设走 loudnorm 单遍：streaming −14/−1、podcast −16/−1.5、broadcast −23/−2、none 不动。
- 格式按扩展名：wav 24-bit / flac / mp3 320k / m4a 256k / ogg opus 160k。
- 导出后会把结果重新探测一遍（响度、峰值），并作为新的一条记录进面板（处理链显示 `export`）。
- 目标同名时加 4 位时间戳；ffmpeg 退出码非 0 会删掉半成品并把最后三行 stderr 带回来。


### 对比、小动作、侧链（0.9.0 / 0.10.0）

- 工具：`audio_compare { a, b? }`、`audio_duck { path, key, thresholdDb?, ratio?, attackMs?, releaseMs? }`。
- 命令：`/audio compare on <参考>`、`/audio reveal on <路径>`、`/audio keep on <路径>`、`/audio duck on <key路径>`。
- 面板：`CompareRow`（参考路径 + 四行整体差值 + 五段频带差值）、`DuckRow`（key 路径 + 压低）、每条下面「复制路径 / 打开所在目录 / 收进素材库」。
- 差值口径统一是 **B − A**；频带边界 30/60/250/1k/4k/12k。
- 已知不支持：多段压缩（`mcompand` 在这版 ffmpeg 上报 `Invalid argument`）；`reveal` 只有 Windows。

### 面板数据与磁盘同步（0.10.1）

- `restore` 钩子在恢复时会过滤掉 `path` 已不存在的 `current` / `history` / `preview`；`current` 失效则退回 `history` 最后一条有效记录。
- `currentExisting(sessionId)`：给「用当前这条」的动作提供兜底（compare 等），优先返回最新存在的那条。


### 滑块（0.11.0）

- 组件换成 `SliderRow`（`input[type=range]` + `accent-color: var(--dsw-alias-brand-primary)`）+ 受控的 `Adjust`。
- 三条滑块的值在点「应用」时合成一条命令：`pitch ±N` / `gain ±N`（支持 0.5）/ `tempo ±N`，直接交给已有的 `/audio` 解析，不新增后端接口。
- 双击滑块 = 该条归零；「归零」= 三条一起清空。


### 目录选择器的边界（0.11.1）

- `uiWorkspace.pickDirectory()` 是目录选择器；`DirectoryListing.entries` 只有子目录（见 `dsh-host-directory-picker/src/types.ts:31`）。没有文件选择器可用。
- 因此「选文件夹」只取路径，文件清单由宿主 `/audio scan on <目录>` 扫描后经投影返回。
- 想指定单个文件：直接粘路径 → `/audio probe on <路径>`。

### 拖放与剪贴板（0.12.0）

- 把文件拖到「分析一个文件」区域：拖动时高亮虚线框，松手后若 `dataTransfer.files[i].path` 存在，直接等效于 `/audio probe on <路径>`。
- 拖文件夹：`webkitGetAsEntry().isDirectory` 只能判断「这是目录」，页面拿不到绝对路径，因此只给提示，不发命令。
- 不交 `file.path` 的 Electron：提示里会带上检测到的 `navigator.userAgent` 里的 Electron 版本。
- 「剪贴板」按钮读 `navigator.clipboard.readText()`，去掉两端引号后填进输入框；读不到时提示失败原因。

### 拖放会被聊天框抢走（0.12.1）

- 宿主在窗口级接管了拖放，拖到任何地方都变成聊天附件，面板上的 `onDrop` 轮不到。
- 现在改为在 `window` 的捕获阶段监听 `drop`，仅当「指针在面板内（`closest('[data-audio-drop="1"]')`）」且「`file.path` 存在」时 `preventDefault()` + `stopPropagation()` 并接管；否则放行给默认行为。
- 残余风险：若宿主同样在 `window` 捕获阶段且先注册，则一次拖放会被两边处理（附件 + 分析），只能以真机结果为准。
- 拖文件夹时 `dataTransfer.files` 为空，`webkitGetAsEntry()` 的目录条目没有磁盘路径，`webUtils.getPathForFile()` 也拿不到 `File` → 拖文件夹在当前宿主里无法直接分析（真机实测已确认）。
- 替代：面板「最近：」一排（扫过的目录，去重最多 5 个，随面板状态落盘）、「剪贴板」按钮、以及原来的「选文件夹」。




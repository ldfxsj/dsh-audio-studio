# dsh-audio-studio · 工程记忆

> 这份文件写给「下一次会话的我」。它记的是**结论、契约和坑**，不是过程。
> 每次做完一轮较大的改动，更新对应小节；打不开的疑问写进「待办」，别留在聊天里。

## 1. 它是什么

DSH 插件（bundle），把「音频」变成我能操作、能核验、能给人看的东西。四条能力：

| 能力 | 实现 | 入口 |
| --- | --- | --- |
| 看 | 调 ffmpeg 解析文件信息 + volumedetect + ebur128，可选出频谱图 | `audio_probe` |
| 改 | 按封闭词表拼 ffmpeg 滤镜链（trim/denoise/highpass/lowpass/eq/bass/treble/echo/vibrato/reverse/silenceTrim/tempo/pitch/fade/gain/normalize/limiter） | `audio_edit` |

**输入不限于音频**：`AUDIO_EXT` 之外还收视频容器（`.mp4 .mkv .mov .m4v .webm .avi .wmv .flv .ts`），一律只取音轨——`probe` 里标 `info.hasVideo`，测量/滤镜/混音都带 `-vn`，产物默认落 `.wav`。`ensureAudio()` 是唯一入口，扩展名白名单在它里面。
| 造 | 内置音色（dizi/suona/guzheng/sine/bass/pad）直接在 Node 里合成 WAV，再走滤镜 | `audio_compose` |
| 存与混 | 内容哈希去重 + 边车 JSON 打标签检索；多轨对齐混音 + 响度归一 | `audio_library` / `audio_mix` |

外加一条**面板**：会话右边栏的「音频分析」，显示最近一次的电平/响度/频谱/处理链，带内嵌试听、两段式删除、三组直接调节按钮、`最近` 列表，以及「选文件 → 直接分析」。

设计上有一条硬约束：**不开 HTTP 路由**。面板数据一律走宿主的 session projection（`key: 'audio-analysis'`，`stateVersion: 1`），不走端口——市面不少插件为了让网页读到数据，开了没有鉴权的本地接口（社区目录里 548 个插件带这条自动披露），不学。

## 2. 目录

```
D:\deepseek\audio-studio\
  index.js            Host 半：5 个工具 + /audio 命令 + 投影注册 + 面板状态发布
  client.js           Client 半：右边栏 tab 的类型、正文、标题
  lib/bins.mjs        ffmpeg 定位（DSH_AUDIO_FFMPEG > %LOCALAPPDATA%\dsh-audio\bin > dsh-phone-eye\bin > PATH）
  lib/probe.mjs       探测/电平/响度解析
  lib/wav.mjs         16-bit PCM 编码、dB 换算、软限幅
  lib/synth.mjs       midiToHz / noteToMidi / 六种音色
  lib/compose.mjs     事件表 → 通道缓冲
  lib/edit.mjs        滤镜链拼装与执行
  lib/mix.mjs         多轨对齐 + amix + 补增益
  lib/library.mjs     音频库（哈希去重、标签、检索）
  lib/preview.mjs     内嵌试听用的 64 kbps 单声道 mp3 → data URL
  lib/audio-ui.mjs    面板状态（publish/remove/订阅）+ 投影定义
  lib/panel.mjs       删除规则（只删我们自己产出的文件）
  lib/adjust.mjs      /audio 命令行解析与命令处置（纯函数）
  client.js           面板 UI（含 Picker / Player / Adjust / History）
  test/*.test.mjs     47+ 条，`npm test`
  locale/{en,zh}.json docs/DETAIL.md  icon.svg  README.md
```

## 3. 宿主契约（这一节的每一条都踩过坑才确认）

### 3.1 右边栏 tab 是**两阶段**注册
1. 类型进 `ctx.sidebarRightTabs.register(definition)`：
   `{ id, kind, priority: 'extension', title: () => '音频分析', guide: [{ id, order, title, description }] }`。
   `id` 必须没被占用过（重复会抛），`priority: 'extension'` 对外部插件默认就够（比 builtin 高）。
2. 正文进 keyed slot `sidebar.right.pane.tab`，**key 用同一个 `id`**（不是 kind）。
3. `sidebar.right.pane.tab.title`（single）**别单独注册**——有替换掉宿主标题渲染、连带整条 tab 条不渲染的风险；标题交给定义里的 `title()`。
4. 「展开开关」不在右栏里，它在**会话标题栏**；`corner` 只在有人要渲染时才占位。

### 3.2 客户端 → 宿主执行命令：用 `session.command`
- `ISessions.binding(sessionId).session` 是 `SessionFace`，它有
  `command(line): Promise<RemoteResult<{ matched: boolean }>>`。
- 这是唯一实测可靠的通道。`ctx.remote` / `ctx.get('remote')` 拿不到（未注入时**属性访问会抛** `cannot get property "remote.commands" without inject`）。
- `inputActions.submit(text)` **忽略参数**，只会提交输入框现有内容；要它的正确姿势是 `setDraft(text)` → 等 ~90 ms → `submit()`。
- `uiWorkspace` 只有 `pickDirectory()` 和 `listDirectory(path)`，**没有文件选择器**——所以"选文件"= 选目录 + 列音频 + 点一条。

### 3.3 投影（把数据送到客户端）
- `ctx.get('sessionProjections').register({ key, stateVersion, stateSchema, init, apply, wire: { viewSchema, view } })`。
- 自定义 key 运行期**没有白名单**；只要求 `stateVersion` 是非负安全整数。
- `apply` 必须同步纯函数；**只在数据真的变化时换引用**（宿主用 `Object.is` 决定要不要重发）。
- 客户端用 slot props 的 `useProjection('audio-analysis')` 订阅。

### 3.4 工具返回值
- 这版校验器只接受最宽松的输出 schema：`output: { schema: { type: 'object' }, render }`。
  写 `properties.text.required` 或嵌套 `items.type` 会报
  `unsupported JSON schema: schema.properties.text.required is not supported on type "string"`。
- 图片用 `ctx.attachments.saveImage({ data, mediaType, name })` 拿 ref；**音频没有对应 API**，用 `saveFile` 或直接给路径。

## 4. 血泪坑（按痛苦程度排序）

1. **这台机器的 PowerShell 是 5.1**：`Get-Content | Set-Content` 会把 UTF-8 当 GBK 读写，带中文的文件立刻变 BOM + 乱码（我已经毁过 README、package.json、cli.mjs、panel.mjs 各一次）。**改带中文的文件只用 write/edit 工具**。
2. **`adelay=...:all=1` 不支持**（`Error initializing filter 'adelay'`）→ 用 `aformat=channel_layouts=stereo,adelay=ms|ms`。
3. **`amix` 没有 `normalize` 选项**，默认按输入数均分（两轨 −6 dB 混完 −12 dB）→ 自己补 `volume=20·log10(N)dB`（实测 +6.02 精确）。
4. **`aecho` 的 `in_gain` 会乘在干声上**（这台 ffmpeg 4.1 的行为）：`aecho=0.8:0.6:150:0.25` 把 −8.1 dB 的笛子压到 −19.9 dB。修法：`aecho=1:1:<delay>:<decay>`，需要衰减时再单独 `volume`。判断链是否"没坏"的标准动作：**同一文件依次只加一个滤镜，量峰值，看差值**。
5. **响度只看最后一行**：ebur128 按窗口刷 `I: … LUFS`，取第一个匹配拿到的是开头静音窗（会报 −70）。`parseLoudness` 必须用 `[...matchAll()].pop()`。
6. **正则 `\b` 在中文后面永远不成立**（中文不是 ASCII 词字符）：`/^\s*(?:删除|删掉)\b/` 匹配不到「删除 这个」。用 `(?=\s|$)`。
7. **`inject` 只支持数组**：`inject: { required: [...], optional: [...] }` 会让整个客户端插件不激活（tab 直接消失）。
8. **中文路径 + ffmpeg 参数**没问题（我们全用 `spawn` 传数组，不经 shell）。
9. **插件是 junction 进 profile 的**：裸 `import('@deepseek-ai/schemastery')` 从插件真实路径解析不到，必须在插件目录 `npm install --no-save` 并用 `createRequire(...).resolve` + `pathToFileURL` 兜底；拿不到 schema 就不导出 `Config`，插件照常激活。

## 5. 现在的状态（2026-12-02）

- 版本 0.4.0；47 条测试绿；已作为 `include:audio-studio` 装进 desktop profile（junction → `D:\deepseek\audio-studio`）。
- 工具：`audio_probe`（可 `image:true` 出频谱、`panel:true` 回面板状态）、`audio_edit`、`audio_library`、`audio_compose`、`audio_mix`。
- 命令：`/audio pitch +2 gain -3 tempo +5 [on <路径>]`、`/audio probe on <路径>`、`/audio delete on <路径>`（只删带处理步骤或产物命名的文件，原文件不动）。
- 面板：试听与删除是两件独立的事（`preview` 只绑一条记录的试听、删除只认产物）；标签「音频分析」；空态提示、文件信息、三条电平、进度条、内嵌试听、两段式删除、三组调节按钮、`最近` 列表、选文件分析、底部一行「按钮通道：…」用于诊断。
- 演示素材在 `demo\`：`dizi.wav`、`pluck-suona.wav`、`bass-pad.wav`、`丝竹小样.mp3`（−14 LUFS、真峰值 −3.4，混音成品）、`丝竹小样_p+2.wav`（直接调节产物）。

## 6. 待办（按优先级）

1. **面板按钮的端到端验证还没完成**：`session.command` 通道已接上（`runLine`），`Picker` 已渲染，`renderPanel.run()` 也改成走 `runLine` 了，但还没有一次「点按钮 → 磁盘多一个文件 → 面板出现新条目」的完整证据。
2. README / docs/DETAIL.md 还没写「选文件分析」与 `session.command` 通道。
3. 可选：真实乐器采样（现在都是合成近似）、把频谱图也放进面板（现在只在工具返回里）、`chant` 之类新音色。
4. 旧写法残留：`remoteCommands()` 已没人调用，可删。

## 7. 自查清单（每轮改完都跑）

- 面板「选目录」之后要能看到文件名：客户端 `listDirectory` 只给目录，**必须**让宿主扫（`/audio scan on <目录>`）。


```powershell
cd D:\deepseek\audio-studio
npm test                       # 47+ 条
node --check client.js; node --check index.js
node .tmp-client-smoke.mjs     # 在 Node 里用桩渲染 client.js（能加载 + 注册 + 出结构）
```
然后：`plugin_manager` 里 `include:audio-studio` 关再开 → `audio_probe { panel: true }` 看 `projection: ready`、`command: registered`；要让用户看到新代码**必须刷新页面（Ctrl+Shift+R）**。

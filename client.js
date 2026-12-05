/**
 * 右边栏「音频分析」页。
 *
 * 两种注册是分开的：`ctx.sidebarRightTabs.register()` 说明「有这么一类 tab」，
 * `sidebar.right.pane.tab` 用同一个 id 提供它的正文。正文里所有数字都从
 * Host 的投影（audio-analysis）来——浏览器这一侧不放任何 ffmpeg 逻辑。
 */

window.__ModuleLoader__.load({
  id: 'dsh-audio-studio',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Microsoft YaHei', monospace";
    const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', sans-serif";

    function pad(value) {
      return String(value).padStart(2, '0');
    }

    function clock(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return '—';
      const date = new Date(ms);
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    }

    function seconds(ms) {
      if (!Number.isFinite(ms) || ms < 0) return '—';
      const total = ms / 1000;
      return `${Math.floor(total / 60)}:${(total % 60).toFixed(2).padStart(5, '0')}`;
    }

    function db(value) {
      return Number.isFinite(value) ? `${value.toFixed(1)} dB` : '—';
    }

    function lufs(value) {
      return Number.isFinite(value) ? `${value.toFixed(1)} LUFS` : '—';
    }

    function size(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return '—';
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    }

    function chip(text, tone) {
      return h(
        'span',
        {
          style: {
            fontFamily: MONO,
            fontSize: 10.5,
            lineHeight: '16px',
            padding: '0 6px',
            borderRadius: 3,
            color: tone === 'warn' ? 'var(--dsw-alias-state-warn-primary, #b26b00)' : 'var(--dsw-alias-label-secondary, #5b6472)',
            background: 'var(--dsw-alias-bg-layer-2, #f5f7fa)',
            border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
            whiteSpace: 'nowrap',
          },
        },
        text,
      );
    }

    function row(label, value, mono) {
      return h(
        'div',
        { style: { display: 'flex', gap: 8, alignItems: 'baseline', minWidth: 0 } },
        h('span', { style: { fontFamily: SANS, fontSize: 11, color: 'var(--dsw-alias-label-secondary, #5b6472)', flex: '0 0 64px' } }, label),
        h(
          'span',
          {
            style: {
              fontFamily: mono === false ? SANS : MONO,
              fontSize: 11.5,
              color: 'var(--dsw-alias-label-primary, #1a1f2b)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0,
            },
            title: String(value ?? ''),
          },
          value,
        ),
      );
    }

    /** 横向电平表：-60 dB 到 0 dB。 */
    function meter(label, value) {
      const ratio = Number.isFinite(value) ? Math.max(0, Math.min(1, (value + 60) / 60)) : 0;
      const tone = !Number.isFinite(value)
        ? 'var(--dsw-alias-border-l2, #c9d1dd)'
        : value > -3
          ? 'var(--dsw-alias-state-error-primary, #c0392b)'
          : value > -12
            ? 'var(--dsw-alias-state-warn-primary, #b26b00)'
            : 'var(--dsw-alias-state-success-primary, #1f8f4e)';
      return h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('span', { style: { fontFamily: SANS, fontSize: 10.5, width: 44, color: 'var(--dsw-alias-label-secondary, #5b6472)' } }, label),
        h(
          'div',
          {
            style: {
              flex: 1,
              height: 6,
              borderRadius: 3,
              background: 'var(--dsw-alias-bg-layer-2, #f5f7fa)',
              border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
              overflow: 'hidden',
            },
          },
          h('div', { style: { width: `${Math.round(ratio * 100)}%`, height: '100%', background: tone } }),
        ),
        h('span', { style: { fontFamily: MONO, fontSize: 10.5, width: 58, textAlign: 'right', color: 'var(--dsw-alias-label-secondary, #5b6472)' } }, db(value)),
      );
    }

    function delta(a, b, unit, digits) {
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      const diff = a - b;
      const text = `${diff >= 0 ? '+' : ''}${diff.toFixed(digits ?? 1)} ${unit}`;
      return { text, tone: diff > 0.3 ? 'warn' : diff < -0.3 ? 'ok' : 'flat' };
    }

    function Empty() {
      return h(
        'div',
        { style: { padding: '18px 14px', fontFamily: SANS, fontSize: 11.5, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
        h('div', { style: { fontSize: 12.5, marginBottom: 6, color: 'var(--dsw-alias-label-primary, #1a1f2b)' } }, '还没有分析结果'),
        h('div', null, '让助手动一次音频（探测、处理、合成、混音），这里就会出现那一次的数据。'),
        h('div', { style: { marginTop: 8, fontFamily: MONO, fontSize: 10.5 } }, 'audio_probe { path, image: true }'),
        h(
          'div',
          { style: { marginTop: 10, fontSize: 10.5 } },
          '还没想好分析什么？可以去 ',
          h(
            'a',
            {
              href: 'https://ear0.com/',
              target: '_blank',
              rel: 'noopener noreferrer',
              title: '打开 ear0.com 找音频素材',
              style: { color: 'var(--dsw-alias-brand-primary, #1f6feb)', textDecoration: 'none' },
            },
            'ear0.com ↗',
          ),
          ' 找一段，下载后把路径贴到上面。',
        ),
      );
    }

    function Track({ data, previous }) {
      const ops = Array.isArray(data.ops) ? data.ops : [];
      const dLufs = previous ? delta(data.lufs, previous.lufs, 'LUFS') : null;
      const dPeak = previous ? delta(data.peakDb, previous.peakDb, 'dB') : null;
      const toneColor = (tone) =>
        tone === 'warn'
          ? 'var(--dsw-alias-state-warn-primary, #b26b00)'
          : tone === 'ok'
            ? 'var(--dsw-alias-state-success-primary, #1f8f4e)'
            : 'var(--dsw-alias-label-secondary, #5b6472)';

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
          chip(data.format || '未知'),
          data.sampleRate ? chip(`${data.sampleRate} Hz`) : null,
          data.channels ? chip(`${data.channels} 声道`) : null,
          chip(seconds(data.durationMs)),
          data.spectrum ? chip('有频谱图') : null,
        ),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
          meter('峰值', data.peakDb),
          meter('均值', data.meanDb),
          row('响度', lufs(data.lufs), true),
          row('真峰值', db(data.truePeakDb), true),
        ),
        previous
          ? h(
              'div',
              {
                style: {
                  display: 'flex',
                  gap: 10,
                  paddingTop: 6,
                  borderTop: '1px dashed var(--dsw-alias-border-l1, #d8dee8)',
                  fontFamily: MONO,
                  fontSize: 10.5,
                },
              },
              h('span', { style: { color: 'var(--dsw-alias-label-secondary, #5b6472)' } }, '与上一份比'),
              dLufs ? h('span', { style: { color: toneColor(dLufs.tone) } }, `响度 ${dLufs.text}`) : null,
              dPeak ? h('span', { style: { color: toneColor(dPeak.tone) } }, `峰值 ${dPeak.text}`) : null,
            )
          : null,
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 3, paddingTop: 6, borderTop: '1px solid var(--dsw-alias-border-l1, #d8dee8)' } },
          row('文件', data.name || '—', false),
          row('路径', data.path || '—', true),
          row('大小', size(data.size), true),
          ops.length ? row('处理', ops.join(' → '), true) : null,
          data.note ? row('说明', data.note, false) : null,
          row('更新', clock(data.at), true),
        ),
      );
    }

    function Cutter({ data, busy, note, onRun }) {
      const total = data && data.durationMs ? (data.durationMs / 1000).toFixed(2) : '';
      const [at, setAt] = React.useState(total ? (Number(total) / 2).toFixed(2) : '6.5');
      const [start, setStart] = React.useState('0');
      const [end, setEnd] = React.useState(total || '8');
      const [hint, setHint] = React.useState('');

      const field = (value, onChange, label, width) =>
        h(
          'label',
          { style: { display: 'flex', alignItems: 'center', gap: 3, fontFamily: SANS, fontSize: 10.5 } },
          h('span', { style: { color: 'var(--dsw-alias-label-secondary, #5b6472)' } }, label),
          h('input', {
            type: 'text',
            value,
            onChange: (e) => onChange(e.target.value),
            style: {
              width: width || 44,
              padding: '2px 4px',
              fontFamily: MONO,
              fontSize: 10.5,
              color: 'var(--dsw-alias-label-primary, #1a1f2b)',
              background: 'var(--dsw-alias-bg-layer-1, #f5f7fa)',
              border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
              borderRadius: 4,
            },
          }),
          h('span', { style: { color: 'var(--dsw-alias-label-secondary, #5b6472)', fontFamily: MONO, fontSize: 9 } }, 's'),
        );

      const fire = (line) => {
        setHint('');
        onRun(line);
      };

      return h(
        'div',
        {
          style: {
            padding: '9px 10px',
            border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
            borderRadius: 7,
            background: 'var(--dsw-alias-bg-layer-1, #f5f7fa)',
          },
        },
        h('div', { style: { fontFamily: SANS, fontSize: 11, fontWeight: 600, marginBottom: 6 } }, '裁剪'),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
          field(at, setAt, '切点', 52),
          h(AdjustButton, {
            label: '切成两段',
            busy,
            hint: '在切点把这段音频拆成前段 + 后段',
            onRun: () => fire(`split at ${at}`),
          }),
        ),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 6 } },
          field(start, setStart, '起', 44),
          field(end, setEnd, '止', 44),
          h(AdjustButton, { label: '取这段', busy, hint: '把起止之间单独存成一条', onRun: () => fire(`cut ${start} ${end}`) }),
          h(AdjustButton, { label: '剪掉这段', busy, hint: '剪掉起止之间，剩下的前段/后段各存一条（不拼接）', onRun: () => fire(`cutout ${start} ${end}`) }),
        ),
        data
          ? h(
              'div',
              { style: { marginTop: 6, fontFamily: MONO, fontSize: 9, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
              `总长 ${total}s · 产物写在原文件旁边（原名_前段.wav…），原文件不动`,
            )
          : null,
        hint
          ? h('div', { style: { marginTop: 4, fontFamily: SANS, fontSize: 10, color: 'var(--dsw-alias-state-warn-primary, #b26b00)' } }, hint)
          : null,
      );
    }

    function History({ rows, active, onPick }) {
      if (!rows.length) return null;
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 1, marginTop: 12 } },
        h('div', { style: { fontFamily: SANS, fontSize: 10.5, color: 'var(--dsw-alias-label-secondary, #5b6472)', marginBottom: 4 } }, '最近'),
        ...rows
          .slice()
          .reverse()
          .map((item) =>
            h(
              'button',
              {
                key: `${item.id}-${item.at}`,
                onClick: () => onPick(item),
                style: {
                  display: 'flex',
                  gap: 6,
                  alignItems: 'baseline',
                  textAlign: 'left',
                  width: '100%',
                  padding: '3px 4px',
                  border: 'none',
                  borderRadius: 3,
                  cursor: 'pointer',
                  background: active && active.at === item.at ? 'var(--dsw-alias-bg-layer-2, #f5f7fa)' : 'transparent',
                  fontFamily: MONO,
                  fontSize: 10.5,
                  color: 'var(--dsw-alias-label-secondary, #5b6472)',
                },
              },
              h('span', { style: { flex: '0 0 46px' } }, clock(item.at)),
              h('span', { style: { marginLeft: 4, flex: '0 0 30px' } }, item.spectrum ? '◧' : ''),
              h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.name || item.path),
              h('span', { style: { marginLeft: 'auto' } }, lufs(item.lufs)),
            ),
          ),
      );
    }

    const env = { ctx: null };

    /** 客户端能调宿主的哪条通道：优先 ctx.get('remote')，它不经过 inject 检查。 */
    function safeGet(name) {
      const ctx = env.ctx;
      if (!ctx) return null;
      // 先走 ctx.get(...)：Cordis 对未在 inject 里声明的 Service，属性访问会直接抛，
      // 但 get() 不抛（拿不到就给 undefined）。所以这里必须 get 优先、属性访问兜底。
      if (typeof ctx.get === 'function') {
        try {
          const viaGet = ctx.get(name);
          if (viaGet) return viaGet;
        } catch {
          // get 也拿不到就继续试属性。
        }
      }
      try {
        const direct = ctx[name];
        if (direct) return direct;
      } catch {
        // 未注入时属性访问会抛，吞掉。
      }
      return null;
    }

    function remoteCommands() {
      // 注意：ctx.remote 存在、但 remote.commands 这句读写本身也可能抛
      // （Cordis：cannot get property "remote.commands" without inject），所以整段包起来。
      try {
        const remote = safeGet('remote');
        const commands = remote && remote.commands;
        if (commands && typeof commands.execute === 'function') return commands;
      } catch {
        // remote 没声明进 inject 时宿主会在这里抛，退到下一条通道。
      }
      try {
        const commands = safeGet('commands');
        if (commands && typeof commands.execute === 'function') return commands;
      } catch {
        // 同上。
      }
      return null;
    }

    /**
     * 走输入条的 public API：提交一句话（以 / 开头时由前端按命令处理）。
     * 返回 { mode, result } 或 null（这条通道也没有）。
     */
    async function submitToComposer(actions, text) {
      if (!actions) return null;
      const attempts = [
        // 先按真实输入条的顺序走：填进草稿 → 等一帧 → 提交（composer 在提交时读状态，
        // 直接把文本当参数传给它，多数实现会当成空内容提交，命令不会执行）。
        [
          'setDraft+submit',
          async () => {
            if (typeof actions.setDraft !== 'function') throw new Error('没有 setDraft');
            actions.setDraft(text);
            await new Promise((resolve) => setTimeout(resolve, 90));
            if (typeof actions.submit !== 'function') throw new Error('没有 submit');
            return actions.submit();
          },
        ],
        ['submit({text})', () => actions.submit({ text })],
        ['submit(text)', () => actions.submit(text)],
        ['setDraft', () => {
          if (typeof actions.setDraft !== 'function') throw new Error('没有 setDraft');
          actions.setDraft(text);
        }],
      ];
      for (const [mode, run] of attempts) {
        try {
          const result = await run();
          return { mode, result };
        } catch {
          // 试下一种形状。
        }
      }
      return null;
    }

    /** 找到某个会话的 SessionFace：它有 command(line)，是这版最直接的命令入口。 */
    function sessionFace(sessionId) {
      try {
        const sessions = safeGet('sessions');
        if (!sessions || !sessionId) return null;
        if (typeof sessions.binding === 'function') {
          const bound = sessions.binding(sessionId);
          if (bound && bound.session) return bound.session;
        }
      } catch {
        // 拿不到就当作没有这条通道。
      }
      return null;
    }

    /**
     * 面板 → 宿主：优先 `session.command('/audio …')`（RemoteResult<{matched}>），
     * 其次输入条 unie（填草稿再提交），最后复制到剪贴板。
     */
    async function runLine(sessionId, line) {
      const face = sessionFace(sessionId);
      if (face && typeof face.command === 'function') {
        const result = await face.command(line);
        if (result && result.ok) {
          const matched = result.value ? result.value.matched !== false : true;
          return { ok: matched, text: matched ? '已完成' : '这条命令没被识别（/audio 未注册？）' };
        }
        const message = result && result.error && result.error.message ? result.error.message : '命令执行失败';
        return { ok: false, text: message };
      }
      const viaInput = await submitToComposer(inputActionsOf(), line);
      if (viaInput) {
        return {
          ok: true,
          text: viaInput.mode === 'setDraft' ? `已填进输入框：${line}（按回车发送）` : `已提交：${line}`,
        };
      }
      return null;
    }

    function inputActionsOf() {
      return env.inputActions || null;
    }

    function channelName() {
      try {
        const sessions = safeGet('sessions');
        if (sessions && typeof sessions.binding === 'function') return 'sessions.command';
      } catch {
        // 继续往下试。
      }
      if (inputActionsCapability(inputActionsOf())) return 'inputActions';
      return '';
    }

    function inputActionsCapability(actions) {
      if (!actions) return '';
      const names = ['submit', 'send', 'execute', 'run', 'setText', 'setInput', 'setDraft', 'append'];
      return names.filter((name) => typeof actions[name] === 'function').join(',');
    }

    /** 命令执行不一定产生会话事件；主动要一次投影快照，让面板立刻更新。 */
    function refreshProjections(sessionId) {
      try {
        if (!sessionId) return;
        const sessions = env.ctx && typeof env.ctx.get === 'function' ? env.ctx.get('sessions') : null;
        if (!sessions || typeof sessions.refreshProjections !== 'function') return;
        Promise.resolve(sessions.refreshProjections(sessionId)).catch(() => {
          Promise.resolve(sessions.refreshProjections([{ sessionId }])).catch(() => {});
        });
      } catch {
        // 拿不到就等下一个会话事件，面板上已经给了文字结果。
      }
    }

    async function copyText(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {
        // 剪贴板被拒就只把命令显示出来，让人手动抄。
      }
      return false;
    }

    function AdjustButton({ label, hint, busy, onRun }) {
      return h(
        'button',
        {
          type: 'button',
          title: hint,
          disabled: Boolean(busy),
          onClick: onRun,
          style: {
            minWidth: 34,
            padding: '3px 7px',
            fontFamily: MONO,
            fontSize: 11,
            lineHeight: '16px',
            color: 'var(--dsw-alias-label-primary, #1a1f2b)',
            background: 'var(--dsw-alias-bg-layer-1, #f5f7fa)',
            border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
            borderRadius: 5,
            cursor: busy ? 'default' : 'pointer',
            opacity: busy ? 0.55 : 1,
          },
        },
        label,
      );
    }

    const AUDIO_EXT = /\.(wav|mp3|flac|m4a|ogg|aac|opus|aiff?|webm)$/i;

    /** 面板里的「分析一个文件」：可以直接粘路径，也可以走宿主的目录选择器挑。 */
    /**
     * 面板里的「分析一个文件」。
     * 注意：客户端的 `listDirectory` 只返回**子目录**（DirectoryListing.entries 就是这么定义的），
     * 拿不到文件名，所以「选目录」只负责拿到路径，真正的文件清单由宿主扫（/audio scan on <目录>）。
     */
    /**
     * 从一次拖放里能拿到什么：文件路径（旧 Electron 的 file.path）、
     * 以及拖进来的是不是文件夹（webkitGetAsEntry 只给 entry，不给绝对路径）。
     */
    function dropInfo(dataTransfer) {
      const files = Array.from((dataTransfer && dataTransfer.files) || []);
      const paths = [];
      for (const file of files) {
        if (file && typeof file.path === 'string' && file.path) paths.push({ path: file.path, name: file.name });
      }
      let folders = 0;
      const items = Array.from((dataTransfer && dataTransfer.items) || []);
      for (const item of items) {
        try {
          const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
          if (entry && entry.isDirectory) folders += 1;
        } catch {
          // 有的 drop 里 items 已经失效，忽略。
        }
      }
      return { paths, folders, fileCount: files.length };
    }

    function electronVersion() {
      const match = /Electron\/([\d.]+)/.exec(String(navigatorUserAgent()));
      return match ? match[1] : '';
    }

    function navigatorUserAgent() {
      try {
        return typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
      } catch {
        return '';
      }
    }

    function Picker({ busy, note, folder, files, recent, onScan, onAnalyse }) {
      const [text, setText] = React.useState('');
      const [dragging, setDragging] = React.useState(false);
      const [dropNote, setDropNote] = React.useState(null);
      const keep = (recent || []).filter((item) => typeof item === 'string' && item && item !== folder);

      const pickFolder = async () => {
        try {
          const workspace = safeGet('uiWorkspace');
          if (!workspace || typeof workspace.pickDirectory !== 'function') {
            return;
          }
          const dir = await workspace.pickDirectory();
          if (dir) onScan(dir);
        } catch {
          // 选目录被取消或不可用时，路径框仍然可用。
        }
      };

      const readClipboard = async () => {
        try {
          const value = typeof navigator !== 'undefined' && navigator.clipboard ? await navigator.clipboard.readText() : '';
          const trimmed = String(value || '').trim().replace(/^"|"$/g, '');
          if (!trimmed) {
            setDropNote({ tone: 'warn', text: '剪贴板里没有文字。' });
            return;
          }
          setText(trimmed);
          setDropNote({ tone: 'ok', text: `从剪贴板取到：${trimmed}` });
        } catch (error) {
          setDropNote({ tone: 'warn', text: `读不到剪贴板（${(error && error.message) || error}），手动粘吧。` });
        }
      };

      const takeDrop = (event) => {
        const info = dropInfo(event && event.dataTransfer);
        if (!info.paths.length) {
          if (info.folders > 0) {
            setDropNote({
              tone: 'warn',
              text: '拖文件夹拿不到绝对路径（拖放事件只给目录条目，不给路径），这次交给聊天框了。用「选文件夹」，或把路径粘进来。',
            });
          } else {
            const version = electronVersion();
            setDropNote({
              tone: 'warn',
              text: `这版 Electron 没把文件路径交给页面${version ? `（Electron ${version}）` : ''}，这次拖放照常交给聊天框。要分析就用「选文件夹」或粘路径。`,
            });
          }
          return false;
        }
        const first = info.paths[0];
        setText(first.path);
        setDropNote({
          tone: 'ok',
          text: `已接管这次拖放（没有传给聊天框）：${first.name || first.path}${info.paths.length > 1 ? `（只取第一个，共 ${info.paths.length} 个）` : ''}`,
        });
        onAnalyse(first.path);
        return true;
      };

      const onDrop = (event) => {
        setDragging(false);
        if (takeDrop(event)) event.preventDefault();
      };

      /**
       * 宿主的聊天框在更外层接管了拖放（拖进来会变成聊天附件），
       * 所以只在「指针落在本面板内、且确实拿得到路径」时，用 window 捕获阶段抢先拦下；
       * 拿不到路径就让默认行为继续——那种情况下拦下来等于把文件丢进黑洞。
       */
      React.useEffect(() => {
        const onWindowDrop = (event) => {
          try {
            const target = event.target;
            const inside = target && typeof target.closest === 'function' && target.closest('[data-audio-drop="1"]');
            if (!inside) return;
            if (takeDrop(event)) {
              event.preventDefault();
              event.stopPropagation();
            }
          } catch {
            // 拖放处理失败不能连累面板渲染。
          }
        };
        const onWindowDragOver = (event) => {
          try {
            const target = event.target;
            const inside = target && typeof target.closest === 'function' && target.closest('[data-audio-drop="1"]');
            if (inside) event.preventDefault();
          } catch {
            // 同上。
          }
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('drop', onWindowDrop, true);
          window.addEventListener('dragover', onWindowDragOver, true);
          return () => {
            window.removeEventListener('drop', onWindowDrop, true);
            window.removeEventListener('dragover', onWindowDragOver, true);
          };
        }
        return undefined;
      }, []);

      const list = files || [];

      return h(
        'div',
        {
          'data-audio-drop': '1',
          onDragOver: (event) => {
            event.preventDefault();
            if (!dragging) setDragging(true);
          },
          onDragLeave: () => setDragging(false),
          onDrop,
          style: {
            marginBottom: 10,
            padding: 6,
            margin: '-6px -6px 4px',
            borderRadius: 6,
            border: `1px dashed ${dragging ? 'var(--dsw-alias-brand-primary, #1f6feb)' : 'transparent'}`,
            background: dragging ? 'var(--dsw-alias-bg-layer-1, #f5f7fa)' : 'transparent',
          },
        },
        h('div', { style: { fontFamily: SANS, fontSize: 10.5, color: 'var(--dsw-alias-label-secondary, #5b6472)', marginBottom: 4 } }, '分析一个文件（拖文件到这一块，就不会进聊天框）'),
        h(
          'div',
          { style: { display: 'flex', gap: 4 } },
          h('input', {
            type: 'text',
            value: text,
            placeholder: '粘贴音频/视频路径，或选一个文件夹',
            onChange: (e) => setText(e.target.value),
            style: {
              flex: 1,
              minWidth: 0,
              padding: '3px 6px',
              fontFamily: MONO,
              fontSize: 10.5,
              color: 'var(--dsw-alias-label-primary, #1a1f2b)',
              background: 'var(--dsw-alias-bg-layer-1, #f5f7fa)',
              border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
              borderRadius: 5,
            },
          }),
          h(AdjustButton, { label: '分析', busy, onRun: () => text.trim() && onAnalyse(text.trim()) }),
          h(AdjustButton, {
            label: '选文件夹',
            busy,
            hint: '系统的这个对话框只能选文件夹（文件是灰的选不了）；选完这里会列出里面的音频',
            onRun: pickFolder,
          }),
          h(AdjustButton, { label: '剪贴板', busy, hint: '把剪贴板里的路径读进来', onRun: readClipboard }),
        ),
        dropNote
          ? h(
              'div',
              {
                style: {
                  marginTop: 4,
                  fontFamily: SANS,
                  fontSize: 9.5,
                  lineHeight: '13px',
                  color:
                    dropNote.tone === 'ok'
                      ? 'var(--dsw-alias-state-success-primary, #1f8f4e)'
                      : 'var(--dsw-alias-state-warn-primary, #b26b00)',
                },
              },
              dropNote.text,
            )
          : null,
        keep && keep.length
          ? h(
              'div',
              { style: { marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
              h(
                'span',
                { style: { fontFamily: SANS, fontSize: 9.5, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
                '常用文件夹：',
              ),
              ...keep.map((dir) =>
                h(AdjustButton, {
                  key: dir,
                  label: dir.length > 26 ? `…${dir.slice(-24)}` : dir,
                  busy,
                  hint: `再扫一次：${dir}`,
                  onRun: () => onScan(dir),
                }),
              ),
            )
          : null,
        h(
          'div',
          {
            style: {
              marginTop: 3,
              fontFamily: SANS,
              fontSize: 9,
              lineHeight: '12px',
              color: 'var(--dsw-alias-label-secondary, #5b6472)',
            },
          },
          '「选文件夹」只负责拿到路径：系统这个对话框只能选文件夹，文件清单由插件扫出来列在下面。',
        ),
        folder
          ? h(
              'div',
              { style: { marginTop: 4, fontFamily: MONO, fontSize: 9.5, color: 'var(--dsw-alias-label-secondary, #5b6472)', wordBreak: 'break-all' } },
              `${list.length ? '' : '这个文件夹里没有可分析的音频（wav/mp3/flac/m4a/ogg/aac/opus/aiff/webm，或带音轨的 mp4/mkv/mov…） · '}${folder}`,
            )
          : null,
        list.length
          ? h(
              'div',
              { style: { marginTop: 2, maxHeight: 132, overflowY: 'auto' } },
              ...list.map((file) =>
                h(
                  'button',
                  {
                    key: file.path,
                    type: 'button',
                    title: file.path,
                    disabled: Boolean(busy),
                    onClick: () => onAnalyse(file.path),
                    style: {
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      padding: '2px 4px',
                      fontFamily: MONO,
                      fontSize: 10,
                      color: 'var(--dsw-alias-brand-primary, #1f6feb)',
                      background: 'transparent',
                      border: 'none',
                      cursor: busy ? 'default' : 'pointer',
                    },
                  },
                  file.name,
                ),
              ),
            )
          : null,
      );
    }

    /** 一条拖动条：横向、带刻度值，双击归零。 */
    function SliderRow({ label, unit, min, max, step, value, disabled, onChange }) {
      const shown = `${value > 0 ? '+' : ''}${value}${unit}`;
      return h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 7, marginBottom: 7 } },
        h(
          'div',
          {
            style: {
              width: 30,
              flexShrink: 0,
              fontFamily: SANS,
              fontSize: 10.5,
              color: 'var(--dsw-alias-label-secondary, #5b6472)',
            },
          },
          label,
        ),
        h('input', {
          type: 'range',
          min,
          max,
          step,
          value,
          disabled: Boolean(disabled),
          'aria-label': label,
          onChange: (event) => onChange(Number(event.target.value)),
          onDoubleClick: () => onChange(0),
          style: {
            flex: 1,
            minWidth: 0,
            height: 16,
            accentColor: 'var(--dsw-alias-brand-primary, #1f6feb)',
            cursor: disabled ? 'default' : 'pointer',
            opacity: disabled ? 0.55 : 1,
          },
        }),
        h(
          'div',
          {
            style: {
              width: 54,
              flexShrink: 0,
              textAlign: 'right',
              fontFamily: MONO,
              fontSize: 10.5,
              fontVariantNumeric: 'tabular-nums',
              color: value === 0 ? 'var(--dsw-alias-label-secondary, #5b6472)' : 'var(--dsw-alias-label-primary, #1a1f2b)',
            },
          },
          shown,
        ),
      );
    }

    /**
     * 拖动调音：三条滑块先只改界面上的值，点「应用」才发一次命令——
     * 每次都发的话，拖动过程会生成十几个文件。
     */
    function Adjust({ data, busy, note, onRun }) {
      const [pitch, setPitch] = React.useState(0);
      const [gain, setGain] = React.useState(0);
      const [tempo, setTempo] = React.useState(0);
      if (!data) return null;

      const parts = [];
      if (pitch !== 0) parts.push(`pitch ${pitch > 0 ? '+' : ''}${pitch}`);
      if (gain !== 0) parts.push(`gain ${gain > 0 ? '+' : ''}${gain}`);
      if (tempo !== 0) parts.push(`tempo ${tempo > 0 ? '+' : ''}${tempo}`);
      const line = parts.join(' ');
      const dirty = line.length > 0;

      return h(
        'div',
        { style: { ...cardStyle, marginTop: 8 } },
        h('div', { style: { fontFamily: SANS, fontSize: 10.5, fontWeight: 600, marginBottom: 7 } }, '直接调节'),
        h(SliderRow, {
          label: '音高',
          unit: ' 半音',
          min: -12,
          max: 12,
          step: 1,
          value: pitch,
          disabled: busy,
          onChange: setPitch,
        }),
        h(SliderRow, {
          label: '音量',
          unit: ' dB',
          min: -24,
          max: 24,
          step: 0.5,
          value: gain,
          disabled: busy,
          onChange: setGain,
        }),
        h(SliderRow, {
          label: '速度',
          unit: '%',
          min: -50,
          max: 100,
          step: 5,
          value: tempo,
          disabled: busy,
          onChange: setTempo,
        }),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 } },
          h(TinyButton, {
            label: busy ? '…' : '应用',
            disabled: Boolean(busy) || !dirty,
            onClick: () => onRun(line),
          }),
          h(TinyButton, {
            label: '归零',
            disabled: Boolean(busy) || !dirty,
            onClick: () => {
              setPitch(0);
              setGain(0);
              setTempo(0);
            },
          }),
          h(
            'div',
            { style: { fontFamily: MONO, fontSize: 10, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
            dirty ? line : '还没拖',
          ),
        ),
        note
          ? h(
              'div',
              {
                style: {
                  marginTop: 5,
                  fontFamily: SANS,
                  fontSize: 10,
                  lineHeight: '14px',
                  color:
                    note.tone === 'warn'
                      ? 'var(--dsw-alias-state-warn-primary, #b26b00)'
                      : 'var(--dsw-alias-label-secondary, #5b6472)',
                },
              },
              note.text,
            )
          : null,
        h(
          'div',
          { style: { marginTop: 4, fontFamily: SANS, fontSize: 9.5, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
          '拖动后点「应用」，写一个新文件（原名_p+2_g-3.wav），原文件不动；双击滑块归零。',
        ),
      );
    }

    /** 与 lib/adjust.mjs 的 isProcessed 同规则：有处理步骤，或文件名是产物后缀。 */
    function looksProcessed(data) {
      if (!data) return false;
      if (Array.isArray(data.ops) && data.ops.length > 0) return true;
      return /_[ptg][+-]\d/i.test(String(data.name || ''));
    }

    const cardStyle = {
      marginTop: 8,
      padding: '7px 8px',
      background: 'var(--dsw-alias-bg-layer-2, #fafbfd)',
      border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
      borderRadius: 6,
    };

    const smallButton = (label, onClick, { warn = false, disabled = false } = {}) => ({ label, onClick, warn, disabled });

    function TinyButton({ label, onClick, warn, disabled }) {
      return h(
        'button',
        {
          type: 'button',
          disabled: Boolean(disabled),
          onClick,
          style: {
            padding: '2px 8px',
            fontFamily: SANS,
            fontSize: 10,
            lineHeight: '16px',
            color: warn ? 'var(--dsw-alias-state-warn-primary, #b26b00)' : 'var(--dsw-alias-label-secondary, #5b6472)',
            background: 'transparent',
            border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
            borderRadius: 4,
            cursor: disabled ? 'default' : 'pointer',
            opacity: disabled ? 0.55 : 1,
          },
        },
        label,
      );
    }

    /** 试听：只有拿到「这一条」的预览时才出播放器，否则给一个加载按钮。 */
    function Player({ preview, data, busy, onLoad }) {
      if (!data) return null;
      const same = preview && preview.dataUrl
        && String(preview.path || '').toLowerCase() === String(data.path || '').toLowerCase();
      if (!same) {
        return h(
          'div',
          { style: { ...cardStyle, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
          h(
            'div',
            { style: { fontFamily: SANS, fontSize: 9.5, lineHeight: '13px', color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
            '这一条还没加载试听',
          ),
          h(TinyButton, { label: '加载试听', disabled: Boolean(busy), onClick: onLoad }),
        );
      }
      return h(
        'div',
        { style: cardStyle },
        h('audio', {
          controls: true,
          preload: 'none',
          src: preview.dataUrl,
          style: { width: '100%', height: 30, display: 'block' },
        }),
        h(
          'div',
          { style: { fontFamily: SANS, fontSize: 9.5, lineHeight: '13px', marginTop: 5, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
          `内嵌试听 ${Math.max(1, Math.round((preview.bytes || 0) / 1024))} KB · 64 kbps 单声道 · 最长 60 秒`,
        ),
      );
    }

    /** 删除：跟试听无关，只看这一条是不是我们自己产出的。 */
    function DeleteRow({ data, busy, confirm, onDelete, onArm }) {
      if (!data) return null;
      if (!looksProcessed(data)) {
        return h(
          'div',
          { style: { ...cardStyle, fontFamily: SANS, fontSize: 9.5, lineHeight: '13px', color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
          '原文件不删——只有带处理步骤的产物才能从这里删。',
        );
      }
      return h(
        'div',
        { style: { ...cardStyle, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
        h(
          'div',
          { style: { fontFamily: SANS, fontSize: 9.5, lineHeight: '13px', color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
          confirm ? '再点一次就从磁盘删掉这个文件' : '不满意可以直接删掉这个产物',
        ),
        h(TinyButton, {
          label: confirm ? '确认删除？' : '删除',
          warn: Boolean(confirm),
          disabled: Boolean(busy),
          onClick: confirm ? onDelete : onArm,
        }),
      );
    }

    /** 导出：选一个目录，按预设定响度写过去（产物不再堆在原文件旁边）。 */
    const EXPORT_PRESETS = [
      { key: 'streaming', label: '流媒体 −14' },
      { key: 'podcast', label: '播客 −16' },
      { key: 'broadcast', label: '广播 −23' },
    ];

    function ExportRow({ data, busy, preset, onPreset, onExport }) {
      if (!data) return null;
      const pickAndExport = async () => {
        try {
          const workspace = safeGet('uiWorkspace');
          if (!workspace || typeof workspace.pickDirectory !== 'function') return;
          const dir = await workspace.pickDirectory();
          if (dir) onExport(dir);
        } catch {
          // 取消选择不用提示
        }
      };
      return h(
        'div',
        { style: { ...cardStyle, display: 'flex', flexDirection: 'column', gap: 6 } },
        h(
          'div',
          { style: { fontFamily: SANS, fontSize: 9.5, lineHeight: '13px', color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
          '导出到别的文件夹：按预设定响度，写 24-bit wav',
        ),
        h(
          'div',
          { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
          ...EXPORT_PRESETS.map((item) =>
            h(TinyButton, {
              key: item.key,
              label: item.label,
              warn: preset === item.key,
              disabled: Boolean(busy),
              onClick: () => onPreset(item.key),
            }),
          ),
        ),
        h(TinyButton, { label: busy ? '导出中…' : '选目录并导出', disabled: Boolean(busy), onClick: pickAndExport }),
      );
    }

    function signed(value, unit) {
      if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
      const round = Math.round(Number(value) * 10) / 10;
      const text = round > 0 ? `+${round}` : String(round);
      return `${text}${unit || ''}`;
    }

    function deltaColor(value) {
      if (value === null || value === undefined) return 'var(--dsw-alias-label-secondary, #5b6472)';
      if (Math.abs(Number(value)) < 0.5) return 'var(--dsw-alias-label-secondary, #5b6472)';
      if (Number(value) > 3) return 'var(--dsw-alias-state-warn-primary, #b26b00)';
      return 'var(--dsw-alias-state-success-primary, #1f8f4e)';
    }

    /** 参考 vs 我这版：所有差值都是 B−A。 */
    function CompareRow({ data, compare, busy, onCompare }) {
      const [reference, setReference] = React.useState('');
      if (!data) return null;
      const rows = compare && Array.isArray(compare.bands) ? compare.bands : [];
      return h(
        'div',
        { style: { ...cardStyle, display: 'flex', flexDirection: 'column', gap: 6 } },
        h(
          'div',
          { style: { fontFamily: SANS, fontSize: 9.5, lineHeight: '13px', color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
          '和参考曲比：响度、峰值、五段频带，差值都是「我这版 − 参考」',
        ),
        h(
          'div',
          { style: { display: 'flex', gap: 4 } },
          h('input', {
            value: reference,
            placeholder: '参考音频路径（如 D:\\参考\\原曲.wav）',
            spellCheck: false,
            onChange: (event) => setReference(event.target.value),
            style: {
              flex: 1,
              minWidth: 0,
              fontFamily: MONO,
              fontSize: 10,
              padding: '5px 7px',
              borderRadius: 6,
              border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
              background: 'var(--dsw-alias-bg-base, #f5f7fa)',
              color: 'var(--dsw-alias-label-primary, #1a1f2b)',
            },
          }),
          h(TinyButton, {
            label: busy ? '…' : '对比',
            disabled: Boolean(busy) || !reference.trim(),
            onClick: () => onCompare(reference.trim()),
          }),
        ),
        compare
          ? h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: 3, fontFamily: SANS, fontSize: 10, lineHeight: '15px' } },
              h(
                'div',
                { style: { fontFamily: MONO, fontSize: 9.5, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
                `参考 ${compare.a} ↦ 我的 ${compare.b}`,
              ),
              ...['lufs', 'peakDb', 'meanDb', 'lra'].map((key) =>
                h(
                  'div',
                  { key, style: { display: 'flex', justifyContent: 'space-between' } },
                  h(
                    'span',
                    { style: { color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
                    { lufs: '响度', peakDb: '峰值', meanDb: '均值', lra: '响度范围' }[key],
                  ),
                  h(
                    'span',
                    { style: { fontFamily: MONO, color: deltaColor(compare.delta ? compare.delta[key] : null) } },
                    `${signed(compare.delta ? compare.delta[key] : null, key === 'lufs' || key === 'lra' ? ' LU' : ' dB')}`,
                  ),
                ),
              ),
              ...rows.map((band) =>
                h(
                  'div',
                  { key: band.id, style: { display: 'flex', justifyContent: 'space-between' } },
                  h('span', { style: { color: 'var(--dsw-alias-label-secondary, #5b6472)' } }, band.label),
                  h('span', { style: { fontFamily: MONO, color: deltaColor(band.deltaDb) } }, signed(band.deltaDb, ' dB')),
                ),
              ),
              h(
                'div',
                { style: { marginTop: 2, fontSize: 9.5, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
                '差值本身没有好坏：参考那版低频多 3 dB，也可能是它混得厚。',
              ),
            )
          : null,
      );
    }

    /** 侧链：用 key 把这条压低。 */
    function DuckRow({ data, busy, onDuck }) {
      const [trigger, setTrigger] = React.useState('');
      if (!data) return null;
      return h(
        'div',
        { style: { ...cardStyle, display: 'flex', flexDirection: 'column', gap: 6 } },
        h(
          'div',
          { style: { fontFamily: SANS, fontSize: 9.5, lineHeight: '13px', color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
          '侧链：用一条（人声/鼓）把这条压低，key 越响这条让得越多',
        ),
        h(
          'div',
          { style: { display: 'flex', gap: 4 } },
          h('input', {
            value: trigger,
            placeholder: '触发文件路径（如 D:\\人声.wav）',
            spellCheck: false,
            onChange: (event) => setTrigger(event.target.value),
            style: {
              flex: 1,
              minWidth: 0,
              fontFamily: MONO,
              fontSize: 10,
              padding: '5px 7px',
              borderRadius: 6,
              border: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
              background: 'var(--dsw-alias-bg-base, #f5f7fa)',
              color: 'var(--dsw-alias-label-primary, #1a1f2b)',
            },
          }),
          h(TinyButton, {
            label: busy ? '…' : '压低',
            disabled: Boolean(busy) || !trigger.trim(),
            onClick: () => onDuck(trigger.trim()),
          }),
        ),
      );
    }

    // 面板出任何错都不该把整个右边栏带下去：包一层兜底。
    function AudioPanel(props) {
      try {
        return renderPanel(props);
      } catch (error) {
        return h(
          'div',
          {
            style: {
              padding: 12,
              fontFamily: SANS,
              fontSize: 11,
              lineHeight: '16px',
              color: 'var(--dsw-alias-state-warn-primary, #b26b00)',
            },
          },
          `音频面板出错了：${error && error.message ? error.message : String(error)}`,
        );
      }
    }

    function renderPanel(props) {
      env.inputActions = props.inputActions || null;
      const state = props.useProjection('audio-analysis');
      const [picked, setPicked] = React.useState(null);
      const [busy, setBusy] = React.useState('');
      const [note, setNote] = React.useState(null);
      const [confirm, setConfirm] = React.useState(null);
      const [preset, setPreset] = React.useState('streaming');
      const history = state && Array.isArray(state.history) ? state.history : [];
      const current = state && state.current ? state.current : null;
      // 选中的历史条目可能已经被删掉：只在它还留在 history 里时才认。
      const pickedValid = picked && history.some((item) => item.at === picked.at) ? picked : null;
      const shown = pickedValid || current;
      const index = shown ? history.findIndex((item) => item.at === shown.at) : -1;
      const previous = index > 0 ? history[index - 1] : null;
      const preview = state && state.preview ? state.preview : null;

      React.useEffect(() => {
        setConfirm(null);
      }, [shown && shown.path]);

      // 按钮作用在"当前显示的那一份"上：显式带上 on <路径>，否则命令会落到最新那份上。
      const commandFor = (line) => (shown && shown.path ? `${line} on ${shown.path}` : line);

      const run = async (line) => {
        const text = /^\//.test(line) ? line : `/audio ${line}`;
        setBusy(line);
        setNote(null);
        try {
          const result = await runLine(props.sessionId, text);
          if (result) {
            setNote({ tone: result.ok ? 'ok' : 'warn', text: result.text });
            if (result.ok) setPicked(null);
            refreshProjections(props.sessionId);
            return;
          }
          const copied = await copyText(text);
          setNote({
            tone: 'warn',
            text: `${copied ? '已复制到剪贴板' : '请手动抄'}：${text}——这个版本没给插件开执行通道。`,
          });
        } catch (error) {
          setNote({ tone: 'warn', text: error instanceof Error ? error.message : String(error) });
        } finally {
          setBusy('');
          setConfirm(null);
        }
      };

      return h(
        'div',
        {
          style: {
            height: '100%',
            overflowY: 'auto',
            boxSizing: 'border-box',
            padding: '12px 12px 18px',
            background: 'var(--dsw-alias-bg-base, #ffffff)',
            color: 'var(--dsw-alias-label-primary, #1a1f2b)',
          },
        },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 10 } },
          h('div', { style: { fontFamily: SANS, fontSize: 12.5, fontWeight: 600 } }, '音频分析'),
          h('div', { style: { fontFamily: MONO, fontSize: 10, color: 'var(--dsw-alias-label-secondary, #5b6472)' } }, state && state.updatedAt ? `更新于 ${clock(state.updatedAt)}` : ''),
        ),
        shown ? h(Track, { data: shown, previous }) : h(Empty),
        h(Picker, {
          busy,
          note,
          folder: state ? state.folder : null,
          files: (state && state.files) || [],
          recent: (state && state.recent) || [],
          onScan: (dir) => run(`scan on ${dir}`),
          onAnalyse: (path) => run(`probe on ${path}`),
        }),
        h(Player, { preview, data: shown, busy, onLoad: () => run(`preview on ${shown.path}`) }),
        h(DeleteRow, {
          data: shown,
          busy,
          confirm: Boolean(confirm),
          onDelete: () => run(`delete on ${shown.path}`),
          onArm: () => setConfirm(shown.path),
        }),
        h(
          'div',
          { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
          h(TinyButton, { label: '复制路径', disabled: false, onClick: () => copyText(shown.path) }),
          h(TinyButton, { label: '打开所在目录', disabled: Boolean(busy), onClick: () => run(`reveal on ${shown.path}`) }),
          h(TinyButton, { label: '收进素材库', disabled: Boolean(busy), onClick: () => run(`keep on ${shown.path}`) }),
        ),
        h(Adjust, { data: shown, busy, note, onRun: (line) => run(commandFor(line)) }),
        h(Cutter, { data: shown, busy, note, onRun: (line) => run(line) }),
        h(ExportRow, {
          data: shown,
          busy,
          preset,
          onPreset: setPreset,
          onExport: (dir) => run(`export on ${dir} preset ${preset}`),
        }),
        h(CompareRow, {
          data: shown,
          compare: state ? state.compare : null,
          busy,
          onCompare: (reference) => run(`compare on ${reference}`),
        }),
        h(DuckRow, { data: shown, busy, onDuck: (trigger) => run(`duck on ${trigger}`) }),
        h(History, { rows: history, active: shown, onPick: setPicked }),
        h(
          'div',
          {
            style: {
              marginTop: 12,
              paddingTop: 8,
              borderTop: '1px solid var(--dsw-alias-border-l1, #d8dee8)',
              fontFamily: SANS,
              fontSize: 10,
              lineHeight: '15px',
              color: 'var(--dsw-alias-label-secondary, #5b6472)',
            },
          },
          '这里只显示能被数字描述的部分：电平、响度、时长、处理链。我听不到声音，听感由你判断。',
          h(
            'div',
            { style: { marginTop: 6, fontFamily: SANS, fontSize: 10.5, lineHeight: '16px' } },
            '找素材：',
            h(
              'a',
              {
                href: 'https://ear0.com/',
                target: '_blank',
                rel: 'noopener noreferrer',
                title: '打开 ear0.com（在浏览器里找音频，找到后把路径或下载好的文件贴回上面的输入框）',
                style: { color: 'var(--dsw-alias-brand-primary, #1f6feb)', textDecoration: 'none' },
              },
              'ear0.com ↗',
            ),
            h(
              'span',
              { style: { color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
              ' 找到文件后，把路径贴到上面「分析一个文件」，或点「选目录」。',
            ),
          ),
          h(
            'div',
            { style: { marginTop: 4, fontFamily: MONO, fontSize: 9, color: 'var(--dsw-alias-label-secondary, #5b6472)' } },
            `按钮通道：${inputActionsCapability(props.inputActions) ? 'inputActions' : channelName() || '无'} · inputActions:${inputActionsCapability(props.inputActions) || '无'}`,
          ),
        ),
      );
    }

    function AudioTitle() {
      return '音频分析';
    }

    return {
      // 数组形式是这版加载器唯一认的写法；把 remote 也列进来（全都要）。
      // 只声明真正硬依赖的 slots。sidebarRightTabs / sessions 都按「用到时再取」处理：
      // 写进 inject 而它们没就绪时，整个客户端插件会激活不了，表现就是「重启后标签消失」。
      inject: ['slots'],
      apply(ctx) {
        env.ctx = ctx;

        // 任何一步失败都不能让客户端插件整体激活失败（那会连累右边栏本身）。
        const guard = (label, run) => {
          try {
            const result = run();
            return result;
          } catch (error) {
            console.warn(`[dsh-audio-studio] ${label} 失败：`, error && error.message ? error.message : error);
            return null;
          }
        };

        guard('注册 tab 正文', () =>
          ctx.slots.inject('sidebar.right.pane.tab', () =>
            ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'audio-studio' }, AudioPanel),
          ),
        );
        // 标题交给 tab 定义里的 title()，不再单独占用 sidebar.right.pane.tab.title：
        // 那个 slot 可能是 single，单独注册有替换掉宿主标题渲染的风险。

        const definition = {
          id: 'audio-studio',
          kind: 'audio-studio',
          priority: 'extension',
          title: () => '音频分析',
          guide: [
            {
              id: 'audio-studio',
              order: 40,
              title: () => '音频分析',
              description: () => '看最近一次音频的电平、响度与处理链',
            },
          ],
        };

        let registered = false;
        const registerType = (tabs) => {
          if (registered || !tabs || typeof tabs.register !== 'function') return false;
          try {
            tabs.register(definition);
            registered = true;
            return true;
          } catch (error) {
            // 重复注册、kind 冲突都在这里：只留日志，不打断插件。
            console.warn('[dsh-audio-studio] 注册 tab 类型失败：', error && error.message ? error.message : error);
            registered = true;
            return false;
          }
        };

        const tabsNow = guard('取 sidebarRightTabs', () => (typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : null));
        registerType(tabsNow);

        // 关键：重启后 sidebarRightTabs 往往比这个插件晚就绪。
        // 1) 首选 ctx.inject(deps, cb)：服务一出现就回调（dsh-better-sidebar 也是这么做的）。
        if (!registered && typeof ctx.inject === 'function') {
          guard('inject sidebarRightTabs', () =>
            ctx.inject(['sidebarRightTabs'], (injected) => {
              const tabs = (injected.get && injected.get('sidebarRightTabs')) || injected.sidebarRightTabs;
              registerType(tabs);
            }),
          );
        }

        // 2) 兜底轮询：有的客户端 ctx 没有 inject，或服务是后挂的，最多试 20 次、每次 500ms。
        if (!registered) {
          let tries = 0;
          const tick = () => {
            if (registered || tries >= 20) return;
            tries += 1;
            const tabs = guard('轮询取 sidebarRightTabs', () =>
              typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : null,
            );
            if (!registerType(tabs)) setTimeout(tick, 500);
          };
          guard('启动轮询', () => setTimeout(tick, 500));
        }
      },
    };
  },
});

import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X, Download, Trash2, CheckCircle2, Settings2, Keyboard } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { isTauriRuntime } from '../db/sqlite';
import { toast } from '../store/toastStore';

interface VoicePackInfo { id: string; name: string; version: string; engine: string; totalBytes: number; active: boolean; license?: string | null; }
interface VoicePackStatus { packs: VoicePackInfo[]; activePackId: string | null; }
const EMPTY_STATUS: VoicePackStatus = { packs: [], activePackId: null };
const OFFICIAL_CATALOG = 'https://github.com/davemks258-alt/Knowledge-tools/releases/download/v1.0.0/kno-voice-pack.json';

function isEditable(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.disabled && !el.readOnly;
  if (el instanceof HTMLInputElement) return !el.disabled && !el.readOnly && !['checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'range', 'color', 'hidden'].includes(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}
function targetLabel(el: Element | null): string {
  if (!el) return '还没有选中输入框';
  const e = el as HTMLInputElement;
  return (e.getAttribute?.('aria-label') || e.getAttribute?.('placeholder') || e.getAttribute?.('name') || e.id || '当前输入框').toString().slice(0, 48);
}
function insertIntoEditable(el: Element | null, text: string): boolean {
  if (!isEditable(el) || !el.isConnected) return false;
  el.focus();
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = el.value.slice(0, start) + text + el.value.slice(end);
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, next); else el.value = next;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    try { el.setSelectionRange(start + text.length, start + text.length); } catch { /* input type may not support selection */ }
    return true;
  }
  const sel = window.getSelection();
  if (!sel) return false;
  const range = document.createRange(); range.selectNodeContents(el); range.collapse(false); sel.removeAllRanges(); sel.addRange(range);
  document.execCommand('insertText', false, text);
  return true;
}

/** Converts recorded audio to 16 kHz mono 16-bit PCM WAV in memory; nothing is written to disk by the frontend. */
async function blobToWav16k(blob: Blob): Promise<ArrayBuffer> {
  const raw = await blob.arrayBuffer();
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try { decoded = await ctx.decodeAudioData(raw); } finally { await ctx.close().catch(() => undefined); }
  const targetRate = 16000;
  if (!Number.isFinite(decoded.duration) || decoded.duration < 0.15) throw new Error('录音太短，请至少说半秒钟');
  if (decoded.duration > 125) throw new Error('单次录音最多 2 分钟');
  const length = Math.max(1, Math.ceil(decoded.duration * targetRate));
  const offline = new OfflineAudioContext(1, length, targetRate);
  const mono = offline.createBuffer(1, decoded.length, decoded.sampleRate);
  const out = mono.getChannelData(0);
  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    const data = decoded.getChannelData(ch);
    for (let i = 0; i < data.length; i++) out[i] += data[i] / decoded.numberOfChannels;
  }
  const source = offline.createBufferSource(); source.buffer = mono; source.connect(offline.destination); source.start(0);
  const rendered = await offline.startRendering();
  const data = rendered.getChannelData(0);
  const buffer = new ArrayBuffer(44 + data.length * 2); const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + data.length * 2, true); writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true); view.setUint32(28, targetRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeStr(36, 'data'); view.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) { const s = Math.max(-1, Math.min(1, data[i])); view.setInt16(44 + i * 2, s < 0 ? s * 32768 : s * 32767, true); }
  return buffer;
}

export function VoiceDock() {
  const tauri = isTauriRuntime();
  const [openPanel, setOpenPanel] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [status, setStatus] = useState<VoicePackStatus>(EMPTY_STATUS);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [lastText, setLastText] = useState('');
  const [targetLabelText, setTargetLabelText] = useState('还没有选中输入框');
  const [catalogUrl, setCatalogUrl] = useState(OFFICIAL_CATALOG);
  const targetRef = useRef<Element | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const activePack = status.packs.find(p => p.id === status.activePackId) ?? null;

  const refreshStatus = async () => {
    if (!tauri) return;
    try { setStatus(await invoke<VoicePackStatus>('voice_pack_status')); }
    catch (e) { setError(`读取语音包状态失败：${e instanceof Error ? e.message : String(e)}`); }
  };
  useEffect(() => { void refreshStatus(); }, []);
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const el = e.target;
      if (el instanceof Element && isEditable(el)) { targetRef.current = el; setTargetLabelText(targetLabel(el)); }
    };
    // Remember the editable being used BEFORE a mouse click moves focus to the mic button.
    // This also covers WebView cases where the initial focus event isn't delivered.
    const rememberActive = () => {
      const active = document.activeElement;
      if (isEditable(active)) { targetRef.current = active; setTargetLabelText(targetLabel(active)); }
    };
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('pointerdown', rememberActive, true);
    document.addEventListener('mousedown', rememberActive, true);
    return () => {
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('pointerdown', rememberActive, true);
      document.removeEventListener('mousedown', rememberActive, true);
    };
  }, []);
  const resolveTarget = (): HTMLElement | null => {
    let cur = targetRef.current;
    if (!isEditable(cur) || !cur.isConnected) {
      const active = document.activeElement;
      cur = isEditable(active) && active.isConnected ? active : null;
    }
    if (isEditable(cur)) { targetRef.current = cur; setTargetLabelText(targetLabel(cur)); return cur; }
    return null;
  };
  const clearTimers = () => {
    if (timerRef.current !== null) { window.clearInterval(timerRef.current); timerRef.current = null; }
    if (stopTimerRef.current !== null) { window.clearTimeout(stopTimerRef.current); stopTimerRef.current = null; }
  };
  const stopTracks = () => { streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null; };
  useEffect(() => () => { clearTimers(); stopTracks(); }, []);

  const transcribeAndInsert = async (blob: Blob) => {
    setBusy('正在转换音频并本地转写…'); setError('');
    try {
      const wav = await blobToWav16k(blob);
      const result = await invoke<{ text: string; packId: string; engine: string }>('voice_transcribe', { wavBytes: Array.from(new Uint8Array(wav)), language: 'auto' });
      const text = result.text.trim();
      if (!text) throw new Error('没有识别到语音内容');
      setLastText(text);
      if (insertIntoEditable(targetRef.current, text)) toast('已写入语音文字');
      else { toast('转写完成，但原输入框已不在；文字已显示在语音面板，可自行复制。', { tone: 'danger' }); }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(`转写失败：${msg}`); toast(`语音转写失败：${msg}`, { tone: 'danger' });
    } finally { setBusy(''); }
  };

  const startRecording = async () => {
    if (!tauri) { setError('语音输入需要在桌面版中使用'); return; }
    if (!resolveTarget()) { setError('请先点一下要写入文字的输入框，再点麦克风。'); return; }
    if (!activePack) { setError('还没有启用的离线语音包，请先安装并启用。'); return; }
    setError(''); setLastText('');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('当前 WebView 不支持麦克风录音');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      streamRef.current = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(t => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      recorderRef.current = rec; chunksRef.current = [];
      rec.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        clearTimers(); stopTracks(); recorderRef.current = null; setRecording(false); setElapsed(0);
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' }); chunksRef.current = [];
        void transcribeAndInsert(blob);
      };
      rec.onerror = () => { clearTimers(); stopTracks(); setRecording(false); setError('录音失败，请检查麦克风权限或设备。'); };
      rec.start(250); setRecording(true); setElapsed(0);
      const started = Date.now();
      timerRef.current = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 250);
      stopTimerRef.current = window.setTimeout(() => { if (recorderRef.current?.state === 'recording') { recorderRef.current.stop(); toast('达到 2 分钟上限，正在转写'); } }, 120000);
    } catch (e) {
      clearTimers(); stopTracks(); setRecording(false);
      setError(`无法开始录音：${e instanceof Error ? e.message : String(e)}（请检查 Windows 麦克风权限）`);
    }
  };
  const stopRecording = () => { const rec = recorderRef.current; if (rec && rec.state === 'recording') rec.stop(); };

  const useWinH = async () => {
    if (!tauri) { setError('Windows 系统听写需要在桌面版中使用'); return; }
    const dest = resolveTarget();
    if (!dest) { setError('请先点一下要写入文字的输入框，再点麦克风。'); return; }
    try {
      setError('');
      dest.focus();
      await invoke('voice_start_win_h');
      setOpenPanel(false);
      toast('已发送 Win+H。系统听写由 Microsoft 在线服务处理；若未出现，请改用离线 Whisper 语音包。');
    } catch (e) { setError(`启动 Windows 系统听写失败：${e instanceof Error ? e.message : String(e)}。请改用离线语音包。`); }
  };

  const importZip = async () => {
    if (!tauri) { setError('本地语音包导入需要在桌面版中使用'); return; }
    try {
      const selected = await open({ multiple: false, directory: false, title: '导入离线语音包 zip', filters: [{ name: 'KNO 离线语音包（zip）', extensions: ['zip'] }] });
      if (!selected || Array.isArray(selected)) return;
      setBusy('正在校验并安装语音包…'); setError('');
      const info = await invoke<VoicePackInfo>('voice_pack_install_zip', { zipPath: selected });
      await refreshStatus(); toast(`已安装语音包：${info.name} ${info.version}`);
    } catch (e) { setError(`导入失败：${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(''); }
  };
  const downloadPack = async (url = catalogUrl) => {
    if (!tauri) { setError('下载语音包需要在桌面版中使用'); return; }
    if (!url.trim()) { setError('请填写官方语音包目录地址'); return; }
    setBusy('正在下载并校验官方语音包（约 200 MB 级，请保持网络）…'); setError('');
    try {
      const info = await invoke<VoicePackInfo>('voice_pack_download_install', { catalogUrl: url.trim() });
      await refreshStatus(); toast(`官方语音包已安装：${info.name} ${info.version}`);
    } catch (e) { setError(`下载安装失败：${e instanceof Error ? e.message : String(e)}。可以点「重试」，或下载 zip 后用「导入本地 zip」。`); }
    finally { setBusy(''); }
  };
  const togglePack = async (p: VoicePackInfo) => {
    setBusy(''); setError('');
    try { setStatus(await invoke<VoicePackStatus>('voice_pack_set_enabled', { id: p.id, enabled: !p.active })); }
    catch (e) { setError(`切换语音包失败：${e instanceof Error ? e.message : String(e)}`); }
  };
  const uninstallPack = async (p: VoicePackInfo) => {
    setError('');
    try { setStatus(await invoke<VoicePackStatus>('voice_pack_uninstall', { id: p.id })); toast(`已卸载语音包：${p.name}`); }
    catch (e) { setError(`卸载失败：${e instanceof Error ? e.message : String(e)}`); }
  };

  if (!tauri) return null;
  return (
    <>
      <div className="voice-dock" data-voice-dock>
        <button type="button" id="voice-dock-btn" className={`voice-fab${recording ? ' recording' : ''}`} aria-label="语音输入" title="语音输入：先点输入框，再点这里" onClick={() => { resolveTarget(); setOpenPanel(v => !v); setError(''); void refreshStatus(); }}>
          <Mic size={19} />
        </button>
        {openPanel && (
          <div className="card voice-panel" role="dialog" aria-label="语音输入" id="voice-panel">
            <div className="between" style={{ marginBottom: 6 }}>
              <b>语音输入</b>
              <button type="button" className="icon-btn" aria-label="关闭语音面板" onClick={() => setOpenPanel(false)}><X size={15} /></button>
            </div>
            <div className="t-cap voice-target">写入位置：<b>{targetLabelText}</b></div>
            {activePack ? (
              <>
                <div className="voice-pack-line"><CheckCircle2 size={14} /> 离线包已启用：<b>{activePack.name}</b> {activePack.version}</div>
                <button type="button" id="voice-start-record" className={`btn btn-brand ${recording ? 'btn-danger' : ''}`} style={{ width: '100%', justifyContent: 'center' }} disabled={!!busy} onClick={() => recording ? stopRecording() : void startRecording()}>
                  {recording ? <Square size={15} /> : <Mic size={15} />} {recording ? `停止并转写（${elapsed}s / 120s）` : '开始录音（本机离线转写）'}
                </button>
                <div className="t-cap">单次最多 2 分钟 · 中英文自动识别 · 音频只交给本机 Whisper，临时文件用完即删。</div>
              </>
            ) : (
              <>
                <div className="t-cap">还没有启用的离线语音包。可以先安装离线包，或用 Windows 自带系统听写。</div>
                <button type="button" id="voice-open-manager" className="btn btn-brand" style={{ width: '100%', justifyContent: 'center' }} onClick={() => { setManagerOpen(true); setOpenPanel(false); }}><Download size={15} /> 安装离线语音包</button>
              </>
            )}
            {busy && <div className="voice-busy">{busy}</div>}
            {error && <div className="voice-error" id="voice-error">{error}</div>}
            {lastText && <div className="voice-last"><div className="t-cap">最近转写：</div><div className="voice-last-text">{lastText}</div></div>}
            <div className="voice-actions-row">
              <button type="button" id="voice-win-h" className="btn btn-sm btn-quiet" onClick={() => void useWinH()}><Keyboard size={14} /> {activePack ? '改用 Windows 听写（Win+H）' : '用 Windows 听写（Win+H）'}</button>
              <button type="button" className="btn btn-sm btn-quiet" onClick={() => { setManagerOpen(true); setOpenPanel(false); }}><Settings2 size={14} /> 语音包管理</button>
            </div>
            <div className="t-cap voice-note">Windows 听写由 Microsoft 在线服务处理，依赖系统版本、语言包和网络；离线 Whisper 音频不出本机。</div>
          </div>
        )}
      </div>
      {managerOpen && (
        <div className="modal-bg voice-modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) setManagerOpen(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="语音包管理">
            <div className="modal-head">
              <div><div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>VOICE PACKS</div><h2 className="t-sec m-0">离线语音包管理</h2></div>
              <button type="button" className="icon-btn" aria-label="关闭语音包管理" onClick={() => setManagerOpen(false)}><X size={16} /></button>
            </div>
            <div className="t-meta" style={{ marginBottom: 10 }}>官方语音包是可选的离线数据包（约 200 MB 级：whisper.cpp + 量化多语言 small 模型 + 清单 + 许可证），主安装包保持轻量。安装后无需账号、无需 API Key，录音与转写全程在本机。</div>
            {status.packs.length === 0 && <div className="section-inset t-cap" style={{ marginBottom: 10 }}>还没有安装离线语音包。可以下载官方包，或导入本地 zip。</div>}
            {status.packs.map(p => (
              <div key={p.id} className="voice-pack-card" data-voice-pack={p.id}>
                <div className="between" style={{ gap: 8 }}>
                  <div><b>{p.name}</b> <span className="pill pill-info">v{p.version}</span> {p.active && <span className="pill pill-ok">已启用</span>}</div>
                  <div className="row" style={{ gap: 5 }}>
                    <button type="button" className="btn btn-sm" data-voice-enable={p.id} onClick={() => void togglePack(p)}>{p.active ? '停用' : '启用'}</button>
                    <button type="button" className="btn btn-sm btn-quiet" data-voice-uninstall={p.id} onClick={() => void uninstallPack(p)}><Trash2 size={13} /> 卸载</button>
                  </div>
                </div>
                <div className="t-cap">引擎：{p.engine} · 占用约 {(p.totalBytes / 1024 / 1024).toFixed(1)} MB{p.license ? ` · 许可证：${p.license}` : ''}</div>
              </div>
            ))}
            {busy && <div className="voice-busy">{busy}</div>}
            {error && <div className="voice-error">{error}</div>}
            <div className="section-inset" style={{ marginTop: 10 }}>
              <div className="t-card" style={{ fontSize: 13, marginBottom: 6 }}>本地 zip 导入</div>
              <div className="row-wrap" style={{ gap: 8 }}><button type="button" id="voice-import-zip" className="btn btn-sm btn-brand" onClick={() => void importZip()} disabled={!!busy}>选择语音包 zip 并安装</button><span className="t-cap">会校验清单内每个文件的 SHA-256 与大小；拒绝未知文件、越界路径或超过 600 MB 的包。</span></div>
            </div>
            <div className="section-inset" style={{ marginTop: 10 }}>
              <div className="t-card" style={{ fontSize: 13, marginBottom: 6 }}>官方语音包下载安装</div>
              <label className="field-lbl">官方目录地址（v1.0.0 发布后提供；也可填镜像 / 本机测试地址）
                <input id="voice-catalog-url" className="input" value={catalogUrl} onChange={e => setCatalogUrl(e.target.value)} />
              </label>
              <div className="row-wrap" style={{ gap: 8 }}><button type="button" id="voice-download-install" className="btn btn-sm btn-brand" disabled={!!busy} onClick={() => void downloadPack()}><Download size={14} /> 下载并安装官方语音包</button>{error && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void downloadPack()}>重试</button>}</div>
              <div className="t-cap" style={{ marginTop: 4 }}>下载前校验 zip 的 SHA-256，再校验包内文件；如果官方发布地址暂时不可用，错误会保留在这里，不会静默失败。</div>
            </div>
            <div className="section-inset" style={{ marginTop: 10 }}>
              <div className="t-card" style={{ fontSize: 13, marginBottom: 4 }}>Windows 系统听写（Win+H）</div>
              <div className="t-cap">免下载的快捷入口：先点输入框，再点语音按钮 → 用 Windows 听写（Win+H）。语音由 Microsoft 在线服务处理，依赖 Windows 版本、语言包、在线语音设置与网络；界面和准确率不受本软件控制。失败时请改用本页安装的离线 Whisper 语音包。</div>
            </div>
            <div className="modal-actions"><button type="button" className="btn btn-quiet" onClick={() => setManagerOpen(false)}>关闭</button></div>
          </div>
        </div>
      )}
    </>
  );
}

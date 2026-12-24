import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Clock3, ExternalLink, Lightbulb, PlayCircle, Trash2 } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import {
  addVideoTimestamp, deleteVideoTimestamp, listVideoTimestamps, updateReadingPosition,
  type LibrarySource, type VideoTimestamp,
} from '../db/library';
import { buildVideoEmbedUrl, formatTimestamp, parseTimestamp, parseVideoUrl } from '../lib/video';
import { Icon } from './Icon';

export function VideoWorkspace({ source, initialTime, onBack }: { source: LibrarySource; initialTime?: string; onBack: () => void }) {
  const nodes = useAppStore(s => s.nodes);
  const parsedMeta = useMemo(() => {
    if (source.meta?.videoId && source.meta?.platform) {
      return { platform: source.meta.platform as 'youtube' | 'bilibili', videoId: String(source.meta.videoId) };
    }
    return null;
  }, [source]);
  const parsedUrl = useMemo(() => parseVideoUrl(source.url), [source.url]);
  const platform = parsedMeta?.platform ?? parsedUrl?.platform ?? null;
  const videoId = parsedMeta?.videoId ?? parsedUrl?.videoId ?? null;

  const startSecond = useMemo(() => {
    const t = initialTime || source.lastLocator || '';
    return parseTimestamp(t) ?? 0;
  }, [initialTime, source.lastLocator]);
  const [currentSec, setCurrentSec] = useState(startSecond);
  const [reloadKey, setReloadKey] = useState(0);
  const [stamps, setStamps] = useState<VideoTimestamp[]>([]);
  const [loadingStamps, setLoadingStamps] = useState(true);
  const [timeInput, setTimeInput] = useState('');
  const [note, setNote] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const timeRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingStamps(true);
    listVideoTimestamps(source.id).then(rows => {
      if (!cancelled) { setStamps(rows); setLoadingStamps(false); }
    }).catch(e => {
      console.error('[video stamps load]', e);
      if (!cancelled) { setLoadingStamps(false); toast(`读取时间戳失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' }); }
    });
    return () => { cancelled = true; };
  }, [source.id]);

  const jumpTo = (seconds: number, persist = true) => {
    const sec = Math.max(0, Math.floor(seconds));
    setCurrentSec(sec);
    setReloadKey(k => k + 1);
    if (persist) void updateReadingPosition(source.id, formatTimestamp(sec), 0).catch(e => console.error('[video position]', e));
  };

  const useCurrentJumpPoint = () => {
    const text = formatTimestamp(currentSec);
    setTimeInput(text);
    setError('');
    timeRef.current?.focus();
  };

  const submitStamp = async () => {
    setError('');
    const sec = parseTimestamp(timeInput);
    if (sec === null) {
      setError('时间戳格式应为 mm:ss 或 hh:mm:ss（分钟、秒为 00–59）');
      timeRef.current?.focus();
      return;
    }
    if (!note.trim()) {
      setError('请写一句这条时间戳讲了什么');
      return;
    }
    setSaving(true);
    try {
      const created = await addVideoTimestamp(source.id, source.title, timeInput, note, nodeId);
      setStamps(prev => [...prev, created].sort((a, b) => a.timeSec - b.timeSec));
      setTimeInput(''); setNote(''); setNodeId('');
      toast(nodeId ? '已保存时间戳笔记，并挂到知识节点作为出处' : '已保存时间戳笔记');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const removeStamp = async (stamp: VideoTimestamp) => {
    const ok = await confirmAction({
      title: '删除这条时间戳笔记？',
      message: `确定删除 ${stamp.time} 的这条时间戳笔记吗？`,
      detail: '删除后，网课里对应的时间戳和它在知识节点上的出处证据会一并移除。此操作不能撤销。',
      confirmLabel: '删除时间戳笔记',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteVideoTimestamp(stamp.id);
      setStamps(prev => prev.filter(s => s.id !== stamp.id));
      toast('已删除时间戳笔记');
    } catch (e) {
      toast(`删除失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };

  if (!platform || !videoId) {
    return (
      <div className="reader-page">
        <div className="card reader-head">
          <button type="button" id="video-back" className="btn btn-sm btn-quiet" onClick={onBack}><Icon icon={ArrowLeft} /> 书架</button>
          <h1 className="reader-title">{source.title}</h1>
        </div>
        <div className="card reader-state"><div className="pill pill-warn">无法识别视频链接</div><div>请返回书架删除并重新添加 B 站 BV 号链接或 YouTube 视频链接。</div></div>
      </div>
    );
  }

  const embedUrl = buildVideoEmbedUrl(platform, videoId, currentSec);
  const parsedInputSec = timeInput ? parseTimestamp(timeInput) : null;
  const currentValid = timeInput ? parsedInputSec !== null : null;

  return (
    <div className="reader-page">
      <div className="card reader-head">
        <div className="reader-head-left">
          <button type="button" id="video-back" className="btn btn-sm btn-quiet" onClick={onBack}><Icon icon={ArrowLeft} /> 书架</button>
          <div className="reader-title-wrap">
            <div className="eyebrow" style={{ marginBottom: 2 }}>M2 · 网课仓 · {platform === 'youtube' ? 'YouTube' : 'B 站'}</div>
            <h1 className="reader-title">{source.title}</h1>
          </div>
        </div>
        <div className="reader-head-actions">
          <span className="pill pill-info"><Icon icon={Clock3} size={13} /> 从 {formatTimestamp(currentSec)} 开始</span>
          <a className="btn btn-sm" href={source.url} target="_blank" rel="noreferrer"><Icon icon={ExternalLink} /> 打开原链接</a>
        </div>
      </div>

      <div className="video-layout">
        <div className="card video-main">
          <div className="video-frame">
            <iframe
              key={`${source.id}-${reloadKey}-${currentSec}`}
              src={embedUrl}
              title={`${source.title} 内嵌播放器`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
          <div className="video-controls">
            <div className="row-wrap">
              <button type="button" className="btn btn-sm" onClick={() => jumpTo(currentSec)}><Icon icon={PlayCircle} /> 从 {formatTimestamp(currentSec)} 重新播放</button>
              <button type="button" className="btn btn-sm" onClick={() => jumpTo(0)}>回到开头</button>
            </div>
            <span className="t-cap">点击右侧时间戳会重新加载内嵌播放器并跳到该秒。需要联网；若首次加载失败（个别平台会限流），先点「重新播放」重试，或点右上角「打开原链接」。</span>
          </div>
          {platform === 'bilibili' && <div className="t-cap" style={{ padding: '0 18px 14px' }}>B 站播放器使用 BV 号：{videoId}。若视频作者关闭了嵌入权限，也会无法播放。</div>}
        </div>

        <aside className="card video-side">
          <div className="card-head">
            <div className="t-card">时间戳笔记</div>
            <span className="pill">{stamps.length} 条</span>
          </div>
          <div className="video-add-box">
            <div className="field-lbl">时间戳
              <div className="row" style={{ gap: 6 }}>
                <input
                  ref={timeRef}
                  id="video-time"
                  className={`input mono${timeInput && currentValid === false ? ' input-invalid' : ''}`}
                  placeholder="如 04:12 或 1:02:03"
                  value={timeInput}
                  onChange={e => { setTimeInput(e.target.value); setError(''); }}
                  aria-invalid={timeInput ? currentValid === false : undefined}
                />
                <button type="button" className="btn btn-sm" onClick={useCurrentJumpPoint} title="把当前播放器跳转点填入时间戳">填入跳转点</button>
              </div>
              {timeInput && currentValid === false && <span className="t-cap" style={{ color: 'var(--sem-danger)' }}>格式不对：只接受 mm:ss 或 hh:mm:ss，秒和分钟须为 00–59。</span>}
              {timeInput && parsedInputSec !== null && <span className="t-cap" style={{ color: 'var(--sem-ok)' }}>将保存为 {formatTimestamp(parsedInputSec)}</span>}
            </div>
            <label className="field-lbl">这一段讲了什么？
              <textarea id="video-note" className="textarea" style={{ minHeight: 58 }} placeholder="例如：反向传播本质是链式法则…" value={note} onChange={e => { setNote(e.target.value); setError(''); }} />
            </label>
            <label className="field-lbl">挂到知识节点（计入出处证据）
              <select id="video-node" className="select" value={nodeId} onChange={e => setNodeId(e.target.value)}>
                <option value="">暂不关联</option>
                {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
              </select>
            </label>
            {error && <div className="t-cap" style={{ color: 'var(--sem-danger)' }}>{error}</div>}
            <button type="button" id="video-stamp-add" className="btn btn-brand btn-sm" disabled={saving} onClick={submitStamp}><Icon icon={Clock3} /> {saving ? '保存中…' : '保存时间戳'}</button>
          </div>

          <div className="video-stamps">
            {stamps.map(stamp => {
              const node = nodes.find(n => n.id === stamp.nodeId);
              return (
                <div className={`video-stamp${stamp.timeSec === currentSec ? ' active' : ''}`} key={stamp.id}>
                  <div className="between">
                    <button type="button" className="time-pill mono" onClick={() => jumpTo(stamp.timeSec)} title="跳转到这一秒">{stamp.time}</button>
                    <button type="button" className="icon-btn" aria-label="删除时间戳" onClick={() => removeStamp(stamp)}><Icon icon={Trash2} size={14} /></button>
                  </div>
                  <div className="video-stamp-note">{stamp.note}</div>
                  {node ? <button type="button" className="pill pill-info">{node.title}</button> : <span className="pill">未关联节点</span>}
                </div>
              );
            })}
            {loadingStamps && <div className="t-cap">读取中…</div>}
            {!loadingStamps && !stamps.length && <div className="empty" style={{ padding: '18px 4px', fontSize: 12.5 }}>还没有时间戳。播放时记下关键秒数，以后一点就回到那里。</div>}
          </div>
          <div className="section-inset reader-tip">
            <b><Icon icon={Lightbulb} size={13} /> 时间戳也是出处证据</b><br />
            <span className="t-cap">选择知识节点后保存，该节点右侧的出处证据就会多一条网课时间戳，点它可直接回到这个视频。</span>
          </div>
        </aside>
      </div>
    </div>
  );
}

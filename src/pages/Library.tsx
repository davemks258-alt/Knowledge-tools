import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Clock3, Film, FolderOpen, LoaderCircle, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { isTauriRuntime } from '../db/sqlite';
import {
  listSources, importBookFromFilePicker, createVideoSource, getSource, listVideoTimestamps,
  type LibrarySource,
} from '../db/library';
import { parseVideoUrl } from '../lib/video';
import { prettyLocator } from '../lib/locator';
import { toast } from '../store/toastStore';
import { useReaderStore } from '../store/readerStore';
import { BookReader } from '../components/BookReader';
import { VideoWorkspace } from '../components/VideoWorkspace';
import { Icon } from '../components/Icon';

interface ActiveSession {
  source: LibrarySource;
  locator: string;
  nonce: number;
}

function formatLabel(source: LibrarySource): string {
  if (source.type === 'video') {
    const platform = source.meta?.platform ?? parseVideoUrl(source.url)?.platform;
    return platform === 'bilibili' ? 'B 站' : 'YouTube';
  }
  if (source.type === 'book') return 'V2 内嵌书';
  return String(source.meta?.format || source.type || '').toUpperCase();
}

function VideoAddModal({ onClose, onCreated }: { onClose: () => void; onCreated: (source: LibrarySource) => void }) {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const parsed = useMemo(() => parseVideoUrl(url), [url]);
  const submit = async () => {
    setError('');
    const p = parseVideoUrl(url);
    if (!p) {
      setError('只认识 B 站 BV 链接（如 https://www.bilibili.com/video/BV...）和 YouTube 视频链接');
      return;
    }
    setSaving(true);
    try {
      const source = await createVideoSource({ title: title.trim() || `${p.label} 网课`, url: p.canonicalUrl, videoId: p.videoId, platform: p.platform, label: p.label });
      toast('已添加到网课仓');
      onCreated(source);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="添加网课">
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>M2 · 网课仓</div>
            <h2 className="t-sec m-0">添加一节网课</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭添加网课" onClick={onClose}>✕</button>
        </div>
        <div className="form-stack">
          <label className="field-lbl">视频链接
            <input id="video-add-url" className="input" autoFocus placeholder="https://www.bilibili.com/video/BV… 或 https://www.youtube.com/watch?v=…" value={url} onChange={e => { setUrl(e.target.value); setError(''); }} />
          </label>
          {url && (
            <div className={`section-inset${parsed ? '' : ' invalid-box'}`} style={{ fontSize: 12.5 }}>
              {parsed ? (
                <span><span className="pill pill-ok">{parsed.label}</span> 已识别视频 ID：<b className="mono">{parsed.videoId}</b></span>
              ) : (
                <span style={{ color: 'var(--sem-danger)' }}>还识别不了这个链接。请粘贴 B 站完整视频页（含 BV 号）或 YouTube 视频页。</span>
              )}
            </div>
          )}
          <label className="field-lbl">标题（可留空，自动用平台名）
            <input id="video-add-title" className="input" placeholder="例如：线性代数的本质 03" value={title} onChange={e => setTitle(e.target.value)} />
          </label>
          {error && <div className="t-cap" style={{ color: 'var(--sem-danger)' }}>{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>取消</button>
            <button type="button" id="video-add-submit" className="btn btn-brand" disabled={saving || !parsed} onClick={submit}><Icon icon={Plus} /> {saving ? '保存中…' : '添加到网课仓'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Library() {
  const desktop = isTauriRuntime();
  const target = useReaderStore(s => s.target);
  const clearTarget = useReaderStore(s => s.clearTarget);
  const [sources, setSources] = useState<LibrarySource[]>([]);
  const [loading, setLoading] = useState(desktop);
  const [loadError, setLoadError] = useState('');
  const [active, setActive] = useState<ActiveSession | null>(null);
  const [importing, setImporting] = useState(false);
  const [addVideoOpen, setAddVideoOpen] = useState(false);
  const [stampCounts, setStampCounts] = useState<Record<string, number>>({});

  const refresh = useCallback(async () => {
    try {
      const rows = await listSources();
      setSources(rows);
      setLoadError('');
    } catch (e) {
      console.error('[library] list failed', e);
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!desktop) { setLoading(false); return; }
    void refresh();
  }, [desktop, refresh]);

  // Stamp counts are only decorative on shelf cards; read them after the shelf list changes.
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    const videos = sources.filter(s => s.type === 'video');
    (async () => {
      const counts: Record<string, number> = {};
      for (const v of videos) {
        try { counts[v.id] = (await listVideoTimestamps(v.id)).length; } catch { counts[v.id] = 0; }
      }
      if (!cancelled) setStampCounts(counts);
    })();
    return () => { cancelled = true; };
  }, [desktop, sources]);

  // Evidence → "回原文"/"回看时间戳" hands off a source id + locator through readerStore.
  useEffect(() => {
    if (!target || !desktop) return;
    let cancelled = false;
    (async () => {
      try {
        const source = await getSource(target.sourceId);
        if (cancelled) return;
        if (!source) {
          toast('找不到对应的出处，可能已经被删除', { tone: 'danger' });
        } else {
          setActive({ source, locator: target.locator || '', nonce: target.nonce });
          void refresh();
        }
      } catch (e) {
        toast(`打不开出处：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
      } finally {
        if (!cancelled) clearTarget();
      }
    })();
    return () => { cancelled = true; };
    // Only a new handoff (nonce) should re-run this; refreshing the shelf list must not cancel opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.nonce, desktop]);

  const exitReader = async () => {
    setActive(null);
    await refresh();
  };

  const handleImportBook = async () => {
    setImporting(true);
    try {
      const source = await importBookFromFilePicker();
      if (source) {
        await refresh();
        toast(`已导入《${source.title}》，原件已按 SHA-256 存入本机资料目录`);
        setActive({ source, locator: '', nonce: Date.now() });
      }
    } catch (e) {
      toast(`导入电子书失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    } finally {
      setImporting(false);
    }
  };

  if (active) {
    if (active.source.type === 'video') {
      return <VideoWorkspace key={`${active.source.id}:${active.nonce}`} source={active.source} initialTime={active.locator} onBack={() => { void exitReader(); }} />;
    }
    return <BookReader key={`${active.source.id}:${active.nonce}`} source={active.source} initialLocator={active.locator} onBack={() => { void exitReader(); }} />;
  }

  const books = sources.filter(s => s.type !== 'video');
  const videos = sources.filter(s => s.type === 'video');
  const migratedBooks = books.filter(s => s.type === 'book').length;
  const migratedVideos = videos.filter(s => !s.meta?.videoId).length;
  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">资料 · 书架与网课</div>
          <h1 className="t-title">资料</h1>
          <div className="t-meta" style={{ maxWidth: '66ch', marginTop: 4 }}>
            从原文划出摘录，记住页码/章节位置，再回到知识节点做总结；网课时间戳同样可以回看并作为出处证据。
          </div>
        </div>
        {desktop && (
          <div className="page-head-actions">
            <button type="button" id="import-book-btn" className="btn" disabled={importing} onClick={handleImportBook}>
              <Icon icon={importing ? LoaderCircle : FolderOpen} className={importing ? 'spin' : ''} /> {importing ? '导入中…' : '导入电子书'}
            </button>
            <button type="button" id="add-video-btn" className="btn btn-brand" onClick={() => setAddVideoOpen(true)}><Icon icon={Plus} /> 添加网课</button>
          </div>
        )}
      </div>

      {!desktop && (
        <div className="card placeholder-card">
          <div className="placeholder-icon"><Icon icon={BookOpen} size={24} /></div>
          <div className="pill pill-warn" style={{ marginBottom: 8 }}>需要 Tauri 桌面版</div>
          <h2 className="t-sec">M2 阅读与网课仓已接入 SQLite</h2>
          <p className="t-meta" style={{ maxWidth: '50ch', margin: '8px auto 14px' }}>
            浏览器预览没有本机数据库和文件读取权限。请打开已构建的「知工 KNO-OS」桌面窗口，资料页会显示书架、网课仓、摘录与涂鸦。
          </p>
          <span className="t-cap">PDF / EPUB / TXT / MD 精读台 · B 站 / YouTube 时间戳 · 归一化涂鸦撤销重做</span>
        </div>
      )}

      {desktop && loadError && (
        <div className="card reader-state">
          <div className="pill pill-warn">读取资料失败</div>
          <div>{loadError}</div>
          <button type="button" className="btn btn-sm" onClick={() => { setLoading(true); void refresh(); }}><Icon icon={RefreshCw} /> 重试</button>
        </div>
      )}

      {desktop && loading && (
        <div className="card reader-state"><Icon icon={LoaderCircle} size={24} className="spin" /><div>正在读取书架与网课仓…</div></div>
      )}

      {desktop && !loading && !loadError && (
        <>
          <section className="shelf-section">
            <div className="shelf-head">
              <div>
                <h2 className="t-sec m-0">书架 <span className="shelf-count">{books.length}</span></h2>
                <div className="t-cap">PDF / EPUB / TXT / MD 原件按 SHA-256 外置保存{books.length ? '；V2 已迁移的电子书会直接出现在这里' : ''}。</div>
              </div>
              {migratedBooks > 0 && <span className="pill pill-info"><Icon icon={Sparkles} size={13} /> 已从 V2 无损迁入 {migratedBooks} 本</span>}
            </div>
            {books.length ? (
              <div className="shelf-grid">
                {books.map(book => (
                  <article className="card shelf-card book" key={book.id} data-source-id={book.id}>
                    <div className="shelf-card-top">
                      <div className="shelf-icon"><Icon icon={BookOpen} size={22} /></div>
                      <span className="pill pill-info">{formatLabel(book)}</span>
                    </div>
                    <div className="shelf-title">{book.title}</div>
                    <div className="shelf-meta t-cap">
                      {book.author || (book.type === 'book' ? 'V2 迁移内嵌章节' : '本机外置文件')}
                      {Array.isArray(book.meta?.chapters) ? ` · ${book.meta.chapters.length} 章` : ''}
                    </div>
                    <div className="shelf-progress"><div style={{ width: `${Math.round(Math.max(0, Math.min(1, book.progress)) * 100)}%` }} /></div>
                    <div className="between shelf-foot">
                      <span className="t-cap">{book.progress > 0 ? `上次读到 ${prettyLocator(book.lastLocator) || '…'} · ${Math.round(book.progress * 100)}%` : '尚未开始'}</span>
                      <button type="button" className="btn btn-sm btn-brand shelf-open" onClick={() => setActive({ source: book, locator: '', nonce: Date.now() })}>
                        {book.progress > 0 ? '继续阅读' : '开始阅读'}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="card empty-shelf">
                <div className="placeholder-icon"><Icon icon={BookOpen} size={22} /></div>
                <div><b>书架还是空的</b><br /><span className="t-cap">点右上角「导入电子书」选择 PDF / EPUB / TXT / MD；也可以先在个人中心导入 V2 备份，迁移过来的示范书会出现在这里。</span></div>
              </div>
            )}
          </section>

          <section className="shelf-section">
            <div className="shelf-head">
              <div>
                <h2 className="t-sec m-0">网课仓 <span className="shelf-count">{videos.length}</span></h2>
                <div className="t-cap">B 站 BV 视频与 YouTube 视频内嵌播放；每个时间戳都是一个可回看的出处。</div>
              </div>
              {migratedVideos > 0 && <span className="pill pill-info"><Icon icon={Sparkles} size={13} /> 已从 V2 无损迁入 {migratedVideos} 节</span>}
            </div>
            {videos.length ? (
              <div className="shelf-grid">
                {videos.map(video => (
                  <article className="card shelf-card video" key={video.id} data-source-id={video.id}>
                    <div className="shelf-card-top">
                      <div className="shelf-icon video"><Icon icon={Film} size={22} /></div>
                      <span className="pill pill-info">{formatLabel(video)}</span>
                    </div>
                    <div className="shelf-title">{video.title}</div>
                    <div className="shelf-meta t-cap">{video.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 52)}</div>
                    <div className="between shelf-foot">
                      <span className="pill"><Icon icon={Clock3} size={13} /> 时间戳 {stampCounts[video.id] ?? 0} 条</span>
                      <button type="button" className="btn btn-sm btn-brand shelf-open" onClick={() => setActive({ source: video, locator: '', nonce: Date.now() })}>打开网课</button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="card empty-shelf">
                <div className="placeholder-icon"><Icon icon={Film} size={22} /></div>
                <div><b>网课仓还是空的</b><br /><span className="t-cap">点右上角「添加网课」，粘贴 B 站 BV 视频链接或 YouTube 链接，即可内嵌播放并做时间戳笔记。</span></div>
              </div>
            )}
          </section>

          <div className="section-inset t-cap" style={{ lineHeight: 1.8 }}>
            <b>小提示：</b>阅读进度与涂鸦按页/章节保存在本机；摘录会记住出处和位置，可回跳。扫描版 PDF 没有文本层时，只能在页面上涂鸦，无法直接划选图片里的字。
          </div>
        </>
      )}

      {addVideoOpen && (
        <VideoAddModal
          onClose={() => setAddVideoOpen(false)}
          onCreated={source => { setAddVideoOpen(false); void refresh().then(() => setActive({ source, locator: '', nonce: Date.now() })); }}
        />
      )}
    </div>
  );
}

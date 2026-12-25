import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import {
  ArrowLeft, ChevronLeft, ChevronRight, Highlighter, LoaderCircle, Minus, MoreHorizontal, PenLine, Plus, Redo2, Trash2, Undo2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import {
  readStoredSource, listAnnotations, replaceAnnotations, updateReadingPosition,
  type LibrarySource, type BookChapter, type Stroke,
} from '../db/library';
import { chapterLocator, parseLocator, pdfLocator, prettyLocator } from '../lib/locator';
import { Icon } from './Icon';
import { RichTextEditor } from './RichTextEditor';
import { RichText } from '../lib/richText';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const DOODLE_COLORS = ['#2F5D50', '#D64545', '#1F6FEB', '#E69A1F', '#20201D'];
const DOODLE_WIDTHS = [2, 4, 7];
const ALLOWED_TAGS = [
  'p', 'div', 'span', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote',
  'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's', 'a', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'sup', 'sub',
];

function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['href', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false,
  });
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function textToHtml(text: string): string {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  if (!blocks.length) return '<p></p>';
  return blocks.map(block => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`).join('');
}

function resolveZipPath(baseDir: string, href: string): string {
  const parts = (baseDir + href).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

async function parseEpubChapters(buffer: ArrayBuffer): Promise<BookChapter[]> {
  const zip = await JSZip.loadAsync(buffer);
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) throw new Error('EPUB 缺少 META-INF/container.xml');
  const containerXml = await containerFile.async('string');
  const containerDoc = new DOMParser().parseFromString(containerXml, 'application/xml');
  const rootPath = containerDoc.querySelector('rootfile')?.getAttribute('full-path');
  if (!rootPath) throw new Error('EPUB 找不到 OPF 清单');
  const baseDir = rootPath.includes('/') ? rootPath.slice(0, rootPath.lastIndexOf('/') + 1) : '';
  const opfFile = zip.file(rootPath);
  if (!opfFile) throw new Error('EPUB 找不到 OPF 文件');
  const opfDoc = new DOMParser().parseFromString(await opfFile.async('string'), 'application/xml');
  const manifest = new Map<string, string>();
  opfDoc.querySelectorAll('manifest > item').forEach(item => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) manifest.set(id, href);
  });
  const spine = Array.from(opfDoc.querySelectorAll('spine > itemref')).map(el => el.getAttribute('idref')).filter(Boolean) as string[];
  const chapters: BookChapter[] = [];
  for (const idref of spine) {
    const href = manifest.get(idref);
    if (!href) continue;
    const path = resolveZipPath(baseDir, decodeURIComponent(href));
    const file = zip.file(path) ?? zip.file(decodeURIComponent(path));
    if (!file) continue;
    const xml = await file.async('string');
    let doc = new DOMParser().parseFromString(xml, 'application/xhtml+xml');
    if (doc.querySelector('parsererror') || !doc.querySelector('body')) {
      doc = new DOMParser().parseFromString(xml, 'text/html');
    }
    const body = doc.querySelector('body');
    if (!body) continue;
    const title = (body.querySelector('h1, h2, h3')?.textContent ?? '').trim() || `第 ${chapters.length + 1} 章`;
    const html = sanitizeHtml(body.innerHTML);
    if (!html.trim()) continue;
    chapters.push({ title, html });
  }
  if (!chapters.length) throw new Error('EPUB 没有解析到可读章节');
  return chapters;
}

function scrollToTextOffset(container: HTMLElement, offset: number): void {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let remaining = Math.max(0, offset);
  let node: Node | null = walker.nextNode();
  while (node) {
    const text = node.textContent ?? '';
    if (remaining <= text.length) {
      const range = document.createRange();
      const start = Math.min(remaining, Math.max(0, text.length - 1));
      range.setStart(node, start);
      range.setEnd(node, Math.min(start + 1, text.length));
      const parent = node.parentElement;
      if (parent) parent.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    remaining -= text.length;
    node = walker.nextNode();
  }
}

interface SelectionInfo {
  text: string;
  locator: string;
}

interface ExcerptDraft {
  quote: string;
  locator: string;
}

function ReaderExcerptModal({ sourceId, sourceTitle, draft, onClose }: { sourceId: string; sourceTitle: string; draft: ExcerptDraft; onClose: () => void }) {
  const nodes = useAppStore(s => s.nodes);
  const addExcerpt = useAppStore(s => s.addExcerpt);
  const [quote, setQuote] = useState(draft.quote);
  const [paraphrase, setParaphrase] = useState('');
  const [showParaphrase, setShowParaphrase] = useState(true);
  const [nodeId, setNodeId] = useState('');
  const [error, setError] = useState('');
  const save = () => {
    if (!quote.trim()) {
      setError('摘录原文不能为空');
      return;
    }
    addExcerpt({
      quote: quote.trim(), paraphrase: paraphrase.trim(), showParaphrase, sourceTitle, locator: draft.locator, nodeId, sourceId,
    });
    onClose();
  };
  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="从原文摘录">
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>M2 · 划词摘录</div>
            <h2 className="t-sec m-0">把这段收成一张摘录卡</h2>
          </div>
          <span className="pill pill-info">{prettyLocator(draft.locator)}</span>
        </div>
        <div className="form-stack">
          <div className="t-cap">出处：{sourceTitle}</div>
          <label className="field-lbl">原文摘录
            <textarea id="reader-excerpt-quote" className="textarea" value={quote} onChange={e => setQuote(e.target.value)} />
          </label>
          <label className="row" style={{ gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
            <input id="reader-excerpt-show-paraphrase" type="checkbox" checked={showParaphrase} onChange={e => setShowParaphrase(e.target.checked)} />
            在卡片上显示「我的转述」栏
          </label>
          {showParaphrase && (
            <div className="field-lbl">我的转述（支持格式工具与 [[双链]]，会检查知识节点）
              <RichTextEditor id="reader-excerpt-paraphrase" value={paraphrase} onChange={setParaphrase} minHeight={70} placeholder="用自己的话讲一遍：这段话到底在说什么？" />
            </div>
          )}
          <label className="field-lbl">挂到知识节点（摘录会成为该节点的出处证据）
            <select id="reader-excerpt-node" className="select" value={nodeId} onChange={e => setNodeId(e.target.value)}>
              <option value="">暂不关联</option>
              {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
            </select>
          </label>
          {error && <div className="t-cap" style={{ color: 'var(--sem-danger)' }}>{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>取消</button>
            <button type="button" id="reader-excerpt-save" className="btn btn-brand" onClick={save}>保存摘录卡</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BookReader({ source, initialLocator, onBack }: { source: LibrarySource; initialLocator?: string; onBack: () => void }) {
  const nodes = useAppStore(s => s.nodes);
  const allExcerpts = useAppStore(s => s.excerpts);
  const [format, setFormat] = useState<'pdf' | 'reflow' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [scale, setScale] = useState(1.15);
  const [pageText, setPageText] = useState('');
  const [pageRendering, setPageRendering] = useState(false);
  const [fontSize, setFontSize] = useState(17);
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [pendingOffset, setPendingOffset] = useState<number | null>(null);
  const [excerptDraft, setExcerptDraft] = useState<ExcerptDraft | null>(null);

  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [undoStack, setUndoStack] = useState<Stroke[][]>([]);
  const [redoStack, setRedoStack] = useState<Stroke[][]>([]);
  const [doodleMode, setDoodleMode] = useState(false);
  const [doodleColor, setDoodleColor] = useState(DOODLE_COLORS[0]);
  const [doodleWidth, setDoodleWidth] = useState(DOODLE_WIDTHS[1]);
  const [draftStroke, setDraftStroke] = useState<Stroke | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const pdfTextRef = useRef<HTMLPreElement | null>(null);
  const pdfScrollRef = useRef<HTMLDivElement | null>(null);
  const readerMainRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef<Stroke | null>(null);

  const isPdf = format === 'pdf';
  const currentLocator = isPdf ? pdfLocator(pageNum) : chapterLocator(chapterIndex);
  const currentChapter = chapters[chapterIndex];
  const sourceExcerpts = useMemo(() => allExcerpts.filter(e => e.sourceId === source.id), [allExcerpts, source.id]);

  // ---------------- load source content ----------------
  useEffect(() => {
    let cancelled = false;
    let localPdf: any = null;
    setLoading(true); setError(''); setChapters([]); setPdfDoc(null); setNumPages(0); setPageNum(1); setChapterIndex(0);
    setStrokes([]); setUndoStack([]); setRedoStack([]); setSelection(null); setDoodleMode(false); setExcerptDraft(null);
    (async () => {
      try {
        const startLocator = initialLocator || source.lastLocator || '';
        const meta = source.meta ?? {};
        const fmt = (meta.format || source.type || '').toLowerCase();
        if (fmt === 'pdf') {
          if (!source.fileHash) throw new Error('这份 PDF 没有外置副本路径，请重新导入');
          const buffer = await readStoredSource(source.fileHash);
          const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
          localPdf = loadingTask;
          const doc = await loadingTask.promise;
          if (cancelled) { void loadingTask.destroy(); return; }
          setPdfDoc(doc); setNumPages(doc.numPages); setFormat('pdf');
          const loc = parseLocator(startLocator);
          setPageNum(loc.kind === 'pdf' && loc.page ? Math.min(doc.numPages, Math.max(1, loc.page)) : 1);
        } else {
          let loaded: BookChapter[] = [];
          if (source.type === 'book') {
            const rawChapters = Array.isArray(meta.chapters) && meta.chapters.length ? meta.chapters : [{ title: '正文', text: String(meta.content ?? '') }];
            loaded = rawChapters.map((c: any, i: number) => ({
              title: String(c?.title ?? `第 ${i + 1} 章`),
              html: typeof c?.html === 'string' ? sanitizeHtml(c.html) : textToHtml(String(c?.text ?? c?.content ?? '')),
            })).filter((c: BookChapter) => (c.html ?? '').trim().length > 0);
          } else {
            if (!source.fileHash) throw new Error('这本书没有外置副本路径，请重新导入');
            const buffer = await readStoredSource(source.fileHash);
            if (fmt === 'epub') {
              loaded = await parseEpubChapters(buffer);
            } else {
              const text = new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '');
              if (fmt === 'md') {
                const raw = marked.parse(text, { async: false }) as string;
                loaded = [{ title: '正文', html: sanitizeHtml(raw) }];
              } else {
                loaded = [{ title: '正文', html: textToHtml(text) }];
              }
            }
          }
          if (cancelled) return;
          if (!loaded.length) throw new Error('没有读到可显示的正文');
          setChapters(loaded); setFormat('reflow');
          const loc = parseLocator(startLocator);
          if (loc.kind === 'chapter' && typeof loc.chapter === 'number') {
            setChapterIndex(Math.min(loaded.length - 1, Math.max(0, loc.chapter)));
            setPendingOffset(loc.offset ?? 0);
          } else if (typeof meta.curChapter === 'number') {
            setChapterIndex(Math.min(loaded.length - 1, Math.max(0, meta.curChapter)));
          }
        }
        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) {
          console.error('[BookReader] load failed', e);
          setError(e instanceof Error ? e.message : String(e));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      if (localPdf) { try { void localPdf.destroy(); } catch { /* noop */ } }
    };
    // The reader is mounted per source; initialLocator is captured once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.id]);

  // ---------------- restore scroll position for a selected excerpt ----------------
  useEffect(() => {
    if (format !== 'reflow' || loading || pendingOffset === null) return;
    const timer = window.setTimeout(() => {
      if (contentRef.current) scrollToTextOffset(contentRef.current, pendingOffset);
      setPendingOffset(null);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [format, loading, chapterIndex, pendingOffset]);

  // ---------------- render PDF page ----------------
  useEffect(() => {
    if (format !== 'pdf' || !pdfDoc) return;
    let cancelled = false;
    let renderTask: any = null;
    setPageRendering(true);
    setSelection(null);
    setPageText('');
    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale });
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        renderTask = page.render({
          canvasContext: ctx, viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (cancelled) return;
        const textContent = await page.getTextContent();
        const text = textContent.items.map((it: any) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
        setPageText(text);
        pdfScrollRef.current?.scrollTo({ top: 0, left: 0 });
      } catch (e: any) {
        if (!cancelled && e?.name !== 'RenderingCancelledException') console.error('[pdf render]', e);
      } finally {
        if (!cancelled) setPageRendering(false);
      }
    })();
    return () => {
      cancelled = true;
      try { renderTask?.cancel(); } catch { /* noop */ }
    };
  }, [format, pdfDoc, pageNum, scale]);

  // ---------------- load / reset page doodles ----------------
  useEffect(() => {
    if (loading || !format) return;
    let cancelled = false;
    draftRef.current = null; setDraftStroke(null); setUndoStack([]); setRedoStack([]);
    (async () => {
      try {
        const saved = await listAnnotations(source.id, currentLocator);
        if (!cancelled) setStrokes(saved);
      } catch (e) {
        console.error('[annotations load]', e);
        if (!cancelled) setStrokes([]);
      }
    })();
    return () => { cancelled = true; };
  }, [loading, format, source.id, currentLocator]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);

  // ---------------- navigation ----------------
  const savePosition = (locator: string, progress: number) => {
    void updateReadingPosition(source.id, locator, progress).catch(e => console.error('[position]', e));
  };

  const goPdfPage = (next: number) => {
    if (format !== 'pdf') return;
    const target = Math.min(numPages, Math.max(1, next));
    if (target === pageNum) return;
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    setPageNum(target);
    savePosition(pdfLocator(target), numPages ? target / numPages : 0);
  };

  const goChapter = (next: number) => {
    if (format !== 'reflow') return;
    const target = Math.min(chapters.length - 1, Math.max(0, next));
    if (target === chapterIndex) return;
    window.getSelection()?.removeAllRanges();
    setSelection(null);
    setPendingOffset(0);
    setChapterIndex(target);
    savePosition(chapterLocator(target), chapters.length ? (target + 1) / chapters.length : 1);
    window.setTimeout(() => readerMainRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
  };

  const jumpToLocator = (locator: string) => {
    const loc = parseLocator(locator);
    if (format === 'pdf' && loc.kind === 'pdf' && loc.page) {
      setSelection(null); window.getSelection()?.removeAllRanges();
      setPageNum(Math.min(numPages, Math.max(1, loc.page)));
    } else if (format === 'reflow' && loc.kind === 'chapter') {
      setSelection(null); window.getSelection()?.removeAllRanges();
      setChapterIndex(Math.min(chapters.length - 1, Math.max(0, loc.chapter ?? 0)));
      setPendingOffset(loc.offset ?? 0);
      if ((loc.chapter ?? 0) === chapterIndex) setPendingOffset(loc.offset ?? 0);
    }
  };

  // ---------------- excerpt selection ----------------
  const handleReflowMouseUp = (_e: ReactMouseEvent<HTMLDivElement>) => {
    if (doodleMode) return;
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    const container = contentRef.current;
    if (!sel || !sel.rangeCount || !text || !container) { setSelection(null); return; }
    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) { setSelection(null); return; }
    const before = range.cloneRange();
    before.selectNodeContents(container);
    before.setEnd(range.startContainer, range.startOffset);
    const offset = before.toString().length;
    setSelection({ text, locator: chapterLocator(chapterIndex, offset) });
  };

  const handlePdfMouseUp = (_e: ReactMouseEvent<HTMLPreElement>) => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? '';
    if (!sel || !sel.rangeCount || !text || !pdfTextRef.current) { setSelection(null); return; }
    if (!pdfTextRef.current.contains(sel.anchorNode) || !pdfTextRef.current.contains(sel.focusNode)) { setSelection(null); return; }
    setSelection({ text, locator: pdfLocator(pageNum) });
  };

  const openExcerptDraft = () => {
    if (!selection) { toast('先在文字里选中一段，再点“摘录所选”', { tone: 'danger' }); return; }
    setExcerptDraft({ quote: selection.text, locator: selection.locator });
  };

  // ---------------- doodles ----------------
  const persistStrokes = (locator: string, next: Stroke[]) => {
    void replaceAnnotations(source.id, locator, next).catch(e => {
      console.error('[annotations save]', e);
      toast(`涂鸦保存失败：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    });
  };

  const pointFromEvent = (e: ReactPointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const onDoodlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!doodleMode || !e.isPrimary) return;
    const p = pointFromEvent(e);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
    const stroke: Stroke = { color: doodleColor, width: doodleWidth, pts: [p] };
    draftRef.current = stroke;
    setDraftStroke(stroke);
  };

  const onDoodlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const current = draftRef.current;
    if (!current) return;
    const p = pointFromEvent(e);
    const last = current.pts[current.pts.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.002) return;
    const next = { ...current, pts: [...current.pts, p] };
    draftRef.current = next;
    setDraftStroke(next);
  };

  const finishDoodle = () => {
    const current = draftRef.current;
    draftRef.current = null;
    setDraftStroke(null);
    if (!current) return;
    let finished = current;
    if (finished.pts.length === 1) {
      const p = finished.pts[0];
      finished = { ...finished, pts: [p, { x: Math.min(1, p.x + 0.001), y: Math.min(1, p.y + 0.001) }] };
    }
    const next = [...strokes, finished];
    setUndoStack(stack => [...stack, strokes].slice(-60));
    setRedoStack([]);
    setStrokes(next);
    persistStrokes(currentLocator, next);
  };

  const undoDoodle = () => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack(undoStack.slice(0, -1));
    setRedoStack([strokes, ...redoStack]);
    setStrokes(prev);
    persistStrokes(currentLocator, prev);
  };

  const redoDoodle = () => {
    if (!redoStack.length) return;
    const next = redoStack[0];
    setRedoStack(redoStack.slice(1));
    setUndoStack([...undoStack, strokes]);
    setStrokes(next);
    persistStrokes(currentLocator, next);
  };

  const clearDoodles = async () => {
    if (!strokes.length) return;
    const ok = await confirmAction({
      title: '清空当前页的全部涂鸦？',
      message: '确定清空当前页的全部涂鸦吗？',
      detail: '清空后仍可以立刻点「撤销」恢复；如果之后做了别的改动，请先确认是否需要保留这些笔迹。',
      confirmLabel: '清空涂鸦',
      tone: 'danger',
    });
    if (!ok) return;
    setUndoStack([...undoStack, strokes].slice(-60));
    setRedoStack([]);
    setStrokes([]);
    persistStrokes(currentLocator, []);
  };

  const doodleOverlay = (
    <svg
      className={`doodle-layer${doodleMode ? ' active' : ''}`}
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      aria-label="涂鸦图层"
      onPointerDown={onDoodlePointerDown}
      onPointerMove={onDoodlePointerMove}
      onPointerUp={finishDoodle}
      onPointerCancel={finishDoodle}
    >
      {[...strokes, ...(draftStroke ? [draftStroke] : [])].map((s, i) => (
        <polyline
          key={s.id ?? `stroke-${i}`}
          points={s.pts.map(p => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={s.color}
          strokeWidth={s.width}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );

  // ---------------- render ----------------
  return (
    <div className="reader-page">
      <div className="card reader-head">
        <div className="reader-head-left">
          <button type="button" id="reader-back" className="btn btn-sm btn-quiet" onClick={onBack}>
            <Icon icon={ArrowLeft} /> 书架
          </button>
          <div className="reader-title-wrap">
            <div className="eyebrow" style={{ marginBottom: 2 }}>M2 · 精读台 · {source.type === 'book' ? 'V2 迁移内嵌书' : source.type.toUpperCase()}</div>
            <h1 className="reader-title">{source.title}</h1>
            {source.author && <div className="t-cap">{source.author}</div>}
          </div>
        </div>
        <div className="reader-head-actions">
          <span className="pill">{isPdf ? `PDF · ${pageNum}/${numPages || '…'}` : `${chapterIndex + 1}/${chapters.length || '…'} 章`}</span>
          <button type="button" id="btn-reader-excerpt" className="btn btn-brand btn-sm" onClick={openExcerptDraft} disabled={loading || !selection} title={selection ? '用选中的文字生成摘录卡' : '先在正文里选中一段文字'}>
            <Icon icon={Highlighter} /> {selection ? `摘录所选（${selection.text.length} 字）` : '摘录所选'}
          </button>
        </div>
      </div>

      {loading && (
        <div className="card reader-state"><Icon icon={LoaderCircle} size={24} className="spin" /><div>正在读取原文并定位…</div><span className="t-cap">大文件首次打开需要一点时间</span></div>
      )}
      {!loading && error && (
        <div className="card reader-state">
          <div className="pill pill-warn">无法打开</div>
          <div>{error}</div>
          <button type="button" className="btn btn-sm" onClick={onBack}>返回书架</button>
        </div>
      )}

      {!loading && !error && format && (
        <div className="reader-layout">
          <div className="card reader-main" ref={readerMainRef}>
            <div className="reader-toolbar">
              <div className="row-wrap">
                {isPdf ? (
                  <>
                    <button type="button" className="btn btn-sm" id="pdf-prev" onClick={() => goPdfPage(pageNum - 1)} disabled={pageNum <= 1}><Icon icon={ChevronLeft} /> 上一页</button>
                    <span className="pill mono reader-pos">第 {pageNum} / {numPages} 页</span>
                    <button type="button" className="btn btn-sm" id="pdf-next" onClick={() => goPdfPage(pageNum + 1)} disabled={pageNum >= numPages}>下一页 <Icon icon={ChevronRight} /></button>
                    <span className="toolbar-divider" />
                    <button type="button" className="icon-btn" aria-label="缩小 PDF" onClick={() => setScale(s => Math.max(0.6, Number((s - 0.15).toFixed(2))))}><Icon icon={Minus} /></button>
                    <span className="t-cap mono">{Math.round(scale * 100)}%</span>
                    <button type="button" className="icon-btn" aria-label="放大 PDF" onClick={() => setScale(s => Math.min(2.6, Number((s + 0.15).toFixed(2))))}><Icon icon={Plus} /></button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn btn-sm" id="chapter-prev" onClick={() => goChapter(chapterIndex - 1)} disabled={chapterIndex <= 0}><Icon icon={ChevronLeft} /> 上一章</button>
                    <span className="pill mono reader-pos">{chapterIndex + 1} / {chapters.length} 章</span>
                    <button type="button" className="btn btn-sm" id="chapter-next" onClick={() => goChapter(chapterIndex + 1)} disabled={chapterIndex >= chapters.length - 1}>下一章 <Icon icon={ChevronRight} /></button>
                    <span className="toolbar-divider" />
                    <button type="button" className="icon-btn" aria-label="缩小字号" onClick={() => setFontSize(s => Math.max(14, s - 1))}><Icon icon={Minus} /></button>
                    <span className="t-cap mono">{fontSize}px</span>
                    <button type="button" className="icon-btn" aria-label="放大字号" onClick={() => setFontSize(s => Math.min(26, s + 1))}><Icon icon={Plus} /></button>
                  </>
                )}
              </div>
              <div className="row-wrap reader-tools">
                {doodleMode && (
                  <div className="doodle-palette" aria-label="画笔颜色与粗细">
                    {DOODLE_COLORS.map(color => (
                      <button key={color} type="button" className={`doodle-swatch${doodleColor === color ? ' active' : ''}`} style={{ background: color }} aria-label={`画笔颜色 ${color}`} onClick={() => setDoodleColor(color)} />
                    ))}
                    {DOODLE_WIDTHS.map(width => (
                      <button key={width} type="button" className={`doodle-width${doodleWidth === width ? ' active' : ''}`} onClick={() => setDoodleWidth(width)} title={`笔画粗细 ${width}`}><span style={{ width, height: width }} /></button>
                    ))}
                  </div>
                )}
                <button type="button" id="doodle-toggle" className={`btn btn-sm${doodleMode ? ' btn-brand' : ''}`} onClick={() => { setDoodleMode(v => !v); setMenuOpen(false); }} title="开启后在页面/正文上拖动涂鸦">
                  <Icon icon={PenLine} /> 涂鸦{doodleMode ? '中' : ''}
                </button>
                <button type="button" className="icon-btn" id="doodle-undo" aria-label="撤销涂鸦" onClick={undoDoodle} disabled={!undoStack.length}><Icon icon={Undo2} /></button>
                <button type="button" className="icon-btn" id="doodle-redo" aria-label="重做涂鸦" onClick={redoDoodle} disabled={!redoStack.length}><Icon icon={Redo2} /></button>
                <div className={`more-wrap${menuOpen ? ' open' : ''}`}>
                  <button type="button" className="icon-btn" aria-label="涂鸦更多操作" onClick={e => { e.stopPropagation(); setMenuOpen(v => !v); }}><Icon icon={MoreHorizontal} /></button>
                  <div className="more-menu">
                    <button type="button" className="menu-item danger" onClick={clearDoodles} disabled={!strokes.length}><Icon icon={Trash2} size={14} /> 清空本页涂鸦…</button>
                  </div>
                </div>
              </div>
            </div>

            {isPdf ? (
              <div className="pdf-layout">
                <div className="pdf-scroll" ref={pdfScrollRef}>
                  <div className="pdf-sheet">
                    <canvas ref={canvasRef} aria-label={`PDF 第 ${pageNum} 页`} />
                    {doodleOverlay}
                    {pageRendering && <div className="pdf-rendering"><Icon icon={LoaderCircle} className="spin" /> 渲染页面…</div>}
                  </div>
                </div>
                <aside className="pdf-text-pane">
                  <div className="t-card" style={{ fontSize: 14 }}>本页文字 <span className="t-cap">可划选</span></div>
                  <p className="t-cap" style={{ lineHeight: 1.7 }}>PDF 以页面图像渲染；选中右侧提取出的本页文字，即可生成带页码的摘录卡。涂鸦也按页码保存。</p>
                  {pageText ? (
                    <pre ref={pdfTextRef} className="pdf-page-text" onMouseUp={handlePdfMouseUp}>{pageText}</pre>
                  ) : (
                    <div className="t-cap">{pageRendering ? '等待页面文字提取…' : '这一页没有可提取的文字（可能是扫描图片）。你仍然可以在页面上涂鸦或手动新建摘录卡。'}</div>
                  )}
                </aside>
              </div>
            ) : (
              <div className="reflow-wrap">
                {currentChapter && <div className="chapter-heading"><span className="pill pill-info">{currentChapter.title}</span><span className="t-cap">选中文段 → 摘录所选</span></div>}
                <div className="doodle-wrap">
                  <article
                    ref={contentRef}
                    className={`reader-content${doodleMode ? ' doodle-on' : ''}`}
                    style={{ fontSize }}
                    onMouseUp={handleReflowMouseUp}
                    dangerouslySetInnerHTML={{ __html: currentChapter?.html ?? '' }}
                  />
                  {doodleOverlay}
                </div>
              </div>
            )}
            <div className="reader-foot t-cap">
              <span>{doodleMode ? '涂鸦模式已开：在正文/页面区域按住拖动；自动保存到 SQLite。' : '在正文中选中文字，再点右上角「摘录所选」。'}</span>
              <span>本页涂鸦 {strokes.length} 笔 · 撤销栈 {undoStack.length} · 重做栈 {redoStack.length}</span>
            </div>
          </div>

          <aside className="card reader-side">
            <div className="card-head">
              <div className="t-card">这本书的摘录</div>
              <span className="pill">{sourceExcerpts.length} 条</span>
            </div>
            {sourceExcerpts.map(ex => (
              <button key={ex.id} type="button" className="reader-excerpt-item" onClick={() => jumpToLocator(ex.locator)} title="回到摘录的原文位置">
                <div className="between"><span className="pill pill-info">{prettyLocator(ex.locator) || '定位'}</span><span className="t-cap">回原文 ↗</span></div>
                <blockquote>{ex.quote}</blockquote>
                {ex.paraphrase && ex.showParaphrase !== false && <div className="t-cap">转述：<RichText text={ex.paraphrase} /></div>}
                {ex.nodeId && <div className="t-cap">关联：{nodes.find(n => n.id === ex.nodeId)?.title ?? '节点'}</div>}
              </button>
            ))}
            {!sourceExcerpts.length && (
              <div className="empty" style={{ padding: '18px 6px', fontSize: 12.5 }}>
                还没有本书的摘录。选一段文字，点「摘录所选」，它就会出现在这里并同步到「收集 → 摘录卡」。
              </div>
            )}
            <div className="section-inset reader-tip">
              <b>出处回跳已打通</b><br />
              <span className="t-cap">摘录保存后会记住原书、页码/章节和字符位置；在知识页的证据里点「回原文」，会直接打开到这一处。</span>
            </div>
          </aside>
        </div>
      )}

      {excerptDraft && (
        <ReaderExcerptModal sourceId={source.id} sourceTitle={source.title} draft={excerptDraft} onClose={() => {
          setExcerptDraft(null);
          window.getSelection()?.removeAllRanges();
          setSelection(null);
        }} />
      )}
    </div>
  );
}

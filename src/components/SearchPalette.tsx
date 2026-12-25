import { useEffect, useMemo, useState } from 'react';
import { CircleHelp, FileText, Film, Lightbulb, MessageSquare, Quote, Search, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useReaderStore } from '../store/readerStore';
import { searchExtendedItems, type UnifiedSearchHit } from '../db/dialogues';
import { Icon } from './Icon';

interface Command {
  id: string;
  label: string;
  kind: string;
  icon: LucideIcon;
  run: () => void;
}

export function SearchPalette({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [dbHits, setDbHits] = useState<UnifiedSearchHit[]>([]);
  const notes = useAppStore(s => s.notes);
  const nodes = useAppStore(s => s.nodes);
  const maps = useAppStore(s => s.knowledgeMaps);
  const excerpts = useAppStore(s => s.excerpts);
  const doubts = useAppStore(s => s.doubts);
  const setView = useAppStore(s => s.setView);
  const setCollectTab = useAppStore(s => s.setCollectTab);
  const selectNode = useAppStore(s => s.selectNode);
  const setActiveKnowledgeMap = useAppStore(s => s.setActiveKnowledgeMap);
  const openReader = useReaderStore(s => s.openReader);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setDbHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchExtendedItems(q).then(rows => {
        if (!cancelled) setDbHits(rows);
      }).catch(() => {
        if (!cancelled) setDbHits([]);
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [];
    nodes.forEach(n => {
      const map = maps.find(m => m.id === n.mapId);
      list.push({
        id: `node:${n.id}`, label: n.title, kind: `知识节点 · ${map?.name ?? '我的知识网'}`, icon: Lightbulb,
        run: () => { setActiveKnowledgeMap(n.mapId ?? maps[0]?.id ?? ''); setView('knowledge'); selectNode(n.id); onClose(); },
      });
    });
    notes.forEach(n => list.push({
      id: `note:${n.id}`, label: n.text.replace(/\s+/g, ' ').slice(0, 48), kind: '便利签', icon: FileText,
      run: () => { setCollectTab('notes'); setView('collect'); onClose(); },
    }));
    excerpts.forEach(e => list.push({
      id: `excerpt:${e.id}`, label: e.quote.replace(/\s+/g, ' ').slice(0, 48), kind: '摘录卡', icon: Quote,
      run: () => { setCollectTab('excerpts'); setView('collect'); onClose(); },
    }));
    doubts.forEach(d => list.push({
      id: `doubt:${d.id}`, label: d.question, kind: '疑惑', icon: CircleHelp,
      run: () => { setView('reflect'); onClose(); },
    }));
    return list;
  }, [notes, nodes, maps, excerpts, doubts, onClose, selectNode, setActiveKnowledgeMap, setCollectTab, setView]);

  const q = query.trim().toLowerCase();
  const memHits = q ? commands.filter(c => `${c.label} ${c.kind}`.toLowerCase().includes(q)) : commands;

  const extraHits: Command[] = dbHits.map(h => {
    if (h.type === 'video_ts') {
      return {
        id: `db:${h.id}`,
        label: `[${h.locator}] ${h.snippet || h.title}`,
        kind: '网课时间戳',
        icon: Film,
        run: () => {
          if (h.sourceId) openReader(h.sourceId, h.locator);
          setView('library');
          onClose();
        },
      };
    }
    if (h.type === 'dialogue_card') {
      return {
        id: `db:${h.id}`,
        label: `${h.title} · ${h.snippet}`,
        kind: 'AI 对话',
        icon: MessageSquare,
        run: () => { setCollectTab('aichat'); setView('collect'); onClose(); },
      };
    }
    return {
      id: `db:${h.id}`,
      label: h.title || h.snippet,
      kind: h.type === 'review' ? '复盘' : '疑问',
      icon: CircleHelp,
      run: () => { setView('reflect'); onClose(); },
    };
  });

  const hits = [...memHits, ...extraHits].slice(0, 16);

  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="全局检索" style={{ alignSelf: 'flex-start', marginTop: '9vh' }}>
        <div className="row">
          <span className="search-box grow" style={{ flex: '1 1 auto' }}>
            <Icon icon={Search} className="search-ico" />
            <input
              id="command-search"
              className="input"
              autoFocus
              placeholder="搜索节点 / 便签 / 摘录 / AI 对话 / 网课时间戳…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') onClose();
                if (e.key === 'Enter' && hits[0]) hits[0].run();
              }}
            />
          </span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon icon={X} />
          </button>
        </div>
        <div className="cmd-list">
          {hits.map(c => (
            <button key={c.id} type="button" className="cmd-item" onClick={c.run}>
              <span className="row" style={{ gap: 7, minWidth: 0 }}>
                <Icon icon={c.icon} />
                <span className="label">{c.label}</span>
              </span>
              <span className="pill">{c.kind}</span>
            </button>
          ))}
          {!hits.length && <div className="empty">没有匹配结果</div>}
        </div>
      </div>
    </div>
  );
}

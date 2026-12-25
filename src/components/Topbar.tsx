import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookMarked, BookOpen, ChevronLeft, ChevronRight, GripVertical, House, Inbox, ListTodo, Network, Search, Sparkles, Timer, UserRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useFocusStore } from '../store/focusStore';
import type { ViewId } from '../types';
import { longDate } from '../lib/date';
import { fmtSec } from '../lib/format';
import { FOCUS_MODE_LABELS } from '../lib/pomo';
import { resolveNavOrder } from '../lib/nav';
import { Icon } from './Icon';
import { VoiceDock } from './VoiceDock';
import { NavOrderDialog } from './NavOrderDialog';

interface NavItem {
  id: ViewId;
  label: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { id: 'dashboard', label: '中枢', icon: House },
  { id: 'focus', label: '番茄钟', icon: Timer },
  { id: 'review', label: '今日复习', icon: ListTodo },
  { id: 'collect', label: '收集', icon: Inbox },
  { id: 'knowledge', label: '知识', icon: Network },
  { id: 'library', label: '资料', icon: BookOpen },
  { id: 'ai', label: 'AI 学伴', icon: Sparkles },
  { id: 'reflect', label: '复盘与疑惑', icon: BookMarked },
];

export function Topbar({
  onOpenProfile,
  onOpenSearch,
  onOpenFocus,
}: {
  onOpenProfile: () => void;
  onOpenSearch: () => void;
  onOpenFocus: () => void;
}) {
  const view = useAppStore(s => s.view);
  const setView = useAppStore(s => s.setView);
  const notesCount = useAppStore(s => s.notes.length);
  const openDoubts = useAppStore(s => s.doubts.filter(d => d.status !== 'solved').length);
  const lastSavedAt = useAppStore(s => s.lastSavedAt);
  const theme = useAppStore(s => s.theme);
  const remainingSec = useFocusStore(s => s.remainingSec);
  const running = useFocusStore(s => s.running);
  const mode = useFocusStore(s => s.mode);
  const savedNavOrder = useAppStore(s => s.prefs.navOrder);
  const navOrder = resolveNavOrder(savedNavOrder);
  const navOrderKey = navOrder.join('|');

  const navRef = useRef<HTMLElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [orderOpen, setOrderOpen] = useState(false);

  const refreshEdges = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    setEdges({
      left: el.scrollLeft > 2,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
    });
  }, []);

  useEffect(() => {
    refreshEdges();
    const el = navRef.current;
    if (!el) return;
    el.addEventListener('scroll', refreshEdges, { passive: true });
    window.addEventListener('resize', refreshEdges);
    return () => {
      el.removeEventListener('scroll', refreshEdges);
      window.removeEventListener('resize', refreshEdges);
    };
  }, [refreshEdges]);

  // Mouse wheel over the nav scrolls it horizontally (vertical wheel + trackpad horizontal gesture).
  // Before this, only touch/shift-scroll worked and the hidden scrollbar made it look frozen.
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta === 0) return;
      const atStart = el.scrollLeft <= 0;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      if ((delta < 0 && atStart) || (delta > 0 && atEnd)) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [navOrderKey]);

  // Keep the active section visible inside the carousel when navigating or after reordering.
  useEffect(() => {
    const el = navRef.current?.querySelector<HTMLElement>('.nav-tab.active');
    el?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
    const timer = window.setTimeout(refreshEdges, 320);
    return () => window.clearTimeout(timer);
  }, [view, navOrderKey, refreshEdges]);

  const scrollNav = (dir: -1 | 1) => {
    const el = navRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(160, Math.round(el.clientWidth * 0.72)), behavior: 'smooth' });
  };

  return (
    <>
    <header className="topbar">
      <button type="button" className="brand" onClick={() => setView('dashboard')} aria-label="回到今日中枢">
        <span className="emblem">{theme === 'pixel' ? '田' : theme === 'starmap' ? '✦' : theme === 'paper' ? '书' : '工'}</span>
        <span>
          <span className="brand-name">知工 · KNO-OS</span>
          <span className="date-pill" style={{ display: 'block' }}>{longDate()}</span>
        </span>
      </button>

      <div className="nav-carousel">
        <button type="button" className="nav-arrow" onClick={() => scrollNav(-1)} disabled={!edges.left} aria-label="上一组导航" title="上一组">
          <Icon icon={ChevronLeft} size={17} />
        </button>
        <nav className="topnav" ref={navRef} aria-label="主导航">
          {navOrder.map(id => {
            const item = NAV.find(n => n.id === id);
            if (!item) return null;
            const count = item.id === 'collect' ? notesCount : item.id === 'reflect' ? openDoubts : 0;
            return (
              <button
                key={item.id}
                type="button"
                data-view={item.id}
                className={`nav-tab${view === item.id ? ' active' : ''}`}
                onClick={() => setView(item.id)}
                aria-current={view === item.id ? 'page' : undefined}
              >
                <Icon icon={item.icon} />
                <span>{item.label}</span>
                {count > 0 && <span className="nav-count">{count}</span>}
              </button>
            );
          })}
        </nav>
        <button type="button" className="nav-arrow" onClick={() => scrollNav(1)} disabled={!edges.right} aria-label="下一组导航" title="下一组">
          <Icon icon={ChevronRight} size={17} />
        </button>
        <button type="button" id="nav-order-btn" className="nav-order-btn" onClick={() => setOrderOpen(true)} title="调整导航顺序（拖动排序，记住你的偏好）" aria-label="调整导航顺序">
          <Icon icon={GripVertical} size={15} /> 排序
        </button>
      </div>

      <div className="top-tools">
        <VoiceDock />
        <button type="button" className="save-status" onClick={onOpenProfile} title="本地保存状态 · 点击查看备份">
          <span className="save-dot" />
          <span className="txt">已保存 {lastSavedAt}</span>
        </button>
        <button type="button" className={`pomo-pill${running ? ' running' : ''}`} onClick={onOpenFocus}
          title={`${FOCUS_MODE_LABELS[mode]}计时 · ${running ? '进行中' : '点击展开'}`} aria-label="打开专注计时">
          <Icon icon={Timer} />
          <span>{fmtSec(remainingSec)}</span>
        </button>
        <button type="button" className="icon-btn" onClick={onOpenSearch} title="全局检索 (Ctrl / Cmd + K)" aria-label="全局检索">
          <Icon icon={Search} />
        </button>
        <button type="button" className="icon-btn" onClick={onOpenProfile} title="个人中心 · 主题 / 动效 / 数据" aria-label="个人中心">
          <Icon icon={UserRound} />
        </button>
      </div>
    </header>
    {orderOpen && <NavOrderDialog onClose={() => setOrderOpen(false)} />}
    </>
  );
}

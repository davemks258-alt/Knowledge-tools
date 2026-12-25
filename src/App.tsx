import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Topbar } from './components/Topbar';
import { ToastViewport } from './components/ToastViewport';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { SearchPalette } from './components/SearchPalette';
import { ProfileDrawer } from './components/ProfileDrawer';
import { FocusDialog } from './components/FocusDialog';
import { ConfirmDialogHost } from './components/ConfirmDialog';
import { useConfirmStore } from './store/confirmStore';
import { Dashboard } from './pages/Dashboard';
import { FocusPage } from './pages/Focus';
import { ReviewPage } from './pages/Review';
import { AIPage } from './pages/AI';
import { ReflectPage } from './pages/Reflect';
import { Collect } from './pages/Collect';
import { Knowledge } from './pages/Knowledge';
import { Library } from './pages/Library';
import { useAppStore } from './store/useAppStore';
import { useFocusStore } from './store/focusStore';
import { Icon } from './components/Icon';
import { isTauriRuntime } from './db/sqlite';
import { toast } from './store/toastStore';
import { dateStr } from './lib/date';
import { playDing, resolvePomoConfig } from './lib/pomo';

export default function App() {
  const theme = useAppStore(s => s.theme);
  const view = useAppStore(s => s.view);
  const activeMapTheme = useAppStore(s => s.knowledgeMaps.find(m => m.id === s.activeMapId)?.theme);
  const prefs = useAppStore(s => s.prefs);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [focusDialog, setFocusDialog] = useState<{ taskId: string | null; autoStart: boolean } | null>(null);
  const [aiFocus, setAiFocus] = useState<{ nodeId: string; nonce: number } | null>(null);
  const confirmOpen = useConfirmStore(s => s.open);
  const prevFocusRunning = useRef(false);
  const leftFocusAt = useRef<number | null>(null);

  useEffect(() => {
    // A map may pick its own complete visual theme while it is open on the Knowledge page.
    // Leaving that page restores the app-wide theme chosen in Profile.
    const effectiveTheme = view === 'knowledge' && activeMapTheme && activeMapTheme !== 'inherit' ? activeMapTheme : theme;
    document.documentElement.setAttribute('data-theme', effectiveTheme);
  }, [theme, view, activeMapTheme]);

  // Leaving the AI page clears a one-off "ask AI about this review node" focus,
  // so opening AI again from the topbar starts as a normal visit.
  useEffect(() => {
    if (view !== 'ai' && aiFocus) setAiFocus(null);
  }, [view, aiFocus]);

  // M4: notes pushed by the local API (phone PWA / browser extension) live in SQLite before the app knows them.
  // Poll gently and merge them so they appear without a restart; sqlite.ts preserves those rows in the meantime.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || stopped || document.hidden) return;
      busy = true;
      try {
        const count = await useAppStore.getState().syncExternalInbox();
        if (count > 0 && !stopped) toast(`已同步 ${count} 条外部快记到「收集 → 便签」`);
      } catch (e) {
        console.error('[inbox] sync failed', e);
      } finally {
        busy = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => { void tick(); }, 3000);
    window.addEventListener('focus', tick);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle('glow-on', prefs.mouseGlow);
    document.body.classList.toggle('anim-on', prefs.animations);
  }, [prefs.mouseGlow, prefs.animations]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!prefs.mouseGlow) return;
      const target = e.target instanceof Element ? e.target : null;
      const card = target?.closest<HTMLElement>('.card');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
      card.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
    };
    document.addEventListener('pointermove', onMove);
    return () => document.removeEventListener('pointermove', onMove);
  }, [prefs.mouseGlow]);

  // Pomodoro alert when a countdown naturally reaches zero (sound is optional).
  const focusRunning = useFocusStore(s => s.running);
  const focusMode = useFocusStore(s => s.mode);
  const focusRemaining = useFocusStore(s => s.remainingSec);
  useEffect(() => {
    const wasRunning = prevFocusRunning.current;
    prevFocusRunning.current = focusRunning;
    if (wasRunning && !focusRunning && focusRemaining === 0 && focusMode !== 'countup') {
      const cfg = resolvePomoConfig(useAppStore.getState().prefs.pomo);
      if (cfg.sound) playDing();
      toast(focusMode === 'focus' ? '专注时间到！点「完成」记录这一轮，然后休息一下。' : '休息结束，准备好再开始下一轮专注。');
    }
  }, [focusRunning, focusRemaining, focusMode]);

  // Optional "switched window while focusing" reminder (while this app stays open).
  useEffect(() => {
    const onVisible = () => {
      const cfg = resolvePomoConfig(useAppStore.getState().prefs.pomo);
      if (!cfg.switchAlert) {
        if (!document.hidden) leftFocusAt.current = null;
        return;
      }
      if (document.hidden) {
        if (useFocusStore.getState().running) leftFocusAt.current = Date.now();
      } else if (leftFocusAt.current !== null) {
        leftFocusAt.current = null;
        toast('刚才专注时切换了窗口/标签页，回来继续这一轮吧。');
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Daily reminder while the desktop app is open (best-effort; no background service).
  useEffect(() => {
    const check = () => {
      const cfg = resolvePomoConfig(useAppStore.getState().prefs.pomo);
      if (!cfg.reminderTime) return;
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      if (hhmm !== cfg.reminderTime) return;
      const key = 'kno_os_daily_reminder_last';
      const today = dateStr(0);
      try {
        if (window.localStorage.getItem(key) === today) return;
        window.localStorage.setItem(key, today);
      } catch { /* storage unavailable: still show the in-app reminder once per check cycle is okay */ }
      if (cfg.sound) playDing();
      toast(`每日学习提醒（${hhmm}）：来写一篇复盘，或开始一轮专注吧。`);
    };
    check();
    const timer = window.setInterval(check, 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Themed confirm dialog handles its own Esc (capture phase) and blocks background shortcuts.
      if (confirmOpen) return;
      const active = document.activeElement;
      const typing = active instanceof HTMLElement && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.key === 'Escape') {
        if (focusDialog) setFocusDialog(null);
        else if (quickCaptureOpen) setQuickCaptureOpen(false);
        else if (searchOpen) setSearchOpen(false);
        else if (profileOpen) setProfileOpen(false);
        return;
      }
      if (e.key.toLowerCase() === 'n' && !typing && !focusDialog && !quickCaptureOpen && !searchOpen && !profileOpen) {
        e.preventDefault();
        setQuickCaptureOpen(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [focusDialog, quickCaptureOpen, profileOpen, searchOpen, confirmOpen]);

  const modalOpen = quickCaptureOpen || searchOpen || profileOpen || focusDialog !== null || confirmOpen;
  const openAIForNode = (nodeId: string) => {
    setAiFocus(prev => ({ nodeId, nonce: (prev?.nonce ?? 0) + 1 }));
    useAppStore.getState().setView('ai');
    toast(`已打开 AI 学伴，为「${useAppStore.getState().nodes.find(n => n.id === nodeId)?.title ?? '该节点'}」出题`);
  };

  return (
    <div className="app">
      <div className="stripe" />
      <Topbar
        onOpenProfile={() => setProfileOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenFocus={() => setFocusDialog({ taskId: null, autoStart: false })}
      />
      <main className="stage" id="stage">
        <div key={view} className="container stage-enter">
          {view === 'dashboard' && (
            <Dashboard
              onQuickCapture={() => setQuickCaptureOpen(true)}
              onStartFocus={(taskId, autoStart = false) => setFocusDialog({ taskId, autoStart })}
            />
          )}
          {view === 'focus' && <FocusPage />}
          {view === 'review' && <ReviewPage onAskAI={openAIForNode} />}
          {view === 'collect' && <Collect />}
          {view === 'knowledge' && <Knowledge />}
          {view === 'library' && <Library />}
          {view === 'ai' && (
            <AIPage
              key={aiFocus ? `${aiFocus.nodeId}:${aiFocus.nonce}` : 'manual'}
              initialNodeId={aiFocus?.nodeId ?? null}
            />
          )}
          {view === 'reflect' && <ReflectPage />}
        </div>
      </main>

      {!modalOpen && (
        <button type="button" className="fab" onClick={() => setQuickCaptureOpen(true)} title="新建：便利签 / 摘录卡 (N)" aria-label="新建便利签或摘录卡">
          <Icon icon={Plus} size={26} />
        </button>
      )}
      {quickCaptureOpen && <QuickCaptureModal onClose={() => setQuickCaptureOpen(false)} />}
      {searchOpen && <SearchPalette onClose={() => setSearchOpen(false)} />}
      {profileOpen && <ProfileDrawer onClose={() => setProfileOpen(false)} />}
      {focusDialog && (
        <FocusDialog
          key={`${focusDialog.taskId ?? 'free'}:${focusDialog.autoStart ? 'auto' : 'manual'}`}
          initialTaskId={focusDialog.taskId}
          autoStart={focusDialog.autoStart}
          onClose={() => setFocusDialog(null)}
        />
      )}
      <ConfirmDialogHost />
      <ToastViewport />
    </div>
  );
}

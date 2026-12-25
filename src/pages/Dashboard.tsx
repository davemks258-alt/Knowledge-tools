import { useState } from 'react';
import { ArrowRight, BookOpen, Clock3, Inbox, Lightbulb, Network, Pause, Play, Plus, Quote, RotateCcw, Sparkles, Timer } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useFocusStore } from '../store/focusStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { dateStr, relDate } from '../lib/date';
import { prettyLocator } from '../lib/locator';
import { getEvidence } from '../lib/evidence';
import { Icon } from '../components/Icon';
import { Heatmap } from '../components/Heatmap';
import { WikiText } from '../lib/WikiText';
import { fmtSec } from '../lib/format';
import { FOCUS_MODE_LABELS } from '../lib/pomo';

export function Dashboard({
  onQuickCapture,
  onStartFocus,
}: {
  onQuickCapture: () => void;
  onStartFocus: (taskId: string | null, autoStart?: boolean) => void;
}) {
  const [showGuide, setShowGuide] = useState(false);
  const tasks = useAppStore(s => s.tasks);
  const focusLogs = useAppStore(s => s.focusLogs);
  const nodes = useAppStore(s => s.nodes);
  const excerpts = useAppStore(s => s.excerpts);
  const notes = useAppStore(s => s.notes);
  const doubtsCount = useAppStore(s => s.doubts.length);
  const openDoubts = useAppStore(s => s.doubts.filter(d => d.status !== 'solved').length);
  const reflections = useAppStore(s => s.reflections);
  const prefs = useAppStore(s => s.prefs);
  const knowledgeMaps = useAppStore(s => s.knowledgeMaps);
  const activeMapId = useAppStore(s => s.activeMapId);
  const setPref = useAppStore(s => s.setPref);
  const setView = useAppStore(s => s.setView);
  const setCollectTab = useAppStore(s => s.setCollectTab);
  const openWiki = useAppStore(s => s.openWiki);
  const selectNode = useAppStore(s => s.selectNode);
  const resetDemo = useAppStore(s => s.resetDemo);

  const mode = useFocusStore(s => s.mode);
  const focusTaskId = useFocusStore(s => s.taskId);
  const totalSec = useFocusStore(s => s.totalSec);
  const remainingSec = useFocusStore(s => s.remainingSec);
  const running = useFocusStore(s => s.running);
  const toggleFocus = useFocusStore(s => s.toggle);
  const resetFocus = useFocusStore(s => s.reset);
  const completeFocus = useFocusStore(s => s.complete);

  const today = dateStr(0);
  const minutesByDate = new Map<string, number>();
  for (const l of focusLogs) minutesByDate.set(l.date, (minutesByDate.get(l.date) ?? 0) + l.minutes);
  const todayMin = minutesByDate.get(today) ?? 0;
  let weekMin = 0;
  for (let i = -6; i <= 0; i++) weekMin += minutesByDate.get(dateStr(i)) ?? 0;
  const activeMap = knowledgeMaps.find(m => m.id === activeMapId) ?? knowledgeMaps[0];
  const knowledgeScope = prefs.knowledgeScope ?? 'current';
  const scopeNodes = knowledgeScope === 'all' ? nodes : nodes.filter(n => n.mapId === activeMapId);
  const mastered = scopeNodes.filter(n => n.status === 'mastered').length;
  const openTodos = [...tasks].filter(t => !t.done).sort((a, b) => a.order - b.order).slice(0, 4);
  const pendingNodes = nodes.filter(n => n.mapId === activeMapId && n.status !== 'locked' && !getEvidence(n, excerpts).hasSummary).slice(0, 5);
  const latestReflection = reflections[0];
  const latestExcerpt = excerpts[0];
  const focusTask = tasks.find(t => t.id === focusTaskId) ?? null;
  const elapsedSec = mode === 'countup' ? remainingSec : Math.max(0, totalSec - remainingSec);
  const progress = mode === 'countup' || totalSec <= 0 ? 0 : Math.min(100, (elapsedSec / totalSec) * 100);
  const canFinish = elapsedSec > 0;
  const isEmptyWorkspace = nodes.length === 0 && notes.length === 0 && excerpts.length === 0
    && tasks.length === 0 && reflections.length === 0 && doubtsCount === 0 && focusLogs.length === 0;

  const handleLoadDemo = async () => {
    const ok = await confirmAction({
      title: '载入示例数据？',
      message: '将载入一套用于体验功能的公开示例数据。',
      detail: '包括 7 个示例节点、2 条便签、2 张摘录、3 个待办、1 本示范书、2 节网课、1 条示例对话、1 篇复盘和 2 个疑惑。当前知识库为空，载入后可以随时在个人中心导出备份或重新恢复示例。',
      confirmLabel: '载入示例数据',
      tone: 'default',
    });
    if (!ok) return;
    await resetDemo();
  };

  const openExcerpts = () => {
    setCollectTab('excerpts');
    setView('collect');
  };
  const openNotes = () => {
    setCollectTab('notes');
    setView('collect');
  };
  const completeQuick = () => {
    const minutes = completeFocus();
    if (minutes > 0) toast(`已记录 ${minutes} 分钟专注${focusTask ? `到「${focusTask.title}」` : ''}`);
    else toast('计时还没有进行；先点「开始专注」吧');
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">今日中枢</div>
          <h1 className="t-title">中枢 · {today.slice(5).replace('-', '月')}日</h1>
          <div className="t-meta" style={{ marginTop: 4 }}>记录、专注、复习、掌握。</div>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn" onClick={() => setShowGuide(true)}><BookOpen size={15} strokeWidth={1.65} /> 使用手册</button>
          <button type="button" className="btn btn-brand" onClick={onQuickCapture}><Plus size={15} strokeWidth={1.65} /> 新建便签 / 摘录</button>
        </div>
      </div>

      {isEmptyWorkspace && (
        <section className="card empty-onboarding" id="empty-onboarding" aria-label="新用户空白起点引导">
          <div className="empty-onboarding-mark"><Icon icon={Sparkles} size={22} /></div>
          <div className="grow">
            <div className="eyebrow">全新空白起点</div>
            <h2 className="t-sec m-0" style={{ marginBottom: 4 }}>你的知识库还是空的</h2>
            <div className="t-meta" style={{ lineHeight: 1.85 }}>
              没有任何预置内容。先记下一条想法，或载入示例数据熟悉功能；之后可随时导出备份。
            </div>
            <div className="row-wrap" style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-brand" onClick={onQuickCapture}><Plus size={15} /> 新建便利签 / 摘录</button>
              <button type="button" className="btn" onClick={() => setView('knowledge')}><Icon icon={Lightbulb} size={15} /> 去知识图新建节点</button>
              <button type="button" className="btn btn-quiet" id="empty-load-demo" onClick={() => { void handleLoadDemo(); }}><Icon icon={Sparkles} size={15} /> 载入示例数据</button>
            </div>
          </div>
        </section>
      )}

      <div className="grid-4" style={{ marginBottom: 18 }}>
        <button type="button" className="card metric-card metric-link" data-metric="focus" onClick={() => setView('focus')} title="打开番茄钟">
          <div className="metric-top"><span className="t-cap">今日专注</span><span className="metric-icon"><Icon icon={Clock3} /></span></div>
          <div className="t-metric">{todayMin}<span style={{ fontSize: 14, fontWeight: 600 }}> 分钟</span></div>
          <div className="t-cap">本周 {weekMin} 分钟</div>
        </button>
        <button type="button" className="card metric-card metric-link" data-metric="excerpts" onClick={openExcerpts} title="打开摘录卡">
          <div className="metric-top"><span className="t-cap">摘录卡片</span><span className="metric-icon"><Icon icon={Quote} /></span></div>
          <div className="t-metric">{excerpts.length}</div>
          <div className="t-cap">查看摘录 ›</div>
        </button>
        <div className="card metric-card metric-link" data-metric="knowledge" role="button" tabIndex={0} onClick={() => setView('knowledge')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setView('knowledge'); } }} title="打开知识图">
          <div className="metric-top"><span className="t-cap">知识掌握</span><span className="metric-icon"><Icon icon={Network} /></span></div>
          <div className="t-metric">{mastered}/{scopeNodes.length}</div>
          <div className="t-cap">当前范围：{knowledgeScope === 'all' ? '全部知识网' : (activeMap?.name ?? '我的知识网')}</div>
          <div className="row-wrap" style={{ gap: 4, marginTop: 6 }}>
            <button type="button" id="dash-knowledge-scope-current" className={`chip${knowledgeScope === 'current' ? ' active' : ''}`} style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }} onClick={e => { e.stopPropagation(); setPref('knowledgeScope', 'current'); }}>当前网</button>
            <button type="button" id="dash-knowledge-scope-all" className={`chip${knowledgeScope === 'all' ? ' active' : ''}`} style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }} onClick={e => { e.stopPropagation(); setPref('knowledgeScope', 'all'); }}>全部网</button>
          </div>
        </div>
        <button type="button" className="card metric-card metric-link" data-metric="notes" onClick={openNotes} title="打开便利签">
          <div className="metric-top"><span className="t-cap">便利签</span><span className="metric-icon"><Icon icon={Inbox} /></span></div>
          <div className="t-metric">{notes.length}</div>
          <div className="t-cap">未解疑惑 {openDoubts} 条</div>
        </button>
      </div>

      <div className="grid-2" style={{ marginBottom: 18, alignItems: 'start' }}>
        <div className="card dash-timer-card">
          <div className="card-head">
            <div className="t-card row" style={{ gap: 6 }}><Icon icon={Timer} size={16} /> 快速番茄钟 <span className="pill">{FOCUS_MODE_LABELS[mode]}</span></div>
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => setView('focus')}>完整番茄钟 / 待办清单 <ArrowRight size={14} strokeWidth={1.65} /></button>
          </div>
          <div className="dash-timer-body">
            <div>
              <div className="dash-timer-time">{fmtSec(remainingSec)}</div>
              <div className="t-cap" style={{ marginTop: 2 }}>{focusTask ? `当前绑定：${focusTask.title}` : '自由专注（可在完整番茄钟里绑定待办）'}</div>
            </div>
            <div className="dash-timer-buttons">
              <button type="button" id="dash-focus-toggle" className="btn btn-brand" onClick={toggleFocus}>
                <Icon icon={running ? Pause : Play} size={15} /> {running ? '暂停' : elapsedSec > 0 ? '继续' : '开始专注'}
              </button>
              <button type="button" className="btn btn-ok" disabled={!canFinish} onClick={completeQuick}>完成</button>
              <button type="button" className="btn" onClick={() => { resetFocus(); toast('计时已重置'); }}><Icon icon={RotateCcw} size={14} /> 重置</button>
            </div>
          </div>
          {mode !== 'countup' && (
            <div className="focus-progress" style={{ marginTop: 12 }}><div style={{ width: `${progress}%` }} /></div>
          )}
          <div className="t-cap" style={{ marginTop: 8 }}>
            与顶栏、番茄钟页共用计时；更多设置去番茄钟。
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="t-card">今日待办 <span className="t-cap">（未完成 {tasks.filter(t => !t.done).length} 条）</span></div>
            <button type="button" id="dash-manage-tasks" className="btn btn-sm btn-quiet" onClick={() => setView('focus')}>+ 添加 / 管理待办 <ArrowRight size={14} strokeWidth={1.65} /></button>
          </div>
          {openTodos.map(t => (
            <div key={t.id} className="todo-dash-item between">
              <div className="grow">
                <div className="todo-dash-title">{t.title}</div>
                {(t.tag || t.duration > 0 || t.est > 0 || t.donePomo > 0) && (
                  <div className="todo-dash-meta">
                    {[t.tag, t.duration > 0 ? `${t.duration} 分钟` : '', t.est > 0 ? `已完成 ${t.donePomo}/${t.est} 轮` : t.donePomo > 0 ? `已专注 ${t.donePomo} 轮` : ''].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
              <button type="button" className="btn btn-sm btn-brand" onClick={() => onStartFocus(t.id, true)}>
                <Icon icon={Play} size={13} /> 开始
              </button>
            </div>
          ))}
          {!openTodos.length && (
            <div className="empty">还没有未完成的待办，点右上角去添加。</div>
          )}
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 18, alignItems: 'start' }}>
        <div className="card">
          <div className="card-head">
            <div className="t-card">待完善知识点 <span className="t-cap">（{activeMap?.name ?? '我的知识网'}）</span></div>
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => setView('knowledge')}>去知识图 <ArrowRight size={14} strokeWidth={1.65} /></button>
          </div>
          {pendingNodes.map(n => {
            const ev = getEvidence(n, excerpts);
            return (
              <div className="pending-row" key={n.id}>
                <button type="button" className="node-link-btn" onClick={() => { selectNode(n.id); setView('knowledge'); }}>
                  <Icon icon={Lightbulb} /> {n.title}
                </button>
                <div className="row" style={{ gap: 4 }}>
                  {!ev.hasSource && <span className="pill pill-warn">缺出处</span>}
                  {!ev.hasSummary && <span className="pill">缺总结</span>}
                </div>
              </div>
            );
          })}
          {!pendingNodes.length && <div className="empty">当前知识网没有待完善的节点。</div>}
        </div>

        <div className="card">
          <div className="card-head">
            <div className="t-card">每日复盘</div>
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => setView('reflect')}>写复盘 / 全部复盘 <ArrowRight size={14} strokeWidth={1.65} /></button>
          </div>
          {latestReflection ? (
            <div className="section-inset reflection-quote">
              <div className="between" style={{ marginBottom: 6 }}>
                <span className="pill pill-info">{latestReflection.period}</span>
                <span className="t-cap mono">{relDate(latestReflection.date)}</span>
              </div>
              {latestReflection.good && <div style={{ marginBottom: 4 }}><b>做对了：</b>{latestReflection.good}</div>}
              {latestReflection.stuck && <div style={{ marginBottom: 4 }}><b>卡点：</b>{latestReflection.stuck}</div>}
              {latestReflection.next && <div><b>下一步：</b>{latestReflection.next}</div>}
            </div>
          ) : (
            <div className="empty">今天还没有复盘。<button type="button" className="btn btn-sm btn-brand" style={{ marginLeft: 8 }} onClick={() => setView('reflect')}>去写第一篇复盘</button></div>
          )}
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className={`card${latestExcerpt ? ' featured' : ''}`}>
          <div className="card-head">
            <div className="t-card">回顾一条摘录</div>
            <button type="button" className="btn btn-sm btn-quiet" onClick={openExcerpts}>全部摘录 <ArrowRight size={14} strokeWidth={1.65} /></button>
          </div>
          {latestExcerpt ? (
            <div className="review-excerpt">
              <blockquote className="excerpt-quote"><WikiText text={latestExcerpt.quote} onOpen={openWiki} /></blockquote>
              <div style={{ fontSize: 13.5 }}><b>转述：</b><WikiText text={latestExcerpt.paraphrase || '（待补充转述）'} onOpen={openWiki} /></div>
              <div className="review-source">
                <span className="pill pill-info">{latestExcerpt.sourceTitle || '未标出处'}{latestExcerpt.locator ? ` · ${prettyLocator(latestExcerpt.locator)}` : ''}</span>
                <span className="t-cap">{relDate(latestExcerpt.date)}</span>
              </div>
            </div>
          ) : <div className="empty">还没有摘录卡，点右下角「+」新建。</div>}
        </div>

        <div className="card">
          <div className="card-head">
            <div className="t-card">今日复习 <span className="t-card" style={{ fontWeight: 500 }}></span></div>
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => setView('review')}>打开今日复习 <ArrowRight size={14} strokeWidth={1.65} /></button>
          </div>
          <div className="t-meta" style={{ lineHeight: 1.9 }}>汇总所有知识网的到期题目；点「打开今日复习」查看、新增、编辑或改期。</div>
        </div>
      </div>

      {prefs.showDashHeatmap && (
        <div className="card" style={{ marginTop: 18 }}>
          <div className="card-head">
            <div className="t-card">最近 14 周专注热力图</div>
            <span className="heat-legend">少 <i /><i /><i /><i /><i /> 多</span>
          </div>
          <Heatmap logs={focusLogs} weeks={14} />
        </div>
      )}

      {showGuide && (
        <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) setShowGuide(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="使用手册">
            <div className="modal-head">
              <div>
                <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>使用手册</div>
                <h2 className="t-sec m-0">知工使用手册</h2>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowGuide(false)} aria-label="关闭使用手册">✕</button>
            </div>
            <div className="form-stack" style={{ fontSize: 13.5 }}>
              <div className="section-inset"><b>顶部导航</b><br />一共 8 个板块：中枢 / 番茄钟 / 今日复习 / 收集 / 知识 / 资料 / AI 学伴 / 复盘与疑惑。一屏显示约 4 个，点两侧 ‹ › 箭头或直接滑动导航条看后面的板块。</div>
              <div className="section-inset"><b>1. 中枢</b><br />四张指标卡都可以点击，进入对应板块；「快速番茄钟」与顶栏、番茄钟页共用同一个计时器；今日待办可点「开始」，新增/管理待办点卡片右上角。</div>
              <div className="section-inset"><b>2. 番茄钟</b><br />左侧三块：待办清单、日历与时间轴、数据统计热力图。待办可填写任务名、分类标签、预计循环、单次时长、优先级、关联知识节点；支持编辑、删除（可撤销）、上移/下移、排序和按标签筛选。计时支持专注/正计时/短休/长休；完成后会把时长和「一句话收获」记入记录。提醒只在应用开着时生效。</div>
              <div className="section-inset"><b>3. 今日复习</b><br />默认汇总所有知识网的到期题，可按知识网筛选；每道题标有所属知识网。卡片上可「编辑 / 改期」「删除」，右上角「新增自测题」可选题、写答案、设置复习日期。下面「全部题目与复习排期」列出未来和逾期题目。<br />翻卡后：记住了→延长间隔；模糊/答错→排回今天。手动排到未来的题不会提前出现在今日队列。</div>
              <div className="section-inset"><b>4. 收集</b><br />便利签 / 摘录卡 / 对话导入 / 回收站。右下角「+」或快捷键 N 会先让你选新建「便利签」还是「摘录卡」；两者一样重要。删除会进回收站，可撤销。</div>
              <div className="section-inset"><b>5. 知识（多知识网）</b><br />顶部有知识网切换条：每个领域一片网，例如心理学、数学、英语。每片网独立存为一个 SQLite 数据文件（<code>maps/</code> 目录），独立保存节点、摆放、前置/相关连线、掌握度、自测题和复习排期，功能完全一样；切换一次只看一片网。<br />点「新建 / 管理知识网」可新建、改名、换颜色、选择这片网自己的主题，或删除空网（空网文件会移入 <code>maps-trash/</code> 留底）。已有的「我的知识网」保留全部旧节点；点节点详情的「移动到其他知识网」可把节点分到别的领域（旧网内的前置/相关线会断开，自测题/排期/摘录关联跟着走）。<br />网内可拖动节点、添加前置依赖、点「相关虚线」连相关关系；节点可做自测、挂出处、写总结，三项证据齐全自动点亮掌握。</div>
              <div className="section-inset"><b>6. 资料</b><br />只放书架与网课：导入 PDF / EPUB / TXT / MD 电子书，添加 B 站 / YouTube 网课；阅读、划词、摘录、涂鸦和网课时间戳都在这里。</div>
              <div className="section-inset"><b>7. AI 学伴</b><br />原「AI 专题工作台」独立为顶部板块：选主题资料集、导师模板再提问；回答可存成对话卡、便利签或导入自测题。API Key 只保存在这台电脑上。</div>
              <div className="section-inset"><b>8. 复盘与疑惑</b><br />写日/周复盘（做对了什么、卡在哪里、下一步），保存后可以编辑历史；右侧记疑惑、写答案、挂到知识图、复制苏格拉底式提问给 AI。</div>
              <div className="section-inset"><b>个人中心</b><br />右上角头像：切换全局主题与动效（知识网有独立主题时，打开那片网用它的主题；离开知识页恢复全局主题）、查看成就周报/补丁 Diff、应用更新、导出 Markdown（Obsidian）或 JSON 备份、导入 V2 备份。</div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-brand" onClick={() => setShowGuide(false)}>开始使用</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

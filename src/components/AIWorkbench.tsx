import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookmarkPlus, Copy, FileQuestion, LoaderCircle, MessageSquarePlus, Pencil, Plus, Settings2, Sparkles, Trash2, X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { listDialogueCards, createDialogueCard, type DialogueCard } from '../db/dialogues';
import {
  appendAIUsageLog, callAI, DEFAULT_PROMPTS, estimateCostCny, estimateTokens,
  loadAIConfig, loadAIUsageLogs, loadPromptTemplates, loadTopicPacks, normalizePromptTemplates,
  parseQuizJsonFromReply, PROVIDER_PRESETS, saveAIConfig, savePromptTemplates, saveTopicPacks,
  type AIConfig, type AIProviderId, type AIUsageLog, type PromptTemplate, type TopicPack,
} from '../db/ai';
import { toast } from '../store/toastStore';
import { confirmAction } from '../store/confirmStore';
import { uid } from '../lib/misc';
import { dateStr } from '../lib/date';
import { Icon } from './Icon';

interface SourceItem {
  key: string;
  kind: string;
  title: string;
  body: string;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function findQuizPrompt(prompts: PromptTemplate[]): PromptTemplate | undefined {
  const looksLikeJsonPrompt = (p: PromptTemplate) => /json/i.test(p.body) && /(?:["']?q["']?\s*[:：])/.test(p.body);
  return prompts.find(p => p.id === 'p_quiz_json' && looksLikeJsonPrompt(p))
    ?? prompts.find(p => looksLikeJsonPrompt(p) && /出题|自测|quiz/i.test(p.name))
    ?? prompts.find(looksLikeJsonPrompt);
}

function PackNameDialog({
  mode, initialName, onClose, onSave,
}: {
  mode: 'create' | 'rename';
  initialName: string;
  onClose: () => void;
  onSave: (name: string) => Promise<boolean>;
}) {
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    const clean = name.trim();
    if (!clean) { toast('请输入专题名称', { tone: 'danger' }); return; }
    if (saving) return;
    setSaving(true);
    try {
      const ok = await onSave(clean);
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };
  return createPortal(
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal small" role="dialog" aria-modal="true" aria-label={mode === 'create' ? '新建专题资料集' : '重命名专题资料集'}>
        <div className="modal-head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>M3 · 专题资料集</div>
            <h2 className="t-sec m-0">{mode === 'create' ? '新建专题资料集' : '重命名专题资料集'}</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}><Icon icon={X} /></button>
        </div>
        <div className="form-stack">
          <label className="field-lbl">专题名称
            <input
              className="input"
              autoFocus
              value={name}
              maxLength={60}
              placeholder="例如：线性代数专题、机器学习"
              onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }}
            />
          </label>
          <div className="t-cap">只是给资料范围起个名字；删除专题不会删除摘录、便签或对话本身。</div>
          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>取消</button>
            <button type="button" id="pack-name-save" className="btn btn-brand" disabled={saving || !name.trim()} onClick={() => { void submit(); }}>
              {saving ? '保存中…' : (mode === 'create' ? '创建专题' : '保存名称')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function AIWorkbench({ initialNodeId }: { initialNodeId?: string | null }) {
  const nodes = useAppStore(s => s.nodes);
  const excerpts = useAppStore(s => s.excerpts);
  const notes = useAppStore(s => s.notes);
  const addNote = useAppStore(s => s.addNote);
  const addNodeQuiz = useAppStore(s => s.addNodeQuiz);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [config, setConfig] = useState<AIConfig | null>(null);
  const [prompts, setPrompts] = useState<PromptTemplate[]>(() => DEFAULT_PROMPTS.map(p => ({ ...p })));
  const [packs, setPacks] = useState<TopicPack[]>([]);
  const [usageLogs, setUsageLogs] = useState<AIUsageLog[]>([]);
  const [dialogues, setDialogues] = useState<DialogueCard[]>([]);

  const [activePackId, setActivePackId] = useState('');
  const [promptId, setPromptId] = useState(DEFAULT_PROMPTS[0].id);
  const [question, setQuestion] = useState('');
  const [output, setOutput] = useState('');
  const [outputMeta, setOutputMeta] = useState<{ model: string; promptName: string; packName: string; userQuestion: string; totalTokens: number; estimated?: boolean } | null>(null);
  const [runError, setRunError] = useState('');
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const [targetQuizNodeId, setTargetQuizNodeId] = useState(initialNodeId || '');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftConfig, setDraftConfig] = useState<AIConfig | null>(null);
  const [draftPrompts, setDraftPrompts] = useState<PromptTemplate[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);
  const [packDialog, setPackDialog] = useState<{ mode: 'create' | 'rename' } | null>(null);
  const [savingReply, setSavingReply] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [cfg, pr, pk, lg, dl] = await Promise.all([
        loadAIConfig(), loadPromptTemplates(), loadTopicPacks(), loadAIUsageLogs(), listDialogueCards(),
      ]);
      setConfig(cfg);
      setPrompts(pr);
      setPacks(pk);
      setUsageLogs(lg);
      setDialogues(dl);
      setActivePackId(pk[0]?.id ?? '');

      const state = useAppStore.getState();
      const focusId = initialNodeId && state.nodes.some(n => n.id === initialNodeId) ? initialNodeId : '';
      if (focusId) {
        const quizPrompt = findQuizPrompt(pr);
        const focusNode = state.nodes.find(n => n.id === focusId);
        const focusSummary = focusNode?.summary?.trim() ?? '';
        setPromptId(quizPrompt?.id ?? pr[0]?.id ?? '');
        setTargetQuizNodeId(focusId);
        // The context pack may not contain this node, so state the target explicitly in the question.
        setQuestion(`请围绕知识节点「${focusNode?.title ?? focusId}」生成 3 道理解型自测题。${focusSummary ? `\n\n节点总结：${focusSummary}` : ''}`);
        if (!quizPrompt) toast('当前模板库里没有 JSON 出题模板，请到「API 与模板设置」里新建一个要求输出 [{"q":"…","a":"…"}] 的模板', { tone: 'danger' });
      } else {
        setPromptId(pr.find(p => p.id === 'p_grounded')?.id ?? pr[0]?.id ?? '');
        const selected = state.selectedNodeId;
        if (selected && state.nodes.some(n => n.id === selected)) setTargetQuizNodeId(selected);
      }
    } catch (e) {
      setLoadError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [initialNodeId]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  useEffect(() => {
    if (!settingsOpen && !packDialog) return;
    // Capture-phase guard: while a dialog is open, don't let the app-level shortcuts open quick capture/search behind it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (settingsOpen) setSettingsOpen(false);
        else setPackDialog(null);
        return;
      }
      const target = e.target;
      const typing = target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.stopPropagation(); return; }
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'n') e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [settingsOpen, packDialog]);

  const allSources = useMemo<SourceItem[]>(() => {
    const list: SourceItem[] = [];
    excerpts.forEach(e => list.push({
      key: `excerpt:${e.id}`, kind: '摘录', title: e.sourceTitle || '摘录卡',
      body: `原文：${e.quote}\n转述：${e.paraphrase}`,
    }));
    nodes.forEach(n => {
      if (n.summary.trim()) list.push({ key: `node:${n.id}`, kind: '节点总结', title: n.title, body: n.summary });
    });
    dialogues.forEach(c => list.push({ key: `chat:${c.id}`, kind: 'AI对话', title: c.title, body: c.body }));
    notes.forEach(n => list.push({ key: `note:${n.id}`, kind: '便签', title: n.text.slice(0, 20) || '便签', body: n.text }));
    return list;
  }, [excerpts, nodes, dialogues, notes]);
  const sourceKeySet = useMemo(() => new Set(allSources.map(s => s.key)), [allSources]);

  const activePack = packs.find(p => p.id === activePackId) ?? packs[0] ?? null;
  const activePrompt = prompts.find(p => p.id === promptId) ?? prompts[0] ?? null;

  const picked = useMemo(
    () => (activePack ? allSources.filter(s => activePack.sourceKeys.includes(s.key)) : []),
    [activePack, allSources],
  );

  const assembled = useMemo(() => {
    const ctx = picked.map(s => `[${s.kind}] ${s.title}\n${s.body}`).join('\n\n---\n\n');
    return `${activePrompt?.body ?? ''}\n\n【已选资料集：${activePack?.name ?? '未选'}（${picked.length} 份）】\n${ctx || '（尚未勾选资料）'}\n\n【我的问题】\n${question.trim() || '请帮我梳理核心脉络与理解盲区。'}`;
  }, [activePack, activePrompt, picked, question]);

  const estTokens = useMemo(() => estimateTokens(assembled), [assembled]);
  const estCost = config ? estimateCostCny(config.provider, estTokens).toFixed(4) : '0.0000';
  const today = dateStr(0);
  const todayTokens = useMemo(() => usageLogs.filter(l => l.date === today).reduce((a, b) => a + b.totalTokens, 0), [usageLogs, today]);
  const totalTokens = useMemo(() => usageLogs.reduce((a, b) => a + b.totalTokens, 0), [usageLogs]);
  const estimatedLogs = useMemo(() => usageLogs.filter(l => l.estimated).length, [usageLogs]);

  const targetNode = nodes.find(n => n.id === targetQuizNodeId);
  const hasAnswer = !running && !runError && output.trim().length > 0;

  const savePacksOrRollback = async (next: TopicPack[], previous: TopicPack[], failurePrefix: string): Promise<boolean> => {
    setPacks(next);
    try {
      await saveTopicPacks(next);
      return true;
    } catch (e) {
      setPacks(previous);
      toast(`${failurePrefix}：${errorText(e)}`, { tone: 'danger' });
      return false;
    }
  };

  const toggleSourceKey = async (key: string) => {
    const pack = activePack;
    if (!pack) return;
    const has = pack.sourceKeys.includes(key);
    const nextPack: TopicPack = {
      ...pack,
      sourceKeys: has ? pack.sourceKeys.filter(k => k !== key) : [...pack.sourceKeys, key],
      updatedAt: dateStr(0),
    };
    const next = packs.map(p => (p.id === pack.id ? nextPack : p));
    await savePacksOrRollback(next, packs, '保存资料勾选失败');
  };

  const savePackName = async (name: string): Promise<boolean> => {
    const clean = name.trim();
    if (!clean) return false;
    if (packs.some(p => p.name.toLowerCase() === clean.toLowerCase() && !(packDialog?.mode === 'rename' && p.id === activePack?.id))) {
      toast('已经有同名专题了，换个名字吧', { tone: 'danger' });
      return false;
    }
    if (packDialog?.mode === 'rename') {
      const pack = activePack;
      if (!pack) return false;
      const nextPack: TopicPack = { ...pack, name: clean, updatedAt: dateStr(0) };
      const next = packs.map(p => (p.id === pack.id ? nextPack : p));
      const ok = await savePacksOrRollback(next, packs, '重命名专题失败');
      if (ok) toast(`已重命名为「${clean}」`);
      return ok;
    }
    const pack: TopicPack = { id: uid('tp'), name: clean, sourceKeys: [], nodeId: '', updatedAt: dateStr(0) };
    const next = [pack, ...packs];
    const ok = await savePacksOrRollback(next, packs, '创建专题失败');
    if (ok) {
      setActivePackId(pack.id);
      toast(`已新建专题「${clean}」，现在可以勾选资料了`);
    }
    return ok;
  };

  const deletePack = async () => {
    if (!activePack) return;
    if (packs.length <= 1) { toast('至少保留一个专题资料集'); return; }
    const okDelete = await confirmAction({
      title: '删除这个专题资料集？',
      message: `确定删除专题「${activePack.name}」吗？`,
      detail: '只会删除这个专题的勾选/专用资料范围和设置；摘录、便签、对话、节点和原文件本身不会删除。',
      confirmLabel: '删除专题',
      tone: 'danger',
    });
    if (!okDelete) return;
    const next = packs.filter(p => p.id !== activePack.id);
    const ok = await savePacksOrRollback(next, packs, '删除专题失败');
    if (ok) {
      setActivePackId(next[0]?.id ?? '');
      toast('已删除专题（摘录、便签和对话本身没有删除）');
    }
  };

  const openSettings = () => {
    if (!config) return;
    setDraftConfig({ ...config });
    setDraftPrompts(prompts.map(p => ({ ...p })));
    setSettingsOpen(true);
  };

  const updateDraftPrompt = (id: string, patch: Partial<Pick<PromptTemplate, 'name' | 'body'>>) => {
    setDraftPrompts(prev => prev.map(p => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addDraftPrompt = () => {
    setDraftPrompts(prev => [...prev, { id: uid('p'), name: '', body: '' }]);
  };

  const removeDraftPrompt = (id: string) => {
    if (draftPrompts.length <= 1) { toast('至少保留一个 Prompt 模板'); return; }
    setDraftPrompts(prev => prev.filter(p => p.id !== id));
  };

  const saveSettings = async () => {
    if (!draftConfig || savingSettings) return;
    if (!draftPrompts.length) { toast('至少保留一个 Prompt 模板', { tone: 'danger' }); return; }
    if (draftPrompts.some(p => !p.name.trim() || !p.body.trim())) {
      toast('每个 Prompt 模板都需要填写名称和内容', { tone: 'danger' });
      return;
    }
    const cleanPrompts = normalizePromptTemplates(draftPrompts);
    setSavingSettings(true);
    try {
      await saveAIConfig(draftConfig);
      await savePromptTemplates(cleanPrompts);
      setConfig({ ...draftConfig });
      setPrompts(cleanPrompts);
      if (!cleanPrompts.some(p => p.id === promptId)) setPromptId(cleanPrompts[0].id);
      setSettingsOpen(false);
      toast('AI 设置与 Prompt 模板已保存到本机');
    } catch (e) {
      toast(`保存设置失败：${errorText(e)}`, { tone: 'danger' });
    } finally {
      setSavingSettings(false);
    }
  };

  const runAI = async () => {
    if (!config || runningRef.current) return;
    const promptName = activePrompt?.name ?? '自定义';
    const packName = activePack?.name ?? '未选专题';
    const userQuestion = question.trim() || '请帮我梳理核心脉络与理解盲区。';
    const assembledText = assembled;
    runningRef.current = true;
    setRunning(true);
    setRunError('');
    setOutput('');
    setOutputMeta(null);
    try {
      const res = await callAI(config, assembledText);
      setOutput(res.content);
      setOutputMeta({ model: res.model, promptName, packName, userQuestion, totalTokens: res.totalTokens, estimated: res.estimated });
      let logged = false;
      try {
        const nextLogs = await appendAIUsageLog({
          model: res.model, promptName,
          promptTokens: res.promptTokens, completionTokens: res.completionTokens, totalTokens: res.totalTokens,
          estimated: res.estimated,
        });
        setUsageLogs(nextLogs);
        logged = true;
      } catch (e) {
        toast(`回答已拿到，但用量记录写入 SQLite 失败：${errorText(e)}`, { tone: 'danger' });
      }
      if (logged) toast(`完成 · 本次${res.estimated ? '估算' : '消耗'} ${res.totalTokens} tokens`);
    } catch (e) {
      setRunError(errorText(e));
      toast('调用失败，请检查设置或改用「复制上下文给外部 AI」', { tone: 'danger' });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  const saveReplyToDialogue = async () => {
    if (!hasAnswer || savingReply) return;
    setSavingReply(true);
    try {
      const card = await createDialogueCard({
        title: `${outputMeta?.packName ?? activePack?.name ?? '专题'} · ${outputMeta?.promptName ?? activePrompt?.name ?? 'AI'}`,
        sourceApp: config ? (PROVIDER_PRESETS[config.provider]?.label ?? config.provider) : 'AI',
        nodeId: targetNode?.id ?? '',
        turns: [
          { role: 'user', text: outputMeta?.userQuestion || question.trim() || '请帮我梳理核心脉络与理解盲区。' },
          { role: 'ai', text: output.trim() },
        ],
      });
      setDialogues(prev => [card, ...prev.filter(c => c.id !== card.id)]);
      const pack = activePack;
      let addedToPack = false;
      if (pack) {
        const key = `chat:${card.id}`;
        if (!pack.sourceKeys.includes(key)) {
          const nextPack: TopicPack = { ...pack, sourceKeys: [...pack.sourceKeys, key], updatedAt: dateStr(0) };
          const next = packs.map(p => (p.id === pack.id ? nextPack : p));
          addedToPack = await savePacksOrRollback(next, packs, '对话已保存，但把它加入当前专题勾选失败');
        } else {
          addedToPack = true;
        }
      }
      toast(`已存入「收集 → 对话导入」${targetNode ? `并挂到「${targetNode.title}」` : ''}${addedToPack ? '；也自动勾进了当前专题' : ''}`);
    } catch (e) {
      toast(`保存对话失败：${errorText(e)}`, { tone: 'danger' });
    } finally {
      setSavingReply(false);
    }
  };

  const saveReplyToNote = () => {
    if (!hasAnswer) return;
    const id = addNote(output.trim(), 'AI整理');
    if (id) toast('已存入「收集 → 便签」（标签：AI整理）');
    else toast('保存便利签失败', { tone: 'danger' });
  };

  const importReplyQuizzes = () => {
    if (!hasAnswer) return;
    if (!targetNode) { toast('请先选择要挂载自测题的知识节点', { tone: 'danger' }); return; }
    const quizzes = parseQuizJsonFromReply(output);
    if (!quizzes.length) {
      toast('未在回答里识别到 [{"q":"问题","a":"参考答案"}] JSON 数组；请使用「自动出题」模板重试', { tone: 'danger' });
      return;
    }
    const existing = new Set((targetNode.quizzes ?? []).map(q => `${q.q}\u0000${q.a}`));
    const fresh = quizzes.filter(q => !existing.has(`${q.q}\u0000${q.a}`));
    if (!fresh.length) { toast('这些题已经在节点里了，没有重复导入'); return; }
    fresh.forEach(q => addNodeQuiz(targetNode.id, q.q, q.a));
    const skipped = quizzes.length - fresh.length;
    toast(`已一键导入 ${fresh.length} 道自测题到「${targetNode.title}」${skipped ? `（跳过 ${skipped} 道重复）` : ''}，可在「今日复习队列」看到`);
  };

  const copyContext = async () => {
    try {
      if (!navigator.clipboard) throw new Error('当前窗口不支持剪贴板');
      await navigator.clipboard.writeText(assembled);
      toast('已复制完整资料上下文 + Prompt');
    } catch (e) {
      toast(`复制失败：${errorText(e)}`, { tone: 'danger' });
    }
  };

  if (loading) {
    return <div className="card reader-state"><Icon icon={LoaderCircle} size={24} className="spin" /><div>正在读取 AI 配置、专题资料集与调用记录…</div></div>;
  }

  if (loadError || !config) {
    return (
      <div className="card reader-state">
        <div className="pill pill-warn">读取 AI 工作台失败</div>
        <div>{loadError || 'AI 配置尚未载入'}</div>
        <button type="button" className="btn btn-sm" onClick={() => { void loadAll(); }}>重试</button>
      </div>
    );
  }

  return (
    <div className="form-stack" style={{ gap: 16 }}>
      {/* Top toolbar */}
      <div className="card" style={{ padding: '12px 16px' }}>
        <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <select
              className="select"
              aria-label="选择专题资料集"
              style={{ width: 200 }}
              value={activePack?.id ?? ''}
              onChange={e => setActivePackId(e.target.value)}
            >
              {packs.map(p => <option key={p.id} value={p.id}>{p.name} ({p.sourceKeys.filter(k => sourceKeySet.has(k)).length})</option>)}
            </select>
            <button type="button" id="pack-create-btn" className="btn btn-sm" onClick={() => setPackDialog({ mode: 'create' })}>
              <Icon icon={Plus} size={14} /> 新建专题
            </button>
            <button
              type="button"
              className="btn btn-sm"
              title="重命名当前专题"
              aria-label="重命名当前专题"
              disabled={!activePack}
              onClick={() => setPackDialog({ mode: 'rename' })}
            >
              <Icon icon={Pencil} size={14} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              title={packs.length <= 1 ? '至少保留一个专题资料集' : '删除当前专题（不会删除资料本身）'}
              aria-label="删除当前专题"
              disabled={packs.length <= 1 || !activePack}
              onClick={() => { void deletePack(); }}
            >
              <Icon icon={Trash2} size={14} />
            </button>
          </div>
          <div className="row-wrap" style={{ gap: 8 }}>
            <span className="pill" title="今日与累计均按全部 AI 调用记录汇总">今日 {todayTokens} tok · 累计 {totalTokens} tok</span>
            <button type="button" id="ai-settings-btn" className="btn btn-sm" onClick={openSettings}>
              <Icon icon={Settings2} size={14} /> API 与模板设置
            </button>
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        {/* Left: pick grounded sources */}
        <section className="card">
          <div className="card-head" style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div className="t-card">1. 勾选本专题资料（{picked.length} 份）</div>
            <span className="t-cap mono" title="按当前服务商参考输入价粗估，不是账单">≈ {estTokens} tokens（约 ¥{estCost}）</span>
          </div>
          <div className="form-stack" style={{ maxHeight: 420, overflowY: 'auto', gap: 6, paddingRight: 2 }}>
            {allSources.map(s => {
              const checked = activePack?.sourceKeys.includes(s.key) ?? false;
              return (
                <label key={s.key} data-source-key={s.key} className="row section-inset" style={{ cursor: 'pointer', padding: '8px 10px', alignItems: 'flex-start' }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => { void toggleSourceKey(s.key); }}
                    style={{ marginTop: 4, width: 16, height: 16, accentColor: 'var(--brand)', flexShrink: 0, cursor: 'pointer' }}
                  />
                  <div className="grow">
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className="pill">{s.kind}</span>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{s.title}</span>
                    </div>
                    <div className="t-cap" style={{ marginTop: 2 }}>{s.body.replace(/\s+/g, ' ').slice(0, 72)}…</div>
                  </div>
                </label>
              );
            })}
            {!allSources.length && <div className="empty">还没有可用资料，先去添加摘录、便签或节点总结。</div>}
            {allSources.length > 0 && picked.length === 0 && (
              <div className="t-cap" style={{ padding: '4px 2px' }}>这个专题还没勾选资料。勾选摘录、便签、节点总结或 AI 对话后，提问会自动带上它们。</div>
            )}
          </div>
        </section>

        {/* Right: prompt & answer */}
        <section className="card">
          <div className="card-head">
            <div className="t-card">2. 角色模板与提问</div>
            <span className="pill pill-info">{PROVIDER_PRESETS[config.provider]?.label ?? config.provider}</span>
          </div>
          <div className="form-stack">
            <label className="field-lbl">选择 AI 导师角色
              <select id="ai-prompt-select" className="select" value={activePrompt?.id ?? ''} onChange={e => setPromptId(e.target.value)}>
                {prompts.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="field-lbl">你的问题 / 指令
              <textarea
                id="ai-question"
                className="textarea"
                style={{ minHeight: 82 }}
                value={question}
                onChange={e => setQuestion(e.target.value)}
                onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void runAI(); } }}
                placeholder="例如：只用我勾选的资料帮我整理对比，或指出我理解的漏洞…（Ctrl+Enter 发送）"
              />
            </label>
            <div className="row-wrap">
              <button type="button" id="ai-run-btn" className="btn btn-brand" disabled={running} onClick={() => { void runAI(); }}>
                <Icon icon={running ? LoaderCircle : Sparkles} size={15} className={running ? 'spin' : ''} /> {running ? '思考中…' : '直接调用 AI'}
              </button>
              <button type="button" className="btn" onClick={() => { void copyContext(); }}>
                <Icon icon={Copy} size={15} /> 复制上下文给外部 AI
              </button>
            </div>

            <div id="ai-answer" className="section-inset" style={{ minHeight: 140, maxHeight: 320, overflowY: 'auto', whiteSpace: 'pre-wrap', fontSize: 13, overflowWrap: 'anywhere' }}>
              {running
                ? <span className="t-cap">AI 正在思考，请稍候…（最长等待约 90 秒）</span>
                : runError
                  ? <span style={{ color: 'var(--sem-danger)' }}>调用失败：{runError}</span>
                  : output || <span className="t-cap">回答会显示在这里（桌面端经 Rust 后端转发，不受浏览器跨域限制）。</span>}
            </div>

            {hasAnswer && outputMeta && (
              <div className="t-cap">
                本次 {outputMeta.totalTokens} tokens{outputMeta.estimated ? '（接口未返回 usage，为本地估算）' : '（来自接口返回的 usage）'} · {outputMeta.model} · 模板「{outputMeta.promptName}」
              </div>
            )}

            {hasAnswer && (
              <div className="form-stack" style={{ paddingTop: 10, borderTop: '1px solid var(--border-soft)', gap: 8 }}>
                <div className="row-wrap">
                  <button type="button" id="ai-save-dialogue" className="btn btn-sm" disabled={savingReply} onClick={() => { void saveReplyToDialogue(); }}>
                    <Icon icon={MessageSquarePlus} size={14} /> {savingReply ? '保存中…' : '存为对话卡'}
                  </button>
                  <button type="button" id="ai-save-note" className="btn btn-sm" onClick={saveReplyToNote}>
                    <Icon icon={BookmarkPlus} size={14} /> 存为便利签
                  </button>
                </div>
                <div className="row-wrap">
                  <label className="t-cap" htmlFor="ai-target-node">挂载知识节点（保存对话 / 导入题目时使用）</label>
                  <select
                    id="ai-target-node"
                    className="select"
                    style={{ width: 200, minHeight: 30, fontSize: 12 }}
                    value={targetNode?.id ?? ''}
                    onChange={e => setTargetQuizNodeId(e.target.value)}
                  >
                    <option value="">不挂载 / 选择节点…</option>
                    {nodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
                  </select>
                  <button type="button" id="ai-import-quiz" className="btn btn-sm btn-ok" onClick={importReplyQuizzes}>
                    <Icon icon={FileQuestion} size={14} /> 一键导入自测题
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Token usage log */}
      <section className="card" id="ai-usage">
        <div className="card-head" style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div className="t-card">最近 AI 调用与 Token 消耗</div>
          <span className="t-cap">{usageLogs.length} 条记录 · 今日 {todayTokens} tok / 累计 {totalTokens} tok{estimatedLogs ? ` · 其中 ${estimatedLogs} 条为估算` : ''}</span>
        </div>
        {usageLogs.slice(0, 8).map(l => (
          <div key={l.id} className="between" style={{ flexWrap: 'wrap', padding: '6px 0', borderBottom: '1px solid var(--border-soft)', fontSize: 12.5, gap: 4 }}>
            <span>
              <b>{l.promptName}</b> · <span className="pill">{l.model}</span>{l.estimated ? <span className="pill pill-warn" style={{ marginLeft: 4 }} title="接口未返回 usage，使用本地估算">估算</span> : null}
            </span>
            <span className="mono t-cap">{l.date} {l.time} · 输入 {l.promptTokens} / 输出 {l.completionTokens} · 共 {l.totalTokens} tok</span>
          </div>
        ))}
        {!usageLogs.length && <div className="t-cap">还没有调用记录。配置好 API 后点「直接调用 AI」试一次；不想用 Key 也可以先「复制上下文给外部 AI」。</div>}
        {usageLogs.length > 8 && <div className="t-cap" style={{ marginTop: 6 }}>仅显示最近 8 条；今日/累计按全部记录汇总。</div>}
        <div className="t-cap" style={{ marginTop: 8 }}>
          每次调用都会把 token 用量写入本机 SQLite 的 events 表；优先采用接口返回的真实 usage，接口没返回时才本地估算并标注「估算」。
        </div>
      </section>

      {/* Inline AI Settings & Prompt Templates Modal */}
      {settingsOpen && draftConfig && createPortal(
        <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) setSettingsOpen(false); }}>
          <div id="ai-settings-modal" className="modal" role="dialog" aria-modal="true" aria-label="AI 接口与 Prompt 模板" style={{ maxWidth: 680 }}>
            <div className="modal-head">
              <div>
                <div className="eyebrow" style={{ color: 'var(--brand)', fontSize: 11, fontWeight: 800, letterSpacing: 1 }}>M3 · 仅存本机</div>
                <h2 className="t-sec m-0">API 配置与 Prompt 模板</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="关闭设置" onClick={() => setSettingsOpen(false)}><Icon icon={X} /></button>
            </div>
            <div className="form-stack">
              <div className="grid-2" style={{ gap: 10 }}>
                <label className="field-lbl">服务商
                  <select
                    className="select"
                    value={draftConfig.provider}
                    onChange={e => {
                      const p = e.target.value as AIProviderId;
                      setDraftConfig({ ...draftConfig, provider: p, baseUrl: PROVIDER_PRESETS[p].baseUrl || draftConfig.baseUrl, model: PROVIDER_PRESETS[p].model || draftConfig.model });
                    }}
                  >
                    {Object.entries(PROVIDER_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                </label>
                <label className="field-lbl">模型名称
                  <input className="input mono" value={draftConfig.model} onChange={e => setDraftConfig({ ...draftConfig, model: e.target.value })} />
                </label>
              </div>
              <label className="field-lbl">Base URL
                <input className="input mono" value={draftConfig.baseUrl} placeholder="https://api.deepseek.com/v1" onChange={e => setDraftConfig({ ...draftConfig, baseUrl: e.target.value })} />
              </label>
              <label className="field-lbl">API Key（仅保存在本机，绝不上传到任何 KNO-OS 服务器）
                <input className="input mono" type="password" autoComplete="off" value={draftConfig.apiKey} placeholder="sk-..." onChange={e => setDraftConfig({ ...draftConfig, apiKey: e.target.value })} />
              </label>
              <div className="t-cap">桌面端由 Rust 后端直接请求你填写的 Base URL（不受浏览器跨域限制）。Ollama 本地模型可留空 Key；切换服务商后会填入推荐地址与模型，可自行修改。</div>

              <div style={{ borderTop: '1px solid var(--border-soft)', paddingTop: 10 }}>
                <div className="between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
                  <div className="t-card">Prompt 角色模板（可增删改）</div>
                  <button type="button" id="prompt-add-btn" className="btn btn-sm" onClick={addDraftPrompt}><Icon icon={Plus} size={14} /> 新增模板</button>
                </div>
                {draftPrompts.map((p) => (
                  <div key={p.id} className="section-inset" style={{ marginBottom: 8 }}>
                    <div className="row" style={{ marginBottom: 6, alignItems: 'stretch' }}>
                      <input
                        className="input"
                        style={{ fontWeight: 700 }}
                        value={p.name}
                        maxLength={60}
                        placeholder="模板名称（例如：自动出题）"
                        aria-label="Prompt 模板名称"
                        onChange={e => updateDraftPrompt(p.id, { name: e.target.value })}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-quiet"
                        aria-label={`删除模板 ${p.name || '未命名'}`}
                        title={draftPrompts.length <= 1 ? '至少保留一个模板' : '删除这个模板'}
                        disabled={draftPrompts.length <= 1}
                        onClick={() => removeDraftPrompt(p.id)}
                      >
                        <Icon icon={Trash2} size={14} />
                      </button>
                    </div>
                    <textarea
                      className="textarea"
                      style={{ minHeight: 62, fontSize: 12.5 }}
                      value={p.body}
                      placeholder={'模板内容，例如：请只输出 [{"q":"问题","a":"参考答案"}] 的 JSON 数组'}
                      aria-label={`Prompt 模板内容 ${p.name || '未命名'}`}
                      onChange={e => updateDraftPrompt(p.id, { body: e.target.value })}
                    />
                  </div>
                ))}
                <div className="t-cap">「一键导入自测题」需要回答是 JSON 数组；保留 id 为 p_quiz_json 的模板（或名称含“出题”的模板）会优先在复习队列跳转时选中。</div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-quiet" onClick={() => setSettingsOpen(false)}>取消</button>
                <button type="button" id="ai-settings-save" className="btn btn-brand" disabled={savingSettings} onClick={() => { void saveSettings(); }}>
                  {savingSettings ? '保存中…' : '保存设置'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {packDialog && (
        <PackNameDialog
          mode={packDialog.mode}
          initialName={packDialog.mode === 'rename' ? (activePack?.name ?? '') : ''}
          onClose={() => setPackDialog(null)}
          onSave={savePackName}
        />
      )}
    </div>
  );
}

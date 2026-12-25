import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Save, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { dateStr, daysUntil, isValidDateStr } from '../lib/date';
import { toast } from '../store/toastStore';
import { Icon } from './Icon';

interface QuizEditorModalProps {
  mode: 'add' | 'edit';
  initialNodeId?: string;
  quizId?: string;
  onClose: () => void;
}

const DATE_PRESETS = [
  { label: '今天', offset: 0 },
  { label: '明天', offset: 1 },
  { label: '3 天后', offset: 3 },
  { label: '7 天后', offset: 7 },
  { label: '14 天后', offset: 14 },
];

/** Add/edit a self-test question and manage the day it enters the "今日复习" queue. */
export function QuizEditorModal({ mode, initialNodeId, quizId, onClose }: QuizEditorModalProps) {
  const nodes = useAppStore(s => s.nodes);
  const maps = useAppStore(s => s.knowledgeMaps);
  const activeMapId = useAppStore(s => s.activeMapId);
  const addNodeQuiz = useAppStore(s => s.addNodeQuiz);
  const updateNodeQuiz = useAppStore(s => s.updateNodeQuiz);
  const isEdit = mode === 'edit';
  const editingNode = nodes.find(n => (n.quizzes ?? []).some(q => q.id === quizId));
  const editingQuiz = editingNode?.quizzes?.find(q => q.id === quizId);
  const firstNodeId = nodes.some(n => n.id === initialNodeId)
    ? initialNodeId!
    : (editingNode?.id ?? nodes.find(n => n.mapId === activeMapId)?.id ?? nodes[0]?.id ?? '');

  const [nodeId, setNodeId] = useState(firstNodeId);
  const [question, setQuestion] = useState(editingQuiz?.q ?? '');
  const [answer, setAnswer] = useState(editingQuiz?.a ?? '');
  const [reviewDate, setReviewDate] = useState(editingQuiz?.nextReviewAt || dateStr(0));
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const dateHint = (() => {
    if (!isValidDateStr(reviewDate)) return '请选择有效的复习日期。';
    const delta = daysUntil(reviewDate);
    if (delta < 0) return '这个日期已经过去，保存后会立即出现在今日待复习队列。';
    if (delta === 0) return '今天到期：保存后会出现在今日待复习队列。';
    return `还有 ${delta} 天到期（${reviewDate}）；到期前不会出现在今日待复习队列。`;
  })();

  const handleSave = () => {
    setError('');
    const cq = question.trim();
    const ca = answer.trim();
    const rd = reviewDate.trim();
    if (!nodes.length) {
      setError('知识图里还没有知识节点，请先到「知识」页新建节点。');
      return;
    }
    if (!nodeId) {
      setError('请选择要挂载自测题的知识节点。');
      return;
    }
    if (!cq) {
      setError('题目不能为空，请写下要自测的问题。');
      return;
    }
    if (cq.length > 500) {
      setError('题目太长了（最多 500 字），请精简一下。');
      return;
    }
    if (ca.length > 2000) {
      setError('参考答案太长了（最多 2000 字），请精简一下。');
      return;
    }
    if (!isValidDateStr(rd)) {
      setError('请填写有效的下次复习日期（年-月-日）。');
      return;
    }

    if (isEdit) {
      if (!quizId || !editingQuiz) {
        setError('这道题已经不存在了，可能在别处被删除了。');
        return;
      }
      const ok = updateNodeQuiz(nodeId, quizId, { q: cq, a: ca, nextReviewAt: rd });
      if (!ok) {
        setError('保存失败：同一个知识节点里已经有完全相同的题目和答案，请改一下题目或答案。');
        return;
      }
      toast(rd > dateStr(0) ? `自测题已更新，下次复习排到 ${rd}` : '自测题已更新，已排入今日复习');
      onClose();
      return;
    }

    const ok = addNodeQuiz(nodeId, cq, ca, rd);
    if (!ok) {
      setError('添加失败：这个知识节点里已经有完全相同的题目和答案，请改一下题目或答案。');
      return;
    }
    toast(rd > dateStr(0) ? `已添加自测题，下次复习排到 ${rd}` : '已添加自测题，已排入今日复习');
    onClose();
  };

  return createPortal(
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal small quiz-editor-modal" id="quiz-editor-modal" role="dialog" aria-modal="true" aria-label={isEdit ? '编辑自测题与复习排期' : '新增自测题'}>
        <div className="modal-head">
          <div>
            <div className="eyebrow">REVIEW SCHEDULE</div>
            <h2 className="t-sec m-0">{isEdit ? '编辑自测题' : '新增自测题'}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭自测题编辑框"><Icon icon={X} /></button>
        </div>

        <div className="form-stack">
          <label className="field-lbl">
            知识节点
            <select id="quiz-editor-node" className="select" value={nodeId} onChange={e => setNodeId(e.target.value)} disabled={isEdit} title={isEdit ? '正在编辑这道题，所属节点暂不可更改' : '选择这道题挂载到哪个知识节点'}>
              {maps.map(m => {
                const mapNodes = nodes.filter(n => n.mapId === m.id);
                if (!mapNodes.length) return null;
                return (
                  <optgroup key={m.id} label={m.name}>
                    {mapNodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
                  </optgroup>
                );
              })}
              {nodes.some(n => !maps.some(m => m.id === n.mapId)) && (
                <optgroup label="未分组">
                  {nodes.filter(n => !maps.some(m => m.id === n.mapId)).map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
                </optgroup>
              )}
            </select>
          </label>

          <label className="field-lbl">
            问题（必填）
            <textarea
              id="quiz-editor-question"
              className="textarea"
              rows={3}
              maxLength={500}
              value={question}
              onChange={e => { setQuestion(e.target.value); setError(''); }}
              placeholder="例如：矩阵乘法的几何本质是什么？"
              autoFocus
            />
          </label>

          <label className="field-lbl">
            参考答案（可选）
            <textarea
              id="quiz-editor-answer"
              className="textarea"
              rows={4}
              maxLength={2000}
              value={answer}
              onChange={e => { setAnswer(e.target.value); setError(''); }}
              placeholder="写下复习时想对照的参考答案"
            />
          </label>

          <div className="quiz-editor-schedule section-inset">
            <label className="field-lbl">
              下次复习日期
              <input
                id="quiz-editor-date"
                type="date"
                className="input"
                value={reviewDate}
                onChange={e => { setReviewDate(e.target.value); setError(''); }}
              />
            </label>
            <div className="row-wrap" style={{ marginTop: 8 }}>
              {DATE_PRESETS.map(p => {
                const d = dateStr(p.offset);
                return (
                  <button
                    type="button"
                    key={p.offset}
                    className={`chip${reviewDate === d ? ' active' : ''}`}
                    data-quiz-date-preset={p.offset}
                    onClick={() => { setReviewDate(d); setError(''); }}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <div className="t-cap" id="quiz-editor-date-hint" style={{ marginTop: 6, lineHeight: 1.7 }}>{dateHint}</div>
          </div>

          {error && <div id="quiz-editor-error" className="quiz-editor-error" role="alert">{error}</div>}

          <div className="t-cap">答对会自动拉长间隔（1 → 3 → 7 → 14 … 天，最长 60 天）；答错会排回今天。手动改期只影响下次出现的日期。</div>

          <div className="modal-actions">
            <button type="button" className="btn btn-quiet" id="quiz-editor-cancel" onClick={onClose}>取消</button>
            <button type="button" className="btn btn-brand" id="quiz-editor-save" onClick={handleSave}>
              <Icon icon={Save} size={15} /> {isEdit ? '保存修改' : '添加题目'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

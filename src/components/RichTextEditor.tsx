import { useRef } from 'react';
import { RichText, RICH_COLORS, RICH_FONTS, RICH_SIZES } from '../lib/richText';

/** Textarea + safe markup toolbar. Formatting is stored in the existing paraphrase string; no HTML is stored or injected. */
export function RichTextEditor({ id, value, onChange, minHeight = 72, placeholder }: {
  id: string; value: string; onChange: (value: string) => void; minHeight?: number; placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const wrap = (before: string, after: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || '文字';
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      const cur = ref.current; if (!cur) return;
      cur.focus();
      const a = start + before.length;
      cur.setSelectionRange(a, a + selected.length);
    });
  };
  return (
    <div className="rich-editor">
      <div className="rich-toolbar" role="toolbar" aria-label="我的转述富文本格式">
        <button type="button" className="rich-btn" data-format="bold" title="加粗选中文字" onClick={() => wrap('**', '**')}><b>B</b></button>
        <button type="button" className="rich-btn" data-format="italic" title="斜体选中文字" onClick={() => wrap('*', '*')}><i>I</i></button>
        <span className="rich-sep" />
        <span className="t-cap rich-label">颜色</span>
        {RICH_COLORS.map(c => (
          <button key={c.value} type="button" className="rich-color" data-format="color" data-value={c.value} title={`文字颜色：${c.label}`} aria-label={`文字颜色 ${c.label}`} style={{ background: c.value }} onClick={() => wrap(`{c:${c.value}|`, '}')} />
        ))}
        <span className="rich-sep" />
        <span className="t-cap rich-label">字号</span>
        {RICH_SIZES.map(s => <button key={s} type="button" className="rich-btn rich-size" data-format="size" data-value={s} title={`字号 ${s}px`} onClick={() => wrap(`{s:${s}|`, '}')}>{s}</button>)}
        <span className="rich-sep" />
        <span className="t-cap rich-label">字体</span>
        {Object.entries(RICH_FONTS).map(([key, family]) => (
          <button key={key} type="button" className="rich-btn" data-format="font" data-value={key} title={`字体：${key}`} style={{ fontFamily: family }} onClick={() => wrap(`{f:${key}|`, '}')}>{{ sans: '黑', serif: '宋', kai: '楷', mono: '等' }[key]}</button>
        ))}
      </div>
      <textarea id={id} ref={ref} className="textarea rich-textarea" style={{ minHeight }} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} />
      {value.trim() && <div className="rich-preview"><span className="t-cap">预览：</span><RichText text={value} /></div>}
    </div>
  );
}

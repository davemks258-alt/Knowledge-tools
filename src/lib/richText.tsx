import type { CSSProperties, ReactNode } from 'react';
import { WikiText } from './WikiText';

export const RICH_FONTS: Record<string, string> = {
  sans: 'var(--sans)',
  serif: 'Georgia, "Times New Roman", "Songti SC", "SimSun", serif',
  kai: '"Kaiti SC", KaiTi, STKaiti, serif',
  mono: 'var(--mono)',
};

export const RICH_FONT_LABELS: Record<string, string> = { sans: '黑体', serif: '宋体', kai: '楷体', mono: '等宽' };
export const RICH_COLORS = [
  { label: '墨黑', value: '#181614' }, { label: '砖红', value: '#b42318' }, { label: '赭橙', value: '#b45309' },
  { label: '松绿', value: '#166534' }, { label: '靛蓝', value: '#1d4ed8' }, { label: '葡萄紫', value: '#6b21a8' },
];
export const RICH_SIZES = [12, 14, 16, 18, 22, 28];

interface RichStyle { bold?: boolean; italic?: boolean; color?: string; size?: number; font?: string; }

function toCss(style: RichStyle): CSSProperties | undefined {
  const css: CSSProperties = {};
  if (style.bold) css.fontWeight = 800;
  if (style.italic) css.fontStyle = 'italic';
  if (style.color) css.color = style.color;
  if (style.size) css.fontSize = `${style.size}px`;
  if (style.font && RICH_FONTS[style.font]) css.fontFamily = RICH_FONTS[style.font];
  return Object.keys(css).length ? css : undefined;
}

function parseInline(text: string, style: RichStyle, keyPrefix: string, onOpen?: (title: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = '';
  let i = 0;
  let n = 0;
  const flush = () => {
    if (!buf) return;
    const k = `${keyPrefix}-${n++}`;
    if (onOpen) out.push(<span key={k} style={toCss(style)}><WikiText text={buf} onOpen={onOpen} /></span>);
    else out.push(<span key={k} style={toCss(style)}>{buf}</span>);
    buf = '';
  };
  while (i < text.length) {
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push(...parseInline(text.slice(i + 2, end), { ...style, bold: !style.bold }, `${keyPrefix}n${n++}`, onOpen));
        i = end + 2; continue;
      }
    }
    if (text[i] === '*' && text[i + 1] !== '*' && text[i - 1] !== '*') {
      const end = text.indexOf('*', i + 1);
      if (end > i + 1 && text[end + 1] !== '*') {
        flush();
        out.push(...parseInline(text.slice(i + 1, end), { ...style, italic: !style.italic }, `${keyPrefix}n${n++}`, onOpen));
        i = end + 1; continue;
      }
    }
    if (text[i] === '{') {
      const m = /^\{(c|s|f):([^|}]+)\|/.exec(text.slice(i));
      if (m) {
        let depth = 0; let j = i;
        for (; j < text.length; j++) {
          if (text[j] === '{') depth++;
          else if (text[j] === '}') { depth--; if (depth === 0) break; }
        }
        if (j < text.length) {
          const inner = text.slice(i + m[0].length, j);
          const next: RichStyle = { ...style };
          let ok = true;
          if (m[1] === 'c' && /^#[0-9a-f]{3,8}$/i.test(m[2])) next.color = m[2];
          else if (m[1] === 's' && /^\d+$/.test(m[2])) next.size = Math.min(48, Math.max(10, Number(m[2])));
          else if (m[1] === 'f' && RICH_FONTS[m[2]]) next.font = m[2];
          else ok = false;
          if (ok) {
            flush();
            out.push(...parseInline(inner, next, `${keyPrefix}n${n++}`, onOpen));
            i = j + 1; continue;
          }
        }
      }
    }
    buf += text[i++];
  }
  flush();
  return out;
}

/** Safe rich-text renderer for paraphrase/note fields. Unknown/malformed markers stay literal; raw HTML is never interpreted. */
export function RichText({ text, onOpen }: { text: string; onOpen?: (title: string) => void }): ReactNode {
  return <>{parseInline(text ?? '', {}, 'r', onOpen)}</>;
}

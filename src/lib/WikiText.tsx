import type { ReactNode } from 'react';

export function WikiText({ text, onOpen }: { text: string; onOpen: (title: string) => void }): ReactNode {
  const parts: ReactNode[] = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const name = m[1].trim();
    if (name) {
      const target = name;
      parts.push(
        <button key={`${m.index}-${target}`} type="button" className="wikilink" onClick={() => onOpen(target)}>
          [[{target}]]
        </button>,
      );
    } else {
      parts.push(m[0]);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

export function extractWikiTitles(text: string): string[] {
  const names: string[] = [];
  for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const name = m[1].trim();
    if (name) names.push(name);
  }
  return names;
}

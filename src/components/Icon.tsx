import type { LucideIcon } from 'lucide-react';
import type { CSSProperties } from 'react';

export function Icon({ icon: Glyph, size = 16, className, style }: { icon: LucideIcon; size?: number; className?: string; style?: CSSProperties }) {
  return <Glyph className={className ? `lucide ${className}` : 'lucide'} size={size} strokeWidth={1.65} style={style} aria-hidden="true" />;
}

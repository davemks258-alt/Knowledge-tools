import type { Excerpt, KnowledgeNode } from '../types';

export interface NodeEvidence {
  excerpts: Excerpt[];
  manualSources: { title: string; ref?: string }[];
  hasSource: boolean;
  hasSummary: boolean;
  hasQuiz: boolean;
  quizCount: number;
  passedQuizCount: number;
  allPassed: boolean;
  totalSources: number;
}

export function getEvidence(node: KnowledgeNode, excerpts: Excerpt[], extSourceCount = 0): NodeEvidence {
  const attached = excerpts.filter(e => e.nodeId === node.id);
  const manualSources = node.sources ?? [];
  const quizzes = node.quizzes ?? [];
  const passedQuizCount = quizzes.filter(q => q.passed).length;
  const totalSources = attached.length + manualSources.length + extSourceCount;
  const hasSource = totalSources > 0;
  const hasSummary = node.summary.trim().length >= 20;
  const hasQuiz = passedQuizCount > 0;
  return {
    excerpts: attached,
    manualSources,
    hasSource,
    hasSummary,
    hasQuiz,
    quizCount: quizzes.length,
    passedQuizCount,
    allPassed: hasSource && hasSummary && hasQuiz,
    totalSources,
  };
}

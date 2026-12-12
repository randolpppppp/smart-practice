export type QuestionType = 'single' | 'multiple' | 'judgment' | 'blank' | 'essay';
export type Answer = string | string[];
export interface PersonalAnswer { value: Answer; confirmed: boolean }
export type Grade = { status: 'correct' | 'incorrect' | 'ungraded'; reason?: string };

/** Only confirmed personal revisions may supersede the shared answer. */
export function resolveAnswer(shared: Answer | undefined, personal?: PersonalAnswer): Answer | undefined {
  return personal?.confirmed ? personal.value : shared;
}

type Strategy = (actual: Answer, expected: Answer) => Grade;
const result = (correct: boolean): Grade => ({ status: correct ? 'correct' : 'incorrect' });
const exact: Strategy = (actual, expected) => result(
  typeof actual === 'string' && typeof expected === 'string' && actual === expected,
);

/** Strategy dispatch keeps objective scoring separate from essay self/AI evaluation. */
const strategies: Record<QuestionType, Strategy> = {
  single: exact,
  judgment: exact,
  multiple: (actual, expected) => {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return result(false);
    const unique = new Set(actual);
    return result(unique.size === actual.length && actual.length === expected.length
      && expected.every(option => unique.has(option)));
  },
  // Each blank has its own list of accepted answers; no case/space normalization is assumed.
  blank: () => ({ status: 'ungraded', reason: '填空题需提供逐空可接受答案' }),
  essay: () => ({ status: 'ungraded', reason: '简答题需用户自评或可选 AI 辅助评分' }),
};

export function gradeAnswer(type: QuestionType, actual: Answer, shared?: Answer, personal?: PersonalAnswer): Grade {
  const expected = resolveAnswer(shared, personal);
  if (expected === undefined || expected.length === 0) {
    return { status: 'ungraded', reason: '答案待补充或待确认' };
  }
  return strategies[type](actual, expected);
}

export function gradeBlanks(actual: string[], accepted: string[][]): Grade {
  if (accepted.length === 0 || accepted.some(answers => answers.length === 0)) {
    return { status: 'ungraded', reason: '答案待补充' };
  }
  return result(actual.length === accepted.length
    && accepted.every((answers, index) => answers.includes(actual[index] ?? '')));
}

export interface FoundationStatus {
  stage: 'foundation';
  learningDataConnected: false;
  features: { accounts: false; import: false; practice: false; ai: false; review: false };
}

export type { QuestionData, Question, Library, User, ImportPreview, ImportIssue, AttemptResult, PublicLibrary, PublishedQuestion, PublicUpdate, StudyProgress, PaperMetadata, PaperSummary, TopicSummary, StudyCatalog, QualityIssue, QualityItem } from "./models.js";

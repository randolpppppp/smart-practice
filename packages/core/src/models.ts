import type { Answer, QuestionType } from './index.js';
export interface QuestionData {
  type: QuestionType; stem: string; options: { key: string; text: string }[];
  answer: Answer | null; acceptedAnswers: string[][]; answerConfirmed: boolean;
  analysis: string; notes: string; tags: string[]; answerOrigin?: 'manual'|'ai'; aiRunId?: number;
}
export interface Question extends QuestionData { id: number; libraryId: number; version: number; source: string; publicQuestionId?: number }
export interface Library { id: number; name: string; category: string; description: string; questionCount: number }
export interface User { id: number; username: string; isAdmin: boolean }
export interface ImportIssue {missingAnswer:boolean;optionProblems:string[];duplicateInBatch:boolean;duplicateInLibrary:boolean}
export interface ImportPreview { id: number; filename: string; text: string; warnings: string[]; questions: QuestionData[]; issues: ImportIssue[]; revision: number }
export type AttemptResult = 'correct' | 'incorrect' | 'ungraded';

export interface PublicLibrary {id:number;name:string;categoryId:number;category:string;description:string;questionCount:number}
export interface PublishedQuestion {id:number;version:number;data:QuestionData;sourceLabel:string;contributor:string;anonymous:boolean;updatedAt:string;libraries:{id:number;name:string;category:string}[];local:null|{id:number;libraryId:number;acceptedVersion:number;seenVersion:number;privateVersion:number}}
export interface PublicUpdate {publicId:number;publicVersion:number;acceptedVersion:number;seenVersion:number;questionId:number;privateVersion:number;libraryId:number;publicStem:string;personalStem:string}

export interface StudyProgress {
  total: number; answered: number; graded: number; correct: number; ready: number;
}
export interface PaperMetadata {
  year: number; half: '上半年'|'下半年'; batch: number|null;
}
export interface PaperSummary extends PaperMetadata, StudyProgress {
  id: number; name: string; ordered: boolean;
}
export interface TopicSummary extends StudyProgress {name: string; mistakes: number}
export interface StudyCatalog {
  progress: StudyProgress; papers: PaperSummary[]; topics: TopicSummary[]; topicCoverage: number;
}
export type QualityIssue = 'conflict'|'figure'|'analysis'|'answer'|'duplicate';
export interface QualityItem {
  id: number; libraryId: number; paper: string; number: number|null; page: number|null;
  stem: string; issues: QualityIssue[]; related: {id: number; libraryId: number; paper: string; number: number|null}[];
}

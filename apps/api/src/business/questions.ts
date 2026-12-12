import { z } from 'zod';
import type { Question, QuestionData } from '@smart-practice/core';
import type { DB } from './db.js';
import { rows, json } from './db.js';
import { HttpError } from './auth.js';
export const id = z.coerce.number().int().positive();
export const stemKeyword=z.string().trim().max(100).optional();
export const questionSchema = z.object({
  type: z.enum(['single','multiple','judgment','blank','essay']), stem: z.string().trim().min(1).max(20000),
  options: z.array(z.object({key: z.string().regex(/^[A-Z]$/), text: z.string().trim().min(1).max(3000)})).max(26),
  answer: z.union([z.string().max(20000), z.array(z.string().max(3000)).max(30), z.null()]),
  acceptedAnswers: z.array(z.array(z.string().min(1).max(3000)).min(1).max(20)).max(30),
  answerOrigin:z.enum(['manual','ai']).optional(),aiRunId:z.number().int().positive().optional(),
  answerConfirmed: z.boolean(), analysis: z.string().max(20000), notes: z.string().max(10000), tags: z.array(z.string().max(60)).max(20),
}).superRefine((q, ctx) => {
  const fail = (message: string) => ctx.addIssue({code:'custom',message});
  if(q.answerConfirmed && (q.type==='blank' ? q.acceptedAnswers.length===0 : q.answer===null || q.answer.length===0)) fail('确认答案前请先补充参考答案');
  if (new Set(q.options.map(o=>o.key)).size !== q.options.length) fail('选项标识不能重复');
  if (q.type === 'single' || q.type === 'multiple') {
    if (q.options.length < 2) fail('选择题至少需要两个选项');
    if (q.answerConfirmed && q.answer !== null && q.answer !== '') {
      const keys = q.type === 'single' ? [q.answer] : q.answer;
      if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string' || !q.options.some(o=>o.key===key))) fail('答案必须对应已有选项');
      if (Array.isArray(keys) && new Set(keys).size !== keys.length) fail('答案不能重复');
    }
  }
  if (q.type==='judgment' && q.answerConfirmed && q.answer !== null && q.answer !== '' && q.answer !== 'true' && q.answer !== 'false') fail('判断题答案必须为 true 或 false');
});
export type QuestionRow = {id: number; library_id: number; data: QuestionData | string; version: number; source: string};
export function mapQuestion(row: QuestionRow): Question { return {...json<QuestionData>(row.data),id:row.id,libraryId:row.library_id,version:row.version,source:row.source}; }
export async function ownedLibrary(db: DB, userId: number, libraryId: number) {
  const [row] = await rows(db, 'SELECT id FROM libraries WHERE id=? AND user_id=?', [libraryId,userId]);
  if (!row) throw new HttpError(404,'题库不存在');
}
export async function ownedQuestion(db: DB, userId: number, questionId: number, lock=false): Promise<Question> {
  const [row] = await rows<QuestionRow>(db, `SELECT id,library_id,data,version,source FROM questions WHERE id=? AND user_id=?${lock?' FOR UPDATE':''}`, [questionId,userId]);
  if (!row) throw new HttpError(404,'题目不存在'); return mapQuestion(row);
}
export function withoutAnswer(q: Question) {
  const {answer: _answer, acceptedAnswers: _accepted, analysis: _analysis, notes: _notes, ...visible} = q; return visible;
}

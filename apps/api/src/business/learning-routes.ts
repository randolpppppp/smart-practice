import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { z } from 'zod';
import { gradeAnswer,gradeBlanks,type Question,type AttemptResult } from '@smart-practice/core';
import { rows,write,transaction,json,type DB } from './db.js';
import { type Auth,HttpError } from './auth.js';
import { id,stemKeyword,ownedLibrary,ownedQuestion,mapQuestion,withoutAnswer,type QuestionRow } from './questions.js';
import {paperQuestions,studyTopics} from './study-catalog.js';
import {page,pagination} from './pagination.js';
const answerSchema=z.union([z.string().max(20000),z.array(z.string().max(3000)).max(30)]);
const examAnswers=z.array(z.object({questionId:id,answer:answerSchema,selfGrade:z.boolean().optional()})).max(100);
const examDuration=z.number().int().min(0).max(36000).default(0);
const timeLimit=z.number().int().min(1).max(180).optional();
const revisionSchema=z.number().int().nonnegative();
type ExamAnswers=z.infer<typeof examAnswers>;
type ExamResult={question:Question;answer:string|string[];result:AttemptResult;attemptId:number};
type StoredExam={snapshot:Question[]|string;submitted:number;results:ExamResult[]|string|null};
type ExamTimer={deadline:Date;duration_seconds:number;auto_submitted:number|null;expired:number};
function checkExamAnswers(snapshot:Question[],answers:z.infer<typeof examAnswers>){
  if(new Set(answers.map(a=>a.questionId)).size!==answers.length)throw new HttpError(400,'作答不能重复');
  if(answers.some(a=>!snapshot.some(q=>q.id===a.questionId)))throw new HttpError(400,'包含不属于本次考试的题目');
}
export function score(q:Question,answer:string|string[],selfGrade?:boolean):AttemptResult{
  if(q.type==='essay')return selfGrade===undefined?'ungraded':selfGrade?'correct':'incorrect';
  if(!q.answerConfirmed)return 'ungraded';
  if(q.type==='blank')return gradeBlanks(Array.isArray(answer)?answer:[answer],q.acceptedAnswers).status;
  return gradeAnswer(q.type,answer,q.answer??undefined).status;
}
async function record(db:DB,userId:number,q:Question,answer:string|string[],result:AttemptResult,mode:string,duration:number){
  const inserted=await write(db,'INSERT INTO attempts(user_id,question_id,question_version,snapshot,answer,result,mode,duration_seconds) VALUES(?,?,?,?,?,?,?,?)',[userId,q.id,q.version,JSON.stringify(q),JSON.stringify(answer),result,mode,duration]);
  if(result==='incorrect')await write(db,'INSERT INTO mistakes(user_id,question_id,mastered) VALUES(?,?,FALSE) ON DUPLICATE KEY UPDATE mastered=FALSE',[userId,q.id]);
  return inserted.insertId;
}
async function lockExam(db:DB,userId:number,examId:number){
  const [exam]=await rows<StoredExam>(db,'SELECT snapshot,submitted,results FROM exams WHERE id=? AND user_id=? FOR UPDATE',[examId,userId]);
  return exam;
}
async function readTimer(db:DB,examId:number){
  const [timer]=await rows<ExamTimer>(db,'SELECT deadline,duration_seconds,auto_submitted,deadline<=UTC_TIMESTAMP(3) expired FROM exam_timers WHERE exam_id=?',[examId]);
  return timer;
}
async function examResults(db:DB,userId:number,stored:ExamResult[]|string){
  const saved=json<ExamResult[]>(stored);
  const attempts=await rows<{id:number;result:AttemptResult}>(db,`SELECT id,result FROM attempts WHERE user_id=? AND id IN (${saved.map(()=>'?').join(',')})`,[userId,...saved.map(item=>item.attemptId)]);
  const byId=new Map(attempts.map(attempt=>[attempt.id,attempt.result]));
  return saved.map(item=>({...item,result:byId.get(item.attemptId)??item.result}));
}
async function finishExam(db:DB,userId:number,examId:number,snapshot:Question[],answers:ExamAnswers,duration:number,timer?:ExamTimer){
  const results:ExamResult[]=[];
  for(const q of snapshot){
    const answer=answers.find(a=>a.questionId===q.id);
    const value=answer?.answer??(q.type==='multiple'||q.type==='blank'?[]:'');
    const result=score(q,value,answer?.selfGrade);
    const attemptId=await record(db,userId,q,value,result,'exam',Math.floor(duration/snapshot.length));
    results.push({question:q,answer:value,result,attemptId});
  }
  await write(db,'UPDATE exams SET submitted=TRUE,results=? WHERE id=?',[JSON.stringify(results),examId]);
  await write(db,'DELETE FROM exam_drafts WHERE exam_id=?',[examId]);
  if(timer)await write(db,'UPDATE exam_timers SET auto_submitted=? WHERE exam_id=?',[!!timer.expired,examId]);
  return results;
}
async function finishExpiredExam(db:DB,userId:number,examId:number,snapshot:Question[],timer:ExamTimer){
  const [draft]=await rows<{answers:ExamAnswers|string}>(db,'SELECT answers FROM exam_drafts WHERE exam_id=?',[examId]);
  return finishExam(db,userId,examId,snapshot,draft?json(draft.answers):[],timer.duration_seconds,timer);
}
export async function learningRoutes(app:FastifyInstance,pool:Pool,auth:Auth){
  let sweep:Promise<void>|undefined;
  function settleExpiredExams(){
    if(sweep)return;
    sweep=(async()=>{
      const expired=await rows<{id:number;user_id:number}>(pool,`
        SELECT e.id,e.user_id FROM exam_timers t JOIN exams e ON e.id=t.exam_id
        WHERE t.auto_submitted IS NULL AND t.deadline<=UTC_TIMESTAMP(3) ORDER BY t.deadline LIMIT 20
      `);
      for(const {id,user_id} of expired){
        try{
          await transaction(pool,async db=>{
            const exam=await lockExam(db,user_id,id);
            if(!exam||exam.submitted)return;
            const timer=await readTimer(db,id);
            if(timer?.expired)await finishExpiredExam(db,user_id,id,json(exam.snapshot),timer);
          });
        }catch{app.log.error({examId:id},'限时考试交卷失败，将重试');}
      }
    })().catch(()=>{app.log.error('限时考试检查失败，将重试');}).finally(()=>{sweep=undefined;});
  }
  const interval=setInterval(settleExpiredExams,5000).unref();
  app.addHook('onClose',async()=>{clearInterval(interval);await sweep;});
  app.get('/api/practice/questions',async request=>{
    const me=await auth.user(request);const query=z.object({...pagination,libraryId:id.optional(),mistakes:z.enum(['true']).optional(),today:z.literal('true').optional(),ids:z.string().regex(/^\d+(,\d+){0,99}$/).optional()}).parse(request.query);
    if(query.today){
      const result=await rows<QuestionRow>(pool,`
        SELECT q.id,q.library_id,q.data,q.version,q.source FROM mistakes m
        JOIN questions q ON q.id=m.question_id AND q.user_id=m.user_id
        LEFT JOIN (
          SELECT question_id,MAX(created_at) last_review,
            SUM(result='incorrect' AND created_at>=UTC_TIMESTAMP()-INTERVAL 7 DAY) recent_errors
          FROM attempts WHERE user_id=? GROUP BY question_id
        ) a ON a.question_id=q.id
        WHERE m.user_id=? AND m.mastered=FALSE
          AND (a.last_review IS NULL OR a.last_review<=UTC_TIMESTAMP()-INTERVAL 24 HOUR)
        ORDER BY (COALESCE(a.recent_errors,0)>=2) DESC,COALESCE(a.last_review,m.created_at),q.id
        LIMIT 20
      `,[me.id,me.id]);
      return page(result.map(row=>withoutAnswer(mapQuestion(row))),20,query.paged);
    }
    if(query.libraryId)await ownedLibrary(pool,me.id,query.libraryId);
    const ids=query.ids?.split(',').map(value=>id.parse(value));
    const result=await rows<QuestionRow>(pool,`SELECT q.id,q.library_id,q.data,q.version,q.source FROM questions q ${query.mistakes?'JOIN mistakes m ON m.question_id=q.id AND m.user_id=q.user_id AND m.mastered=FALSE':''} WHERE q.user_id=? ${query.libraryId?'AND q.library_id=?':''} ${ids?`AND q.id IN (${ids.map(()=>'?').join(',')})`:''} ${query.before?'AND q.id<?':''} ORDER BY q.id DESC LIMIT ?`,[me.id,...(query.libraryId?[query.libraryId]:[]),...(ids??[]),...(query.before?[query.before]:[]),query.paged?201:200]);
    return page(result.map(row=>withoutAnswer(mapQuestion(row))),200,query.paged);
  });
  app.post('/api/practice/answer',async request=>{
    const me=await auth.user(request);const body=z.object({questionId:id,version:id,answer:answerSchema,selfGrade:z.boolean().optional(),duration:z.number().int().min(0).max(3600).default(0)}).parse(request.body);
    return transaction(pool,async db=>{
      const q=await ownedQuestion(db,me.id,body.questionId,true);if(q.version!==body.version)throw new HttpError(409,'题目答案已更新，请重新开始练习');
      const result=score(q,body.answer,body.selfGrade);const attemptId=await record(db,me.id,q,body.answer,result,'practice',body.duration);
      return {result,question:q,attemptId,topics:q.tags.includes('软考高项')?studyTopics(q):[]};
    });
  });
  app.post('/api/attempts/:id/self-grade',async request=>{
    const me=await auth.user(request);const attemptId=id.parse((request.params as {id:string}).id);const body=z.object({correct:z.boolean()}).parse(request.body);
    await transaction(pool,async db=>{
      const [attempt]=await rows<{snapshot:Question|string;question_id:number}>(db,'SELECT snapshot,question_id FROM attempts WHERE id=? AND user_id=? FOR UPDATE',[attemptId,me.id]);
      if(!attempt)throw new HttpError(404,'作答记录不存在');const q=json<Question>(attempt.snapshot);
      if(q.type!=='essay')throw new HttpError(400,'仅简答题支持自评');
      await write(db,'UPDATE attempts SET result=? WHERE id=?',[body.correct?'correct':'incorrect',attemptId]);
      if(!body.correct)await write(db,'INSERT INTO mistakes(user_id,question_id,mastered) VALUES(?,?,FALSE) ON DUPLICATE KEY UPDATE mastered=FALSE',[me.id,attempt.question_id]);
    });return {ok:true};
  });
  app.get('/api/mistakes',async request=>{
    const me=await auth.user(request);
    const query=z.object({...pagination,status:z.enum(['pending','mastered']).optional(),keyword:stemKeyword}).parse(request.query);
    const status=query.status==='mastered'?1:0;
    const result=await rows<QuestionRow&{mastered:number}>(pool,`
      SELECT q.id,q.library_id,q.data,q.version,q.source,m.mastered FROM mistakes m
      JOIN questions q ON q.id=m.question_id AND q.user_id=m.user_id
      ${query.before?'JOIN mistakes boundary ON boundary.user_id=m.user_id AND boundary.question_id=?':''}
      WHERE m.user_id=? ${query.status?'AND m.mastered=?':''}
      ${query.before?'AND (m.created_at,m.question_id)<(boundary.created_at,boundary.question_id)':''}
      ${query.keyword?"AND LOCATE(?,JSON_UNQUOTE(JSON_EXTRACT(q.data,'$.stem')))>0":''}
      ORDER BY m.created_at DESC,m.question_id DESC LIMIT ?
    `,[...(query.before?[query.before]:[]),me.id,...(query.status?[status]:[]),...(query.keyword?[query.keyword]:[]),query.paged?51:1000]);
    return page(result.map(row=>({...mapQuestion(row),mastered:!!row.mastered})),50,query.paged);
  });
  app.post('/api/mistakes',async request=>{
    const me=await auth.user(request);const body=z.object({questionId:id}).parse(request.body);await ownedQuestion(pool,me.id,body.questionId);
    await write(pool,'INSERT IGNORE INTO mistakes(user_id,question_id) VALUES(?,?)',[me.id,body.questionId]);return {ok:true};
  });
  app.patch('/api/mistakes/:id',async request=>{
    const me=await auth.user(request);const questionId=id.parse((request.params as {id:string}).id);const body=z.object({mastered:z.boolean()}).parse(request.body);await ownedQuestion(pool,me.id,questionId);
    await write(pool,'UPDATE mistakes SET mastered=? WHERE user_id=? AND question_id=?',[body.mastered,me.id,questionId]);return {ok:true};
  });
  app.post('/api/exams',async request=>{
    const me=await auth.user(request);
    const body=z.union([z.strictObject({paperId:id,timeLimit}),z.strictObject({questionIds:z.array(id).min(1).max(100),timeLimit}),z.strictObject({
      libraryId:id,count:z.number().int().min(1).max(100),order:z.enum(['random','sequential']),timeLimit
    })]).parse(request.body);
    let snapshot:Question[];
    if('paperId' in body){
      snapshot=await paperQuestions(pool,me.id,body.paperId);
      if(snapshot.length>100)throw new HttpError(400,'整卷考试最多支持 100 道题');
    }else if('questionIds' in body){
      if(new Set(body.questionIds).size!==body.questionIds.length)throw new HttpError(400,'考试题目不能重复');
      const selected=await rows<QuestionRow>(pool,`SELECT id,library_id,data,version,source FROM questions WHERE user_id=? AND id IN (${body.questionIds.map(()=>'?').join(',')})`,[me.id,...body.questionIds]);
      if(selected.length!==body.questionIds.length)throw new HttpError(404,'题目不存在');
      const byId=new Map(selected.map(row=>[row.id,mapQuestion(row)]));
      snapshot=body.questionIds.map(qid=>byId.get(qid)!);
    }else{
      await ownedLibrary(pool,me.id,body.libraryId);
      const order=body.order==='random'?'RAND()':'id DESC';
      const selected=await rows<QuestionRow>(pool,`SELECT id,library_id,data,version,source FROM questions WHERE user_id=? AND library_id=? ORDER BY ${order} LIMIT ?`,[me.id,body.libraryId,body.count]);
      if(!selected.length)throw new HttpError(400,'这个题库暂无题目');
      snapshot=selected.map(mapQuestion);
    }
    return transaction(pool,async db=>{
      const result=await write(db,'INSERT INTO exams(user_id,snapshot) VALUES(?,?)',[me.id,JSON.stringify(snapshot)]);
      await write(db,"INSERT INTO exam_drafts(exam_id,answers) VALUES(?,'[]')",[result.insertId]);
      if(body.timeLimit)await write(db,'INSERT INTO exam_timers(exam_id,deadline,duration_seconds) VALUES(?,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),?)',
        [result.insertId,body.timeLimit*60,body.timeLimit*60]);
      const timer=body.timeLimit?await readTimer(db,result.insertId):undefined;
      return {id:result.insertId,questions:snapshot.map(withoutAnswer),deadline:timer?.deadline??null,serverNow:Date.now()};
    });
  });
  app.get('/api/exams/open',async request=>{
    const me=await auth.user(request);const query=z.object({id:id.optional()}).parse(request.query);
    const [exam]=await rows<StoredExam&{id:number;answers:ExamAnswers|string|null;duration:number|null;revision:number|null;deadline:Date|null;auto_submitted:number|null}>(pool,
      `SELECT e.id,e.snapshot,e.submitted,e.results,d.answers,d.duration,d.revision,t.deadline,t.auto_submitted
       FROM exams e LEFT JOIN exam_drafts d ON d.exam_id=e.id LEFT JOIN exam_timers t ON t.exam_id=e.id
       WHERE e.user_id=? ${query.id?'AND e.id=? AND (d.exam_id IS NOT NULL OR t.exam_id IS NOT NULL)':'AND e.submitted=FALSE AND d.exam_id IS NOT NULL'}
       ORDER BY e.id DESC LIMIT 1`,
      [me.id,...(query.id?[query.id]:[])]);
    if(!exam)return null;
    const results=exam.submitted&&exam.results?await examResults(pool,me.id,exam.results):null;
    return {id:exam.id,questions:json<Question[]>(exam.snapshot).map(withoutAnswer),answers:exam.answers?json(exam.answers):
      results?.map(item=>({questionId:item.question.id,answer:item.answer}))??[],
      duration:exam.duration??0,revision:exam.revision??0,deadline:exam.deadline,serverNow:Date.now(),results,autoSubmitted:!!exam.auto_submitted};
  });
  app.put('/api/exams/:id/draft',async request=>{
    const me=await auth.user(request);const examId=id.parse((request.params as {id:string}).id);
    const body=z.object({answers:examAnswers,duration:examDuration,revision:revisionSchema}).parse(request.body);
    return transaction(pool,async db=>{
      const exam=await lockExam(db,me.id,examId);
      if(!exam)throw new HttpError(404,'考试不存在');
      if(exam.submitted)throw new HttpError(409,'本次考试已交卷');
      checkExamAnswers(json<Question[]>(exam.snapshot),body.answers);
      if((await readTimer(db,examId))?.expired)throw new HttpError(409,'考试时间已到，只会提交截止前保存的答案');
      const saved=await write(db,'UPDATE exam_drafts SET answers=?,duration=?,revision=revision+1 WHERE exam_id=? AND revision=?',[JSON.stringify(body.answers),body.duration,examId,body.revision]);
      if(!saved.affectedRows)throw new HttpError(409,'作答草稿已更新，请重新打开本次考试');
      return {revision:body.revision+1};
    });
  });
  app.post('/api/exams/:id/submit',async request=>{
    const me=await auth.user(request);const examId=id.parse((request.params as {id:string}).id);
    const body=z.object({answers:examAnswers,duration:examDuration,revision:revisionSchema.optional(),atDeadline:z.literal(true).optional()}).parse(request.body);
    if(new Set(body.answers.map(a=>a.questionId)).size!==body.answers.length)throw new HttpError(400,'作答不能重复');
    return transaction(pool,async db=>{
      const exam=await lockExam(db,me.id,examId);
      if(!exam)throw new HttpError(404,'考试不存在');
      if(exam.submitted)return examResults(db,me.id,exam.results!);
      const snapshot=json<Question[]>(exam.snapshot);
      const timer=await readTimer(db,examId);
      if(timer?.expired)return finishExpiredExam(db,me.id,examId,snapshot,timer);
      if(body.atDeadline)throw new HttpError(409,'考试尚未到截止时间，请稍后重试');
      checkExamAnswers(snapshot,body.answers);
      if(body.revision!==undefined){
        const [draft]=await rows<{revision:number}>(db,'SELECT revision FROM exam_drafts WHERE exam_id=?',[examId]);
        if(draft?.revision!==body.revision)throw new HttpError(409,'作答草稿已更新，请重新打开本次考试');
      }
      const duration=timer?Math.min(timer.duration_seconds,Math.max(0,timer.duration_seconds-Math.ceil((timer.deadline.getTime()-Date.now())/1000))):body.duration;
      return finishExam(db,me.id,examId,snapshot,body.answers,duration,timer);
    });
  });
  app.get('/api/history',async request=>{
    const me=await auth.user(request);
    const query=z.object({...pagination,keyword:stemKeyword,mode:z.enum(['practice','exam']).optional(),
      result:z.enum(['correct','incorrect','ungraded']).optional()}).parse(request.query);
    const items=await rows<{id:number}>(pool,`
      SELECT id,question_id AS questionId,question_version AS version,snapshot,answer,result,mode,created_at AS createdAt
      FROM attempts WHERE user_id=? ${query.before?'AND id<?':''} ${query.mode?'AND mode=?':''} ${query.result?'AND result=?':''}
      ${query.keyword?"AND LOCATE(?,JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.stem')))>0":''}
      ORDER BY id DESC LIMIT ?
    `,[me.id,...(query.before?[query.before]:[]),...(query.mode?[query.mode]:[]),...(query.result?[query.result]:[]),
      ...(query.keyword?[query.keyword]:[]),query.paged?101:100]);
    return page(items,100,query.paged);
  });
  app.get('/api/dashboard',async request=>{
    const me=await auth.user(request);
    const {days}=z.object({days:z.coerce.number().int().min(1).max(30).default(7)}).parse(request.query);
    const [totals]=await rows(pool,`SELECT COUNT(*) total, SUM(result='correct') correct, SUM(result<>'ungraded') graded,COALESCE(SUM(duration_seconds),0) seconds FROM attempts WHERE user_id=?`,[me.id]);
    const [mistakes]=await rows(pool,'SELECT COUNT(*) total,COALESCE(SUM(mastered=TRUE),0) mastered FROM mistakes WHERE user_id=?',[me.id]);
    const trend=await rows(pool,`SELECT DATE_FORMAT(created_at,'%Y-%m-%d') day, COUNT(*) total,SUM(result='correct') correct FROM attempts WHERE user_id=? AND created_at>=DATE_SUB(UTC_DATE(),INTERVAL ? DAY) GROUP BY day ORDER BY day`,[me.id,days-1]);
    return {totals,mistakes,trend};
  });
}

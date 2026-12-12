import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { z } from 'zod';
import type { QuestionData } from '@smart-practice/core';
import { rows,write,transaction,json,type DB } from './db.js';
import { type Auth,HttpError } from './auth.js';
import { id,stemKeyword,questionSchema,ownedLibrary,ownedQuestion,mapQuestion,type QuestionRow } from './questions.js';
import { extractDocument,parseText } from './importer.js';
import { reviewImport } from './import-review.js';
import {page,pagination} from './pagination.js';
const draftRevision=z.number().int().nonnegative();
async function readImportPreview(db:DB,userId:number,importId:number,lock=false){
  const [record]=await rows<{filename:string;text:string;committed:number;library_id:number}>(db,
    `SELECT filename,extracted_text AS text,committed,library_id FROM imports WHERE id=? AND user_id=?${lock?' FOR UPDATE':''}`,[importId,userId]);
  if(!record)throw new HttpError(404,'导入记录不存在');
  if(record.committed)throw new HttpError(409,'此批题目已经入库');
  const [draft]=await rows<{questions:QuestionData[]|string;revision:number}>(db,'SELECT questions,revision FROM import_drafts WHERE import_id=?',[importId]);
  const parsed=parseText(record.text);
  return {id:importId,libraryId:record.library_id,filename:record.filename,text:record.text,warnings:parsed.warnings,
    questions:draft?json(draft.questions):parsed.questions,revision:draft?.revision??0};
}
export async function libraryRoutes(app:FastifyInstance,pool:Pool,auth:Auth){
  app.get('/api/libraries',async request=>{
    const me=await auth.user(request);return rows(pool,`SELECT l.id,l.name,l.category,l.description,COUNT(q.id) AS questionCount FROM libraries l LEFT JOIN questions q ON q.library_id=l.id WHERE l.user_id=? GROUP BY l.id ORDER BY l.id DESC`,[me.id]);
  });
  app.post('/api/libraries',async request=>{
    const me=await auth.user(request);const body=z.object({name:z.string().trim().min(1).max(120),category:z.string().trim().max(120).default(''),description:z.string().max(3000).default('')}).parse(request.body);
    const result=await write(pool,'INSERT INTO libraries(user_id,name,category,description) VALUES(?,?,?,?)',[me.id,body.name,body.category,body.description]);return {id:result.insertId};
  });
  app.get('/api/libraries/:id/questions',async request=>{
    const me=await auth.user(request);const libraryId=id.parse((request.params as {id:string}).id);await ownedLibrary(pool,me.id,libraryId);
    const query=z.object({...pagination,keyword:stemKeyword}).parse(request.query);
    const result=await rows<QuestionRow & {public_question_id:number|null}>(pool,`
      SELECT q.id,q.library_id,q.data,q.version,q.source,c.public_question_id FROM questions q
      LEFT JOIN public_copies c ON c.personal_question_id=q.id AND c.user_id=q.user_id
      WHERE q.user_id=? AND q.library_id=? ${query.before?'AND q.id<?':''}
      ${query.keyword?"AND LOCATE(?,JSON_UNQUOTE(JSON_EXTRACT(q.data,'$.stem')))>0":''}
      ORDER BY q.id DESC LIMIT ?
    `,[me.id,libraryId,...(query.before?[query.before]:[]),...(query.keyword?[query.keyword]:[]),query.paged?51:1000]);
    return page(result.map(row=>({...mapQuestion(row),...(row.public_question_id?{publicQuestionId:row.public_question_id}:{})})),50,query.paged);
  });
  app.post('/api/libraries/:id/questions',async request=>{
    const me=await auth.user(request);const libraryId=id.parse((request.params as {id:string}).id);await ownedLibrary(pool,me.id,libraryId);const data=questionSchema.parse(request.body);
    const result=await write(pool,'INSERT INTO questions(library_id,user_id,data,source) VALUES(?,?,?,?)',[libraryId,me.id,JSON.stringify(data),'手动录入']);return {id:result.insertId};
  });
  app.get('/api/questions/:id',async request=>{
    const me=await auth.user(request);const questionId=id.parse((request.params as {id:string}).id);
    return ownedQuestion(pool,me.id,questionId);
  });
  app.put('/api/questions/:id',async request=>{
    const me=await auth.user(request);const questionId=id.parse((request.params as {id:string}).id);
    const body=z.object({data:questionSchema,reason:z.string().trim().min(1,'请填写修改原因').max(1000),version:z.number().int().positive()}).parse(request.body);
    await transaction(pool,async db=>{
      const before=await ownedQuestion(db,me.id,questionId,true);if(before.version!==body.version)throw new HttpError(409,'题目已更新，请刷新后重试');
      await write(db,'INSERT INTO question_revisions(question_id,user_id,version,snapshot,reason) VALUES(?,?,?,?,?)',[questionId,me.id,before.version,JSON.stringify(before),body.reason]);
      await write(db,'UPDATE questions SET data=?,version=version+1 WHERE id=? AND user_id=?',[JSON.stringify(body.data),questionId,me.id]);
    });return {ok:true};
  });
  app.get('/api/questions/:id/revisions',async request=>{
    const me=await auth.user(request);const questionId=id.parse((request.params as {id:string}).id);await ownedQuestion(pool,me.id,questionId);
    return rows(pool,'SELECT version,snapshot,reason,created_at AS createdAt FROM question_revisions WHERE question_id=? AND user_id=? ORDER BY version DESC',[questionId,me.id]);
  });
  let parsing=0;
  app.post('/api/libraries/:id/import', {config:{rateLimit:{max:6,timeWindow:'1 minute'}}},async request=>{
    const me=await auth.user(request);const libraryId=id.parse((request.params as {id:string}).id);await ownedLibrary(pool,me.id,libraryId);
    if(parsing>=2)throw new HttpError(429,'当前解析任务较多，请稍后重试');
    const file=await request.file();if(!file)throw new HttpError(400,'请选择文件');
    const buffer=await file.toBuffer();const filename=file.filename.replace(/[\\/\x00-\x1f]/g,'_').slice(0,220);
    parsing++;
    try{
      const text=await extractDocument(filename,buffer);const parsed=parseText(text);
      if(!parsed.questions.length)throw new HttpError(400,'未识别到题目，请尝试手动录入');
      const issues=await reviewImport(pool,me.id,libraryId,parsed.questions);
      const saved=await write(pool,'INSERT INTO imports(user_id,library_id,filename,original,extracted_text) VALUES(?,?,?,?,?)',[me.id,libraryId,filename,buffer,text]);
      return {id:saved.insertId,filename,text,...parsed,revision:0,issues};
    }finally{parsing--;}
  });
  app.get('/api/libraries/:id/imports',async request=>{
    const me=await auth.user(request);const libraryId=id.parse((request.params as {id:string}).id);await ownedLibrary(pool,me.id,libraryId);
    return rows(pool,'SELECT id,filename,created_at AS createdAt FROM imports WHERE library_id=? AND user_id=? AND committed=FALSE ORDER BY id DESC',[libraryId,me.id]);
  });
  app.get('/api/imports/:id',async request=>{
    const me=await auth.user(request);
    const {libraryId,...preview}=await readImportPreview(pool,me.id,id.parse((request.params as {id:string}).id));
    return {...preview,issues:await reviewImport(pool,me.id,libraryId,preview.questions)};
  });
  app.patch('/api/imports/:id/draft',async request=>{
    const me=await auth.user(request);const importId=id.parse((request.params as {id:string}).id);
    const body=z.object({revision:draftRevision,index:z.number().int().min(0).max(199),question:questionSchema.nullable()}).parse(request.body);
    return transaction(pool,async db=>{
      const {libraryId,...draft}=await readImportPreview(db,me.id,importId,true);
      if(draft.revision!==body.revision)throw new HttpError(409,'导入草稿已更新，请重新打开预览');
      if(body.index>=draft.questions.length)throw new HttpError(400,'候选题不存在');
      draft.questions.splice(body.index,1,...(body.question?[body.question]:[]));
      draft.revision++;
      const issues=await reviewImport(db,me.id,libraryId,draft.questions);
      const questions=JSON.stringify(draft.questions);
      await write(db,'INSERT INTO import_drafts(import_id,questions,revision) VALUES(?,?,?) ON DUPLICATE KEY UPDATE questions=?,revision=?',[importId,questions,draft.revision,questions,draft.revision]);
      return {...draft,issues};
    });
  });
  app.post('/api/imports/:id/commit',async request=>{
    const me=await auth.user(request);const importId=id.parse((request.params as {id:string}).id);
    const body=z.object({questions:z.array(questionSchema).min(1).max(200),revision:draftRevision.optional()}).parse(request.body);
    await transaction(pool,async db=>{
      const [draft]=await rows<{library_id:number;filename:string;committed:number}>(db,'SELECT library_id,filename,committed FROM imports WHERE id=? AND user_id=? FOR UPDATE',[importId,me.id]);
      if(!draft)throw new HttpError(404,'导入记录不存在');if(draft.committed)throw new HttpError(409,'此批题目已经入库，请勿重复提交');
      if(body.revision!==undefined){
        const [current]=await rows<{revision:number}>(db,'SELECT revision FROM import_drafts WHERE import_id=?',[importId]);
        if((current?.revision??0)!==body.revision)throw new HttpError(409,'导入草稿已更新，请重新打开预览');
      }
      for(const data of body.questions as QuestionData[])await write(db,'INSERT INTO questions(library_id,user_id,data,source) VALUES(?,?,?,?)',[draft.library_id,me.id,JSON.stringify(data),draft.filename]);
      await write(db,'UPDATE imports SET committed=TRUE WHERE id=?',[importId]);
      await write(db,'DELETE FROM import_drafts WHERE import_id=?',[importId]);
    });return {count:body.questions.length};
  });
}

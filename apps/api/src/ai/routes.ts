import type {FastifyInstance} from 'fastify';
import type {Pool} from 'mysql2/promise';
import {z} from 'zod';
import type {QuestionData} from '@smart-practice/core';
import {rows,write,transaction} from '../business/db.js';
import {HttpError,type Auth} from '../business/auth.js';
import {id,ownedQuestion,ownedLibrary,questionSchema,mapQuestion,type QuestionRow} from '../business/questions.js';
import {AiService,callSchema,settingSchema} from './service.js';
import type {AiTransport} from './provider.js';
const answerOutput=z.object({answer:z.union([z.string().max(20000),z.array(z.string().max(3000)).max(30),z.null()]),acceptedAnswers:z.array(z.array(z.string().min(1).max(3000)).min(1).max(20)).max(30),analysis:z.string().min(1).max(20000)});
const analysisOutput=z.object({summary:z.string().min(1).max(3000),weakPoints:z.array(z.object({topic:z.string().min(1).max(100),evidence:z.string().max(1500),suggestion:z.string().max(1500)})).max(10),possibleQuestionIssues:z.array(z.string().max(1000)).max(10)});
const types=['single','multiple','judgment','blank','essay'] as const;
const countsSchema=z.object({single:z.number().int().min(0).max(10),multiple:z.number().int().min(0).max(10),judgment:z.number().int().min(0).max(10),blank:z.number().int().min(0).max(10),essay:z.number().int().min(0).max(10)}).refine(v=>Object.values(v).reduce((a,b)=>a+b,0)>=1&&Object.values(v).reduce((a,b)=>a+b,0)<=10,'每次总共生成1–10道题');
const selected=z.array(id).min(1).max(20).refine(ids=>new Set(ids).size===ids.length,'题目不能重复');
const questionInstructions='每道题结构为 {type:"single|multiple|judgment|blank|essay",stem:string,options:[{key:"A",text:string}],answer:string或string[]或null,acceptedAnswers:string[][],answerConfirmed:false,analysis:string,notes:"",tags:string[]}。单选答案为选项key；多选为key数组；判断答案为"true"或"false"；填空用acceptedAnswers每空一个可接受答案列表；简答提供参考要点。不可省略字段。';
export async function aiRoutes(app:FastifyInstance,pool:Pool,auth:Auth,masterKey:string,transport?:AiTransport){
  const service=new AiService(pool,masterKey,transport);
  app.get('/api/ai/config',async request=>service.overview((await auth.user(request)).id));
  app.put('/api/ai/config',async request=>service.saveSetting((await auth.user(request)).id,settingSchema.parse(request.body)));
  app.delete('/api/ai/config',async request=>{const me=await auth.user(request);await write(pool,'DELETE FROM ai_settings WHERE owner_id=?',[me.id]);return {ok:true};});
  app.get('/api/admin/ai/config',async request=>{await auth.user(request,true);return service.setting(0);});
  app.put('/api/admin/ai/config',async request=>{await auth.user(request,true);return service.saveSetting(0,settingSchema.parse(request.body));});
  app.get('/api/admin/ai/permissions',async request=>{
    await auth.user(request,true);return rows(pool,'SELECT u.id,u.username,COALESCE(p.platform_allowed,FALSE) AS platformAllowed,COALESCE(p.personal_limit,50) AS personalLimit,COALESCE(p.platform_limit,20) AS platformLimit FROM users u LEFT JOIN ai_permissions p ON p.user_id=u.id ORDER BY u.id');
  });
  app.put('/api/admin/ai/permissions/:id',async request=>{
    await auth.user(request,true);const userId=id.parse((request.params as {id:string}).id);const body=z.object({platformAllowed:z.boolean(),personalLimit:z.number().int().min(0).max(1000),platformLimit:z.number().int().min(0).max(1000)}).parse(request.body);
    await transaction(pool,async db=>{const [target]=await rows(db,'SELECT id FROM users WHERE id=? FOR UPDATE',[userId]);if(!target)throw new HttpError(404,'用户不存在');await write(db,'INSERT INTO ai_permissions(user_id,platform_allowed,personal_limit,platform_limit) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE platform_allowed=VALUES(platform_allowed),personal_limit=VALUES(personal_limit),platform_limit=VALUES(platform_limit)',[userId,body.platformAllowed,body.personalLimit,body.platformLimit]);});return {ok:true};
  });
  app.post('/api/ai/test',async request=>{const me=await auth.user(request);const body=callSchema.parse(request.body);return service.run(me.id,body,'test','返回 {"ok":true}。',{message:'连接测试'},v=>z.object({ok:z.literal(true)}).parse(v),64);});
  app.get('/api/ai/runs',async request=>{const me=await auth.user(request);return rows(pool,'SELECT id,task,source,model,status,token_count AS tokens,committed,created_at AS createdAt FROM ai_runs WHERE user_id=? ORDER BY id DESC LIMIT 50',[me.id]);});
  app.get('/api/ai/runs/:id',async request=>{const me=await auth.user(request);const [run]=await rows(pool,'SELECT id,task,source,model,status,result,committed,created_at AS createdAt FROM ai_runs WHERE id=? AND user_id=?',[id.parse((request.params as {id:string}).id),me.id]);if(!run)throw new HttpError(404,'AI 任务不存在');return run;});
  app.post('/api/ai/answer',async request=>{
    const me=await auth.user(request);const body=callSchema.extend({questionId:id}).parse(request.body);const q=await ownedQuestion(pool,me.id,body.questionId);
    return service.run(me.id,body,'answer','根据题干、选项生成参考答案与解析。若题目有歧义需在解析中明确说明，不声称答案已核实。返回 {answer,acceptedAnswers,analysis}。'+questionInstructions,{question:{type:q.type,stem:q.stem,options:q.options}},value=>{
      const output=answerOutput.parse(value);const hasAnswer=q.type==='blank'?output.acceptedAnswers.length>0:output.answer!==null&&output.answer.length>0;questionSchema.parse({...q,...output,answerConfirmed:hasAnswer});return {questionId:q.id,version:q.version,...output,answerConfirmed:false as const};
    });
  });
  async function mistakeContext(userId:number,questionIds:number[]){
    const context=[];
    for(const questionId of questionIds){
      const q=await ownedQuestion(pool,userId,questionId);const [mistake]=await rows(pool,'SELECT question_id FROM mistakes WHERE user_id=? AND question_id=?',[userId,questionId]);if(!mistake)throw new HttpError(400,'请选择自己错题集中的题目');
      const attempts=await rows(pool,'SELECT answer,result,question_version AS version,snapshot FROM attempts WHERE user_id=? AND question_id=? ORDER BY id DESC LIMIT 3',[userId,questionId]);
      context.push({question:q,attempts});
    }
    return context;
  }
  app.post('/api/ai/analyze',async request=>{
    const me=await auth.user(request);const body=callSchema.extend({questionIds:selected}).parse(request.body);const context=await mistakeContext(me.id,body.questionIds);
    const all=await rows<QuestionRow>(pool,'SELECT id,library_id,data,version,source FROM questions WHERE user_id=? ORDER BY id DESC LIMIT 1000',[me.id]);
    const tags=new Set(context.flatMap(c=>c.question.tags));const libraries=new Set(context.map(c=>c.question.libraryId));
    const recommendations=all.map(mapQuestion).filter(q=>!body.questionIds.includes(q.id)&&q.answerConfirmed&&(q.tags.some(t=>tags.has(t))||libraries.has(q.libraryId))).slice(0,10).map(q=>({id:q.id,stem:q.stem,tags:q.tags,reason:q.tags.some(t=>tags.has(t))?'同知识标签':'同题库相关训练候选，建议人工确认相关性'}));
    return service.run(me.id,body,'analyze','结合个人答案、作答历史和笔记提出谨慎的错因建议。区分知识薄弱与识别/答案问题，不凭一次错误认定不掌握。未确认的AI题不能作为可靠能力评价依据。明确不确定性。返回 {summary:string,weakPoints:[{topic,evidence,suggestion}],possibleQuestionIssues:string[]}。',{mistakes:context},value=>({...analysisOutput.parse(value),recommendations,questionIds:body.questionIds}));
  });
  app.post('/api/ai/generate',async request=>{
    const me=await auth.user(request);const body=callSchema.extend({questionIds:z.array(id).max(20),topic:z.string().trim().max(2000),counts:countsSchema,difficulty:z.enum(['基础','进阶','综合'])}).parse(request.body);
    if(!body.questionIds.length&&!body.topic)throw new HttpError(400,'请选择错题或填写知识点范围');
    const context=await mistakeContext(me.id,[...new Set(body.questionIds)]);
    return service.run(me.id,body,'generate','围绕所选错题与指定范围生成全新练习，不照抄原题。严格满足各题型数量。仅生成纯文字，不使用图片表格公式。返回 {questions:[题目]}。'+questionInstructions,{mistakes:context,topic:body.topic,counts:body.counts,difficulty:body.difficulty},value=>{
      const raw=z.object({questions:z.array(z.record(z.string(),z.unknown())).min(1).max(10)}).parse(value);
      const questions=raw.questions.map(q=>questionSchema.parse({...q,answerConfirmed:false,answerOrigin:'ai'}));
      for(const type of types)if(questions.filter(q=>q.type===type).length!==body.counts[type])throw new HttpError(502,'模型未满足所选题型数量，未入库；本次调用可能已计费');
      if(new Set(questions.map(q=>q.stem.trim())).size!==questions.length||questions.some(q=>context.some(c=>c.question.stem.trim()===q.stem.trim())))throw new HttpError(502,'模型生成了重复题目，未入库；本次调用可能已计费');
      // Validate answers even though they remain unconfirmed until the user reviews them.
      questions.forEach(q=>questionSchema.parse({...q,answerConfirmed:true}));
      return {questions,topic:body.topic,difficulty:body.difficulty,counts:body.counts};
    },6000);
  });
  app.post('/api/ai/runs/:id/commit',async request=>{
    const me=await auth.user(request);const runId=id.parse((request.params as {id:string}).id);
    const body=z.object({libraryId:id.optional(),name:z.string().trim().min(1).max(120).optional(),questions:z.array(questionSchema).min(1).max(10)}).parse(request.body);
    return transaction(pool,async db=>{
      const [run]=await rows<{task:string;status:string;model:string;committed:number;result:unknown}>(db,'SELECT task,status,model,committed,result FROM ai_runs WHERE id=? AND user_id=? FOR UPDATE',[runId,me.id]);
      if(!run)throw new HttpError(404,'AI 任务不存在');if(run.task!=='generate'||run.status!=='ok')throw new HttpError(400,'该任务没有可保存的生成题目');if(run.committed)throw new HttpError(409,'这组生成题目已经保存，请勿重复入库');
      let libraryId=body.libraryId;if(libraryId)await ownedLibrary(db,me.id,libraryId);else{const saved=await write(db,'INSERT INTO libraries(user_id,name,category,description) VALUES(?,?,?,?)',[me.id,body.name??'AI专项训练','AI训练','经用户预览保存的AI生成练习']);libraryId=saved.insertId;}
      const questionIds:number[]=[];
      for(const data of body.questions as QuestionData[]){const saved=await write(db,'INSERT INTO questions(library_id,user_id,data,source) VALUES(?,?,?,?)',[libraryId,me.id,JSON.stringify({...data,answerOrigin:'ai',aiRunId:runId}),`AI生成 · ${run.model} · #${runId}`.slice(0,240)]);questionIds.push(saved.insertId);}
      await write(db,'UPDATE ai_runs SET committed=TRUE WHERE id=?',[runId]);return {libraryId,questionIds};
    });
  });
}

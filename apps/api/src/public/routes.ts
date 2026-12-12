import type {FastifyInstance} from 'fastify';
import type {Pool} from 'mysql2/promise';
import {z} from 'zod';
import {rows,write,transaction} from '../business/db.js';
import {HttpError,type Auth} from '../business/auth.js';
import {id,ownedQuestion,questionSchema} from '../business/questions.js';
import {publishable,published,publicView,review,collect,resolveUpdate,requirePending,type PublicRow} from './service.js';
const questionIds=z.array(id).min(1).max(100).refine(ids=>new Set(ids).size===ids.length,'题目不能重复');
const reviewSchema=z.object({action:z.enum(['approved','returned','rejected']),reason:z.string().trim().min(1).max(1000),libraryIds:z.array(id).max(20).default([]),data:questionSchema.optional()});
export async function publicRoutes(app:FastifyInstance,pool:Pool,auth:Auth){
  app.get('/api/public/categories',async request=>{await auth.user(request);return rows(pool,'SELECT id,name FROM public_categories ORDER BY id DESC');});
  app.post('/api/admin/public/categories',async request=>{
    const me=await auth.user(request,true);const body=z.object({name:z.string().trim().min(1).max(120)}).parse(request.body);
    const created=await write(pool,'INSERT INTO public_categories(name,created_by) VALUES(?,?)',[body.name,me.id]);return {id:created.insertId};
  });
  app.get('/api/public/libraries',async request=>{
    await auth.user(request);return rows(pool,'SELECT l.id,l.name,l.description,l.category_id categoryId,c.name category,COUNT(m.public_question_id) questionCount FROM public_libraries l JOIN public_categories c ON c.id=l.category_id LEFT JOIN public_question_libraries m ON m.library_id=l.id GROUP BY l.id ORDER BY l.id DESC');
  });
  app.post('/api/admin/public/libraries',async request=>{
    const me=await auth.user(request,true);const body=z.object({name:z.string().trim().min(1).max(120),categoryId:id,description:z.string().max(3000).default('')}).parse(request.body);
    const [category]=await rows(pool,'SELECT id FROM public_categories WHERE id=?',[body.categoryId]);if(!category)throw new HttpError(400,'分类不存在');
    const created=await write(pool,'INSERT INTO public_libraries(category_id,name,description,created_by) VALUES(?,?,?,?)',[body.categoryId,body.name,body.description,me.id]);return {id:created.insertId};
  });
  app.get('/api/public/questions',async request=>{
    const me=await auth.user(request);const query=z.object({libraryId:id.optional(),categoryId:id.optional(),keyword:z.string().trim().max(100).optional(),page:id.default(1)}).parse(request.query);
    const args:(string|number)[]=[];const conditions=['1=1'];
    if(query.libraryId){conditions.push('EXISTS(SELECT 1 FROM public_question_libraries m WHERE m.public_question_id=p.id AND m.library_id=?)');args.push(query.libraryId);}
    if(query.categoryId){conditions.push('EXISTS(SELECT 1 FROM public_question_libraries m JOIN public_libraries l ON l.id=m.library_id WHERE m.public_question_id=p.id AND l.category_id=?)');args.push(query.categoryId);}
    if(query.keyword){conditions.push("LOCATE(?,JSON_UNQUOTE(JSON_EXTRACT(p.data,'$.stem')))>0");args.push(query.keyword);}
    const where=conditions.join(' AND ');const [count]=await rows<{total:number}>(pool,`SELECT COUNT(*) total FROM public_questions p WHERE ${where}`,args);
    const offset=(query.page-1)*20;if(!Number.isSafeInteger(offset)||offset>1000000)throw new HttpError(400,'页码过大');
    const list=await rows<PublicRow>(pool,`SELECT p.*,u.username author_name FROM public_questions p JOIN users u ON u.id=p.contributor_id WHERE ${where} ORDER BY p.id DESC LIMIT 20 OFFSET ${offset}`,args);
    return {total:count?.total??0,page:query.page,items:await Promise.all(list.map(row=>publicView(pool,me.id,row)))};
  });
  app.get('/api/public/questions/:id',async request=>{
    const me=await auth.user(request);return publicView(pool,me.id,await published(pool,id.parse((request.params as {id:string}).id)));
  });
  app.post('/api/public/questions/:id/collect',async request=>{
    const me=await auth.user(request);const body=z.object({libraryId:id.optional()}).parse(request.body);return collect(pool,me.id,id.parse((request.params as {id:string}).id),body.libraryId);
  });
  app.get('/api/public/updates',async request=>{
    const me=await auth.user(request);return rows(pool,"SELECT p.id publicId,p.version publicVersion,c.accepted_version acceptedVersion,c.seen_version seenVersion,q.id questionId,q.version privateVersion,q.library_id libraryId,JSON_UNQUOTE(JSON_EXTRACT(p.data,'$.stem')) publicStem,JSON_UNQUOTE(JSON_EXTRACT(q.data,'$.stem')) personalStem FROM public_copies c JOIN public_questions p ON p.id=c.public_question_id JOIN questions q ON q.id=c.personal_question_id AND q.user_id=c.user_id WHERE c.user_id=? AND p.version>c.seen_version ORDER BY p.updated_at DESC LIMIT 100",[me.id]);
  });
  app.post('/api/public/copies/:id/resolve',async request=>{
    const me=await auth.user(request);return resolveUpdate(pool,me.id,id.parse((request.params as {id:string}).id),z.object({action:z.enum(['keep','adopt']),privateVersion:id,publicVersion:id}).parse(request.body));
  });
  app.post('/api/contributions',async request=>{
    const me=await auth.user(request);const body=z.object({questionIds,sourceLabel:z.string().trim().min(1,'请填写公开来源').max(500),anonymous:z.boolean(),reason:z.string().trim().min(1).max(1000),rightsConfirmed:z.literal(true),shareConfirmed:z.literal(true)}).parse(request.body);
    return transaction(pool,async db=>{
      const submissionIds:number[]=[];
      for(const questionId of [...body.questionIds].sort((a,b)=>a-b)){
        const q=await ownedQuestion(db,me.id,questionId,true);
        const [copy]=await rows(db,'SELECT personal_question_id FROM public_copies WHERE personal_question_id=?',[q.id]);if(copy)throw new HttpError(403,'公共题目的个人修订不能提交修改意见或作为新的贡献');
        const [pending]=await rows(db,"SELECT id FROM public_submissions WHERE question_id=? AND status='pending'",[q.id]);if(pending)throw new HttpError(409,'已有待审核版本，请先等待处理或撤回');
        const [current]=await rows<{version:number;contributor_id:number}>(db,'SELECT version,contributor_id FROM public_questions WHERE origin_question_id=?',[q.id]);
        if(current&&current.contributor_id!==me.id)throw new HttpError(403,'只有原贡献者可以提交更新');
        const [approved]=await rows(db,"SELECT id FROM public_submissions WHERE question_id=? AND private_version=? AND status='approved' LIMIT 1",[q.id,q.version]);
        if(approved)throw new HttpError(409,'这个私人版本已经审核通过，请修改后再提交新版本');
        const [library]=await rows<{name:string;category:string;description:string}>(db,'SELECT name,category,description FROM libraries WHERE id=? AND user_id=?',[q.libraryId,me.id]);
        const saved=await write(db,'INSERT INTO public_submissions(user_id,question_id,private_version,base_version,snapshot,library_snapshot,private_source,source_label,anonymous,reason) VALUES(?,?,?,?,?,?,?,?,?,?)',[me.id,q.id,q.version,current?.version??0,JSON.stringify(publishable(q)),JSON.stringify(library),q.source,body.sourceLabel,body.anonymous,body.reason]);submissionIds.push(saved.insertId);
      }
      return {submissionIds};
    });
  });
  app.get('/api/contributions',async request=>{
    const me=await auth.user(request);return rows(pool,'SELECT s.id,s.question_id questionId,s.private_version privateVersion,s.base_version baseVersion,s.snapshot,s.source_label sourceLabel,s.anonymous,s.reason,s.status,s.review_reason reviewReason,s.created_at createdAt,s.reviewed_at reviewedAt FROM public_submissions s WHERE s.user_id=? ORDER BY s.id DESC LIMIT 200',[me.id]);
  });
  app.post('/api/contributions/:id/withdraw',async request=>{
    const me=await auth.user(request);const submissionId=id.parse((request.params as {id:string}).id);
    await transaction(pool,async db=>{const [submission]=await rows<{status:string}>(db,'SELECT status FROM public_submissions WHERE id=? AND user_id=? FOR UPDATE',[submissionId,me.id]);if(!submission)throw new HttpError(404,'提交不存在');requirePending(submission.status);await write(db,"UPDATE public_submissions SET status='withdrawn',review_reason='贡献者主动撤回',reviewed_at=UTC_TIMESTAMP() WHERE id=?",[submissionId]);});return {ok:true};
  });
  app.get('/api/admin/public/submissions',async request=>{
    await auth.user(request,true);const query=z.object({status:z.enum(['pending','approved','returned','rejected','withdrawn','all']).default('pending')}).parse(request.query);
    return rows(pool,`SELECT s.*,u.username contributorName,r.public_question_id publicId FROM public_submissions s JOIN users u ON u.id=s.user_id LEFT JOIN public_revisions r ON r.submission_id=s.id ${query.status==='all'?'':'WHERE s.status=?'} ORDER BY s.id DESC LIMIT 200`,query.status==='all'?[]:[query.status]);
  });
  app.get('/api/admin/public/questions/:id/revisions',async request=>{
    await auth.user(request,true);const publicId=id.parse((request.params as {id:string}).id);await published(pool,publicId);
    return rows(pool,'SELECT r.version,r.snapshot,r.reason,r.submission_id submissionId,r.created_at createdAt,u.username reviewer FROM public_revisions r JOIN users u ON u.id=r.reviewer_id WHERE r.public_question_id=? ORDER BY r.version DESC',[publicId]);
  });
  app.post('/api/admin/public/submissions/:id/review',async request=>{
    const me=await auth.user(request,true);return review(pool,me.id,id.parse((request.params as {id:string}).id),reviewSchema.parse(request.body));
  });
  app.post('/api/admin/public/submissions/batch-review',async request=>{
    const me=await auth.user(request,true);const body=reviewSchema.omit({data:true}).extend({submissionIds:questionIds}).parse(request.body);
    const results=[];for(const submissionId of body.submissionIds){try{results.push({id:submissionId,...await review(pool,me.id,submissionId,body)});}catch(error){results.push({id:submissionId,ok:false,error:error instanceof HttpError?error.message:'此项审核失败，请刷新核对'});}}
    return {results};
  });
}

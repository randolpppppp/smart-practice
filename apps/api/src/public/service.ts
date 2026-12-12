import type {Pool} from 'mysql2/promise';
import type {QuestionData} from '@smart-practice/core';
import {HttpError} from '../business/auth.js';
import {rows,write,transaction,json,type DB} from '../business/db.js';
import {ownedQuestion,ownedLibrary,questionSchema} from '../business/questions.js';
export type ReviewAction='approved'|'returned'|'rejected'|'withdrawn';
export function requirePending(status:string){if(status!=='pending')throw new HttpError(409,'该提交已经处理，不能再次改变审核结果');}
/** Whitelist the publishable fields: never publish personal notes, AI run IDs, raw files or private IDs. */
export function publishable(input:unknown):QuestionData{
  const q=questionSchema.parse(input);
  return {type:q.type,stem:q.stem,options:q.options,answer:q.answer,acceptedAnswers:q.acceptedAnswers,answerConfirmed:q.answerConfirmed,analysis:q.analysis,notes:'',tags:q.tags,...(q.answerOrigin?{answerOrigin:q.answerOrigin}:{})};
}
export interface PublicRow {id:number;origin_question_id:number;contributor_id:number;version:number;data:QuestionData|string;source_label:string;anonymous:number;author_name:string;updated_at:string}
export async function published(db:DB,publicId:number,lock=false){
  const [row]=await rows<PublicRow>(db,`SELECT p.* FROM public_questions p WHERE p.id=?${lock?' FOR UPDATE':''}`,[publicId]);
  if(!row)throw new HttpError(404,'公共题目不存在');const [author]=await rows<{username:string}>(db,'SELECT username FROM users WHERE id=?',[row.contributor_id]);return {...row,author_name:author?.username??'贡献者'};
}
export async function publicView(db:DB,userId:number,row:PublicRow){
  const libraries=await rows(db,'SELECT l.id,l.name,c.name category,l.description FROM public_question_libraries m JOIN public_libraries l ON l.id=m.library_id JOIN public_categories c ON c.id=l.category_id WHERE m.public_question_id=? ORDER BY l.id',[row.id]);
  const [local]=await rows(db,'SELECT c.personal_question_id id,q.library_id libraryId,c.accepted_version acceptedVersion,c.seen_version seenVersion,q.version privateVersion FROM public_copies c JOIN questions q ON q.id=c.personal_question_id AND q.user_id=c.user_id WHERE c.user_id=? AND c.public_question_id=?',[userId,row.id]);
  return {id:row.id,version:row.version,data:publishable(json(row.data)),sourceLabel:row.source_label,contributor:row.anonymous?'匿名贡献者':row.author_name,anonymous:!!row.anonymous,updatedAt:row.updated_at,libraries,local:local??null};
}
export async function review(pool:Pool,reviewerId:number,submissionId:number,body:{action:Exclude<ReviewAction,'withdrawn'>;reason:string;libraryIds:number[];data?:QuestionData}){
  return transaction(pool,async db=>{
    const [submission]=await rows<{user_id:number;question_id:number;status:string;private_version:number;base_version:number;snapshot:QuestionData|string;source_label:string;anonymous:number}>(db,'SELECT * FROM public_submissions WHERE id=? FOR UPDATE',[submissionId]);
    if(!submission)throw new HttpError(404,'提交不存在');requirePending(submission.status);
    let publicId:number|undefined;
    if(body.action==='approved'){
      if(!body.libraryIds.length)throw new HttpError(400,'审核通过时至少选择一个公共题库');
      for(const libraryId of [...new Set(body.libraryIds)].sort((a,b)=>a-b)){const [library]=await rows(db,'SELECT id FROM public_libraries WHERE id=?',[libraryId]);if(!library)throw new HttpError(400,'所选公共题库不存在');}
      const data=publishable(body.data??json(submission.snapshot));
      const [current]=await rows<{id:number;version:number;contributor_id:number}>(db,'SELECT id,version,contributor_id FROM public_questions WHERE origin_question_id=? FOR UPDATE',[submission.question_id]);
      if((current?.version??0)!==submission.base_version)throw new HttpError(409,'公共版本已变化，请退回此提交后由原贡献者重新提交');
      if(current&&current.contributor_id!==submission.user_id)throw new HttpError(403,'只有原贡献者可以更新公共题目');
      const version=(current?.version??0)+1;
      if(current){publicId=current.id;await write(db,'UPDATE public_questions SET version=?,data=?,source_label=?,anonymous=? WHERE id=?',[version,JSON.stringify(data),submission.source_label,!!submission.anonymous,publicId]);}
      else{const created=await write(db,'INSERT INTO public_questions(origin_question_id,contributor_id,version,data,source_label,anonymous) VALUES(?,?,1,?,?,?)',[submission.question_id,submission.user_id,JSON.stringify(data),submission.source_label,!!submission.anonymous]);publicId=created.insertId;}
      await write(db,'DELETE FROM public_question_libraries WHERE public_question_id=?',[publicId]);
      for(const libraryId of [...new Set(body.libraryIds)])await write(db,'INSERT INTO public_question_libraries(public_question_id,library_id) VALUES(?,?)',[publicId,libraryId]);
      await write(db,'INSERT INTO public_revisions(public_question_id,version,submission_id,snapshot,reviewer_id,reason) VALUES(?,?,?,?,?,?)',[publicId,version,submissionId,JSON.stringify({data,sourceLabel:submission.source_label,anonymous:!!submission.anonymous,libraryIds:body.libraryIds}),reviewerId,body.reason]);
    }
    await write(db,'UPDATE public_submissions SET status=?,reviewer_id=?,review_reason=?,reviewed_at=UTC_TIMESTAMP() WHERE id=?',[body.action,reviewerId,body.reason,submissionId]);
    return {ok:true,publicId};
  });
}
export async function collect(pool:Pool,userId:number,publicId:number,libraryId?:number){
  return transaction(pool,async db=>{
    await rows(db,'SELECT id FROM users WHERE id=? FOR UPDATE',[userId]);
    const row=await published(db,publicId,true);
    const [existing]=await rows<{personal_question_id:number}>(db,'SELECT personal_question_id FROM public_copies WHERE user_id=? AND public_question_id=?',[userId,publicId]);
    if(existing){const q=await ownedQuestion(db,userId,existing.personal_question_id);return {questionId:q.id,libraryId:q.libraryId,alreadyCollected:true};}
    if(libraryId)await ownedLibrary(db,userId,libraryId);
    else{
      const [space]=await rows<{library_id:number}>(db,'SELECT library_id FROM public_spaces WHERE user_id=?',[userId]);
      if(space)libraryId=space.library_id;
      else{const library=await write(db,'INSERT INTO libraries(user_id,name,category,description) VALUES(?,?,?,?)',[userId,'公共题库练习','公共题目个人版本','加入的公共题目及个人修订，仅本人可见']);libraryId=library.insertId;await write(db,'INSERT INTO public_spaces(user_id,library_id) VALUES(?,?)',[userId,libraryId]);}
    }
    const created=await write(db,'INSERT INTO questions(library_id,user_id,data,source) VALUES(?,?,?,?)',[libraryId,userId,JSON.stringify(publishable(json(row.data))),publicSource(row)]);
    await write(db,'INSERT INTO public_copies(user_id,public_question_id,personal_question_id,accepted_version,seen_version) VALUES(?,?,?,?,?)',[userId,row.id,created.insertId,row.version,row.version]);
    return {questionId:created.insertId,libraryId,alreadyCollected:false};
  });
}
function publicSource(row:PublicRow){return `公共题目 #${row.id} · v${row.version} · ${row.source_label}`.slice(0,240);}
export async function resolveUpdate(pool:Pool,userId:number,privateId:number,body:{action:'keep'|'adopt';privateVersion:number;publicVersion:number}){
  return transaction(pool,async db=>{
    const q=await ownedQuestion(db,userId,privateId,true);
    const [copy]=await rows<{public_question_id:number}>(db,'SELECT public_question_id FROM public_copies WHERE user_id=? AND personal_question_id=? FOR UPDATE',[userId,privateId]);
    if(!copy)throw new HttpError(404,'该题目不是公共题目的个人版本');
    const master=await published(db,copy.public_question_id,true);
    if(q.version!==body.privateVersion||master.version!==body.publicVersion)throw new HttpError(409,'个人或公共版本已变化，请刷新后重新选择');
    if(body.action==='adopt'){
      const data={...publishable(json(master.data)),notes:q.notes};
      await write(db,'INSERT INTO question_revisions(question_id,user_id,version,snapshot,reason) VALUES(?,?,?,?,?)',[q.id,userId,q.version,JSON.stringify(q),`用户确认采用公共版本 v${master.version}，保留个人难点笔记`]);
      await write(db,'UPDATE questions SET data=?,version=version+1,source=? WHERE id=? AND user_id=?',[JSON.stringify(data),publicSource(master),q.id,userId]);
      await write(db,'UPDATE public_copies SET accepted_version=?,seen_version=? WHERE user_id=? AND personal_question_id=?',[master.version,master.version,userId,q.id]);
    }else await write(db,'UPDATE public_copies SET seen_version=? WHERE user_id=? AND personal_question_id=?',[master.version,userId,q.id]);
    await write(db,'INSERT INTO public_copy_decisions(user_id,public_question_id,personal_question_id,action,public_version,private_version) VALUES(?,?,?,?,?,?)',[userId,master.id,q.id,body.action,master.version,q.version]);
    return {ok:true};
  });
}

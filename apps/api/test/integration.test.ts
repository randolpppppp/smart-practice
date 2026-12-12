import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadDatabase,migrate,rows,write} from '../src/business/db.js';
import {hashPassword} from '../src/business/auth.js';
import {buildApp} from '../src/app.js';
import type {QuestionData} from '@smart-practice/core';
const path=process.env.INTEGRATION_CONFIG;
test('MySQL business flow, ownership, invitations, revisions, practice, exams and statistics',{skip:!path},async t=>{
 const {pool,config}=await loadDatabase(path!);await migrate(pool);const app=await buildApp({pool,config});
 const suffix=Date.now().toString(36);const users=[`qa_${suffix}_a`,`qa_${suffix}_b`];const password='integration-password-123';
 const headers={'x-requested-with':'smart-practice'};
 let ownerId=0,strangerId=0;
 t.after(async()=>{await app.close();const ids=[ownerId,strangerId].filter(Boolean);for(const userId of ids){
  for(const table of ['question_revisions','attempts','mistakes','exams','imports','questions','libraries','sessions'])await write(pool,`DELETE FROM ${table} WHERE user_id=?`,[userId]);
  await write(pool,'DELETE FROM invites WHERE used_by=? OR created_by=?',[userId,userId]);await write(pool,'DELETE FROM users WHERE id=?',[userId]);
 }await pool.end();});
 const call=(url:string,method:'GET'|'POST'|'PUT'|'PATCH'='GET',payload?:unknown,cookie='')=>app.inject({url,method,headers:{...headers,...(cookie?{cookie}:{})},...(payload===undefined?{}:{payload})});
 const login=async(username:string,secret:string)=>{const r=await call('/api/auth/login','POST',{username,password:secret});assert.equal(r.statusCode,200);return r.cookies[0]!.name+'='+r.cookies[0]!.value;};
 const admin=await login(config.admin.username,config.admin.password);
 assert.equal((await call('/api/libraries')).statusCode,401);
 assert.equal((await app.inject({url:'/api/auth/login',method:'POST',payload:{username:'admin',password}})).statusCode,403);
 assert.equal((await app.inject({url:'/api/admin/invites',method:'POST',headers:{...headers,cookie:admin,origin:'https://evil.example',host:'localhost'},payload:{}})).statusCode,403);
 assert.equal((await call('/api/admin/users','POST',{username:users[0],password},admin)).statusCode,200);
 const invite=(await call('/api/admin/invites','POST',{},admin)).json().code;
 assert.equal((await call('/api/auth/register','POST',{username:users[1],password,invite})).statusCode,200);
 assert.equal((await call('/api/auth/register','POST',{username:`unused_${suffix}`,password,invite})).statusCode,400);
 const owner=await login(users[0]!,password),stranger=await login(users[1]!,password);
 ownerId=(await call('/api/auth/me','GET',undefined,owner)).json().id;strangerId=(await call('/api/auth/me','GET',undefined,stranger)).json().id;
 const shortPassword='654321';
 assert.equal((await call('/api/admin/users','POST',{username:users[1],password:shortPassword},admin)).statusCode,400);
 await write(pool,'UPDATE users SET password_hash=? WHERE id=?',[await hashPassword(shortPassword),strangerId]);
 await login(users[1]!,shortPassword);
 assert.equal((await call('/api/admin/users','GET',undefined,owner)).statusCode,403);
 const lib=(await call('/api/libraries','POST',{name:'QA数学题库',category:'数学',description:'隔离测试'},owner)).json().id;
 assert.equal((await call(`/api/libraries/${lib}/questions`,'GET',undefined,stranger)).statusCode,404);
 const data:QuestionData={type:'single',stem:'1+1等于多少？',options:[{key:'A',text:'2'},{key:'B',text:'3'}],answer:'A',acceptedAnswers:[],answerConfirmed:true,analysis:'加法',notes:'看清题干',tags:['数学']};
 const qid=(await call(`/api/libraries/${lib}/questions`,'POST',data,owner)).json().id;
 assert.equal((await call(`/api/libraries/${lib}/questions`,'POST',data,stranger)).statusCode,404);
 const hidden=(await call(`/api/practice/questions?libraryId=${lib}`,'GET',undefined,owner)).json()[0];assert.equal(hidden.answer,undefined);assert.equal(hidden.analysis,undefined);
 const wrong=await call('/api/practice/answer','POST',{questionId:qid,version:1,answer:'B',duration:30},owner);assert.equal(wrong.json().result,'incorrect');
 assert.equal((await call('/api/mistakes','GET',undefined,owner)).json().length,1);assert.equal((await call('/api/mistakes','GET',undefined,stranger)).json().length,0);
 await call(`/api/mistakes/${qid}`,'PATCH',{mastered:true},owner);
 await call('/api/practice/answer','POST',{questionId:qid,version:1,answer:'A'},owner);
 assert.equal((await call('/api/mistakes','GET',undefined,owner)).json()[0].mastered,true);
 const update={data:{...data,answer:'B'},reason:'查证后个人修正',version:1};assert.equal((await call(`/api/questions/${qid}`,'PUT',update,owner)).statusCode,200);
 assert.equal((await call(`/api/questions/${qid}`,'PUT',update,owner)).statusCode,409);
 assert.equal((await call(`/api/questions/${qid}/revisions`,'GET',undefined,stranger)).statusCode,404);
 assert.equal((await call(`/api/questions/${qid}/revisions`,'GET',undefined,owner)).json()[0].snapshot.answer,'A');
 assert.equal((await call('/api/practice/answer','POST',{questionId:qid,version:2,answer:'B'},owner)).json().result,'correct');
 assert.equal((await call('/api/practice/answer','POST',{questionId:qid,version:1,answer:'A'},owner)).statusCode,409);
 const exam=(await call('/api/exams','POST',{questionIds:[qid]},owner)).json();assert.equal(exam.questions[0].answer,undefined);
 assert.equal((await call(`/api/exams/${exam.id}/submit`,'POST',{answers:[]},stranger)).statusCode,404);
 const examDraft={answers:[{questionId:qid,answer:'B'}],duration:12,revision:0};
 assert.equal((await call(`/api/exams/${exam.id}/draft`,'PUT',examDraft,stranger)).statusCode,404);
 assert.equal((await call(`/api/exams/open?id=${exam.id}`,'GET',undefined,stranger)).json(),null);
 assert.equal((await call(`/api/exams/${exam.id}/draft`,'PUT',examDraft,owner)).statusCode,200);
 assert.equal((await call(`/api/exams/${exam.id}/draft`,'PUT',examDraft,owner)).statusCode,409);
 const restored=(await call('/api/exams/open','GET',undefined,owner)).json();
 assert.equal(restored.id,exam.id);assert.equal(restored.duration,12);
 assert.deepEqual(restored.answers,examDraft.answers);assert.equal(restored.questions[0].answer,undefined);
 assert.equal((await call(`/api/exams/${exam.id}/submit`,'POST',examDraft,owner)).statusCode,409);
 const submitted=await call(`/api/exams/${exam.id}/submit`,'POST',{...examDraft,revision:restored.revision},owner);assert.equal(submitted.json()[0].result,'correct');
 assert.equal((await call(`/api/exams/open?id=${exam.id}`,'GET',undefined,owner)).json(),null);
 const count=(await call('/api/dashboard','GET',undefined,owner)).json().totals.total;
 await call(`/api/exams/${exam.id}/submit`,'POST',{answers:[]},owner);assert.equal((await call('/api/dashboard','GET',undefined,owner)).json().totals.total,count);
 const essayId=(await call(`/api/libraries/${lib}/questions`,'POST',{...data,type:'essay',stem:'说明加法的含义',options:[],answer:'参考要点'},owner)).json().id;
 const essay=(await call('/api/practice/answer','POST',{questionId:essayId,version:1,answer:'我的回答'},owner)).json();assert.equal(essay.result,'ungraded');
 assert.equal((await call(`/api/attempts/${essay.attemptId}/self-grade`,'POST',{correct:false},stranger)).statusCode,404);
 assert.equal((await call(`/api/attempts/${essay.attemptId}/self-grade`,'POST',{correct:false},owner)).statusCode,200);
 const history=(await call('/api/history','GET',undefined,owner)).json();assert.ok(history.some((a:{snapshot:{answer:string};version:number})=>a.version===1&&a.snapshot.answer==='A'));
 // Real document adapter -> editable preview -> transaction commit; user isolation and replay protection.
 async function uploadWord(filename:string,libraryId=lib){
   const file=await readFile(new URL(`./fixtures/${filename}`,import.meta.url));
   const boundary='----practicefixture';
   const multipart=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`),file,Buffer.from(`\r\n--${boundary}--\r\n`)]);
   const uploaded=await app.inject({url:`/api/libraries/${libraryId}/import`,method:'POST',headers:{...headers,cookie:owner,'content-type':`multipart/form-data; boundary=${boundary}`},payload:multipart});
   assert.equal(uploaded.statusCode,200,uploaded.body);
   return uploaded.json<import('@smart-practice/core').ImportPreview>();
 }
 const preview=await uploadWord('questions.docx');assert.equal(preview.questions.length,2);assert.equal(preview.questions[0]!.answerConfirmed,false);
 assert.equal((await call(`/api/imports/${preview.id}/commit`,'POST',{questions:preview.questions},stranger)).statusCode,404);
 assert.equal((await call(`/api/imports/${preview.id}`,'GET',undefined,stranger)).statusCode,404);
 const edit={revision:0,index:0,question:{...preview.questions[0]!,stem:'已核对的题干'}};
 assert.equal((await call(`/api/imports/${preview.id}/draft`,'PATCH',edit,stranger)).statusCode,404);
 assert.equal((await call(`/api/imports/${preview.id}/draft`,'PATCH',edit,owner)).statusCode,200);
 assert.equal((await call(`/api/imports/${preview.id}/draft`,'PATCH',edit,owner)).statusCode,409);
 const edited=(await call(`/api/imports/${preview.id}`,'GET',undefined,owner)).json();
 assert.equal(edited.questions[0].stem,edit.question.stem);
 assert.equal((await call(`/api/libraries/${lib}/imports`,'GET',undefined,owner)).json()[0].id,preview.id);
 assert.equal((await call(`/api/imports/${preview.id}/commit`,'POST',{questions:preview.questions,revision:0},owner)).statusCode,409);
 assert.equal((await call(`/api/imports/${preview.id}/commit`,'POST',{questions:edited.questions,revision:edited.revision},owner)).statusCode,200);
 assert.deepEqual((await call(`/api/libraries/${lib}/imports`,'GET',undefined,owner)).json(),[]);
 assert.equal((await call(`/api/imports/${preview.id}/commit`,'POST',{questions:preview.questions},owner)).statusCode,409);
 const [stored]=await rows<{n:number}>(pool,'SELECT COUNT(*) n FROM questions WHERE user_id=?',[ownerId]);assert.equal(stored?.n,4);
 await write(pool,`INSERT INTO questions(library_id,user_id,data) VALUES ${Array.from({length:201},()=>'(?,?,?)').join(',')}`,
   Array.from({length:201},()=>[lib,ownerId,JSON.stringify(data)]).flat());
 const first=(await call(`/api/practice/questions?libraryId=${lib}&paged=true`,'GET',undefined,owner)).json();
 assert.equal(first.items.length,200);assert.ok(first.next);
 const last=(await call(`/api/practice/questions?libraryId=${lib}&paged=true&before=${first.next}`,'GET',undefined,owner)).json();
 assert.equal(last.items.length,5);assert.equal(last.items.at(-1).id,qid);assert.equal(last.next,null);
 assert.equal((await call('/api/exams','POST',{libraryId:lib,count:100,order:'random'},stranger)).statusCode,404);
 const samples=[];
 for(let i=0;i<5;i++){
   const random=await call('/api/exams','POST',{libraryId:lib,count:100,order:'random'},owner);
   assert.equal(random.statusCode,200);
   const picked=random.json().questions as {id:number;answer?:unknown}[];
   assert.equal(new Set(picked.map(q=>q.id)).size,100);assert.ok(picked.every(q=>q.answer===undefined));
   samples.push(...picked);
 }
 assert.ok(samples.some(q=>q.id<first.next),'随机组卷覆盖第 200 题之后的题目');
 await write(pool,`INSERT INTO attempts(user_id,question_id,question_version,snapshot,answer,result,mode)
   SELECT user_id,?,1,?,'"A"','correct','practice' FROM questions WHERE user_id=? AND library_id=? LIMIT 101`,
   [qid,JSON.stringify({...data,id:qid,libraryId:lib,version:1}),ownerId,lib]);
 const historyPage=(await call('/api/history?paged=true','GET',undefined,owner)).json();
 assert.equal(historyPage.items.length,100);assert.ok(historyPage.next);
 const earlier=(await call(`/api/history?paged=true&before=${historyPage.next}`,'GET',undefined,owner)).json();
 assert.equal(earlier.items.length,6);assert.equal(earlier.next,null);
 const historySearch=`/api/history?paged=true&mode=practice&result=incorrect&keyword=${encodeURIComponent(data.stem)}`;
 const filtered=(await call(historySearch,'GET',undefined,owner)).json();
 assert.equal(filtered.items.length,1);
 assert.equal(filtered.items[0].id,wrong.json().attemptId);
 assert.equal(filtered.items[0].snapshot.answer,'A');
 assert.equal(filtered.items[0].questionId,qid);
 assert.deepEqual((await call(historySearch,'GET',undefined,stranger)).json(),{items:[],next:null});
 const examHistory=(await call('/api/history?paged=true&mode=exam&result=correct','GET',undefined,owner)).json();
 assert.equal(examHistory.items.length,1);
 assert.equal(examHistory.items[0].mode,'exam');
 await write(pool,`INSERT INTO questions(library_id,user_id,data) VALUES ${Array.from({length:800},()=>'(?,?,?)').join(',')}`,
   Array.from({length:800},()=>[lib,ownerId,JSON.stringify(data)]).flat());
 await write(pool,`INSERT IGNORE INTO mistakes(user_id,question_id)
   SELECT user_id,id FROM questions WHERE user_id=? AND library_id=?`,[ownerId,lib]);
 await write(pool,'UPDATE mistakes SET mastered=TRUE,created_at=UTC_TIMESTAMP()-INTERVAL 1 DAY WHERE user_id=? AND question_id=?',[ownerId,qid]);
 async function getAllPages(url:string){
   const all:number[]=[];
   let before:number|null=null;
   do{
     const result=await call(`${url}${before?`&before=${before}`:''}`,'GET',undefined,owner);
     assert.equal(result.statusCode,200,result.body.slice(0,100));
     const page=result.json<{items:{id:number}[];next:number|null}>();
     assert.ok(page.items.length<=50);
     all.push(...page.items.map(item=>item.id));
     assert.ok(all.length<=1005,'分页游标必须向前推进');
     before=page.next;
   }while(before!==null);
   return all;
 }
 const libraryPageUrl=`/api/libraries/${lib}/questions?paged=true`;
 assert.equal((await call(libraryPageUrl,'GET',undefined,stranger)).statusCode,404);
 assert.equal((await call(`/api/questions/${qid}`,'GET',undefined,stranger)).statusCode,404);
 const allQuestions=await getAllPages(libraryPageUrl);
 assert.equal(new Set(allQuestions).size,1005);assert.equal(allQuestions.at(-1),qid);
 const allMistakes=await getAllPages('/api/mistakes?paged=true');
 assert.deepEqual(allMistakes,allQuestions);
 const pending=await getAllPages('/api/mistakes?paged=true&status=pending');
 assert.deepEqual(pending,allMistakes.slice(0,-1));
 assert.deepEqual(await getAllPages('/api/mistakes?paged=true&status=mastered'),[qid]);
 assert.deepEqual((await call(`/api/mistakes?paged=true&before=${qid}`,'GET',undefined,stranger)).json(),{items:[],next:null});
 await write(pool,"UPDATE questions SET data=JSON_SET(data,'$.stem',?) WHERE id=? AND user_id=?",['旧题 100%_标记',qid,ownerId]);
 const keyword=encodeURIComponent('  %_  ');
 assert.deepEqual(await getAllPages(`${libraryPageUrl}&keyword=${keyword}`),[qid]);
 assert.deepEqual(await getAllPages(`/api/mistakes?paged=true&status=mastered&keyword=${keyword}`),[qid]);
 assert.deepEqual(await getAllPages(`/api/mistakes?paged=true&status=pending&keyword=${keyword}`),[]);
 assert.deepEqual((await call(`/api/mistakes?paged=true&keyword=${keyword}`,'GET',undefined,stranger)).json(),{items:[],next:null});
 assert.equal((await call(`${libraryPageUrl}&keyword=${'x'.repeat(101)}`,'GET',undefined,owner)).statusCode,400);
 const [repeated,reviewed,neverReviewed]=allQuestions.slice(0,3);
 for(const [questionId,hours] of [[repeated,48],[repeated,72],[reviewed,1]]){
   await write(pool,`INSERT INTO attempts(user_id,question_id,question_version,snapshot,answer,result,mode,created_at)
     VALUES(?,?,1,?,'"B"','incorrect','practice',TIMESTAMPADD(HOUR,?,UTC_TIMESTAMP()))`,
     [ownerId,questionId!,JSON.stringify(data),-hours!]);
 }
 const dueUrl='/api/practice/questions?today=true&paged=true';
 const due=(await call(dueUrl,'GET',undefined,owner)).json();
 const dueIds=due.items.map((item:{id:number})=>item.id);
 assert.equal(dueIds.length,20);assert.equal(dueIds[0],repeated);
 // Untouched fixtures of the same age sort by ID. The last one becomes due immediately when it is the only pending item.
 assert.ok(!dueIds.includes(reviewed));assert.ok(!dueIds.includes(qid));
 assert.equal(due.items[0].answer,undefined);
 assert.deepEqual((await call(dueUrl,'GET',undefined,stranger)).json(),{items:[],next:null});
 await call(`/api/mistakes/${repeated}`,'PATCH',{mastered:true},owner);
 await write(pool,'UPDATE mistakes SET mastered=TRUE WHERE user_id=? AND question_id<>?',[ownerId,neverReviewed!]);
 assert.deepEqual((await call(dueUrl,'GET',undefined,owner)).json().items.map((item:{id:number})=>item.id),[neverReviewed]);

 const timed=(await call('/api/exams','POST',{questionIds:[qid],timeLimit:15},owner)).json();
 assert.ok(Date.parse(timed.deadline)>timed.serverNow);
 assert.equal((await call(`/api/exams/${timed.id}/submit`,'POST',{answers:[],atDeadline:true},owner)).statusCode,409);
 assert.equal((await call(`/api/exams/${timed.id}/draft`,'PUT',examDraft,owner)).statusCode,200);
 assert.equal((await call(`/api/exams/open?id=${timed.id}`,'GET',undefined,owner)).json().deadline,timed.deadline);
 assert.equal((await call(`/api/exams/open?id=${timed.id}`,'GET',undefined,stranger)).json(),null);
 await write(pool,'UPDATE exam_timers SET deadline=UTC_TIMESTAMP(3)-INTERVAL 1 SECOND WHERE exam_id=?',[timed.id]);
 const late={answers:[{questionId:qid,answer:'A'}],revision:1};
 assert.equal((await call(`/api/exams/${timed.id}/draft`,'PUT',late,owner)).statusCode,409);
 const auto=(await call(`/api/exams/${timed.id}/submit`,'POST',late,owner)).json();
 assert.equal(auto[0].answer,'B');assert.equal(auto[0].result,'correct');
 assert.deepEqual((await call(`/api/exams/${timed.id}/submit`,'POST',{answers:[],atDeadline:true},owner)).json(),auto);
 assert.equal((await call(`/api/exams/open?id=${timed.id}`,'GET',undefined,owner)).json().autoSubmitted,true);
 const [timedAttempts]=await rows<{n:number}>(pool,'SELECT COUNT(*) n FROM attempts WHERE id=? AND duration_seconds=900',[auto[0].attemptId]);
 assert.equal(timedAttempts?.n,1);
 const mixed=await uploadWord('import-review.docx');
 assert.equal(mixed.questions.length,4);
 assert.deepEqual(mixed.issues.map(issue=>[issue.missingAnswer,issue.optionProblems.length>0,issue.duplicateInBatch,issue.duplicateInLibrary]),[
   [false,false,true,true],[false,true,true,true],[true,false,false,false],[false,false,false,true]
 ]);
 const otherLibrary=(await call('/api/libraries','POST',{name:'另一个私人题库'},owner)).json().id;
 assert.equal((await uploadWord('import-review.docx',otherLibrary)).issues.some(issue=>issue.duplicateInLibrary),false);
 const draftUrl=`/api/imports/${mixed.id}/draft`;
 const fixed=await call(draftUrl,'PATCH',{revision:mixed.revision,index:1,question:{
   ...mixed.questions[1],options:[{key:'A',text:'2'},{key:'B',text:'3'}],answer:'A'
 }},owner);
 assert.equal(fixed.statusCode,200);
 assert.deepEqual(fixed.json().issues[1].optionProblems,[]);
 const removed=await call(draftUrl,'PATCH',{revision:fixed.json().revision,index:0,question:null},owner);
 assert.equal(removed.statusCode,200);
 const recovered=(await call(`/api/imports/${mixed.id}`,'GET',undefined,owner)).json();
 assert.deepEqual(recovered.issues,removed.json().issues);
 assert.equal(recovered.issues[0].duplicateInBatch,false);
 assert.equal(recovered.issues[0].duplicateInLibrary,true);
 const mixedCommit=await call(`/api/imports/${mixed.id}/commit`,'POST',{revision:recovered.revision,questions:recovered.questions},owner);
 assert.equal(mixedCommit.statusCode,200);
 assert.equal(mixedCommit.json().count,3);
 const [missing]=await rows<{data:QuestionData}>(pool,"SELECT data FROM questions WHERE user_id=? AND library_id=? AND JSON_UNQUOTE(JSON_EXTRACT(data,'$.stem'))=?",[ownerId,lib,'写出你的复习计划。']);
 assert.equal(missing?.data.answer,null);
 const paperLib=(await call('/api/libraries','POST',{
   name:'高项 · 2025 上半年 · 综合知识 · 第 1 批',category:'软考高级 · 信息系统项目管理师'
 },owner)).json().id;
 const numberTwo=(await call(`/api/libraries/${paperLib}/questions`,'POST',{
   ...data,analysis:'',answerConfirmed:false,tags:['原卷第2题','知识点：测试专项']
 },owner)).json().id;
 const numberOne=(await call(`/api/libraries/${paperLib}/questions`,'POST',{
   ...data,notes:'原卷第 1 题，PDF 第 5 页。',tags:['知识点：测试专项']
 },owner)).json().id;
 const original=(await call(`/api/study/papers/${paperLib}/questions`,'GET',undefined,owner)).json();
 assert.deepEqual(original.map((q:{id:number})=>q.id),[numberOne,numberTwo]);
 assert.equal(original[0].answer,undefined);
 assert.equal((await call(`/api/study/papers/${paperLib}/questions`,'GET',undefined,stranger)).statusCode,404);
 await call('/api/practice/answer','POST',{questionId:numberTwo,version:1,answer:'A'},owner);
 const paperExam=(await call('/api/exams','POST',{paperId:paperLib},owner)).json();
 assert.deepEqual(paperExam.questions.map((q:{originalNumber:number})=>q.originalNumber),[1,2]);
 await call(`/api/exams/${paperExam.id}/submit`,'POST',{answers:[]},owner);
 const catalogResponse=await call('/api/study/catalog','GET',undefined,owner);
 assert.equal(catalogResponse.statusCode,200);
 const study=catalogResponse.json();
 assert.deepEqual(study.progress,{total:2,answered:1,graded:0,correct:0,ready:1});
 assert.deepEqual((await call('/api/study/catalog','GET',undefined,stranger)).json().papers,[]);
 const quality=(await call('/api/study/quality?issue=analysis','GET',undefined,owner)).json();
 assert.deepEqual(quality.items.map((q:{id:number})=>q.id),[numberTwo]);
 assert.equal((await call('/api/dashboard?days=30','GET',undefined,owner)).statusCode,200);
 assert.equal((await call('/api/auth/logout','POST',{},owner)).statusCode,200);assert.equal((await call('/api/auth/me','GET',undefined,owner)).statusCode,401);
});

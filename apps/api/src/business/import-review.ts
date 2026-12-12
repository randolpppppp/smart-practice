import type {ImportIssue,QuestionData} from '@smart-practice/core';
import {rows,type DB} from './db.js';

const normalizeStem=(stem:string)=>stem.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();

export async function reviewImport(db:DB,userId:number,libraryId:number,questions:QuestionData[]):Promise<ImportIssue[]>{
  const stems=questions.map(q=>normalizeStem(q.stem));
  const counts=new Map<string,number>();
  for(const stem of stems)counts.set(stem,(counts.get(stem)??0)+1);
  const existing=new Set<string>();
  let after=0;
  while(existing.size<counts.size){
    const batch=await rows<{id:number;stem:string|null}>(db,`
      SELECT id,JSON_UNQUOTE(JSON_EXTRACT(data,'$.stem')) stem FROM questions
      WHERE user_id=? AND library_id=? AND id>? ORDER BY id LIMIT 500
    `,[userId,libraryId,after]);
    for(const {stem} of batch){
      if(!stem)continue;
      const key=normalizeStem(stem);
      if(counts.has(key))existing.add(key);
    }
    if(batch.length<500)break;
    after=batch[batch.length-1]!.id;
  }

  return questions.map((question,index)=>{
    const stem=stems[index]!;
    const {type,options,answer,acceptedAnswers}=question;
    const answers=Array.isArray(answer)?answer.filter(value=>value.trim()):answer?.trim()?[answer]:[];
    const missingAnswer=type==='blank'?!(acceptedAnswers.length&&acceptedAnswers.every(group=>group.some(value=>value.trim()))):!answers.length;
    const optionProblems:string[]=[];
    const keys=new Set(options.map(option=>option.key));
    if(keys.size!==options.length)optionProblems.push('选项标识重复');
    if(type==='single'||type==='multiple'){
      if(options.length<2)optionProblems.push('选择题至少需要两个选项');
      if(options.length>26||options.some(option=>!option.text.trim()||option.text.length>3000))
        optionProblems.push('选项数量或内容异常');
      if(answers.some(value=>!keys.has(value))||new Set(answers).size!==answers.length||type==='single'&&answers.length>1)
        optionProblems.push('参考答案与选项不匹配');
    }else if(options.length){
      optionProblems.push('非选择题识别出了选项，请核对题型');
    }
    return {missingAnswer,optionProblems,duplicateInBatch:(counts.get(stem)??0)>1,duplicateInLibrary:existing.has(stem)};
  });
}

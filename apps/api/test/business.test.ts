import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hashPassword,verifyPassword} from '../src/business/auth.js';
import {parseText,extractDocument} from '../src/business/importer.js';
import {questionSchema} from '../src/business/questions.js';
import {score} from '../src/business/learning-routes.js';
import type {Question} from '@smart-practice/core';
const base:Question={id:1,libraryId:1,version:1,source:'手动录入',type:'single',stem:'1+1=?',options:[{key:'A',text:'2'},{key:'B',text:'3'}],answer:'A',acceptedAnswers:[],answerConfirmed:false,analysis:'',notes:'',tags:[]};
test('password hashes are salted and verified without plaintext storage',async()=>{
 const a=await hashPassword('test-password-123'),b=await hashPassword('test-password-123');assert.notEqual(a,b);assert.equal(await verifyPassword('test-password-123',a),true);assert.equal(await verifyPassword('wrong',a),false);
});
test('unconfirmed answers are not used; confirmed personal answers and blank alternatives are used',()=>{
 assert.equal(score(base,'A'),'ungraded');assert.equal(score({...base,answerConfirmed:true},'A'),'correct');assert.equal(score({...base,answer:'B',answerConfirmed:true},'A'),'incorrect');assert.equal(score({...base,type:'blank',answerConfirmed:true,acceptedAnswers:[['北京','北京市']]},['北京市']),'correct');assert.equal(score({...base,type:'essay'},'任意答案'),'ungraded');
});
test('parser separates numbered questions, options, answers and analysis without confirming answers',()=>{
 const parsed=parseText('1. 单选：1+1=?\nA. 2\nB. 3\n答案：A\n解析：基础加法\n2、判断：地球是球形。\n答案：正确\n3. 简述学习方法。');assert.equal(parsed.questions.length,3);assert.equal(parsed.questions[0]?.type,'single');assert.equal(parsed.questions[0]?.answer,'A');assert.equal(parsed.questions[0]?.analysis,'基础加法');assert.equal(parsed.questions[0]?.answerConfirmed,false);assert.equal(parsed.questions[1]?.answer,'true');assert.equal(parsed.questions[2]?.answer,null);
});
test('question validation rejects duplicate option keys and nonexistent confirmed answer',()=>{
 assert.equal(questionSchema.safeParse({...base,options:[{key:'A',text:'x'},{key:'A',text:'y'}]}).success,false);assert.equal(questionSchema.safeParse({...base,answerConfirmed:true,answer:'Z'}).success,false);
});
test('document adapters reject unsupported extension and invalid signatures',async()=>{
 await assert.rejects(extractDocument('x.exe',Buffer.from('abc')),/仅支持/);await assert.rejects(extractDocument('x.pdf',Buffer.from('abc')),/有效/);await assert.rejects(extractDocument('x.docx',Buffer.from('abc')),/有效/);
});

test('real DOCX and text PDF adapters extract selectable content',async()=>{
 const {readFile}=await import('node:fs/promises');
 const doc=await extractDocument('questions.docx',await readFile(new URL('./fixtures/questions.docx',import.meta.url)));assert.match(doc,/1\+1/);
 const pdf=await extractDocument('questions.pdf',await readFile(new URL('./fixtures/questions.pdf',import.meta.url)));assert.match(pdf,/Choose two/);
});

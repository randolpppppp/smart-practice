import { Worker } from 'node:worker_threads';
import yauzl from 'yauzl';
import type { QuestionData } from '@smart-practice/core';
import { HttpError } from './auth.js';
const blank = (): QuestionData => ({type:'essay',stem:'',options:[],answer:null,acceptedAnswers:[],answerConfirmed:false,analysis:'',notes:'',tags:[]});
export function parseText(text: string): {questions: QuestionData[]; warnings: string[]} {
  const normalized = text.replace(/\r/g,'').replace(/\u00a0/g,' ');
  const blocks = normalized.split(/\n\s*(?=\d{1,4}\s*[.、．)）]\s*\S)/).filter(s=>s.trim());
  const questions: QuestionData[]=[];
  for (const block of blocks.slice(0,200)) {
    if (/^\s*(参考答案|答案汇总|答案表)/.test(block)) continue;
    const q=blank(); let mode:'stem'|'analysis'='stem'; const stem:string[]=[];
    for (const raw of block.trim().split('\n')) {
      const line=raw.trim(); if(!line) continue;
      const option=line.match(/^([A-Z])\s*[.、．)）:：]\s*(.+)$/);
      const answer=line.match(/^(?:【?参考答案】?|【?答案】?|正确答案|Answer)\s*[:：]?\s*(.*)$/i);
      const analysis=line.match(/^(?:【?解析】?|解答|分析)\s*[:：]?\s*(.*)$/);
      if(answer){q.answer=answer[1]?.trim()||null;continue;}
      if(analysis){mode='analysis';q.analysis=analysis[1]??'';continue;}
      if(mode==='analysis'){q.analysis+='\n'+line;continue;}
      if(option){q.options.push({key:option[1]!,text:option[2]!});continue;}
      stem.push(line);
    }
    q.stem=stem.join('\n').replace(/^\d{1,4}\s*[.、．)）]\s*/,''); if(!q.stem) continue;
    if(q.options.length>=2) {
      const answer=typeof q.answer==='string'?q.answer.replace(/[\s,，、]/g,'').toUpperCase():'';
      q.type=/多选/.test(q.stem)||answer.length>1&&/^[A-Z]+$/.test(answer)?'multiple':'single';
      if(q.type==='multiple') q.answer=answer?answer.split(''):null;
      else q.answer=answer||null;
    } else if(/判断|正确.*错误|对.*错/.test(q.stem)) {
      q.type='judgment'; if(typeof q.answer==='string') q.answer=/^(对|正确|是|√|true)$/i.test(q.answer)?'true':/^(错|错误|否|×|false)$/i.test(q.answer)?'false':null;
    } else if(/_{2,}|（\s*）|\(\s*\)/.test(q.stem)) {
      q.type='blank'; if(typeof q.answer==='string'&&q.answer) q.acceptedAnswers=q.answer.split(/[;；]/).map(a=>a.split(/[|｜]/).map(x=>x.trim()).filter(Boolean)).filter(a=>a.length);
    }
    questions.push(q);
  }
  return {questions,warnings:['采用启发式文字解析，不保证任意排版准确；请逐题核对题型、分题、选项和答案。所有提取答案默认未确认。','仅提取文字：图片、表格和公式的结构不会保留，含这些内容的题目请移除或手动整理。', ...(blocks.length>200?['本次仅提取前200个候选题块，请拆分文件。']:[])]};
}
async function validateDocx(buffer: Buffer) {
  await new Promise<void>((resolve,reject)=>yauzl.fromBuffer(buffer,{lazyEntries:true},(error,zip)=>{
    if(error||!zip){reject(new HttpError(400,'不是有效的 docx 文件'));return;}
    let total=0,count=0,document=false;
    zip.on('error',()=>reject(new HttpError(400,'Word 压缩结构损坏')));
    zip.on('entry',entry=>{
      total+=entry.uncompressedSize;count++; if(entry.fileName==='word/document.xml') document=true;
      if(total>20*1024*1024||count>2000){zip.close();reject(new HttpError(400,'Word 解压内容过大，请拆分文件'));return;}
      zip.readEntry();
    });
    zip.on('end',()=>document?resolve():reject(new HttpError(400,'缺少 Word 文档内容')));zip.readEntry();
  }));
}
export async function extractDocument(filename: string, buffer: Buffer): Promise<string> {
  const kind=filename.toLowerCase().endsWith('.docx')?'docx':filename.toLowerCase().endsWith('.pdf')?'pdf':null;
  if(!kind)throw new HttpError(400,'仅支持 .docx 和文字型 PDF');
  if(kind==='docx') await validateDocx(buffer);
  else if(!buffer.subarray(0,5).equals(Buffer.from('%PDF-')))throw new HttpError(400,'不是有效的 PDF');
  const code=`const {parentPort,workerData}=require('node:worker_threads'); (async()=>{ let parser; try {let text;if(workerData.kind==='docx'){text=(await require('mammoth').extractRawText({buffer:Buffer.from(workerData.data)})).value;}else{const {PDFParse}=await import('pdf-parse');parser=new PDFParse({data:new Uint8Array(workerData.data)});const result=await parser.getText();if(result.total>200)throw Error('文件超过200页，请拆分');text=result.text;}if(!text.trim())throw Error('未提取到文字；不支持扫描件');if(text.length>250000)throw Error('文字超过25万字，请拆分');parentPort.postMessage({text});}catch(e){parentPort.postMessage({error:'文档解析失败，请确认文件未加密、未损坏且包含文字；扫描件不受支持。'});}finally{if(parser)await parser.destroy();}})();`;
  return new Promise((resolve,reject)=>{
    const worker=new Worker(code,{eval:true,workerData:{kind,data:buffer},resourceLimits:{maxOldGenerationSizeMb:192}});
    let settled=false;
    const finish=(error?:Error,text?:string)=>{if(settled)return;settled=true;clearTimeout(timer);void worker.terminate();error?reject(error):resolve(text!);};
    const timer=setTimeout(()=>finish(new HttpError(408,'解析超时，请拆分文件')),20000);
    worker.once('message',(message:{text?:string;error?:string})=>message.error?finish(new HttpError(400,message.error)):finish(undefined,message.text));
    worker.once('error',()=>finish(new HttpError(400,'文档解析失败，请检查文件')));
    worker.once('exit',()=>{if(!settled)finish(new HttpError(400,'解析进程中止'));});
  });
}

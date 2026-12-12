import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { z } from 'zod';
import type { AttemptResult, PaperMetadata, PaperSummary, QualityIssue, QualityItem, Question, StudyCatalog, StudyProgress, TopicSummary } from '@smart-practice/core';
import { type Auth, HttpError } from './auth.js';
import { rows } from './db.js';
import { id, mapQuestion, withoutAnswer, type QuestionRow } from './questions.js';

const paperPattern = /^高项 · (\d{4}) (上半年|下半年) · 综合知识(?: · 第 (\d+) 批)?$/;
const paperFilter = "l.category='软考高级 · 信息系统项目管理师'";
const qualityIssues = ['conflict','figure','analysis','answer','duplicate'] as const;
type CatalogRow = QuestionRow & {paper: string; result: AttemptResult|null; pending: number|null};
type CatalogQuestion = {question: Question; paper: string; metadata: PaperMetadata; number: number|null; page: number|null; topics: string[]; result: AttemptResult|null; pending: boolean};

export function paperMetadata(name: string): PaperMetadata|null {
  const match = paperPattern.exec(name);
  if (!match) return null;
  return {year: Number(match[1]), half: match[2] === '上半年' ? '上半年' : '下半年', batch: match[3] ? Number(match[3]) : null};
}

function originalNumber(question: Question) {
  const tagged = question.tags.find(tag=>/^原卷第\s*\d+\s*题$/.test(tag));
  const match = /原卷第\s*(\d+)\s*题/.exec(tagged ?? question.notes);
  return match ? Number(match[1]) : null;
}

export function studyTopics(question: Pick<Question,'tags'|'stem'>) {
  const explicit = question.tags.flatMap(tag => {
    const topic = /^知识点[:：]\s*(.+)$/.exec(tag)?.[1]?.trim();
    return topic ? [topic] : [];
  });
  const chapters = question.tags.flatMap(tag => {
    const chapter = /^第[一二三四五六七八九十百零〇\d]+章\s*([^（(/]+?)(?:[（(/]|$)/.exec(tag)?.[1]?.trim();
    return chapter ? [chapter] : [];
  });
  const text = question.stem.replace(/\s/g,'');
  const pilot = [
    [/关键路径|总时差|自由时差|紧前活动|关键线路/, '关键路径与时差'],
    [/线性规划|运输成本|最小运费|最小运输费|任务分配|期望利润|期望收益|决策树/, '方案比选与运筹'],
    [/风险登记册|风险报告|风险应对|风险临界值|风险概率与影响/, '项目风险管理'],
    [/挣值|成本绩效指数|进度绩效指数|完工估算/, '挣值分析'],
  ] as const;
  return [...new Set([...explicit, ...chapters, ...pilot.filter(([pattern])=>pattern.test(text)).map(([,name])=>name)])];
}

const onlyAnswered = `CASE WHEN JSON_TYPE(a.answer)='ARRAY' THEN EXISTS (
  SELECT 1 FROM JSON_TABLE(a.answer,'$[*]' COLUMNS (value TEXT PATH '$')) AS selections
  WHERE selections.value REGEXP '[^[:space:]]'
) ELSE JSON_UNQUOTE(a.answer) REGEXP '[^[:space:]]' END`;
async function loadCatalog(pool: Pool, userId: number, withProgress = false, libraryId?: number): Promise<CatalogQuestion[]> {
  const catalog = await rows<CatalogRow>(pool, `
    SELECT q.id,q.library_id,q.data,q.version,q.source,l.name paper,
      ${withProgress ? 'latest.result, m.mastered=FALSE pending' : 'NULL result,NULL pending'}
    FROM libraries l JOIN questions q ON q.library_id=l.id AND q.user_id=l.user_id
    ${withProgress ? `LEFT JOIN (
      SELECT a.question_id,MAX(a.id) last_id FROM attempts a
      WHERE a.user_id=? AND ${onlyAnswered} GROUP BY a.question_id
    ) last ON last.question_id=q.id
    LEFT JOIN attempts latest ON latest.id=last.last_id
    LEFT JOIN mistakes m ON m.question_id=q.id AND m.user_id=q.user_id` : ''}
    WHERE l.user_id=? AND ${paperFilter} ${libraryId ? 'AND l.id=?' : ''}
    ORDER BY q.id
  `, [...(withProgress ? [userId,userId] : [userId]), ...(libraryId ? [libraryId] : [])]);
  return catalog.flatMap(row=>{
    const metadata=paperMetadata(row.paper);
    if(!metadata)return [];
    const question=mapQuestion(row);
    const page=/PDF\s*第\s*(\d+)/i.exec(question.notes)?.[1];
    return [{question,paper:row.paper,metadata,number:originalNumber(question),page:page?Number(page):null,
      topics:studyTopics(question),result:row.result,pending:!!row.pending}];
  });
}

function blankProgress(): StudyProgress {
  return {total:0,answered:0,graded:0,correct:0,ready:0};
}
function countProgress(summary: StudyProgress, item: CatalogQuestion) {
  summary.total++;
  if(item.question.answerConfirmed)summary.ready++;
  if(item.result!==null)summary.answered++;
  if(item.result==='correct'||item.result==='incorrect')summary.graded++;
  if(item.result==='correct')summary.correct++;
}
function ordered(items: CatalogQuestion[]) {
  return items.every(item=>item.number!==null) && new Set(items.map(item=>item.number)).size===items.length;
}
function summarize(items: CatalogQuestion[]): StudyCatalog {
  const progress=blankProgress(), papers=new Map<number,PaperSummary>(), topics=new Map<string,TopicSummary>();
  const numbers=new Map<number,Set<number>>();
  let topicCoverage=0;
  for(const item of items){
    const libraryId=item.question.libraryId;
    const paper=papers.get(libraryId) ?? {...item.metadata,id:libraryId,name:item.paper,ordered:true,...blankProgress()};
    const seen=numbers.get(libraryId) ?? new Set<number>();
    if(item.number===null || seen.has(item.number))paper.ordered=false;
    if(item.number!==null)seen.add(item.number);
    numbers.set(libraryId,seen);
    countProgress(paper,item);
    papers.set(libraryId,paper);
    countProgress(progress,item);
    if(item.topics.length)topicCoverage++;
    for(const name of item.topics){
      const topic=topics.get(name) ?? {name,mistakes:0,...blankProgress()};
      countProgress(topic,item);
      if(item.pending)topic.mistakes++;
      topics.set(name,topic);
    }
  }
  return {progress, topicCoverage,
    papers:[...papers.values()].sort((a,b)=>b.year-a.year || Number(b.half==='下半年')-Number(a.half==='下半年') || (a.batch??0)-(b.batch??0)),
    topics:[...topics.values()].sort((a,b)=>b.mistakes-a.mistakes || b.total-a.total || a.name.localeCompare(b.name,'zh-CN'))};
}

function duplicateKey(question: Question) {
  const trim=(text:string)=>text.normalize('NFKC').replace(/\s/g,'');
  return JSON.stringify([trim(question.stem),question.options.map(option=>[option.key,trim(option.text)])]);
}
function qualityProfile(items: CatalogQuestion[]) {
  const groups=new Map<string,CatalogQuestion[]>();
  for(const item of items){
    const key=duplicateKey(item.question);
    const group=groups.get(key) ?? [];
    group.push(item);
    groups.set(key,group);
  }
  return [...groups.values()].flatMap(group=>group.map(item=>{
    const {question:q}=item;
    const issues:QualityIssue[]=[];
    const has=(label:string)=>q.tags.includes(label);
    const optionText=q.options.map(option=>option.text.normalize('NFKC').replace(/\s/g,''));
    if(!has('冲突已核') && (new Set(optionText).size<optionText.length || q.tags.some(tag=>/答案冲突|同题异答|选项重复/.test(tag)) ||
      new Set(group.filter(entry=>entry.question.answer!==null && entry.question.answer!=='').map(entry=>JSON.stringify(entry.question.answer))).size>1))issues.push('conflict');
    if(!q.tags.some(tag=>/图表已核|图表.*补录|教研已修正/.test(tag)) &&
      /如下[图表]|如[图表](?:所示|\d)|见(?:下[图表]|[图表]\d)|(?:下[图表]|[图表]\d+)[所中示]|(?:所示如|所示在)[下图表]/.test([q.stem,...q.options.map(option=>option.text)].join(' ').replace(/\s/g,'')))issues.push('figure');
    if(!q.analysis.trim())issues.push('analysis');
    if(!q.answerConfirmed)issues.push('answer');
    const related=group.filter(other=>other.question.libraryId!==q.libraryId).map(reference);
    if(related.length)issues.push('duplicate');
    return {...reference(item),page:item.page,stem:q.stem,issues,related} satisfies QualityItem;
  }));
}
export async function paperQuestions(pool: Pool,userId: number,libraryId: number) {
  const items=await loadCatalog(pool,userId,false,libraryId);
  if(!items.length)throw new HttpError(404,'真题卷不存在或暂无题目');
  if(!ordered(items))throw new HttpError(409,'请在题库工作台补齐并核对原卷题号');
  return items.sort((a,b)=>a.number!-b.number!).map(item=>({...item.question,originalNumber:item.number}));
}
function reference(item:CatalogQuestion) {
  return {id:item.question.id,libraryId:item.question.libraryId,paper:item.paper,number:item.number};
}

export async function studyCatalogRoutes(app: FastifyInstance,pool: Pool,auth: Auth) {
  app.get('/api/study/catalog',async request=>{
    const me=await auth.user(request);
    return summarize(await loadCatalog(pool,me.id,true));
  });
  app.get('/api/study/quality',async request=>{
    const me=await auth.user(request);
    const query=z.object({issue:z.enum(qualityIssues).default('conflict'),libraryId:id.optional(),page:z.coerce.number().int().min(1).default(1)}).parse(request.query);
    const profile=qualityProfile(await loadCatalog(pool,me.id));
    const scoped=profile.filter(item=>!query.libraryId||item.libraryId===query.libraryId);
    const matching=scoped.filter(item=>item.issues.includes(query.issue)).sort((a,b)=>a.paper.localeCompare(b.paper,'zh-CN')||(a.number??0)-(b.number??0));
    const offset=(query.page-1)*25;
    return {totals:Object.fromEntries(qualityIssues.map(issue=>[issue,scoped.filter(item=>item.issues.includes(issue)).length])),
      items:matching.slice(offset,offset+25),total:matching.length};
  });
  app.get('/api/study/papers/:id/questions',async request=>{
    const me=await auth.user(request);
    const libraryId=id.parse((request.params as {id:string}).id);
    return (await paperQuestions(pool,me.id,libraryId)).map(withoutAnswer);
  });
  app.get('/api/study/topics/questions',async request=>{
    const me=await auth.user(request);
    const {topic,from}=z.object({topic:z.string().trim().min(1).max(100),from:id.optional()}).parse(request.query);
    const items=await loadCatalog(pool,me.id,true);
    const source=from?items.find(item=>item.question.id===from):undefined;
    if(from&&!source)throw new HttpError(404,'原题不存在');
    const matching=items.filter(item=>item.topics.includes(topic)&&(!source||item.question.libraryId!==source.question.libraryId));
    const unique=new Set<string>(source ? [duplicateKey(source.question)] : []);
    return matching.sort((a,b)=>Number(b.pending)-Number(a.pending) || Number(a.result!==null)-Number(b.result!==null) || b.metadata.year-a.metadata.year)
      .filter(item=>{
        const key=duplicateKey(item.question);
        if(unique.has(key))return false;
        unique.add(key);
        return true;
      }).slice(0,20).map(item=>withoutAnswer(item.question));
  });
}

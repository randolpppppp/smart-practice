import {useEffect,useRef,useState} from 'react';
import type {Library,Question,AttemptResult} from '@smart-practice/core';
import {api,send,ErrorMessage} from '../api';
import {ListPagination,type CursorPage} from '../ListPagination';
import {QuestionSearch} from '../QuestionSearch';
import {typeLabels} from './QuestionEditor';
type LearningQuestion=Question&{originalNumber?:number};
export interface ReviewResult {question:Question;result:AttemptResult;attemptId:number;answer?:string|string[];topics?:string[]}
export function AnswerInput({question:q,value,onChange,disabled=false}:{question:Question;value:string|string[];onChange:(v:string|string[])=>void;disabled?:boolean}){
  if(q.type==='single'||q.type==='multiple')return <fieldset className="answer-options" disabled={disabled}><legend>选择你的答案</legend>{q.options.map(o=><label key={o.key} className="answer-option"><input type={q.type==='multiple'?'checkbox':'radio'} name={`answer-${q.id}`} checked={Array.isArray(value)?value.includes(o.key):value===o.key} onChange={()=>onChange(q.type==='multiple'?(Array.isArray(value)&&value.includes(o.key)?value.filter(k=>k!==o.key):[...(Array.isArray(value)?value:[]),o.key]):o.key)}/><b>{o.key}</b><span>{o.text}</span></label>)}</fieldset>;
  if(q.type==='judgment')return <fieldset className="answer-options" disabled={disabled}><legend>判断对错</legend>{[['true','正确'],['false','错误']].map(([v,label])=><label className="answer-option" key={v}><input type="radio" name={`answer-${q.id}`} checked={value===v} onChange={()=>onChange(v!)}/>{label}</label>)}</fieldset>;
  return <label>{q.type==='blank'?'填写答案（每行对应一空）':'你的回答'}<textarea disabled={disabled} rows={q.type==='blank'?3:6} value={Array.isArray(value)?value.join('\n'):value} onChange={e=>onChange(q.type==='blank'?e.target.value.split('\n'):e.target.value)}/></label>;
}
export function Review({review,onChange}:{review:ReviewResult;onChange?:(result:AttemptResult)=>void}){
  const [error,setError]=useState(''),[result,setResult]=useState(review.result),[busy,setBusy]=useState(false);const q=review.question;
  async function evaluate(correct:boolean){setBusy(true);try{await send(`/api/attempts/${review.attemptId}/self-grade`,{correct});setResult(correct?'correct':'incorrect');onChange?.(correct?'correct':'incorrect');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <section className={`review-result ${result}`}><h3>{result==='correct'?'作答正确':result==='incorrect'?'已加入待巩固错题':'暂未判分'}</h3><p><strong>参考答案：</strong>{q.type==='blank'?q.acceptedAnswers.map(a=>a.join(' / ')).join('；'):q.type==='judgment'?(q.answer==='true'?'正确':q.answer==='false'?'错误':'待补充'):Array.isArray(q.answer)?q.answer.join('、'):q.answer||'待补充'}</p>{!q.answerConfirmed&&<p>此答案尚未确认，不作为客观自动判分依据。可在题库中补充并确认。</p>}{q.analysis&&<p><strong>解析：</strong>{q.analysis}</p>}{q.notes&&<p><strong>个人难点：</strong>{q.notes}</p>}<p className="footnote">本次使用 v{q.version}，后续修订不会覆盖这次作答快照。</p>{!!review.topics?.length&&<div className="button-row">{review.topics.map(topic=><a key={topic} className="text-button" href={`/practice?topic=${encodeURIComponent(topic)}&from=${q.id}`}>跨卷练习 · {topic}</a>)}</div>}{q.type==='essay'&&<div className="button-row"><span>对照参考内容进行自评：</span><button className="secondary" disabled={busy} onClick={()=>void evaluate(true)}>我答对了</button><button className="secondary" disabled={busy} onClick={()=>void evaluate(false)}>需要巩固</button></div>}<ErrorMessage error={error}/></section>;
}
export function Practice(){
  const [questions,setQuestions]=useState<LearningQuestion[]>([]),[index,setIndex]=useState(0),[answer,setAnswer]=useState<string|string[]>(''),[review,setReview]=useState<ReviewResult|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);const started=useRef(Date.now());
  const [cursor,setCursor]=useState<number|null>(null),[advancing,setAdvancing]=useState(false);
  const [libraries,setLibraries]=useState<Library[]>([]),[libraryError,setLibraryError]=useState('');
  const params=new URLSearchParams(window.location.search);
  const today=params.has('today');
  const paperId=params.get('paperId'),topic=params.get('topic'),from=params.get('from');
  const canChooseLibrary=!today&&!paperId&&!topic&&!params.has('mistakes')&&!params.has('ids');
  async function loadPage(before?:number){
    if(paperId){
      return {items:await api<LearningQuestion[]>(`/api/study/papers/${encodeURIComponent(paperId)}/questions`),next:null};
    }
    if(topic){
      const filter=new URLSearchParams({topic});
      if(from)filter.set('from',from);
      return {items:await api<LearningQuestion[]>(`/api/study/topics/questions?${filter}`),next:null};
    }
    const params=new URLSearchParams(window.location.search);
    params.set('paged','true');
    if(!params.get('libraryId'))params.delete('libraryId');
    if(before)params.set('before',String(before));
    return api<{items:LearningQuestion[];next:number|null}>(`/api/practice/questions?${params}`);
  }
  useEffect(()=>{
    void loadPage().then(page=>{setQuestions(page.items);setCursor(page.next);})
      .catch(e=>setError(e.message)).finally(()=>setLoading(false));
    if(canChooseLibrary)void api<Library[]>('/api/libraries').then(setLibraries).catch(e=>setLibraryError(e.message));
  },[]);
  const q=questions[index];
  async function submit(){if(!q)return;setBusy(true);setError('');try{setReview(await send<ReviewResult>('/api/practice/answer',{questionId:q.id,version:q.version,answer,duration:Math.min(3600,Math.floor((Date.now()-started.current)/1000))}));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function next(){
    if(index+1===questions.length&&cursor){
      setAdvancing(true);setError('');
      try{
        const page=await loadPage(cursor);
        setCursor(page.next);
        if(page.items.length){setQuestions(page.items);setIndex(0);}
        else setIndex(index+1);
      }catch(e){setError((e as Error).message);return;}
      finally{setAdvancing(false);}
    }else setIndex(index+1);
    setAnswer('');setReview(null);started.current=Date.now();
  }
  return <><header className="page-header"><div><span className="eyebrow">一题一答 · 即时反馈</span><h1>{today?'今日错题复习':topic?`考点专项 · ${topic}`:paperId?'真题原序练习':'专注练习'}</h1><p>客观题依据已确认的个人答案判分，简答题可对照参考答案自评。</p></div></header><ErrorMessage error={error}/><ErrorMessage error={libraryError}/>
    {canChooseLibrary&&libraries.length>0&&<form className="panel search-form practice-library-picker" action="/practice" method="get">
      <label>练习题库<select name="libraryId" defaultValue={params.get('libraryId')??''}>
        <option value="">全部题库</option>
        {libraries.map(library=><option key={library.id} value={library.id}>{library.name}</option>)}
      </select></label>
      <button className="secondary">切换题库</button>
    </form>}
    {loading?<p className="panel">正在加载题目…</p>:!q?<section className="panel centered-empty"><h2>{questions.length?'本轮练习已完成':today?'暂无到期错题':'暂无可练习题目'}</h2><p>{questions.length?'学习记录已保存，可前往概览查看进度。':today?'可返回错题集继续练习其他待巩固题。':'当前选题范围暂无题目。'}</p><a href={today?'/mistakes':'/'} className="primary">{today?'返回错题集':'学习概览'}</a></section>:<section className="panel practice-card"><div className="section-title"><span className="type-badge">{typeLabels[q.type]}</span><span>{q.originalNumber!=null&&`原卷第 ${q.originalNumber} 题 · `}{index+1} / {questions.length}</span></div><progress max={questions.length} value={index}/><h2 className="question-stem">{q.stem}</h2><AnswerInput question={q} value={answer} onChange={setAnswer} disabled={!!review}/>{review?<><Review key={review.attemptId} review={review}/><button className="primary" disabled={advancing} onClick={()=>void next()}>{advancing?'加载中…':index+1<questions.length?'下一题':cursor?'继续下一批':'完成本轮练习'}</button></>:<button className="primary" disabled={busy} onClick={()=>void submit()}>{busy?'提交中…':'提交答案'}</button>}<button className="text-button" onClick={()=>void send('/api/mistakes',{questionId:q.id}).then(()=>window.alert('已加入错题集')).catch(e=>setError(e.message))}>手动加入错题集</button></section>}</>;
}
export function Mistakes(){
  type Mistake=Question&{mastered:boolean};
  const [items,setItems]=useState<Mistake[]>([]),[error,setError]=useState(''),[filter,setFilter]=useState('pending');
  const [pages,setPages]=useState<(number|null)[]>([null]),[next,setNext]=useState<number|null>(null);
  const [busy,setBusy]=useState(true);
  const [keyword,setKeyword]=useState('');
  async function load(trail:(number|null)[],signal?:AbortSignal){
    const params=new URLSearchParams({paged:'true'});
    if(filter!=='all')params.set('status',filter);
    if(keyword)params.set('keyword',keyword);
    const before=trail.at(-1);
    if(before)params.set('before',String(before));
    const result=await api<CursorPage<Mistake>>(`/api/mistakes?${params}`,{signal});
    if(signal?.aborted)return;
    setItems(result.items);setNext(result.next);setPages(trail);
    return result;
  }
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);setError('');setItems([]);setPages([null]);setNext(null);
    void load([null],controller.signal)
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[filter,keyword]);
  async function goToPage(trail:(number|null)[]){
    setBusy(true);setError('');
    try{await load(trail);}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function toggle(q:Mistake){
    setBusy(true);setError('');
    try{
      const result=await send<{ok:boolean}>(`/api/mistakes/${q.id}`,{mastered:!q.mastered},'PATCH');
      if(result.ok){
        const current=await load(pages);
        if(!current?.items.length&&pages.length>1)await load(pages.slice(0,-1));
      }
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <><header className="page-header"><div><span className="eyebrow">从错误中找到方向</span><h1>错题集</h1><p>答对一次不会自动移除；由你确认掌握。再次答错会重新进入待巩固。</p></div><div className="button-row"><a href="/ai" className="secondary">AI错题分析</a><a href="/practice?mistakes=true" className="secondary">复习待巩固错题</a></div></header><ErrorMessage error={error}/><section className="panel section-title space-bottom"><div><h2>今日待复习</h2><p>每轮最多 20 道，优先复习最近反复答错和长时间未复习的题。</p></div><a href="/practice?today=true" className="primary">开始今日复习</a></section><section className="panel"><div className="section-title"><h2>错题列表</h2><select aria-label="掌握状态" value={filter} disabled={busy} onChange={e=>setFilter(e.target.value)}><option value="pending">待巩固</option><option value="mastered">已掌握</option><option value="all">全部</option></select></div><QuestionSearch keyword={keyword} busy={busy} onSearch={setKeyword}/>{busy&&<p role="status">正在加载错题…</p>}{!busy&&items.map(q=><article className="question-row" key={q.id}><span className="type-badge">{typeLabels[q.type]}</span><div><h3>{q.stem}</h3><p>{q.notes||'暂无难点笔记'}</p></div><button className="secondary" disabled={busy} onClick={()=>void toggle(q)}>{q.mastered?'重新巩固':'标记已掌握'}</button><a href={`/manage?libraryId=${q.libraryId}&questionId=${q.id}`} className="text-button">题库修订</a></article>)}{!busy&&!error&&!items.length&&<p className="empty-copy">{keyword?'没有匹配的错题。':filter==='pending'?'暂无待巩固错题。':filter==='mastered'?'暂无已掌握错题。':'暂无错题。'}</p>}<ListPagination label="错题分页" page={pages.length} busy={busy} previous={pages.length>1?()=>void goToPage(pages.slice(0,-1)):undefined} next={next?()=>void goToPage([...pages,next]):undefined}/></section></>;
}
type ExamAnswers=Record<number,string|string[]>;
type Exam={id:number;questions:LearningQuestion[];deadline:string|null;serverNow:number};
type ExamDraft=Exam&{answers:{questionId:number;answer:string|string[]}[];duration:number;revision:number;results?:ReviewResult[]|null;autoSubmitted?:boolean};
const answerList=(answers:ExamAnswers)=>Object.entries(answers).map(([id,answer])=>({questionId:Number(id),answer}));

export function Exams(){
  const [libraries,setLibraries]=useState<{id:number;name:string}[]>([]);
  const [exam,setExam]=useState<Exam|null>(null),[latest,setLatest]=useState<ExamDraft|null>(null);
  const [answers,setAnswers]=useState<ExamAnswers>({}),[savedAnswers,setSavedAnswers]=useState<ExamAnswers>({});
  const [paperId]=useState(()=>new URLSearchParams(window.location.search).get('paperId'));
  const [results,setResults]=useState<ReviewResult[]|null>(null);
  const [error,setError]=useState(''),[saveError,setSaveError]=useState('');
  const [busy,setBusy]=useState(true),[saving,setSaving]=useState(false);
  const [revision,setRevision]=useState(0);
  const [remaining,setRemaining]=useState<number|null>(null);
  const [autoSubmitted,setAutoSubmitted]=useState(false),[expiryError,setExpiryError]=useState(false);
  const deadlineClock=useRef<number|null>(null);
  const expired=remaining===0;
  const initialized=useRef(false),started=useRef(Date.now()),previousDuration=useRef(0);
  const dirty=!!exam&&!results&&answers!==savedAnswers;
  const duration=()=>Math.min(36000,previousDuration.current+Math.floor((Date.now()-started.current)/1000));

  function openExam(draft:ExamDraft){
    const restored=Object.fromEntries(draft.answers.map(({questionId,answer})=>[questionId,answer]));
    setExam(draft);setAnswers(restored);setSavedAnswers(restored);setRevision(draft.revision);
    setResults(draft.results??null);setAutoSubmitted(!!draft.autoSubmitted);setExpiryError(false);
    const milliseconds=draft.deadline?Date.parse(draft.deadline)-draft.serverNow:null;
    deadlineClock.current=milliseconds===null?null:performance.now()+milliseconds;
    setRemaining(milliseconds===null?null:Math.max(0,Math.ceil(milliseconds/1000)));
    previousDuration.current=draft.duration;started.current=Date.now();
    window.history.replaceState(null,'',`/exams?examId=${draft.id}`);
  }
  async function createExam(body:unknown){
    const created=await send<Exam>('/api/exams',body);
    openExam({...created,answers:[],duration:0,revision:0});
  }
  useEffect(()=>{
    if(initialized.current)return;
    initialized.current=true;
    const params=new URLSearchParams(window.location.search);
    const ids=params.get('ids'),examId=params.get('examId');
    void api<typeof libraries>('/api/libraries').then(setLibraries).catch(e=>setError(e.message));
    async function load(){
      if(ids){
        const questions=await api<Question[]>(`/api/practice/questions?ids=${encodeURIComponent(ids)}`);
        if(!questions.length)throw new Error('指定训练题不可用');
        await createExam({questionIds:questions.map(q=>q.id)});
        return;
      }
      const draft=await api<ExamDraft|null>(`/api/exams/open${examId?`?id=${encodeURIComponent(examId)}`:''}`);
      if(draft&&examId)openExam(draft);
      else if(draft)setLatest(draft);
      else if(examId)window.history.replaceState(null,'','/exams');
    }
    void load().catch(e=>setError(e.message)).finally(()=>setBusy(false));
  },[]);
  useEffect(()=>{
    if(!exam||!dirty||busy||saving||saveError||expired)return;
    const timer=window.setTimeout(()=>{
      setSaving(true);
      void send<{revision:number}>(`/api/exams/${exam.id}/draft`,{answers:answerList(answers),duration:duration(),revision},'PUT')
        .then(result=>{setRevision(result.revision);setSavedAnswers(answers);})
        .catch(e=>setSaveError(e.message)).finally(()=>setSaving(false));
    },400);
    return ()=>window.clearTimeout(timer);
  },[exam,dirty,answers,busy,saving,saveError,revision,expired]);
  useEffect(()=>{
    if(!dirty||expired)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty,expired]);
  useEffect(()=>{
    if(!exam?.deadline||results)return;
    function update(){
      if(deadlineClock.current!==null)setRemaining(Math.max(0,Math.ceil((deadlineClock.current-performance.now())/1000)));
    }
    const interval=window.setInterval(update,250);
    return ()=>window.clearInterval(interval);
  },[exam,results]);
  useEffect(()=>{
    if(expired&&!results&&!busy&&!saving&&!expiryError)void submit(true);
  },[expired,results,busy,saving,expiryError]);

  async function resume(draft:ExamDraft){
    setBusy(true);setError('');
    try{
      const current=await api<ExamDraft|null>(`/api/exams/open?id=${draft.id}`);
      if(current)openExam(current);
      else setLatest(null);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function start(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setBusy(true);setError('');
    const minutes=Number(form.get('minutes'));
    const timeLimit=minutes||undefined;
    try{
      if(paperId)await createExam({paperId:Number(paperId),timeLimit});
      else await createExam({libraryId:Number(form.get('library')),count:Number(form.get('count')),order:form.get('order'),timeLimit});
    }
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function submit(atDeadline=false){
    if(!exam||(!atDeadline&&!window.confirm('确定交卷？未作答的题目也会统一处理。')))return;
    setBusy(true);setError('');
    try{
      const submitted=await send<ReviewResult[]>(`/api/exams/${exam.id}/submit`,atDeadline?
        {answers:[],atDeadline:true}:{answers:answerList(answers),duration:duration(),revision});
      const recorded=Object.fromEntries(submitted.map(item=>[item.question.id,item.answer??'']));
      setResults(submitted);setAnswers(recorded);setSavedAnswers(recorded);setAutoSubmitted(atDeadline);
      setSaveError('');if(!exam.deadline)window.history.replaceState(null,'','/exams');
    }catch(e){
      setError((e as Error).message);
      if(atDeadline)setExpiryError(true);
    }finally{setBusy(false);}
  }
  return <><header className="page-header"><div><span className="eyebrow">整套作答 · 交卷后反馈</span><h1>{paperId?'真题整卷考试':'模拟考试'}</h1><p>开始时锁定题目版本，交卷后统一查看结果与解析。</p></div></header><ErrorMessage error={error||saveError}/>{!exam?<>{latest&&<div className="notice"><button className="secondary" disabled={busy} onClick={()=>void resume(latest)}>继续上次考试</button></div>}<form className="panel create-form" onSubmit={start}>{paperId?<p>{libraries.find(library=>library.id===Number(paperId))?.name??'所选真题卷'} · 按原卷题号作答</p>:<><label>选择题库<select name="library" required>{libraries.map(l=><option value={l.id} key={l.id}>{l.name}</option>)}</select></label><div className="form-row"><label>题目数量（不足时使用全部题目）<input name="count" type="number" min={1} max={100} defaultValue={10}/></label><label>组题顺序<select name="order"><option value="sequential">顺序</option><option value="random">随机</option></select></label></div></>}<label>考试限时<select name="minutes"><option value="0">不限时</option><option value="15">15 分钟</option><option value="30">30 分钟</option><option value="60">60 分钟</option><option value="90">90 分钟</option><option value="120">120 分钟</option><option value="180">180 分钟</option></select></label><button className="primary" disabled={busy||!libraries.length}>{busy?'准备中…':'开始考试'}</button></form></>:<>{remaining!==null&&!results&&<div className="notice"><span role="timer" aria-label="考试剩余时间">{expired?'时间已到，按已保存答案交卷':`剩余 ${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`}</span></div>}{results&&<div className="notice">{autoSubmitted?'时间已到，已自动交卷':'已交卷'}：正确 {results.filter(r=>r.result==='correct').length} / 错误 {results.filter(r=>r.result==='incorrect').length} / 待自评或未判分 {results.filter(r=>r.result==='ungraded').length}。历史记录已保存。</div>}{exam.questions.map((q,index)=><section className="panel exam-question" key={q.id}><span className="type-badge">第 {q.originalNumber??index+1} 题 · {typeLabels[q.type]}</span><h2 className="question-stem">{q.stem}</h2><AnswerInput question={q} value={answers[q.id]??''} onChange={value=>setAnswers(current=>({...current,[q.id]:value}))} disabled={!!results||busy||expired}/>{results?.[index]&&<Review review={results[index]!} onChange={result=>setResults(results.map((r,i)=>i===index?{...r,result}:r))}/>}</section>)}{results?<a className="primary" href="/exams">再组一套</a>:<div className="button-row"><button className="primary" disabled={busy||saving||expired} onClick={()=>void submit()}>{busy?'交卷中…':'交卷并评分'}</button><span role="status">{saveError?'草稿保存失败':dirty?'正在保存草稿…':'草稿已保存'}</span>{saveError&&!expired&&<button className="secondary" onClick={()=>setSaveError('')}>重试保存</button>}{expiryError&&<button className="secondary" disabled={busy} onClick={()=>setExpiryError(false)}>重试自动交卷</button>}</div>}</>}</>;
}
// FormEvent is type-only to preserve strict module checking.
import type {FormEvent} from 'react';

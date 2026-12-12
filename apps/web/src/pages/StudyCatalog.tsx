import {useEffect,useState} from 'react';
import type {QualityIssue,QualityItem,StudyCatalog,StudyProgress,TopicSummary} from '@smart-practice/core';
import {api,ErrorMessage} from '../api';

function useCatalog(){
  const [data,setData]=useState<StudyCatalog|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void api<StudyCatalog>('/api/study/catalog',{signal:controller.signal})
      .then(setData).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[]);
  return {data,error};
}
function percent(value: number,total: number){
  return total ? `${Math.round(value/total*100)}%` : '—';
}
function topicUrl(name: string){
  return `/practice?topic=${encodeURIComponent(name)}`;
}
function Completion({progress}:{progress:StudyProgress}){
  return <div className="catalog-completion"><progress max={Math.max(1,progress.total)} value={progress.answered} aria-label="作答覆盖率"/><span>{progress.answered} / {progress.total}</span></div>;
}
function TopicTable({topics}:{topics:TopicSummary[]}){
  return <div className="catalog-table"><table>
    <thead><tr><th>知识点</th><th>已答 / 题量</th><th>正确率</th><th>已判分</th><th>待巩固</th><th>练习</th></tr></thead>
    <tbody>{topics.map(topic=><tr key={topic.name}>
      <th scope="row">{topic.name}</th><td><Completion progress={topic}/></td>
      <td>{percent(topic.correct,topic.graded)}</td><td>{topic.graded}</td><td>{topic.mistakes}</td>
      <td><a href={topicUrl(topic.name)} className="text-button">开始专项</a></td>
    </tr>)}</tbody>
  </table></div>;
}

export function PaperCenter(){
  const {data,error}=useCatalog();
  const [year,setYear]=useState(''),[half,setHalf]=useState(''),[batch,setBatch]=useState('');
  const papers=data?.papers.filter(paper=>(!year||String(paper.year)===year)&&(!half||paper.half===half)&&(!batch||String(paper.batch??0)===batch))??[];
  return <>
    <header className="page-header"><div><h1>历年真题</h1><p>高项 · 综合知识</p></div><a href="/topics" className="secondary">按知识点练习</a></header>
    <ErrorMessage error={error}/>
    <section className="panel catalog-panel">
      <div className="catalog-filters">
        <label>年份<select value={year} onChange={e=>setYear(e.target.value)}><option value="">全部</option>{[...new Set(data?.papers.map(paper=>paper.year))].map(value=><option key={value}>{value}</option>)}</select></label>
        <label>考期<select value={half} onChange={e=>setHalf(e.target.value)}><option value="">全部</option><option>上半年</option><option>下半年</option></select></label>
        <label>批次<select value={batch} onChange={e=>setBatch(e.target.value)}><option value="">全部</option><option value="0">未分批</option>{[...new Set(data?.papers.flatMap(paper=>paper.batch===null?[]:[paper.batch]))].sort((a,b)=>a-b).map(value=><option value={value} key={value}>第 {value} 批</option>)}</select></label>
      </div>
      {!data&&!error&&<p role="status">正在加载试卷…</p>}
      {data&&!papers.length&&<p className="empty-copy">当前筛选下没有真题。</p>}
      {!!papers.length&&<div className="catalog-table"><table>
        <thead><tr><th>试卷</th><th>已答 / 题量</th><th>最近作答正确率</th><th>待确认答案</th><th>开始作答</th></tr></thead>
        <tbody>{papers.map(paper=><tr key={paper.id}>
          <th scope="row">{paper.year} {paper.half}{paper.batch!==null&&` · 第 ${paper.batch} 批`}</th>
          <td><Completion progress={paper}/></td><td>{percent(paper.correct,paper.graded)}</td><td>{paper.total-paper.ready}</td>
          <td>{paper.ordered?<div className="button-row"><a href={`/practice?paperId=${paper.id}`} className="text-button">原序练习</a><a href={`/exams?paperId=${paper.id}`} className="text-button">整卷考试</a></div>:<a href={`/manage?libraryId=${paper.id}`} className="text-button">核对题号</a>}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </>;
}

export function TopicCenter(){
  const {data,error}=useCatalog();
  const [keyword,setKeyword]=useState('');
  const topics=data?.topics.filter(topic=>topic.name.toLowerCase().includes(keyword.trim().toLowerCase()))??[];
  return <>
    <header className="page-header"><div><h1>考点专项</h1><p>按教材章节和题面关键词选题，每轮最多 20 道，优先安排待巩固和未作答题。</p></div></header>
    <ErrorMessage error={error}/>
    <section className="panel catalog-panel">
      <label>查找知识点<input type="search" value={keyword} placeholder="例如关键路径" onChange={e=>setKeyword(e.target.value)}/></label>
      {!data&&!error&&<p role="status">正在加载知识点…</p>}
      {data&&(topics.length?<TopicTable topics={topics}/>:<p className="empty-copy">暂无匹配的知识点。</p>)}
    </section>
  </>;
}

const qualityLabels:Record<QualityIssue,string>={
  conflict:'答案或选项冲突',figure:'图表待核',analysis:'解析缺失',answer:'答案待确认',duplicate:'跨卷重复',
};
type QualityPage = {totals:Record<QualityIssue,number>;items:QualityItem[];total:number};
export function QualityQueue(){
  const {data:catalog,error:catalogError}=useCatalog();
  const [issue,setIssue]=useState<QualityIssue>('conflict'),[libraryId,setLibraryId]=useState(''),[page,setPage]=useState(1);
  const [data,setData]=useState<QualityPage|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({issue,page:String(page)});
    if(libraryId)params.set('libraryId',libraryId);
    void api<QualityPage>(`/api/study/quality?${params}`,{signal:controller.signal})
      .then(setData).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[issue,libraryId,page]);
  function changePage(next:number){
    setData(null);setError('');setPage(next);
  }
  return <>
    <header className="page-header"><div><h1>教研待办</h1><p>查看原卷题号和 PDF 页码，进入题库修订。</p></div></header>
    <ErrorMessage error={error||catalogError}/>
    <section className="panel catalog-panel">
      <div className="catalog-filters">
        <label>试卷<select value={libraryId} onChange={e=>{setLibraryId(e.target.value);changePage(1);}}><option value="">全部试卷</option>{catalog?.papers.map(paper=><option key={paper.id} value={paper.id}>{paper.name}</option>)}</select></label>
        <label>待核类型<select value={issue} onChange={e=>{setIssue(e.target.value as QualityIssue);changePage(1);}}>{Object.entries(qualityLabels).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
      </div>
      <p className="footnote">图表由题面关键词初筛。核对后可在题目标签中加入「图表已核」或「冲突已核」。</p>
      {!data&&!error&&<p role="status">正在加载待办…</p>}
      {data&&<><div className="button-row catalog-counts">{Object.entries(qualityLabels).map(([key,label])=><span key={key}>{label} <b>{data.totals[key as QualityIssue]}</b></span>)}</div>
        {data.items.map(item=><article className="question-row" key={item.id}>
          <div><h3>{item.paper}{item.number!==null&&` · 第 ${item.number} 题`}</h3>{item.page!==null&&<small>PDF 第 {item.page} 页</small>}
            <p>{item.stem.length>170?`${item.stem.slice(0,170)}…`:item.stem}</p>
            {!!item.related.length&&<div className="button-row">{item.related.map(other=><a key={other.id} href={`/manage?libraryId=${other.libraryId}&questionId=${other.id}`} className="text-button">{other.paper} {other.number!==null&&`第 ${other.number} 题`}</a>)}</div>}
          </div><a href={`/manage?libraryId=${item.libraryId}&questionId=${item.id}`} className="secondary">查看与修订</a>
        </article>)}
        {!data.total&&<p className="empty-copy">没有匹配的待办。</p>}
        {data.total>25&&<div className="button-row"><button className="secondary" disabled={page===1} onClick={()=>changePage(page-1)}>上一页</button><span>第 {page} / {Math.ceil(data.total/25)} 页</span><button className="secondary" disabled={page*25>=data.total} onClick={()=>changePage(page+1)}>下一页</button></div>}
      </>}
    </section>
  </>;
}

export function CatalogOverview(){
  const {data,error}=useCatalog();
  return <section className="panel catalog-panel">
    <div className="section-title"><h2>历年真题与考点表现</h2><a href="/papers" className="text-button">查看逐卷进度</a></div>
    <ErrorMessage error={error}/>
    {!data&&!error&&<p role="status">正在加载真题统计…</p>}
    {data&&(data.papers.length===0?<p className="empty-copy">导入高项真题后可查看分卷和考点数据。</p>:<>
      <dl className="catalog-metrics">
        <div><dt>真题覆盖</dt><dd>{data.progress.answered} / {data.progress.total} 道</dd></div>
        <div><dt>可用答案</dt><dd>{data.progress.ready} / {data.progress.total} 道</dd></div>
        <div><dt>已答待判分</dt><dd>{data.progress.answered-data.progress.graded} 道</dd></div>
        <div><dt>已标知识点</dt><dd>{data.topicCoverage} 道</dd></div>
      </dl>
      <p className="footnote">每道题取最近一次有内容的作答。正确率以已判分题目为分母，同一道题可归入多个知识点。</p>
      {!!data.topics.length&&<><div className="section-title"><h3>重点考点</h3><a href="/topics" className="text-button">全部知识点</a></div><TopicTable topics={data.topics.slice(0,6)}/></>}
    </>)}
  </section>;
}

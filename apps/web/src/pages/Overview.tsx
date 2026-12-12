import {useEffect,useState} from 'react';
import {BookOpen,Clock3,FileText,Target,ListChecks,Sparkles} from 'lucide-react';
import {CatalogOverview} from './StudyCatalog';
import {api,ErrorMessage} from '../api';
interface Stats{totals:{total:number;correct:number;graded:number;seconds:number};mistakes:{total:number;mastered:number};trend:{day:string;total:number;correct:number}[]}
export function Overview(){
  const [data,setData]=useState<Stats|null>(null),[error,setError]=useState('');
  const [range,setRange]=useState(7);
  useEffect(()=>{
    const controller=new AbortController();
    void api<Stats>(`/api/dashboard?days=${range}`,{signal:controller.signal}).then(setData)
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[range]);
  const total=Number(data?.totals.total??0),graded=Number(data?.totals.graded??0),correct=Number(data?.totals.correct??0),mistakes=Number(data?.mistakes.total??0),mastered=Number(data?.mistakes.mastered??0);
  const days=Array.from({length:range},(_,index)=>{const date=new Date();date.setUTCDate(date.getUTCDate()-range+1+index);const key=date.toISOString().slice(0,10);const item=data?.trend.find(d=>d.day===key);return {key,total:Number(item?.total??0),correct:Number(item?.correct??0)};});
  const max=Math.max(1,...days.map(d=>d.total));
  return <><header className="page-header workspace-intro"><div><h1>学习概览</h1><p>继续逐题练习，或先完成今天的错题复习。</p></div><div className="button-row"><a className="secondary" href="/practice?today=true">今日错题复习</a><a className="primary" href="/practice">开始练习</a></div></header><ErrorMessage error={error}/><section className="stats" aria-label="真实学习统计">{[
    {label:'累计练习',value:data?total:'—',unit:'道次',icon:FileText,color:'blue',note:'包含练习与考试的已提交作答'},
    {label:'作答正确率',value:data&&graded?Math.round(correct/graded*100):'—',unit:'%',icon:Target,color:'green',note:'不计未判分题目，包含简答自评'},
    {label:'待巩固错题',value:data?mistakes-mastered:'—',unit:'道',icon:BookOpen,color:'orange',note:'由你确认掌握，不因答对自动移除'},
    {label:'累计学习',value:data?(Number(data.totals.seconds)/3600).toFixed(1):'—',unit:'小时',icon:Clock3,color:'purple',note:'已提交作答的估算用时'},
  ].map(({label,value,unit,icon:Icon,color,note})=><article className="panel stat" key={label}><div className="stat-title">{label}<span className={`icon-box ${color}`}><Icon size={19}/></span></div><div className="stat-value"><strong>{value}</strong><span>{unit}</span></div><p>{note}</p></article>)}</section><div className="analytics-grid"><section className="panel"><div className="panel-heading"><div><h2>练习趋势</h2><p>按 UTC 日期统计，绿色表示正确作答</p></div><label>时间范围<select value={range} onChange={e=>{setData(null);setError('');setRange(Number(e.target.value));}}><option value={7}>最近 7 天</option><option value={30}>最近 30 天</option></select></label></div>{data&&<div className={`bar-chart ${range===30?'bar-chart-month':''}`} role="img" aria-label={days.map(d=>`${d.key}作答${d.total}次，正确${d.correct}次`).join('；')}>{days.map((d,index)=><div className="bar-column" key={d.key} title={`${d.key} · 作答 ${d.total} 次 · 正确 ${d.correct} 次`}><span>{range===7?d.total:' '}</span><div className="bar-track"><div className="bar-total" style={{height:`${d.total/max*100}%`}}><div className="bar-correct" style={{height:`${d.total?d.correct/d.total*100:0}%`}}/></div></div><small>{range===7||index%7===0||index===range-1?d.key.slice(5):' '}</small></div>)}</div>}{!data&&!error&&<p role="status">正在加载练习趋势…</p>}{data&&!total&&<p className="footnote">暂无作答记录。完成第一道题后，学习曲线会从这里开始。</p>}</section><section className="panel"><h2>错题掌握情况</h2><p className="footnote">关注巩固，而不只记录错误</p><div className="mastery-ring" style={{background:`conic-gradient(#499e8b ${mistakes?mastered/mistakes*100:0}%,#edf1f5 0)`,border:0}}><div className="ring-inner"><strong>{mistakes?`${Math.round(mastered/mistakes*100)}%`:'—'}</strong><span>错题掌握率</span></div></div><div className="legend"><span>已掌握 <b>{mastered}</b></span><span>待巩固 <b>{mistakes-mastered}</b></span></div><a href="/mistakes" className="text-button block-link">查看错题与掌握情况</a></section></div><CatalogOverview/><div className="bottom-grid"><section className="panel"><h2>练习入口</h2><div className="quick-actions"><a href="/practice"><ListChecks/><div><h3>按题库练习</h3><p>选择题库，逐题作答并查看解析</p></div></a><a href="/exams"><FileText/><div><h3>完成一套模拟考试</h3><p>整套作答，交卷后统一查看解析</p></div></a><a href="/history"><Clock3/><div><h3>回看作答历史</h3><p>保留当时题目与答案版本</p></div></a></div></section><section className="panel focus-panel"><span className="small-label"><Sparkles size={16}/>智能训练</span><h2>从真实错题出发，<br/>生成针对你的训练</h2><p>选择个人或已授权的平台 AI，分析错题并生成可自选题型的练习；参考答案需你核对。</p><a className="secondary" href="/ai">进入智能训练</a></section></div></>;
}

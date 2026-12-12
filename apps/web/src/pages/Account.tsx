import {useEffect,useState,type FormEvent} from 'react';
import type {AttemptResult,Question} from '@smart-practice/core';
import {api,send,ErrorMessage} from '../api';
import {ListPagination,type CursorPage} from '../ListPagination';
import {QuestionSearch} from '../QuestionSearch';
import {AiConfigPanel,AiPermissions} from './AiSettings';
export function Admin(){
  const [users,setUsers]=useState<{id:number;username:string;isAdmin:boolean}[]>([]),[code,setCode]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const load=()=>api<typeof users>('/api/admin/users').then(setUsers);useEffect(()=>{void load().catch(e=>setError(e.message));},[]);
  async function create(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=event.currentTarget;const f=new FormData(form);setBusy(true);setError('');try{await send('/api/admin/users',{username:f.get('username'),password:f.get('password')});form.reset();await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <><header className="page-header"><div><span className="eyebrow">管理空间</span><h1>账号管理</h1><p>管理员创建账号或发放一次性邀请码。私人题库不在这里展示。</p></div></header><ErrorMessage error={error}/><div className="bottom-grid"><section className="panel"><h2>创建用户</h2><form onSubmit={create}><label>用户名<input name="username" required pattern="[a-zA-Z0-9_\-]{3,40}"/></label><label>初始密码<input name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password"/></label><button className="primary" disabled={busy}>创建账号</button></form></section><section className="panel"><h2>邀请注册</h2><p>每个邀请码只能使用一次，7天有效。仅在生成后显示明文，请及时交给受邀人。</p><button className="secondary" disabled={busy} onClick={()=>{setBusy(true);void send<{code:string}>('/api/admin/invites',{}).then(result=>setCode(result.code)).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>生成邀请码</button>{code&&<div className="invite-code"><code>{code}</code><button className="text-button" onClick={()=>void navigator.clipboard.writeText(code).catch(()=>setError('复制失败，请手动复制邀请码'))}>复制</button></div>}</section></div><section className="panel space-top"><h2>用户列表</h2><table><thead><tr><th>用户名</th><th>角色</th></tr></thead><tbody>{users.map(user=><tr key={user.id}><td>{user.username}</td><td>{user.isAdmin?'管理员':'普通用户'}</td></tr>)}</tbody></table></section><AiConfigPanel platform/><AiPermissions/></>;
}
export function Settings({onLogout}:{onLogout:()=>void}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function change(event:FormEvent<HTMLFormElement>){event.preventDefault();const f=new FormData(event.currentTarget);setBusy(true);try{await send('/api/auth/password',{current:f.get('current'),password:f.get('password')});onLogout();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <><header className="page-header"><div><h1>个人设置</h1><p>密码修改后，所有已登录会话都会失效。</p></div></header><section className="panel create-form"><h2>修改密码</h2><form onSubmit={change}><label>当前密码<input type="password" name="current" required autoComplete="current-password"/></label><label>新密码<input type="password" name="password" required minLength={10} maxLength={128} autoComplete="new-password"/></label><ErrorMessage error={error}/><button className="primary" disabled={busy}>修改并重新登录</button></form></section><AiConfigPanel/></>;
}
const resultLabels={correct:'正确',incorrect:'错误',ungraded:'未判分'};
type HistoryItem={
  id:number;questionId:number;version:number;snapshot:Question;answer:string|string[];
  result:AttemptResult;mode:'practice'|'exam';createdAt:string;
};

export function History(){
  const [items,setItems]=useState<HistoryItem[]>([]),[error,setError]=useState('');
  const [pages,setPages]=useState<(number|null)[]>([null]),[next,setNext]=useState<number|null>(null);
  const [busy,setBusy]=useState(true);
  const [mode,setMode]=useState(''),[result,setResult]=useState(''),[keyword,setKeyword]=useState('');
  const before=pages.at(-1);
  useEffect(()=>{
    const controller=new AbortController();
    const params=new URLSearchParams({paged:'true'});
    if(before)params.set('before',String(before));
    if(mode)params.set('mode',mode);
    if(result)params.set('result',result);
    if(keyword)params.set('keyword',keyword);
    setBusy(true);setError('');
    void api<CursorPage<HistoryItem>>(`/api/history?${params}`,{signal:controller.signal})
      .then(page=>{if(!controller.signal.aborted){setItems(page.items);setNext(page.next);}})
      .catch(e=>{if(!controller.signal.aborted){setItems([]);setNext(null);setError(e.message);}})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[before,mode,result,keyword]);

  return <>
    <header className="page-header"><div><h1>作答历史</h1><p>保留提交时的题目快照与判分结果。</p></div></header>
    <ErrorMessage error={error}/>
    <section className="panel">
      <QuestionSearch keyword={keyword} busy={busy} onSearch={value=>{setKeyword(value);setPages([null]);}}/>
      <div className="form-row">
        <label>作答模式<select value={mode} onChange={event=>{setMode(event.target.value);setPages([null]);}}>
          <option value="">全部模式</option><option value="practice">练习</option><option value="exam">考试</option>
        </select></label>
        <label>作答结果<select value={result} onChange={event=>{setResult(event.target.value);setPages([null]);}}>
          <option value="">全部结果</option>
          {Object.entries(resultLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
      </div>
      {busy?<p role="status">正在加载作答记录…</p>:!error&&!items.length&&
        <p className="empty-copy">{mode||result||keyword?'没有匹配的作答记录。':'还没有作答记录。'}</p>}
      {!busy&&items.map(item=><details className="history-item" key={item.id}>
        <summary><span>{item.snapshot.stem.slice(0,90)}</span><b>{resultLabels[item.result]}</b></summary>
        <p>{new Date(item.createdAt).toLocaleString()} · {item.mode==='exam'?'考试':'练习'} · v{item.version}</p>
        <p>我的作答：{(Array.isArray(item.answer)?item.answer.join('；'):item.answer)||'未作答'}</p>
        <p>当时参考答案：{Array.isArray(item.snapshot.answer)?item.snapshot.answer.join('；'):item.snapshot.answer??'待补充'}</p>
        <p>当时解析：{item.snapshot.analysis||'暂无'}</p>
        <p>当时笔记：{item.snapshot.notes||'暂无'}</p>
        <a className="text-button" href={`/practice?ids=${item.questionId}`}>按当前版本重练</a>
      </details>)}
      <ListPagination label="作答历史分页" page={pages.length} busy={busy}
        previous={pages.length>1?()=>setPages(pages.slice(0,-1)):undefined} next={next?()=>setPages([...pages,next]):undefined}/>
    </section>
  </>;
}

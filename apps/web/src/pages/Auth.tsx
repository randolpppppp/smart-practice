import {useState,type FormEvent} from 'react';
import {GraduationCap,ShieldCheck,ChartNoAxesCombined,BookOpen} from 'lucide-react';
import {send,ErrorMessage} from '../api';
export function AuthPage({managing,onLogin}:{managing:boolean;onLogin:()=>void}){
  const [register,setRegister]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=new FormData(event.currentTarget);setBusy(true);setError('');try{
    const body={username:form.get('username'),password:form.get('password'),invite:form.get('invite')};
    if(register)await send('/api/auth/register',body);await send('/api/auth/login',body);onLogin();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <div className="auth-shell"><section className="auth-story"><span className="auth-logo"><GraduationCap size={30}/>知序</span><h1>{managing?'题库工作台':'刷题工作台'}</h1><p>{managing?'导入、核对和整理自己的题库。':'逐题练习、模拟考试，集中复习错题。'}</p><div className="auth-benefits"><span><BookOpen/>私人题库 · 自主修订</span><span><ChartNoAxesCombined/>真实记录 · 掌握进度</span><span><ShieldCheck/>个人空间 · 数据隔离</span></div></section><section className="auth-card panel"><h2>{register?'通过邀请加入':'欢迎回到学习空间'}</h2><p>{register?'输入管理员提供的一次性邀请码。':'使用用户名和密码登录。'}</p><form onSubmit={submit}><label>用户名<input name="username" required autoComplete="username" pattern="[a-zA-Z0-9_\-]{3,40}" placeholder="3–40位字母、数字或下划线"/></label><label>密码<input name="password" type="password" required minLength={register?10:undefined} maxLength={128} autoComplete={register?'new-password':'current-password'} placeholder={register?'至少10位':undefined}/></label>{register&&<label>邀请码<input name="invite" required autoComplete="off"/></label>}<ErrorMessage error={error}/><button className="primary full" disabled={busy}>{busy?'处理中…':register?'注册并登录':'登录'}</button></form><button className="text-button" onClick={()=>{setRegister(!register);setError('');}}>{register?'已有账号，返回登录':'有邀请码？创建账号'}</button><p className="footnote">初始管理员凭据见本地使用指南，不提供公开默认密码。</p></section></div>;
}

import {useEffect,useState} from 'react';
import {BookOpen,Clock3,Flag,FolderOpen,GraduationCap,LayoutDashboard,ListChecks,LogOut,Settings2,ShieldCheck,Sparkles,Target} from 'lucide-react';
import type {User,PublicUpdate} from '@smart-practice/core';
import {api,send,ErrorMessage} from './api';
import {AuthPage} from './pages/Auth';
import {AiTraining} from './pages/AiTraining';
import {PublicLibrary} from './pages/PublicLibrary';
import {Contributions} from './pages/Contributions';
import {PublicReview} from './pages/PublicReview';
import {PaperCenter,TopicCenter,QualityQueue} from './pages/StudyCatalog';
import {Overview} from './pages/Overview';
import {Libraries} from './pages/Libraries';
import {Practice,Mistakes,Exams} from './pages/Learning';
import {Admin,Settings,History} from './pages/Account';

const studyLinks=[
  {path:'/',label:'学习概览',icon:LayoutDashboard},
  {path:'/papers',label:'历年真题',icon:Flag},
  {path:'/topics',label:'考点专项',icon:Target},
  {path:'/practice',label:'专注练习',icon:ListChecks},
  {path:'/exams',label:'模拟考试',icon:Flag},
  {path:'/mistakes',label:'错题集',icon:BookOpen},
  {path:'/history',label:'作答历史',icon:Clock3},
  {path:'/ai',label:'智能训练',icon:Sparkles},
  {path:'/public',label:'浏览公共题库',icon:FolderOpen}
];
const managementLinks=[
  {path:'/manage',label:'我的题库',icon:FolderOpen},
  {path:'/manage/quality',label:'教研待办',icon:ListChecks},
  {path:'/contributions',label:'我的贡献',icon:BookOpen}
];
const adminLinks=[
  {path:'/admin/reviews',label:'公共题库与审核',icon:ShieldCheck},
  {path:'/admin',label:'账号与平台配置',icon:Settings2}
];

export function App(){
  const [me,setMe]=useState<User|null>(null),[loading,setLoading]=useState(true);
  const [updateCount,setUpdateCount]=useState(0),[logoutError,setLogoutError]=useState('');
  useEffect(()=>{
    if(!me){setUpdateCount(0);return;}
    let active=true;
    const refresh=()=>{void api<PublicUpdate[]>('/api/public/updates').then(items=>{if(active)setUpdateCount(items.length);}).catch(()=>{});};
    refresh();window.addEventListener('public-updates-changed',refresh);
    return()=>{active=false;window.removeEventListener('public-updates-changed',refresh);};
  },[me]);
  const load=()=>{setLoading(true);void api<User>('/api/auth/me').then(setMe).catch(()=>setMe(null)).finally(()=>setLoading(false));};
  useEffect(load,[]);
  const path=window.location.pathname==='/libraries'?'/manage':window.location.pathname;
  const managing=[...managementLinks,...adminLinks].some(link=>link.path===path)||
    path==='/settings'&&new URLSearchParams(window.location.search).get('workspace')==='manage';
  if(loading)return <div className="loading-screen" role="status">正在打开工作台…</div>;
  if(!me)return <AuthPage managing={managing} onLogin={load}/>;
  const links=managing?[...managementLinks,...(me.isAdmin?adminLinks:[])]:studyLinks;
  const forbidden=<div className="panel"><h1>需要管理员权限</h1><p>公共题库审核和平台配置由管理员操作。</p></div>;
  const settingsPath=managing?'/settings?workspace=manage':'/settings';
  async function logout(){
    setLogoutError('');
    try{await send('/api/auth/logout',{});setMe(null);}
    catch(e){setLogoutError((e as Error).message);}
  }

  let content;
  switch(path){
    case '/papers':content=<PaperCenter/>;break;
    case '/topics':content=<TopicCenter/>;break;
    case '/manage/quality':content=<QualityQueue/>;break;
    case '/manage':content=<Libraries/>;break;
    case '/contributions':content=<Contributions/>;break;
    case '/admin':content=me.isAdmin?<Admin/>:forbidden;break;
    case '/admin/reviews':content=me.isAdmin?<PublicReview/>:forbidden;break;
    case '/public':content=<PublicLibrary/>;break;
    case '/practice':content=<Practice/>;break;
    case '/exams':content=<Exams/>;break;
    case '/mistakes':content=<Mistakes/>;break;
    case '/history':content=<History/>;break;
    case '/ai':content=<AiTraining/>;break;
    case '/settings':content=<Settings onLogout={()=>setMe(null)}/>;break;
    default:content=<Overview/>;
  }

  return <div className={`app-shell workspace-shell ${managing?'workspace-manage':'workspace-study'}`}>
    <a className="skip-link" href="#main">跳转到主要内容</a>
    <header className="workspace-topbar">
      <a className="workspace-brand" href={managing?'/manage':'/'} aria-label="知序首页">
        <span className="brand-mark"><GraduationCap size={23} aria-hidden="true"/></span>
        <strong>知序</strong>
      </a>
      <nav className="workspace-switch" aria-label="切换工作台">
        <a href="/" className={!managing?'active':''} aria-current={managing?undefined:'true'}>
          <ListChecks size={17} aria-hidden="true"/>刷题工作台
        </a>
        <a href="/manage" className={managing?'active':''} aria-current={managing?'true':undefined}>
          <FolderOpen size={17} aria-hidden="true"/>题库工作台
        </a>
      </nav>
      <div className="workspace-account">
        <span className="workspace-user" title={me.username}>{me.username}</span>
        <a href={settingsPath} className="workspace-icon" aria-label="个人设置" title="个人设置" aria-current={path==='/settings'?'page':undefined}>
          <Settings2 size={18} aria-hidden="true"/>
        </a>
        <button type="button" className="workspace-icon" onClick={()=>void logout()} aria-label="退出登录" title="退出登录">
          <LogOut size={18} aria-hidden="true"/>
        </button>
      </div>
    </header>
    <aside className="workspace-sidebar">
      <nav aria-label={managing?'题库导航':'刷题导航'}>
        {links.map(link=><a key={link.path} href={link.path} className={path===link.path?'active':''} aria-current={path===link.path?'page':undefined}>
          <link.icon size={18} aria-hidden="true"/><span>{link.label}</span>
          {link.path==='/public'&&updateCount>0&&<span className="workspace-update" aria-label={`${updateCount} 道题有更新`}>{updateCount}</span>}
        </a>)}
      </nav>
    </aside>
    <main className="workspace-main" id="main" tabIndex={-1}>
      <ErrorMessage error={logoutError}/>
      {path==='/public'&&updateCount>0&&<div className="notice" role="status">
        有 {updateCount} 道已加入的公共题目发布了新版本，可在下方查看并选择版本。
      </div>}
      {content}
    </main>
  </div>;
}

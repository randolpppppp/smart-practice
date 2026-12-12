import {useEffect,useState,type FormEvent} from 'react';
import {BookOpen,Plus,Upload,FileText} from 'lucide-react';
import type {Library,Question,QuestionData,ImportPreview} from '@smart-practice/core';
import {api,send,ErrorMessage} from '../api';
import {ListPagination,type CursorPage} from '../ListPagination';
import {QuestionSearch} from '../QuestionSearch';
import {ImportReview} from './ImportReview';
import {QuestionEditor,emptyQuestion,typeLabels} from './QuestionEditor';
export function Libraries(){
  const [libraries,setLibraries]=useState<Library[]>([]),[selected,setSelected]=useState<number|null>(()=>{const value=Number(new URLSearchParams(window.location.search).get('libraryId'));return Number.isInteger(value)&&value>0?value:null;}),[questions,setQuestions]=useState<Question[]>([]),[create,setCreate]=useState(false),[editor,setEditor]=useState<Question|QuestionData|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState<ImportPreview|null>(null),[revisions,setRevisions]=useState<{version:number;reason:string;createdAt:string;snapshot:Question}[]|null>(null);
  const [drafts,setDrafts]=useState<{id:number;filename:string;createdAt:string}[]>([]);
  const loadLibraries=()=>api<Library[]>('/api/libraries').then(setLibraries);
  const [pages,setPages]=useState<(number|null)[]>([null]),[next,setNext]=useState<number|null>(null);
  const [loadingQuestions,setLoadingQuestions]=useState(false);
  const [keyword,setKeyword]=useState('');
  async function loadQuestions(libraryId:number,trail:(number|null)[],query=keyword,signal?:AbortSignal){
    const before=trail.at(-1);
    const params=new URLSearchParams({paged:'true'});
    if(before)params.set('before',String(before));
    if(query)params.set('keyword',query);
    const result=await api<CursorPage<Question>>(`/api/libraries/${libraryId}/questions?${params}`,{signal});
    if(signal?.aborted)return;
    setQuestions(result.items);setNext(result.next);setPages(trail);setKeyword(query);
  }
  async function goToPage(trail:(number|null)[],query=keyword){
    if(!selected)return;
    setBusy(true);setLoadingQuestions(true);setError('');setRevisions(null);
    try{await loadQuestions(selected,trail,query);}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);setLoadingQuestions(false);}
  }
  const loadDrafts=(libraryId:number,signal?:AbortSignal)=>api<typeof drafts>(`/api/libraries/${libraryId}/imports`,{signal}).then(items=>{if(!signal?.aborted)setDrafts(items);});
  useEffect(()=>{void loadLibraries().catch(e=>setError(e.message));},[]);
  useEffect(()=>{
    setEditor(null);setPreview(null);setRevisions(null);setQuestions([]);setDrafts([]);setPages([null]);setNext(null);setKeyword('');
    if(!selected)return;
    const controller=new AbortController();
    const params=new URLSearchParams(window.location.search);
    const questionId=Number(params.get('questionId'));
    if(Number(params.get('libraryId'))===selected&&Number.isSafeInteger(questionId)&&questionId>0){
      void api<Question>(`/api/questions/${questionId}`,{signal:controller.signal}).then(question=>{
        if(!controller.signal.aborted&&question.libraryId===selected)setEditor(question);
      }).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    }
    if(Number(params.get('libraryId'))!==selected)
      window.history.replaceState(null,'',`/manage?libraryId=${selected}`);
    setLoadingQuestions(true);
    void loadQuestions(selected,[null],'',controller.signal)
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setLoadingQuestions(false);});
    void loadDrafts(selected,controller.signal).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>controller.abort();
  },[selected]);
  async function createLibrary(event:FormEvent<HTMLFormElement>){event.preventDefault();const f=new FormData(event.currentTarget);setBusy(true);setError('');try{const saved=await send<{id:number}>('/api/libraries',{name:f.get('name'),category:f.get('category'),description:f.get('description')});await loadLibraries();setSelected(saved.id);setCreate(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function upload(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!selected)return;
    const body=new FormData(event.currentTarget);
    setBusy(true);setError('');
    try{
      setPreview(await api<ImportPreview>(`/api/libraries/${selected}/import`,{method:'POST',body}));
      await loadDrafts(selected);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function resumeImport(id:number){
    setBusy(true);setError('');
    try{setPreview(await api<ImportPreview>(`/api/imports/${id}`));}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function editDraft(index:number,question:QuestionData|null){
    if(!preview)return;
    setBusy(true);setError('');
    try{
      setPreview(await send<ImportPreview>(`/api/imports/${preview.id}/draft`,{revision:preview.revision,index,question},'PATCH'));
    }finally{setBusy(false);}
  }
  function closeEditor(){
    setEditor(null);
    window.history.replaceState(null,'',`/manage?libraryId=${selected}`);
  }
  async function save(data:QuestionData,reason:string){
    if(!selected||!editor)return;
    setBusy(true);setError('');
    try{
      const editing='id'in editor;
      if(editing)await send(`/api/questions/${editor.id}`,{data,reason,version:editor.version},'PUT');
      else await send(`/api/libraries/${selected}/questions`,data);
      closeEditor();
      await Promise.all([loadQuestions(selected,editing?pages:[null]),loadLibraries()]);
    }catch(e){
      setError((e as Error).message);
      throw e;
    }finally{setBusy(false);}
  }
  async function commit(){
    if(!preview||!selected)return;
    setBusy(true);setError('');
    try{
      await send(`/api/imports/${preview.id}/commit`,{questions:preview.questions,revision:preview.revision});
      setPreview(null);await Promise.all([loadQuestions(selected,[null]),loadDrafts(selected),loadLibraries()]);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <><header className="page-header workspace-intro"><div><h1>我的题库</h1><p>导入 Word / PDF、核对答案和编辑题目。私人题库仅本人可见。</p></div><button className="primary" disabled={busy} onClick={()=>setCreate(!create)}><Plus size={17}/>新建题库</button></header><ErrorMessage error={error}/>{create&&<form className="panel create-form" onSubmit={createLibrary}><h2>新建私人题库</h2><div className="form-row"><label>题库名称<input name="name" required maxLength={120}/></label><label>分类<input name="category" maxLength={120}/></label></div><label>说明<input name="description" maxLength={3000}/></label><button className="primary" disabled={busy}>创建题库</button></form>}<div className="library-layout"><aside className="panel library-list"><h2>私人题库 <span className="muted">{libraries.length}</span></h2>{!libraries.length&&<p className="empty-copy">还没有题库，先创建一个。</p>}{libraries.map(l=><button key={l.id} disabled={busy} className={`library-item ${selected===l.id?'selected':''}`} onClick={()=>{if(selected!==l.id){setQuestions([]);setSelected(l.id);setError('');}}}><BookOpen size={19}/><span><strong>{l.name}</strong><small>{l.category||'未分类'} · {l.questionCount} 道题</small></span></button>)}</aside><div className="library-content">{!selected?<section className="panel centered-empty"><BookOpen size={42}/><h2>选择一个题库，开始整理</h2><p>题目、原始文件和修订记录都归入对应的私人题库。</p></section>:editor?<QuestionEditor key={'id'in editor?editor.id:'new'} initial={editor} revision={'id'in editor} onSave={save} onCancel={closeEditor}/>:preview?<ImportReview key={preview.id} preview={preview} busy={busy}
    onClose={()=>setPreview(null)} onEdit={editDraft} onCommit={()=>void commit()}/>:<><div className="panel"><div className="section-title"><h2>{libraries.find(l=>l.id===selected)?.name}</h2><a className="secondary" href={`/contributions?libraryId=${selected}`}>提交贡献</a><button className="secondary" onClick={()=>setEditor(emptyQuestion())}><Plus size={16}/>手动录题</button></div><form className="upload-box" onSubmit={upload}><Upload size={24}/><div><strong>导入 Word / PDF</strong><p>仅 .docx、文字型 PDF；最大10MB，不支持扫描件、图片、表格或公式。</p></div><label className="file-label">选择文件<input type="file" name="file" accept=".docx,.pdf" required disabled={busy}/></label><button className="primary" disabled={busy}>{busy?'正在提取文字与识别题目…':'解析并预览'}</button></form>{drafts.length>0&&<details className="space-top"><summary>未入库草稿 · {drafts.length} 份</summary>{drafts.map(draft=><div className="section-title" key={draft.id}><span>{draft.filename} · {new Date(draft.createdAt).toLocaleString()}</span><button className="secondary" disabled={busy} onClick={()=>void resumeImport(draft.id)}>继续核对</button></div>)}</details>}</div><section className="panel question-list"><div className="section-title"><h2>题目列表</h2><a className="secondary" href={`/practice?libraryId=${selected}`}>开始练习</a></div><QuestionSearch key={selected} keyword={keyword} busy={busy||loadingQuestions} onSearch={value=>void goToPage([null],value)}/>{loadingQuestions?<p role="status">正在加载题目…</p>:!error&&!questions.length&&<p className="empty-copy">{keyword?'没有匹配的题目。':'暂无题目。可上传文件，或手动录入第一道题。'}</p>}{!loadingQuestions&&questions.map(q=><article className="question-row" key={q.id}><span className="type-badge">{typeLabels[q.type]}</span><div><h3>{q.stem}</h3><p><FileText size={13}/> {q.source} · v{q.version} · {q.answerConfirmed?'答案已确认':'待补充 / 确认'}</p></div><button className="secondary" disabled={busy} onClick={()=>{setRevisions(null);setEditor(q);}}>编辑</button><a className="text-button" href={`/ai?questionId=${q.id}`}>AI答案</a><button className="text-button" onClick={()=>void api<typeof revisions>(`/api/questions/${q.id}/revisions`).then(setRevisions).catch(e=>setError(e.message))}>历史</button></article>)}<ListPagination label="私人题库分页" page={pages.length} busy={busy||loadingQuestions} previous={pages.length>1?()=>void goToPage(pages.slice(0,-1)):undefined} next={next?()=>void goToPage([...pages,next]):undefined}/></section>{revisions&&<section className="panel"><h2>修订历史</h2>{!revisions.length?<p>暂无修订。</p>:revisions.map(r=><details key={r.version}><summary>v{r.version} · {r.reason} · {new Date(r.createdAt).toLocaleString()}</summary><pre className="source-text">{JSON.stringify(r.snapshot,null,2)}</pre></details>)}</section>}</>}</div></div></>;
}

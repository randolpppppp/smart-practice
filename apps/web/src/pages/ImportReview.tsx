import {useState} from 'react';
import type {ImportIssue,ImportPreview,QuestionData} from '@smart-practice/core';
import {ErrorMessage} from '../api';
import {QuestionEditor,typeLabels} from './QuestionEditor';

const filters=[
  {label:'全部候选题',matches:()=>true},
  {label:'缺答案',matches:(issue:ImportIssue)=>issue.missingAnswer},
  {label:'选项异常',matches:(issue:ImportIssue)=>issue.optionProblems.length>0},
  {label:'疑似重复',matches:(issue:ImportIssue)=>issue.duplicateInBatch||issue.duplicateInLibrary}
];

export function ImportReview({preview,busy,onClose,onEdit,onCommit}:{
  preview:ImportPreview;busy:boolean;onClose:()=>void;
  onEdit:(index:number,question:QuestionData|null)=>Promise<void>;onCommit:()=>void
}){
  const [filter,setFilter]=useState(0),[candidate,setCandidate]=useState<number|null>(null),[error,setError]=useState('');
  const results=preview.questions.map((question,index)=>({question,index,issue:preview.issues[index]!}));
  const visible=results.filter(({issue})=>filters[filter]!.matches(issue));

  async function edit(index:number,question:QuestionData|null){
    setError('');
    await onEdit(index,question);
    setCandidate(null);
  }

  return <section className="panel">
    <div className="section-title">
      <h2>导入预览 · {preview.questions.length} 道候选题</h2>
      <button className="secondary" disabled={busy||candidate!==null} onClick={onClose}>关闭预览</button>
    </div>
    <p>{preview.filename}</p>
    {preview.warnings.map(warning=><p className="notice" key={warning}>{warning}</p>)}
    <details><summary>核对提取原文</summary><pre className="source-text">{preview.text}</pre></details>
    {candidate!==null?
      <QuestionEditor key={candidate} initial={preview.questions[candidate]!} onCancel={()=>setCandidate(null)} onSave={question=>edit(candidate,question)}/>:
      <>
        <div className="button-row space-top" role="group" aria-label="候选题筛选">
          {filters.map(({label,matches},index)=><button className={filter===index?'primary':'secondary'} key={label}
            disabled={busy} aria-pressed={filter===index} onClick={()=>{setFilter(index);setError('');}}>
            {label} {results.filter(({issue})=>matches(issue)).length}
          </button>)}
        </div>
        <p className="footnote">缺答案的题可以入库待补充。疑似重复由你决定保留或移除。保存修改或移除后会更新草稿。</p>
        <ErrorMessage error={error}/>
        {!visible.length&&<p className="empty-copy">当前筛选没有候选题。</p>}
        {visible.map(({question,index,issue})=><article className="question-row" key={index}>
          <span className="type-badge">{typeLabels[question.type]}</span>
          <div><h3>{question.stem}</h3>
            <p>{question.options.length} 个选项 · {question.answerConfirmed?'答案已确认':'待补充 / 确认'}</p>
            {issue.missingAnswer&&<p>缺答案</p>}
            {issue.optionProblems.map(problem=><p key={problem}>{problem}</p>)}
            {issue.duplicateInBatch&&<p>本批题干重复</p>}
            {issue.duplicateInLibrary&&<p>与当前题库题干重复</p>}
          </div>
          <button className="secondary" disabled={busy} onClick={()=>setCandidate(index)}>核对编辑</button>
          <button className="text-button" disabled={busy} onClick={()=>void edit(index,null).catch(e=>setError(e.message))}>移除</button>
        </article>)}
        <button className="primary" disabled={busy||!preview.questions.length} onClick={onCommit}>{busy?'处理中…':'确认并入库'}</button>
        {filter!==0&&<p className="footnote">确认入库会保存全部 {preview.questions.length} 道保留的候选题。</p>}
      </>}
  </section>;
}

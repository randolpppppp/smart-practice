import {useState} from 'react';

export function QuestionSearch({keyword,busy,onSearch}:{keyword:string;busy:boolean;onSearch:(value:string)=>void}){
  const [input,setInput]=useState(keyword);
  return <form className="search-form space-bottom" role="search" onSubmit={event=>{
    event.preventDefault();
    if(!busy)onSearch(input.trim());
  }}>
    <label>搜索题干<input type="search" value={input} onChange={event=>setInput(event.target.value)} maxLength={100}/></label>
    <button className="secondary" disabled={busy}>搜索</button>
    {keyword&&<button type="button" className="text-button" disabled={busy} onClick={()=>{setInput('');onSearch('');}}>清除搜索</button>}
  </form>;
}

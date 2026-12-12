export type CursorPage<T>={items:T[];next:number|null};

export function ListPagination({label,page,busy,previous,next}:{label:string;page:number;busy:boolean;previous?:()=>void;next?:()=>void}){
  if(page===1&&!next)return null;
  return <nav className="button-row" aria-label={label}>
    <button className="secondary" disabled={busy||!previous} onClick={previous}>上一页</button>
    <span>第 {page} 页</span>
    <button className="secondary" disabled={busy||!next} onClick={next}>下一页</button>
  </nav>;
}

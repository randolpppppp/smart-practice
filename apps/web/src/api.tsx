export async function api<T>(url:string,options:RequestInit={}):Promise<T>{
  const headers=new Headers(options.headers);headers.set('x-requested-with','smart-practice');
  if(options.body&&!(options.body instanceof FormData))headers.set('content-type','application/json');
  const response=await fetch(url,{...options,headers,credentials:'same-origin'});
  const body=await response.json();if(!response.ok)throw new Error(body.error??'请求失败');return body as T;
}
export const send=<T,>(url:string,body:unknown,method='POST')=>api<T>(url,{method,body:JSON.stringify(body)});
export function ErrorMessage({error}:{error:string}){return error?<div className="form-error" role="alert">{error}</div>:null;}

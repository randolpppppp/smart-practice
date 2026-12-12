import {z} from 'zod';
import {id} from './questions.js';

export const pagination={before:id.optional(),paged:z.literal('true').optional()};

export function page<T extends {id:number}>(items:T[],limit:number,paged?:string) {
  if(!paged)return items;
  const visible=items.slice(0,limit);
  return {items:visible,next:items.length>limit?visible.at(-1)!.id:null};
}

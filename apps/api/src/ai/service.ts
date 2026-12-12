import {createHash} from 'node:crypto';
import type {Pool} from 'mysql2/promise';
import {z} from 'zod';
import {rows,write,transaction,json} from '../business/db.js';
import {HttpError} from '../business/auth.js';
import {encryptSecret,decryptSecret,validateBaseURL,encryptionKey} from './security.js';
import {chatCompletions,type AiTransport,type ProviderConfig} from './provider.js';
export const sourceSchema=z.enum(['personal','platform']);
export type AiSource=z.infer<typeof sourceSchema>;
interface Setting {owner_id:number;base_url:string;model:string;encrypted_key:string;enabled:number}
interface Permission {platform_allowed:number;personal_limit:number;platform_limit:number}
export const settingSchema=z.object({baseURL:z.string().trim().min(1).max(500),model:z.string().trim().min(1).max(120).regex(/^[\w.\-/:]+$/,'模型名称仅支持字母、数字及 . - _ / :'),apiKey:z.string().min(1).max(2000).regex(/^[\x21-\x7e]+$/,'API Key 不可包含空白或非ASCII字符').optional(),enabled:z.boolean()});
export const callSchema=z.object({source:sourceSchema,requestId:z.string().uuid(),consent:z.literal(true,{error:'请确认将所选题目与作答发送给所选 AI 服务'})});
export class AiService {
  private key:Buffer;
  private active=new Map<number,number>();
  private totalActive=0;
  constructor(private pool:Pool,masterKey:string,private transport:AiTransport=chatCompletions){this.key=encryptionKey(masterKey);}
  async saveSetting(owner:number,body:z.infer<typeof settingSchema>){
    validateBaseURL(body.baseURL);
    const [old]=await rows<Setting>(this.pool,'SELECT * FROM ai_settings WHERE owner_id=?',[owner]);
    if(!body.apiKey&&!old)throw new HttpError(400,'首次配置需要填写 API Key');
    const encrypted=body.apiKey?encryptSecret(body.apiKey,this.key,owner):old!.encrypted_key;
    await write(this.pool,'INSERT INTO ai_settings(owner_id,base_url,model,encrypted_key,enabled) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE base_url=VALUES(base_url),model=VALUES(model),encrypted_key=VALUES(encrypted_key),enabled=VALUES(enabled)',[owner,body.baseURL.replace(/\/+$/,''),body.model,encrypted,body.enabled]);
    return {ok:true};
  }
  async setting(owner:number){const [row]=await rows<Setting>(this.pool,'SELECT * FROM ai_settings WHERE owner_id=?',[owner]);return row?{baseURL:row.base_url,model:row.model,enabled:!!row.enabled,hasKey:true}:null;}
  async overview(userId:number){
    const [permission]=await rows<Permission>(this.pool,'SELECT * FROM ai_permissions WHERE user_id=?',[userId]);
    const usage=await rows<{source:string;used:number}>(this.pool,'SELECT source,used FROM ai_daily WHERE user_id=? AND day=UTC_DATE()',[userId]);
    const [platform]=await rows<{enabled:number}>(this.pool,'SELECT enabled FROM ai_settings WHERE owner_id=0');
    return {personal:await this.setting(userId),platformAllowed:!!permission?.platform_allowed,platformAvailable:!!platform?.enabled&&!!permission?.platform_allowed,limits:{personal:permission?.personal_limit??50,platform:permission?.platform_limit??20},used:{personal:usage.find(x=>x.source==='personal')?.used??0,platform:usage.find(x=>x.source==='platform')?.used??0}};
  }
  async run<T>(userId:number,request:z.infer<typeof callSchema>,task:'test'|'answer'|'analyze'|'generate',system:string,input:unknown,validate:(value:unknown)=>T,maxTokens=4500):Promise<{id:number;output:T;replayed:boolean}>{
    const serialized=JSON.stringify(input);if(serialized.length>60000)throw new HttpError(400,'所选题目与作答内容过多，请减少选择');
    const fingerprint=createHash('sha256').update(JSON.stringify({task,source:request.source,input})).digest('hex');
    if(this.totalActive>=4||(this.active.get(userId)??0)>=1)throw new HttpError(429,'AI 正在处理任务，请等待当前任务完成后重试');
    this.totalActive++;this.active.set(userId,1);
    let reserved:{id:number;provider:ProviderConfig}|undefined;
    try{
      const reservation=await transaction(this.pool,async db=>{
        await rows(db,'SELECT id FROM users WHERE id=? FOR UPDATE',[userId]);
        const [existing]=await rows<{id:number;status:string;result:T|string;task:string;source:string;input_hash:string}>(db,'SELECT id,status,result,task,source,input_hash FROM ai_runs WHERE user_id=? AND request_key=?',[userId,request.requestId]);
        if(existing){if(existing.task!==task||existing.source!==request.source||existing.input_hash!==fingerprint)throw new HttpError(409,'请求编号已用于其他 AI 操作');if(existing.status==='ok')return {replay:{id:existing.id,output:json<T>(existing.result),replayed:true}};throw new HttpError(409,'该请求已执行或正在执行，不会重复调用 AI；请查看任务历史');}
        const [permission]=await rows<Permission>(db,'SELECT * FROM ai_permissions WHERE user_id=?',[userId]);
        if(request.source==='platform'&&!permission?.platform_allowed)throw new HttpError(403,'没有使用平台默认 AI 的权限，请联系管理员或配置个人服务');
        const owner=request.source==='personal'?userId:0;
        const [setting]=await rows<Setting>(db,'SELECT * FROM ai_settings WHERE owner_id=?',[owner]);
        if(!setting?.enabled)throw new HttpError(400,'所选 AI 配置未设置或已停用；不会自动切换配置');
        const limit=request.source==='personal'?(permission?.personal_limit??50):(permission?.platform_limit??20);
        await write(db,'INSERT IGNORE INTO ai_daily(user_id,day,source,used) VALUES(?,UTC_DATE(),?,0)',[userId,request.source]);
        const updated=await write(db,'UPDATE ai_daily SET used=used+1 WHERE user_id=? AND day=UTC_DATE() AND source=? AND used<?',[userId,request.source,limit]);
        if(updated.affectedRows!==1)throw new HttpError(429,'所选 AI 配置今日调用次数已达上限（UTC日）');
        let apiKey:string;try{apiKey=decryptSecret(setting.encrypted_key,this.key,owner);}catch{throw new HttpError(503,'AI 密钥无法解密，请检查主密钥备份或重新配置');}
        const run=await write(db,'INSERT INTO ai_runs(user_id,request_key,input_hash,task,source,model,status) VALUES(?,?,?,?,?,?,?)',[userId,request.requestId,fingerprint,task,request.source,setting.model,'pending']);
        return {reserved:{id:run.insertId,provider:{baseURL:setting.base_url,model:setting.model,apiKey}}};
      });
      if(reservation.replay)return reservation.replay;
      reserved=reservation.reserved!;
      // Bound context before sending. No user-supplied URLs are fetched as learning materials.
      if(JSON.stringify(input).length>60000)throw new HttpError(400,'所选题目与作答内容过多，请减少选择');
      const response=await this.transport(reserved.provider,system,input,maxTokens);
      let result:T;try{result=validate(response.value);}catch(error){if(error instanceof HttpError)throw error;throw new HttpError(502,'模型输出不符合所需结构，未保存为题目或标准答案；本次调用可能已计费');}
      await write(this.pool,'UPDATE ai_runs SET status=?,result=?,token_count=? WHERE id=?',['ok',JSON.stringify(result),response.tokens,reserved.id]);
      return {id:reserved.id,output:result,replayed:false};
    }catch(error){if(reserved)await write(this.pool,'UPDATE ai_runs SET status=? WHERE id=?',['failed',reserved.id]);throw error;}
    finally{this.active.delete(userId);this.totalActive--;}
  }
}

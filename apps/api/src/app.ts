import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Pool } from 'mysql2/promise';
import { authRoutes,HttpError } from './business/auth.js';
import { libraryRoutes } from './business/library-routes.js';
import { studyCatalogRoutes } from './business/study-catalog.js';
import { learningRoutes } from './business/learning-routes.js';
import {publicRoutes} from './public/routes.js';
import {aiRoutes} from './ai/routes.js';
import type {AiTransport} from './ai/provider.js';
import { rows,type RuntimeConfig } from './business/db.js';
export async function buildApp(options: { staticRoot?: string; logger?: boolean; pool?:Pool; config?:RuntimeConfig; aiTransport?:AiTransport } = {}) {
  const app=Fastify({logger:options.logger?{redact:['req.headers.cookie','req.headers.authorization','res.headers.set-cookie']}:false,bodyLimit:4*1024*1024});
  await app.register(cookie);
  await app.register(multipart,{limits:{fileSize:10*1024*1024,files:1,fields:0,parts:1}});
  await app.register(rateLimit,{max:300,timeWindow:'1 minute'});
  app.addHook('onRequest',async(request,reply)=>{
    if(request.url.startsWith('/api/'))reply.header('Cache-Control','no-store');
    if(!['GET','HEAD','OPTIONS'].includes(request.method)){
      if(request.headers['x-requested-with']!=='smart-practice')throw new HttpError(403,'请求来源校验失败');
      const origin=request.headers.origin;
      if(origin){let host:string;try{host=new URL(origin).host;}catch{throw new HttpError(403,'请求来源校验失败');}
        if(host!==request.headers.host)throw new HttpError(403,'不允许跨站请求');}
    }
  });
  app.addHook('onSend',async(_request,reply)=>{
    reply.header('X-Content-Type-Options','nosniff');reply.header('Referrer-Policy','same-origin');
    reply.header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'");
  });
  app.setErrorHandler((error,request,reply)=>{
    if(error instanceof HttpError)return reply.code(error.statusCode).send({error:error.message});
    if(error instanceof ZodError)return reply.code(400).send({error:error.issues.map(i=>i.message).join('；')});
    const e=error as {statusCode?:number;code?:string};
    if(e.code==='ER_DUP_ENTRY')return reply.code(409).send({error:'该用户名或记录已存在'});
    if(e.statusCode&&e.statusCode<500)return reply.code(e.statusCode).send({error:error instanceof Error?error.message:'请求失败'});
    request.log.error({code:e.code},'请求处理失败');return reply.code(500).send({error:'服务暂不可用，请稍后重试'});
  });
  app.get('/api/health',async()=>{if(options.pool)await rows(options.pool,'SELECT 1');return {status:'ok',service:'smart-practice'};});
  app.get('/api/system/status',async()=>({stage:options.pool?'learning':'foundation',learningDataConnected:!!options.pool,features:{accounts:!!options.pool,import:!!options.pool,practice:!!options.pool,ai:!!options.config?.aiEncryptionKey,review:!!options.pool}}));
  if(options.pool){const auth=await authRoutes(app,options.pool,options.config);await libraryRoutes(app,options.pool,auth);await learningRoutes(app,options.pool,auth);await studyCatalogRoutes(app,options.pool,auth);await publicRoutes(app,options.pool,auth);if(options.config?.aiEncryptionKey)await aiRoutes(app,options.pool,auth,options.config.aiEncryptionKey,options.aiTransport);}
  if(options.staticRoot){
    await app.register(fastifyStatic,{root:options.staticRoot,index:false});
    for(const route of ['/','/manage','/admin','/libraries','/practice','/mistakes','/exams','/history','/settings','/ai','/public','/contributions','/admin/reviews','/papers','/topics','/manage/quality'])app.get(route,async(_request,reply)=>reply.sendFile('index.html'));
  }
  app.setNotFoundHandler((_request,reply)=>reply.code(404).send({error:'Not Found'}));return app;
}

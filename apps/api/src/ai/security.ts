import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {lookup as dnsLookup} from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import {HttpError} from '../business/auth.js';
export function encryptionKey(hex:string|undefined):Buffer {
  if(!hex||!/^[a-f0-9]{64}$/i.test(hex))throw new Error('AI encryption key missing; run scripts/enable-ai.mjs');
  return Buffer.from(hex,'hex');
}
export function encryptSecret(secret:string,key:Buffer,owner:number):string {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(`smart-practice:ai:${owner}`));
  const encrypted=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
  return ['v1',iv.toString('hex'),cipher.getAuthTag().toString('hex'),encrypted.toString('hex')].join(':');
}
export function decryptSecret(encrypted:string,key:Buffer,owner:number):string {
  const [version,iv,tag,data]=encrypted.split(':');if(version!=='v1'||!iv||!tag||!data)throw new Error('Invalid encrypted AI key');
  const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'hex'));cipher.setAAD(Buffer.from(`smart-practice:ai:${owner}`));cipher.setAuthTag(Buffer.from(tag,'hex'));
  return Buffer.concat([cipher.update(Buffer.from(data,'hex')),cipher.final()]).toString('utf8');
}
export function publicAddress(address:string):boolean {
  try {let parsed=ipaddr.parse(address.replace(/^\[|\]$/g,''));if(parsed.kind()==='ipv6'&&(parsed as ipaddr.IPv6).isIPv4MappedAddress())parsed=(parsed as ipaddr.IPv6).toIPv4Address();return parsed.range()==='unicast';}catch{return false;}
}
export function validateBaseURL(input:string):URL {
  let url:URL;try{url=new URL(input);}catch{throw new HttpError(400,'请输入有效的 HTTPS API 地址');}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port&&url.port!=='443')throw new HttpError(400,'仅支持无账号、查询参数的 HTTPS 默认端口 API 地址');
  const host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
  if(host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||host.endsWith('.internal')||!host.includes('.')&&!host.includes(':'))throw new HttpError(400,'不允许访问本机或内网 AI 地址');
  if(ipaddr.isValid(host)&&!publicAddress(host))throw new HttpError(400,'不允许访问本机、内网或保留地址');
  if(url.pathname.endsWith('/chat/completions'))throw new HttpError(400,'请填写 API 基础地址（例如 https://服务域名/v1），不是完整调用路径');
  url.pathname=url.pathname.replace(/\/+$/,'')+'/chat/completions';return url;
}
export type Resolver=(hostname:string)=>Promise<{address:string;family:number}[]>;
export async function publicEndpoint(baseURL:string,resolver:Resolver=host=>dnsLookup(host,{all:true,verbatim:true})) {
  const endpoint=validateBaseURL(baseURL);let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    const addresses=await Promise.race([resolver(endpoint.hostname.replace(/^\[|\]$/g,'')),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('DNS timeout')),5000);})]);
    if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw new HttpError(400,'AI 地址解析到内网或保留地址，已拒绝访问');
    return {endpoint,address:addresses[0]!};
  }catch(e){if(e instanceof HttpError)throw e;throw new HttpError(502,'无法安全解析 AI 服务地址');}finally{clearTimeout(timer);}
}

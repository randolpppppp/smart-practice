import {createInterface} from 'node:readline';
import {mkdir,writeFile,chmod} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
const target=resolve(process.cwd(),'../.smart-practice-secrets');
console.log('等待数据库连接 JSON；凭据仅写入项目外的受限目录，不回显。');
const input=createInterface({input:process.stdin,terminal:false});
const line=await new Promise(resolve=>input.once('line',line=>{resolve(line);input.close();}));
const db=JSON.parse(line);const config={db,admin:{username:'admin',password:randomBytes(18).toString('base64url')}};
await mkdir(target,{recursive:true,mode:0o700});
await writeFile(resolve(target,'runtime.json'),JSON.stringify(config),{mode:0o600,flag:'wx'});
await writeFile(resolve(target,'admin-login.txt'),`用户名：admin（请使用英文 admin 登录）\n密码：${config.admin.password}\n请登录后立即修改密码。\n`,{mode:0o600,flag:'wx'});
// The container runs as uid 1000, matching this Linux checkout owner; do not make the secret world-readable.
await chmod(target,0o700);console.log('配置已保存到 ../.smart-practice-secrets（不在项目仓库内）；初始账号请在该目录查看。');

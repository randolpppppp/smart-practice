import {readFile,writeFile,rename,chmod} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {resolve} from 'node:path';
const path=resolve(process.cwd(),'../.smart-practice-secrets/runtime.json');const config=JSON.parse(await readFile(path,'utf8'));
if(config.aiEncryptionKey){if(!/^[a-f0-9]{64}$/i.test(config.aiEncryptionKey))throw Error('Invalid existing encryption key; refusing to replace it');console.log('AI 加密主密钥已存在，未更改。');}
else{config.aiEncryptionKey=randomBytes(32).toString('hex');const temp=path+'.ai-tmp';await writeFile(temp,JSON.stringify(config),{mode:0o600,flag:'wx'});await rename(temp,path);await chmod(path,0o600);console.log('已在项目外受限配置中添加 AI 加密主密钥，原配置保留。请备份该文件，丢失主密钥将无法解密已保存的 API Key。');}

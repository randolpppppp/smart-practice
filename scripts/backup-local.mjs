import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,mkdtemp,open,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,isAbsolute,join,relative} from 'node:path';
import {createInterface} from 'node:readline';
import {PassThrough} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

const image='mysql:8.0.33';
const dumpOptions=['--single-transaction','--skip-lock-tables','--no-tablespaces',
  '--set-gtid-purged=OFF','--column-statistics=0','--hex-blob','--order-by-primary','--skip-comments',
  '--skip-dump-date','--databases','smart_practice'];

function docker(args,{input,output}={}){
  const child=spawn('docker',args,{stdio:[input?'pipe':'ignore',output?'pipe':'ignore','ignore']});
  const exited=new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',code=>code===0?resolve():reject(new Error(`Docker ${args[0]} 失败（退出码 ${code}）`)));
  });
  return Promise.all([exited,input&&pipeline(input,child.stdin),output&&pipeline(child.stdout,output)]);
}

async function dumpHash(input){
  const hash=createHash('sha256');
  for await(const line of createInterface({input,crlfDelay:Infinity})){
    // MySQL may spell out the character set already implied by a column's collation.
    const normalized=line.replace(/^(  `[^`]+` [a-z]+(?:\(\d+(?:,\d+)?\))?) CHARACTER SET utf8mb4(?= COLLATE utf8mb4_\w+\b)/i,'$1');
    hash.update(normalized+'\n');
  }
  return hash.digest('hex');
}

function outsideRepo(repo,path){
  const name=relative(repo,path);
  assert(name==='..'||name.startsWith('../')||isAbsolute(name),'备份和运行配置必须位于项目目录之外');
}

async function main(){
  const repo=await realpath(fileURLToPath(new URL('..',import.meta.url)));
  const configPath=await realpath(process.env.CONFIG_FILE??join(repo,'../.smart-practice-secrets/runtime.json'));
  outsideRepo(repo,configPath);
  const {db}=JSON.parse(await readFile(configPath,'utf8'));
  const backupDir=join(dirname(configPath),'backups');
  await mkdir(backupDir,{recursive:true,mode:0o700});
  outsideRepo(repo,await realpath(backupDir));
  const stamp=new Date().toISOString().replaceAll(':','-');
  const backup=join(backupDir,`smart-practice-${stamp}-${randomUUID().slice(0,8)}.sql`);
  const partial=`${backup}.partial`;
  const temp=await mkdtemp(join(tmpdir(),'smart-practice-client-'));
  const options=join(temp,'client.cnf');
  const container=`smart-practice-restore-${randomUUID()}`;
  let started=false;
  let partialCreated=false;
  try{
    const quote=value=>JSON.stringify(String(value));
    await writeFile(options,`[client]\nprotocol=tcp\nhost=${quote(db.host)}\nport=${quote(db.port)}\nuser=${quote(db.user)}\npassword=${quote(db.password)}\n`,{mode:0o600});
    const file=await open(partial,'wx',0o600);
    partialCreated=true;
    await docker(['run','--rm','--network','host','--user',`${process.getuid()}:${process.getgid()}`,
      '--mount',`type=bind,src=${options},dst=/run/client.cnf,readonly`,image,
      'mysqldump','--defaults-extra-file=/run/client.cnf',...dumpOptions],
      {output:file.createWriteStream()});
    await rename(partial,backup);
    partialCreated=false;
    const sourceHash=await dumpHash(createReadStream(backup));
    console.log(`备份已保存至 ${backup}`);

    await docker(['run','-d','--rm','--name',container,'--network','none',
      '--tmpfs','/var/lib/mysql','-e','MYSQL_ALLOW_EMPTY_PASSWORD=yes',image]);
    started=true;
    for(let attempt=0;;attempt++){
      try{await docker(['exec',container,'mysqladmin','--protocol=tcp','-h','127.0.0.1','ping']);break;}
      catch(error){if(attempt===89)throw error;await delay(1000);}
    }
    await docker(['exec','-i',container,'mysql','--protocol=socket'],{input:createReadStream(backup)});
    const output=new PassThrough();
    const [restoredHash]=await Promise.all([
      dumpHash(output),
      docker(['exec',container,'mysqldump','--protocol=socket',...dumpOptions],{output})
    ]);
    assert.equal(restoredHash,sourceHash,'隔离恢复后重新导出的内容与原备份不同');
    console.log('隔离恢复通过，规范化 SQL 的 SHA-256 一致。');
  }finally{
    try{if(started)await docker(['stop',container]);}
    finally{
      await rm(temp,{recursive:true,force:true});
      if(partialCreated)await rm(partial,{force:true});
    }
  }
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});

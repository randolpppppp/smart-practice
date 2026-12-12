import {chromium} from 'playwright-core';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {buildApp} from '../apps/api/dist/app.js';
import {loadDatabase,write,rows} from '../apps/api/dist/business/db.js';
import {hashPassword} from '../apps/api/dist/business/auth.js';
// The fixture adapter is injected only into this isolated test server, never the Docker runtime.
const path=resolve('../.smart-practice-secrets/runtime.json');const {pool,config}=await loadDatabase(path);
const suffix=Date.now().toString(36),username=`qa_ai_ui_${suffix}`,password='browser-ai-password-123';let calls=0;const created=[];
const transport=async(_provider,system,input)=>{
 calls++;
 if(system.includes('返回 {"ok":true}'))return {value:{ok:true},tokens:3};
 if(system.includes('生成参考答案'))return {value:{answer:'A',acceptedAnswers:[],analysis:'模拟服务参考答案，请核对'},tokens:10};
 if(system.includes('错因建议'))return {value:{summary:'测试分析：有一次加法错误，结论需要核对。',weakPoints:[{topic:'加法辨析',evidence:'一次答错，不足以认定未掌握',suggestion:'对比题意后练习'}],possibleQuestionIssues:[]},tokens:20};
 const questions=[];for(const [type,count] of Object.entries(input.counts))for(let n=0;n<count;n++)questions.push({type,stem:`UI生成训练${n+1}：1+1=?`,options:[{key:'A',text:'2'},{key:'B',text:'3'}],answer:'A',acceptedAnswers:[],answerConfirmed:false,analysis:'模拟生成解析',notes:'',tags:['数学']});return {value:{questions},tokens:30};
};
const app=await buildApp({pool,config,aiTransport:transport,staticRoot:resolve('apps/web/dist')});
const url=await app.listen({port:0,host:'127.0.0.1'});
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{})});
try{
 const insert=await write(pool,'INSERT INTO users(username,password_hash) VALUES(?,?)',[username,await hashPassword(password)]);created.push(insert.insertId);
 const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url);await page.getByLabel('用户名',{exact:true}).fill(username);await page.getByLabel('密码',{exact:true}).fill(password);await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByRole('heading',{name:'学习概览',exact:true}).waitFor();
 await page.getByRole('link',{name:'个人设置',exact:true}).click();await page.getByLabel('API 基础地址').fill('https://ai.example.com/v1');await page.getByLabel('模型名称').fill('qa-browser-model');await page.getByLabel('API Key',{exact:false}).fill('dummy-browser-key');await page.getByRole('button',{name:'加密保存配置'}).click();await page.getByText(/已加密保存/).waitFor();assert.equal(await page.getByLabel(/API Key/).inputValue(),'');
 const headers={'x-requested-with':'smart-practice'};
 const post=async(path,data)=>{const response=await page.request.post(new URL(path,url).href,{headers,data});assert.equal(response.status(),200,await response.text());return response.json();};
 const library=await post('/api/libraries',{name:'UI错题库',category:'数学',description:''});
 const data={type:'single',stem:'UI错题：1+1=?',options:[{key:'A',text:'2'},{key:'B',text:'3'}],answer:'A',acceptedAnswers:[],answerConfirmed:true,analysis:'个人解析',notes:'注意题意',tags:['数学']};
 const q=await post(`/api/libraries/${library.id}/questions`,data);await post(`/api/libraries/${library.id}/questions`,{...data,stem:'UI推荐题：2+0=?'});await post('/api/practice/answer',{questionId:q.id,version:1,answer:'B'});
 const safe=await page.request.get(new URL('/api/ai/config',url).href);assert.equal((await safe.text()).includes('dummy-browser-key'),false);
 await page.getByRole('link',{name:'智能训练',exact:true}).click();await page.getByRole('heading',{name:'智能训练',exact:true}).waitFor();
 const consent=page.getByLabel('我同意将本次选择的题目、作答及笔记发送给所选 AI 服务');await consent.check();await page.getByRole('button',{name:'测试已保存的连接'}).click();await page.getByText(/模型调用成功/).waitFor();
 await page.getByLabel(/UI错题：1\+1/).check();await page.getByRole('button',{name:'分析所选错题'}).click();await page.getByRole('heading',{name:'薄弱点与错因分析'}).waitFor();await page.getByText('测试分析：有一次加法错误，结论需要核对。').waitFor();await page.getByRole('link',{name:'练习此题'}).waitFor();
 await page.getByLabel('单选数量',{exact:true}).fill('1');await page.getByLabel('知识范围 / 出题要求').fill('加法辨析');await page.getByRole('button',{name:'生成练习题',exact:true}).click();await page.getByRole('heading',{name:/生成预览/}).waitFor();
 await page.getByRole('button',{name:'编辑生成题'}).click();await page.getByLabel('参考答案（可留空待补充）').fill('B');await page.getByLabel('个人难点 / 易混淆选项笔记').fill('用户修改AI参考答案，用于优先判分验收');await page.getByRole('button',{name:'保存题目',exact:true}).click();
 await page.getByLabel('我已核对以上所有参考答案，确认用于后续判分').check();await page.getByRole('button',{name:'保存训练题'}).click();await page.getByRole('heading',{name:'训练题已保存',exact:true}).waitFor();
 const practiceLink=await page.getByRole('link',{name:'逐题训练',exact:true}).getAttribute('href');const examLink=await page.getByRole('link',{name:'整套考试训练',exact:true}).getAttribute('href');assert.match(practiceLink,/ids=/);await page.getByRole('link',{name:'逐题训练',exact:true}).click();await page.getByRole('heading',{name:'UI生成训练1：1+1=?'}).waitFor();await page.getByRole('radio',{name:'B 3'}).check();await page.getByRole('button',{name:'提交答案',exact:true}).click();await page.getByRole('heading',{name:'作答正确',exact:true}).waitFor();
 await page.goto(new URL(examLink,url).href);await page.getByRole('radio',{name:'B 3'}).check();page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'交卷并评分'}).click();await page.getByRole('heading',{name:'作答正确',exact:true}).waitFor();
 await page.goto(new URL(`/ai?questionId=${q.id}`,url).href);await consent.check();await page.getByRole('button',{name:'生成此题参考答案'}).click();await page.getByRole('heading',{name:'修订题目'}).waitFor();await page.getByLabel('参考答案（可留空待补充）').fill('B');await page.getByLabel('我已核对并确认答案，后续判分以此为准').check();await page.getByLabel('修改原因').fill('AI参考后查证并修改');await page.getByRole('button',{name:'保存题目',exact:true}).click();await page.getByText(/参考答案经你修改后已保存/).waitFor();
 const revised=await (await page.request.get(new URL(`/api/questions/${q.id}`,url).href)).json();assert.equal(revised.answer,'B');assert.equal(revised.version,2);assert.equal(revised.answerConfirmed,true);assert.equal(revised.answerOrigin,'ai');
 const before=calls;const analysisRow=page.locator('article').filter({has:page.getByRole('heading',{name:/错题分析/})});await analysisRow.getByRole('button',{name:'恢复结果'}).click();await page.getByRole('heading',{name:'薄弱点与错因分析'}).waitFor();assert.equal(calls,before);
 const adminName=`qa_ai_admin_${suffix}`;const adminInsert=await write(pool,'INSERT INTO users(username,password_hash,is_admin) VALUES(?,?,TRUE)',[adminName,await hashPassword(password)]);created.push(adminInsert.insertId);
 const adminPage=await browser.newPage({viewport:{width:1440,height:1000}});await adminPage.goto(new URL('/admin',url).href);await adminPage.getByLabel('用户名',{exact:true}).fill(adminName);await adminPage.getByLabel('密码',{exact:true}).fill(password);await adminPage.getByRole('button',{name:'登录',exact:true}).click();await adminPage.getByRole('heading',{name:'平台默认 AI 配置',exact:true}).waitFor();
 const permission=adminPage.getByLabel(`${username} 允许平台AI`,{exact:true});await permission.check();await adminPage.locator('tr').filter({has:permission}).getByRole('button',{name:'保存权限'}).click();await adminPage.getByText(`${username} 的权限与额度已保存`,{exact:true}).waitFor();
 const overview=await (await page.request.get(new URL('/api/ai/config',url).href)).json();assert.equal(overview.platformAllowed,true);await adminPage.close();
 await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);});
 await mkdir(resolve('docs/evidence'),{recursive:true});await page.screenshot({path:resolve('docs/evidence/ai-training-test.png'),fullPage:true});assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
 console.log('PASS: AI browser flow with explicitly simulated adapter: encrypted config, test, mistake analysis, recommendations, editable generation, user confirmation, exact practice/exam set, reference revision, no-cost result restoration and administrator permission UI; no external model called');
}catch(error){console.error(error);throw error;}
finally{
 await browser.close();await app.close();for(const id of created){for(const table of ['ai_runs','ai_daily','ai_permissions'])await write(pool,`DELETE FROM ${table} WHERE user_id=?`,[id]);await write(pool,'DELETE FROM ai_settings WHERE owner_id=?',[id]);for(const table of ['question_revisions','attempts','mistakes','exams','imports','questions','libraries','sessions'])await write(pool,`DELETE FROM ${table} WHERE user_id=?`,[id]);await write(pool,'DELETE FROM users WHERE id=?',[id]);}await pool.end();
}

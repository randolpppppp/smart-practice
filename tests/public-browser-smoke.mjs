import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {buildApp} from '../apps/api/dist/app.js';
import {loadDatabase,migrate,write} from '../apps/api/dist/business/db.js';
import {hashPassword} from '../apps/api/dist/business/auth.js';
import {cleanupPublicFixture} from './public-cleanup.mjs';

// Isolated HTTP server; real project database, only disposable fixture accounts.
const {pool,config}=await loadDatabase(process.env.INTEGRATION_CONFIG??resolve('../.smart-practice-secrets/runtime.json'));
const suffix=Date.now().toString(36),ids=[],password='public-ui-password-123',errors=[];
let app,browser;
try{
 await migrate(pool);
 app=await buildApp({pool,config,staticRoot:resolve('apps/web/dist')});
 const url=await app.listen({port:0,host:'127.0.0.1'});
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{})});
 async function account(admin=false){
  const username=`qa_public_ui_${suffix}_${ids.length}`;
  const inserted=await write(pool,'INSERT INTO users(username,password_hash,is_admin) VALUES(?,?,?)',[username,await hashPassword(password),admin]);ids.push(inserted.insertId);
  const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',d=>d.accept());
  await page.goto(url);await page.getByLabel('用户名',{exact:true}).fill(username);await page.getByLabel('密码',{exact:true}).fill(password);await page.getByRole('button',{name:'登录',exact:true}).click();await page.getByRole('heading',{name:'学习概览',exact:true}).waitFor();return page;
 }
 const author=await account(),reader=await account(),admin=await account(true);
 async function post(page,path,data,method='POST'){
  const response=await page.request.fetch(new URL(path,url).href,{method,headers:{'x-requested-with':'smart-practice'},data});assert.equal(response.status(),200,await response.text());return response.json();
 }
 async function get(page,path){const response=await page.request.get(new URL(path,url).href);assert.equal(response.status(),200,await response.text());return response.json();}
 const lib=await post(author,'/api/libraries',{name:'不公开的原始题库名',category:'内部分类',description:'private-bank-description'});
 const data={type:'single',stem:`公共浏览器验收_${suffix}：1+1=?`,options:[{key:'A',text:'2'},{key:'B',text:'3'}],answer:'A',acceptedAnswers:[],answerConfirmed:true,analysis:'加法解析',notes:'private-note-never-published',tags:['数学']};
 const qa=await post(author,`/api/libraries/${lib.id}/questions`,data),qb=await post(author,`/api/libraries/${lib.id}/questions`,{...data,stem:`待退回题_${suffix}`});
 async function contribute(questionIds){
  await author.goto(`${url}/contributions?libraryId=${lib.id}`);await author.getByRole('heading',{name:'我的贡献',exact:true}).waitFor();
  for(const q of questionIds)await author.getByLabel(new RegExp(q===qa.id?'公共浏览器验收_':'待退回题_')).check();
  await author.getByLabel('公开来源 / 原始出处').fill('自编公开验收题');await author.getByLabel('提交说明 / 更新原因').fill('已核对来源与内容');
  await author.getByLabel('我确认有权分享所选内容，并如实填写来源').check();await author.getByLabel(/我同意将所选题目和题库资料提交管理审核/).check();
  await author.getByRole('button',{name:'提交所选题目审核'}).click();await author.getByText(new RegExp(`已提交 ${questionIds.length} 道题`)).waitFor();
 }
 await contribute([qa.id,qb.id]);
 await reader.goto(`${url}/public`);await reader.getByRole('heading',{name:'公共题库',level:1,exact:true}).waitFor();assert.equal((await get(reader,`/api/public/questions?keyword=${suffix}`)).total,0);
 // Create public metadata through the actual administrator forms.
 await admin.goto(`${url}/admin/reviews`);await admin.getByRole('heading',{name:'贡献审核',exact:true}).waitFor();
 const categoryName=`UI分类_${suffix}`,publicName=`UI公共题库_${suffix}`;
 await admin.getByLabel('公共分类名称',{exact:true}).fill(categoryName);await admin.getByRole('button',{name:'创建分类',exact:true}).click();await admin.getByLabel('所属公共分类').selectOption({label:categoryName});
 await admin.getByLabel('公共题库名称',{exact:true}).fill(publicName);await admin.getByLabel('公共题库说明').fill('浏览器实际审核验收');await admin.getByRole('button',{name:'创建公共题库',exact:true}).click();await admin.getByLabel(`${categoryName} / ${publicName}`,{exact:true}).check();
 await admin.getByLabel('审核说明',{exact:true}).fill('人工核对通过');
 const first=admin.locator('article.review-submission').filter({has:admin.getByRole('heading',{name:data.stem,exact:true})});
 await first.getByRole('button',{name:'编辑审核预览'}).click();await admin.getByLabel('答案解析').fill('管理员审核补充解析');await admin.getByRole('button',{name:'保存题目',exact:true}).click();await first.getByRole('button',{name:'通过此题'}).click();await first.waitFor({state:'detached'});
 const second=admin.locator('article.review-submission').filter({has:admin.getByRole('heading',{name:`待退回题_${suffix}`,exact:true})});await admin.getByLabel('审核说明',{exact:true}).fill('请补充题目来源');await second.getByRole('button',{name:'退回此题'}).click();await second.waitFor({state:'detached'});
 assert.equal((await get(author,`/api/questions/${qa.id}`)).analysis,'加法解析');
 // Reader sees exactly one anonymous published question, with no private fields.
 await reader.reload();await reader.getByLabel('搜索公共题干').fill(suffix);await reader.getByRole('button',{name:'搜索',exact:true}).click();await reader.getByRole('heading',{name:data.stem,exact:true}).waitFor();
 const exposed=await get(reader,`/api/public/questions?keyword=${suffix}`);assert.equal(exposed.total,1);const publicId=exposed.items[0].id;assert.equal(exposed.items[0].contributor,'匿名贡献者');for(const secret of ['private-note-never-published','不公开的原始题库名','private-bank-description'])assert.equal(JSON.stringify(exposed).includes(secret),false);
 const card=reader.locator('article.public-question').filter({has:reader.getByRole('heading',{name:data.stem,exact:true})});await card.getByRole('button',{name:'查看答案与解析'}).click();await card.getByText('解析：管理员审核补充解析',{exact:true}).waitFor();await card.getByRole('button',{name:'加入并练习'}).click();await reader.getByRole('heading',{name:'专注练习',exact:true}).waitFor();await reader.getByRole('radio',{name:'A 2',exact:true}).check();await reader.getByRole('button',{name:'提交答案',exact:true}).click();await reader.getByRole('heading',{name:'作答正确',exact:true}).waitFor();
 const local=(await get(reader,`/api/public/questions/${publicId}`)).local;
 // Edit a personal answer through the editor, then verify personal grading.
 await reader.goto(`${url}/libraries?libraryId=${local.libraryId}`);await reader.getByRole('button',{name:'编辑',exact:true}).click();await reader.getByLabel('参考答案（可留空待补充）').fill('B');await reader.getByLabel('个人难点 / 易混淆选项笔记').fill('个人笔记必须保留');await reader.getByLabel('修改原因').fill('个人查证后的修订');await reader.getByRole('button',{name:'保存题目',exact:true}).click();await reader.getByRole('heading',{name:'题目列表',exact:true}).waitFor();
 await reader.goto(`${url}/practice?ids=${local.id}`);await reader.getByRole('radio',{name:'B 3',exact:true}).check();await reader.getByRole('button',{name:'提交答案',exact:true}).click();await reader.getByRole('heading',{name:'作答正确',exact:true}).waitFor();assert.equal((await get(reader,`/api/public/questions/${publicId}`)).data.answer,'A');
 async function publishNext(version){
  await post(author,`/api/questions/${qa.id}`,{data:{...data,analysis:`公共解析第${version}版`},version:version-1,reason:'原贡献者更新'},'PUT');await contribute([qa.id]);
  await admin.reload();await admin.getByLabel(`${categoryName} / ${publicName}`,{exact:true}).check();await admin.getByLabel('审核说明',{exact:true}).fill(`核对公共第${version}版`);await admin.getByRole('button',{name:'通过此题',exact:true}).click();await admin.getByText('已通过，结果已保存。',{exact:true}).waitFor();
 }
 await publishNext(2);
 await reader.goto(`${url}/public`);await reader.getByRole('button',{name:'查看并选择版本',exact:true}).click();await reader.getByRole('region',{name:'当前个人版本'}).waitFor();await reader.getByRole('region',{name:'最新公共版本'}).waitFor();await reader.getByRole('button',{name:'保留个人版本',exact:true}).click();await reader.getByRole('button',{name:'查看并选择版本',exact:true}).waitFor({state:'detached'});assert.equal((await get(reader,`/api/questions/${local.id}`)).answer,'B');
 await publishNext(3);
 await reader.reload();await reader.getByRole('button',{name:'查看并选择版本',exact:true}).click();await reader.getByRole('region',{name:'当前个人版本'}).waitFor();await mkdir('docs/evidence',{recursive:true});await reader.screenshot({path:'docs/evidence/public-version-comparison.png',fullPage:true});
 await reader.getByRole('button',{name:'采用公共版本',exact:true}).click();await reader.getByRole('button',{name:'查看并选择版本',exact:true}).waitFor({state:'detached'});const adopted=await get(reader,`/api/questions/${local.id}`);assert.equal(adopted.answer,'A');assert.equal(adopted.notes,'个人笔记必须保留');assert.equal(adopted.analysis,'公共解析第3版');
 // Verify saved copies also work in an exam, using the current personal version.
 await reader.goto(`${url}/exams?ids=${local.id}`);await reader.getByRole('radio',{name:'A 2',exact:true}).check();await reader.getByRole('button',{name:'交卷并评分'}).click();await reader.getByRole('heading',{name:'作答正确',exact:true}).waitFor();
 await admin.getByLabel('审核状态').selectOption('approved');await admin.getByRole('button',{name:'查看公共发布历史'}).first().click();await admin.getByRole('heading',{name:'公共发布历史',exact:true}).waitFor();assert.equal(await admin.locator('summary').filter({hasText:/公共 v[123]/}).count(),3);await admin.screenshot({path:'docs/evidence/public-review-history.png',fullPage:true});
 await reader.goto(`${url}/public`);await reader.getByRole('heading',{name:data.stem,exact:true}).waitFor();
 for(const width of [1440,1024,600]){await reader.setViewportSize({width,height:1000});assert.equal(await reader.locator('body').evaluate(el=>el.scrollWidth<=innerWidth),true,`overflow at ${width}px`);}
 assert.deepEqual(errors,[]);
 console.log('PASS: public contribution, category/library creation, edited review, partial publication, anonymous privacy, personal grading, keep/adopt versions, notes/history preservation, exam, publication history, responsive layouts; fixture data removed after verification.');
}catch(error){
 if(browser){const contexts=browser.contexts();const page=contexts.at(-1)?.pages().at(-1);if(page){await page.screenshot({path:'/tmp/public-ui-failure.png',fullPage:true});console.error('Form labels:',await page.locator('form label').evaluateAll(labels=>labels.map(label=>label.firstChild?.textContent)));}}
 throw error;
}finally{
 try{await browser?.close();await app?.close();await cleanupPublicFixture(pool,ids);}finally{await pool.end();}
}

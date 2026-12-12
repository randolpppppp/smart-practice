import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {encryptSecret,decryptSecret,publicAddress,validateBaseURL,publicEndpoint} from '../src/ai/security.js';
import {parseModelJSON} from '../src/ai/provider.js';
test('AI secrets use randomized authenticated encryption bound to owner',()=>{
 const key=randomBytes(32);const encrypted=encryptSecret('dummy-unit-test-key',key,1);assert.notEqual(encrypted,encryptSecret('dummy-unit-test-key',key,1));assert.equal(encrypted.includes('dummy-unit-test-key'),false);assert.equal(decryptSecret(encrypted,key,1),'dummy-unit-test-key');assert.throws(()=>decryptSecret(encrypted,key,2));assert.throws(()=>decryptSecret(encrypted,randomBytes(32),1));const parts=encrypted.split(':');parts[3]=(parseInt(parts[3]!.slice(0,2),16)^1).toString(16).padStart(2,'0')+parts[3]!.slice(2);assert.throws(()=>decryptSecret(parts.join(':'),key,1));
});
test('AI endpoint rejects local/metadata/encoded/reserved addresses and unsafe URL forms',()=>{
 for(const host of ['127.0.0.1','10.0.0.1','172.16.1.1','192.168.1.2','169.254.169.254','0.0.0.0','::1','fc00::1','fe80::1','::ffff:127.0.0.1','224.0.0.1','100.64.0.1'])assert.equal(publicAddress(host),false,host);
 assert.equal(publicAddress('8.8.8.8'),true);assert.equal(publicAddress('2606:4700:4700::1111'),true);
 for(const url of ['http://example.com/v1','https://localhost/v1','https://127.1/v1','https://2130706433/v1','https://[::1]/v1','https://user:pass@example.com/v1','https://example.com:444/v1','https://example.com/v1?key=secret','https://example.com/v1#key','https://example.com/v1/chat/completions'])assert.throws(()=>validateBaseURL(url),url);
 assert.equal(validateBaseURL('https://example.com/v1/').href,'https://example.com/v1/chat/completions');
});
test('DNS resolution checks every address and returns a pinned public address',async()=>{
 await assert.rejects(publicEndpoint('https://example.com/v1',async()=>[{address:'127.0.0.1',family:4}]),/已拒绝/);
 await assert.rejects(publicEndpoint('https://example.com/v1',async()=>[{address:'8.8.8.8',family:4},{address:'10.0.0.1',family:4}]),/已拒绝/);
 const result=await publicEndpoint('https://example.com/v1',async()=>[{address:'8.8.8.8',family:4}]);assert.equal(result.address.address,'8.8.8.8');
});
test('model JSON parser handles JSON fence but refuses unstructured output',()=>{
 assert.deepEqual(parseModelJSON('```json\n{"ok":true}\n```'),{ok:true});assert.throws(()=>parseModelJSON('not JSON'),/有效 JSON/);
});

test('Chat adapter sends only explicit credentials, prevents redirects and parses bounded JSON',async()=>{
 const {createChatTransport}=await import('../src/ai/provider.js');const {Response}=await import('undici');
 let called=0;
 const transport=createChatTransport({resolver:async()=>[{address:'8.8.8.8',family:4}],request:async(url,options)=>{
  called++;assert.equal(String(url),'https://example.com/v1/chat/completions');assert.equal(options?.redirect,'error');assert.equal((options?.headers as Record<string,string>).authorization,'Bearer dummy-http-key');
  const request=JSON.parse(options?.body as string);assert.equal(request.model,'test-model');assert.equal(request.max_tokens,64);assert.equal(request.stream,false);assert.equal(request.messages[1].content.includes('dummy-http-key'),false);
  return new Response(JSON.stringify({choices:[{message:{content:'{"ok":true}'}}],usage:{total_tokens:3}}),{status:200});
 }});
 assert.deepEqual(await transport({baseURL:'https://example.com/v1',model:'test-model',apiKey:'dummy-http-key'},'test',{question:'test'},64),{value:{ok:true},tokens:3});assert.equal(called,1);
});
test('Chat adapter never exposes upstream error bodies or retries, and rejects oversize output',async()=>{
 const {createChatTransport}=await import('../src/ai/provider.js');const {Response}=await import('undici');let calls=0;
 const config={baseURL:'https://example.com/v1',model:'test',apiKey:'dummy-error-secret'};
 const transport=createChatTransport({resolver:async()=>[{address:'8.8.8.8',family:4}],request:async()=>{calls++;return new Response(config.apiKey,{status:401});}});
 await assert.rejects(transport(config,'test',{},64),error=>error instanceof Error&&!error.message.includes(config.apiKey)&&error.message.includes('认证'));assert.equal(calls,1);
 const large=createChatTransport({resolver:async()=>[{address:'8.8.8.8',family:4}],request:async()=>new Response('a'.repeat(513*1024))});await assert.rejects(large(config,'test',{},64),/过大/);
});

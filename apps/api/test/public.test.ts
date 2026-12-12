import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publishable,requirePending} from '../src/public/service.js';
test('public snapshots explicitly omit notes, private identifiers and AI run references',()=>{
 const result=publishable({type:'single',stem:'1+1=?',options:[{key:'A',text:'2'},{key:'B',text:'3'}],answer:'A',acceptedAnswers:[],answerConfirmed:true,analysis:'加法',notes:'private-secret-note',tags:['数学'],answerOrigin:'ai',aiRunId:999,user_id:987,libraryId:456});
 assert.equal(result.notes,'');assert.equal('aiRunId' in result,false);assert.equal('libraryId' in result,false);assert.equal('user_id' in result,false);assert.equal(result.answerOrigin,'ai');
});
test('review state transition only allows a pending submission to be processed',()=>{
 assert.doesNotThrow(()=>requirePending('pending'));for(const status of ['approved','rejected','returned','withdrawn'])assert.throws(()=>requirePending(status),/已经处理/);
});

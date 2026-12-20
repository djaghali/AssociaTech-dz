const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let mode='demo', sent=[], queued=[], prompts=0;
const user={role:'INSPECTION',wilaya:'04',username:'test-ins'};
const window={currentUser:user,AT_CONFIG:{staticBridgeUrl:'https://example.invalid/exec',demoBridgeKey:'ATDZ-PAGES-DEMO-V1'},AT_UTILS:{uid:()=> 'MAIL-NOTICE-TEST',roleLabel:()=> 'role'},AT_PERMS:{getSettings:()=>({})},AT_STATE:{enqueueSyncOp:op=>queued.push(op)},UI:{formModal:async()=>{prompts++;return null}}};
const ctx=vm.createContext({window,console,fetch:async(url,opt)=>{const req=JSON.parse(opt.body);sent.push(req);return {ok:true,json:async()=>req.action==='noticeRouting'?{ok:true,mode}:{ok:true,mailSent:true}}}});
vm.runInContext(fs.readFileSync('js/email-bridge.js','utf8'),ctx);
(async()=>{
  const M=window.AT_MAIL;
  const target={routeKind:'association',email:'example@example.com',recipient:{kind:'association',id:'club-test',wilaya:'04'}};
  assert.equal((await M.sendMail('محضر تجريبي','خلاصة',target,'PV_ACCREDITED',{reportId:'ARC-TEST'})).ok,true);
  assert.equal(sent.at(-1).action,'demoBridge'); assert.equal(sent.at(-1).operation,'notice');
  assert.equal(sent.at(-1).reportId,'ARC-TEST');assert.equal(sent.at(-1).demoKey,'ATDZ-PAGES-DEMO-V1');
  assert.equal((await M.sendMail('طعن','قرار',{routeKind:'appeal',recipient:{kind:'appeal',id:'APP-1',assocId:'club-test',wilaya:'04'}},'APPEAL_DECISION')).ok,true);
  assert.equal(sent.at(-1).routeKind,'members');
  assert.equal((await M.bridgePost({type:'FILE',routeKind:'association'})).ok,true);
  assert.equal(sent.at(-1).operation,'upload');
  assert.equal((await M.bridgeGet({action:'file',id:'F-1'})).ok,true);
  assert.equal(sent.at(-1).operation,'file');assert.equal(prompts,0);
  assert.equal((await M.bridgeGet({action:'inbox'})).error,'BRIDGE_SESSION_REQUIRED');
  assert.equal((await M.noticeSettings()).error,'BRIDGE_SESSION_REQUIRED');
  window.currentUser={role:'ADMIN-ALL',username:'admin',wilaya:'04'};
  assert.equal((await M.sendMail('x','y',target)).error,'MAIL_DISABLED');
  window.currentUser=user;mode='registered';
  assert.equal((await M.sendMail('x','y',target)).error,'BRIDGE_SESSION_REQUIRED');assert.equal(prompts,1);assert.equal(queued.length,1);
  window.AT_CONST={NATIONAL_ROLES:['ADMIN-ALL','MJS-MINISTER','MJS-ADMIN']};
  window.state={files:[
    {id:'inspection-to-bureau',fromUser:'ins-user',fromEntityId:'inspection-04',fromRole:'INSPECTION',toKey:'ent:bureau-04',wilaya:'04'},
    {id:'inspection-private',fromUser:'ins-user',fromEntityId:'inspection-04',fromRole:'INSPECTION',toKey:'central',wilaya:'04'},
    {id:'central-to-bureau',fromUser:'mjs-user',fromRole:'MJS-ADMIN',toKey:'ent:bureau-04',wilaya:'04'},
    {id:'forwarded',fromUser:'mjs-user',fromRole:'MJS-ADMIN',toKey:'central',sharedWith:['ent:bureau-04'],wilaya:'04'}
  ]};
  window.currentUser={role:'DJS-BUREAU',username:'bureau-user',entityId:'bureau-04',wilaya:'04'};
  assert.deepEqual(M.visibleFiles().map(file=>file.id).sort(),['central-to-bureau','forwarded','inspection-to-bureau']);
  assert.equal(M.isFileReceivedByCurrentUser(window.state.files[0]),true);
  assert.equal(M.isFileSentByCurrentUser(window.state.files[0]),false);
  window.currentUser={role:'INSPECTION',username:'ins-user',entityId:'inspection-04',wilaya:'04'};
  assert.deepEqual(M.visibleFiles().map(file=>file.id).sort(),['inspection-private','inspection-to-bureau']);
  assert.equal(M.isFileSentByCurrentUser(window.state.files[0]),true);
  window.currentUser={role:'MJS-MINISTER',username:'minister',wilaya:'00'};
  assert.deepEqual(M.visibleFiles().map(file=>file.id).sort(),['central-to-bureau','forwarded','inspection-private']);
  console.log('PASS: demo mail/file bridge, registered grants, and sender/recipient mailbox separation');
})().catch(e=>{console.error(e);process.exitCode=1});

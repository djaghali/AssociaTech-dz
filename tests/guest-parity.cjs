const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const window={},web=vm.createContext({window,console});
for(const part of ['config','state']) vm.runInContext(fs.readFileSync('js/'+part+'.js','utf8'),web);
const server=vm.createContext({PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})}});
vm.runInContext(fs.readFileSync('apps-script/Code.gs','utf8'),server);
const meeting={guestProofRequired:true};
const guests=[{guestOnly:true},{category:'NON_VOTING'},...[...window.AT_CONST.NON_VOTING_TITLES,'طالب انخراط','مدعو','المحضر القضائي','مسؤول الأمن'].map(position=>({position:' '+position+' '}))];
for(const fields of guests){
  const person={name:'Synthetic',category:'GENERAL',paid:true,...fields};
  assert.equal(window.AT_STATE.isGuest(person),true);
  assert.equal(server.clubGuest_(person),true);
  assert.equal(window.AT_STATE.calculateQuorum([person]).paidVotingCount,0);
  for(const check of [window.AT_UTILS.canAttend,server.canAttend]){
    assert.equal(check(person,meeting,{}),false);
    const proven={...person,nin:'990000000000000002',position:'مدعو',proofFileId:'proof'};
    assert.equal(check(proven,{...meeting,attachments:[{id:'proof',category:'إثبات الصفة'}]},{}),true);
    assert.equal(check({category:'GENERAL',position:'عضو جمعية عامة',paid:true},meeting,{}),true);
  }
}
console.log('Guest classification, proof and quorum parity OK');

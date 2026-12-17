const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const window={AT_PERMS:{getSettings:()=>({quorumNumerator:2,quorumDenominator:3})}};
const ctx=vm.createContext({window,console,Date,JSON,localStorage:{getItem:()=>null,setItem:()=>{}},crypto:{randomUUID:()=> 'test-device'}});
vm.runInContext(fs.readFileSync('js/state.js','utf8'),ctx);
const q=window.AT_STATE.calculateQuorum;
const members=[...Array.from({length:10},()=>({category:'GENERAL',paid:true})),{category:'GENERAL',paid:false},{category:'NON_VOTING',paid:true}];
assert.equal(q({members,convocationRound:1}).quorumRequired,7);
assert.equal(q({members,convocationRound:2}).quorumRequired,1);
assert.equal(q({members:[],convocationRound:1}).quorumRequired,1);
// Executive board: exclude from ballots in both AGO and AGEx by default, not the quorum.
const {executiveVoteAllowed:allow,eligibleAgendaVoters:cap}=window.AT_STATE;
const roster=[{category:'EXECUTIVE',paid:true,signed:true},{category:'GENERAL',paid:true,signed:true},{category:'GENERAL',paid:false,signed:true},{category:'NON_VOTING',paid:true,signed:true}];
for(const type of ['AGO','AGEx']){
  assert.equal(allow(type,'التقرير المالي',{}),false);
  assert.equal(cap(roster,type,'التقرير المالي',{}),1);
}
assert.equal(q({members:roster,convocationRound:1}).paidVotingCount,2);
assert.equal(q({members:roster,convocationRound:1}).quorumRequired,2);
assert.equal(cap(roster,'AGE','انتخاب',{}),2);
const policy={executiveVotePolicy:{AGO:{defaultAllowed:false,allowTitles:{0:'اقتراح برنامج'},denyTitles:[]},AGEx:{defaultAllowed:true,allowTitles:['سحب الثقة'],denyTitles:['سحب الثقة']}}};
assert.equal(allow('AGO',' [إلزامي] اقتراح   برنامج ',policy),true);
assert.equal(allow('AGEx','اقتراح برنامج',policy),true);
assert.equal(allow('AGEx','سحب الثقة',policy),false);
assert.equal(allow('AGO','سحب الثقة',policy),false);
assert.equal(cap(roster,'AGO','اقتراح برنامج',policy),2);
assert.equal(cap(roster,'AGEx','سحب الثقة',policy),1);
console.log('PASS: executive ballot rule per type and title, deny wins, quorum unchanged');
window.AT_UTILS.getDeviceId=()=> 'test-device';
vm.runInContext(fs.readFileSync('js/firebase-sync.js','utf8').replace('    getLastSyncTime,','    mergeArchiveSnapshot, mergeFieldReports, mergeClubSnapshot, getLastSyncTime,'),ctx);
const base={id:'DOS-1',assocId:'ASS-1',wilaya:'04',repId:'REP-1',status:'APPROVED',convocationRound:2,repSession:{codeHash:'a'.repeat(64)}};
window.state={associations:[],dossiers:[base],results:[],fieldReports:[],archive:[],candidates:[],appeals:[]};
const snap=(x)=>({exists:()=>true,key:x.id,val:()=>x});
const old={id:'OLD',dossierId:base.id,assocId:base.assocId,wilaya:'04',repId:base.repId,convocationRound:1,documentKind:'NO_QUORUM',dossierStatus:'POSTPONED'};
const newReport={...old,id:'NEW',convocationRound:2,documentKind:'PV',dossierStatus:'HELD',sessionId:'RS-'+'a'.repeat(32)};
const merge=window.AT_SYNC.mergeFieldReports;
merge(snap(old));assert.equal(window.state.dossiers[0].status,'APPROVED');assert.equal(window.state.results.length,0);
merge(snap(newReport));assert.equal(window.state.dossiers[0].status,'HELD');assert.equal(window.state.results[0].id,'NEW');
window.state.dossiers[0].status='ARCHIVED';window.state.archive=[{pvId:'NEW'}];
merge(snap({...newReport,updatedAt:'2099-01-01T00:00:00Z'}));assert.equal(window.state.dossiers[0].status,'ARCHIVED');
window.state.dossiers=[];window.state.results=[];window.state.archive=[];window.state.fieldReports=[];
merge(snap({...newReport,id:'FIRST',updatedAt:'2099-01-01T00:00:00Z'}));assert.equal(window.state.results.length,0);
window.AT_SYNC.mergeClubSnapshot(snap({id:'ASS-1',clubId:'ASS-1',club:{id:'ASS-1'},dossiers:[base],updatedAt:'2099-01-01T00:00:00Z'}));
assert.equal(window.state.dossiers[0].status,'HELD');assert.equal(window.state.results[0].id,'FIRST');
console.log('PASS: quorum 2/3, second round minimum 1, zero eligible blocked, stale reports ignored, archive protected, report-before-club replay');

// Corrections may arrive while an offline correction is awaiting upload.
const archiveRow={id:"ARC-ORIG",wilaya:"04",updatedAt:"2026-12-17T10:00:00Z",presentCount:10,corrections:{"COR-A":{id:"COR-A"}}};
window.state.archive=[archiveRow];
window.AT_SYNC.mergeArchiveSnapshot(snap({...archiveRow,corrections:{"COR-B":{id:"COR-B"}}}));
assert.deepEqual(Object.keys(window.state.archive[0].corrections).sort(),["COR-A","COR-B"]);
assert.equal(window.state.archive[0].presentCount,10);
assert.equal(window.state.archive.length,1);
window.AT_STATE.markSessionDirty({correctionId:"COR-A",audit:true});
const dirty=window.AT_STATE.normalizeDirty(JSON.parse(JSON.stringify(window.state.sessionDirty)));
assert.equal(dirty.correctionIds[0],"COR-A");
assert.equal(dirty.archive,false);
assert.equal(dirty.governance,false);
console.log("PASS: remote and offline corrections coexist without replacing the original");

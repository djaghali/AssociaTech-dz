const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const window={};
const c=vm.createContext({window,console,Date,JSON,localStorage:{getItem:()=>null,setItem:()=>{}},crypto:{randomUUID:()=> 'test-device'}});
for(const f of ['config','permissions','seed','state'])vm.runInContext(fs.readFileSync('js/'+f+'.js','utf8'),c);
const {DEMO_MODELS,CASES,build}=window.AT_SEED,S=window.AT_STATE;
assert.equal(Object.keys(DEMO_MODELS).length,18);
for(const [id,m] of Object.entries(DEMO_MODELS)){
 const s=build(id);window.state=s;
 assert.equal(new Set(s.associations.map(a=>a.wilaya)).size,m.wilayaLimit);
 assert.ok(s.associations.some(a=>a.wilaya==='04'));
 assert.ok(s.accounts.some(a=>a.role==='MJS-MINISTER'));assert.ok(s.accounts.some(a=>a.role==='MJS-ADMIN'));
 assert.equal(new Set(s.associations.map(a=>a.id)).size,s.associations.length);
 assert.equal(new Set(s.dossiers.map(d=>d.id)).size,s.dossiers.length);
 assert.ok(m.cases.every(k=>s.associations.some(a=>a.wilaya==='04'&&a.modelCase===k)));
 for(const d of s.dossiers){
   assert.ok(s.associations.some(a=>a.id===d.assocId&&a.wilaya===d.wilaya));assert.ok(s.representatives.some(r=>r.id===d.repId&&r.wilaya===d.wilaya&&r.status==='APPROVED'));
   const plan=S.ballotPlan(d,s.candidates,(t,x)=>S.executiveVoteAllowed(t,x,s.settings));
   if(d.type==='AGE'){assert.equal(plan.find(x=>x.kind==='EXECUTIVE').seats,d.executiveSeats);assert.equal(plan.find(x=>x.kind==='PRESIDENT').candidates.length,d.modelCase==='BIO_APPEAL'?1:2);}
   if(d.modelCase==='AUDITOR')assert.equal(plan.find(x=>x.kind==='AUDITOR').candidates.length,4);
   if(d.modelCase==='ZERO')assert.equal(S.calculateQuorum(d).paidVotingCount,0);
   if(d.modelCase==='SECOND')assert.equal(S.calculateQuorum(d).paidVotingCount,1);
   if(d.modelCase==='APPEAL')assert.equal(S.hasPendingAgeAppeal(d.assocId,d.id),true);
 }
 for(const r of s.results){assert.ok(s.dossiers.some(d=>d.id===r.dossierId));assert.equal(r.quorumMet,r.presentCount>=r.quorumRequired);}
 for(const a of s.archive){assert.ok(s.results.some(r=>r.id===a.pvId&&r.accredited));}
 assert.ok(s.files.length===0&&s.pendingQueue.length===0);
 assert.equal(new Set(s.accounts.map(a=>a.code)).size,s.accounts.length);
 console.log(id,m.wilayaLimit,'wilayas',s.associations.length,'associations',s.dossiers.length,'dossiers');
}
assert.equal(DEMO_MODELS.MODEL_13.cases.length,Object.keys(CASES).filter(k=>!k.startsWith("LOAD_")).length);
console.log('PASS: 18 models, scenario coverage, geographic and role scope, Q3 ballot plans and mock report coherence');

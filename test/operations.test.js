const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createTaskStore}=require('../src/taskStore');
const {operationsReport}=require('../scripts/operations-report');

test('operations report keeps denominators and recovery separate without exposing task contents',()=>{
 const db=new DatabaseSync(':memory:');createTaskStore({db});
 const now=Date.parse('2026-11-27T08:00:00Z');
 const insert=(id,status,attempts,extras={},days=0)=>{
  const createdAt=new Date(now-days*86400000).toISOString();
  db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)').run(id,'private-owner','fingerprint',status,createdAt,createdAt,JSON.stringify({
   status,rawProduct:{title:'private-product',source:{type:extras.manual?'manual':'amazon_html'}},
   manualText:extras.manual?'private-input':'',result:{vision:{status:extras.vision||'disabled'}},
   diagnostics:{attempts},error:extras.error?{code:extras.error}:null
  }));
 };
 const request=(status,purpose='generation')=>({number:1,status,purpose,mode:'text',durationMs:20,...(status==='failed'?{error:{code:'MODEL_UNAVAILABLE'}}:{})});
 const attempt=(status,requests,collection={mode:'automatic',status:'passed'})=>({number:1,status,requests,modelCalls:requests.length,collection});
 try{
  insert('direct','completed',[attempt('completed',[request('passed')])]);
  insert('repaired','completed',[attempt('completed',[request('failed'),request('passed','repair')])]);
  insert('recovered','completed',[attempt('failed',[request('failed')]),{...attempt('completed',[request('passed')]),number:2}]);
  insert('failed','failed',[attempt('failed',[])],{error:'MODEL_UNAVAILABLE'});
  insert('manual','completed',[attempt('completed',[request('passed')],{mode:'manual',status:'passed'})],{manual:true});
  insert('active','running',[attempt('running',[request('started')])]);
  insert('legacy','completed',[]);
  insert('expired','completed',[],{},8);
  const report=operationsReport(db,{now});
  assert.equal(report.tasks.submitted,7);assert.equal(report.tasks.settled,6);
  assert.equal(report.tasks.firstAttemptCompleted,3);
  assert.equal(report.tasks.firstRequestCompleted,2);
  assert.equal(report.tasks.completedAfterTaskRetry,1);
  assert.equal(report.tasks.manualInput,1);
  assert.equal(report.tasks.missingAttemptDiagnostics,1);
  assert.equal(report.tasks.firstRequestOutcomeUnknown,1);
  assert.equal(report.tasks.firstRequestRateDenominator,5);
  assert.equal(report.tasks.firstRequestCompletionRate,2/5);
  assert.equal(report.requests.started,1);assert.equal(report.requests.repair,1);
  assert.equal(report.requests.failed,2);
  assert.equal(report.failures.task.MODEL_UNAVAILABLE,1);
  assert.ok(!JSON.stringify(report).includes('private-'));
  assert.equal(report.latency.p95Ms,null);
 }finally{db.close();}
});

test('operations report handles an empty database and never invents success rates',()=>{
 const db=new DatabaseSync(':memory:');createTaskStore({db});
 try{
  const report=operationsReport(db);
  assert.equal(report.tasks.submitted,0);assert.equal(report.tasks.firstRequestCompletionRate,null);
  assert.equal(report.latency.samples,0);
 }finally{db.close();}
});

test('legacy completed tasks without call diagnostics have an unknown rate',()=>{
 const db=new DatabaseSync(':memory:');const store=createTaskStore({db});
 try{
  const at=new Date().toISOString();
  store.insert({id:'legacy',status:'completed',createdAt:at,updatedAt:at,diagnostics:{attempts:[{status:'completed',modelCalls:1}]}},'owner','fp');
  const report=operationsReport(db);
  assert.equal(report.tasks.firstRequestCompletionRate,null);
  assert.equal(report.tasks.firstRequestOutcomeUnknown,1);
 }finally{db.close();}
});

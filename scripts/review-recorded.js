// Offline regression on recorded real outputs. No network and no model calls.
const fs=require('node:fs');
const path=require('node:path');
const {auditScript}=require('../src/contentQuality');
const root=path.resolve(__dirname,'..');
const sources=['live-2026-11-27T06-28-58-826Z.json','live-2026-11-27T06-38-05-258Z.json','live-2026-11-27T06-38-15-522Z.json'];
const rows=[];
for(const source of sources){
 const report=JSON.parse(fs.readFileSync(path.join(root,'docs/validation',source)));
 for(const sample of report.samples.filter(sample=>sample.result)){
  const result=sample.result;
  const product={...sample.rawProduct,visualConflicts:result.vision?.conflicts||[]};
  const scripts=[{role:'main',script:result.videoScript},...(result.hooks||[]).map(h=>({role:h.id,script:h.script}))];
  rows.push({source,asin:sample.asin,scripts:scripts.map(({role,script})=>({role,
   passed:auditScript(script,product).qualityCheck.passed,
   failedChecks:auditScript(script,product).qualityCheck.hardChecks.filter(c=>!c.passed).map(c=>c.id)}))});
 }
}
const later=JSON.parse(fs.readFileSync(path.join(root,'docs/validation/stability-live.json')));
const quality=auditScript(later.script); // Narration rule needs no fabricated product evidence.
rows.push({source:'stability-live.json',asin:later.asin,scope:'narration-rule-only; no raw product in this summary',
 scripts:[{role:'main',passed:quality.qualityCheck.hardChecks.find(c=>c.id==='narration').passed,
  failedChecks:quality.qualityCheck.hardChecks.filter(c=>c.id==='narration'&&!c.passed).map(c=>c.id)}]});
const report={at:new Date().toISOString(),scope:'Offline checks on unchanged recorded real outputs; no human review, no new model or image call. Mixed scopes are stated per row.',
 records:rows.length,scriptChecks:rows.reduce((sum,row)=>sum+row.scripts.length,0),
 rejected:rows.flatMap(row=>row.scripts).filter(script=>!script.passed).length,rows};
fs.writeFileSync(path.join(root,'docs/validation/content-replay.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));

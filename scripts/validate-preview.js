// Real temporary HTTPS deployment verification. Cookies stay in memory.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');
const { verifyExportContent } = require('./verify-export-content');
const root = path.resolve(__dirname, '..');
const explicitBase = process.argv.find(arg=>arg.startsWith('--base='))?.slice(7);
const log = explicitBase ? '' : fs.readFileSync(path.join(root,'artifacts/local-preview/ssh.stdout.log'),'utf8');
const base = explicitBase || [...log.matchAll(/https:\/\/[a-z0-9-]+\.app\.lhr\.life/g)].at(-1)?.[0];
assert.ok(base, 'Tunnel URL missing');
const parsedBase = new URL(base);
assert.ok(parsedBase.protocol==='https:' && /\.(?:trycloudflare\.com|app\.lhr\.life)$/.test(parsedBase.hostname)
 && !parsedBase.username && !parsedBase.password && !parsedBase.port && parsedBase.pathname==='/' && !parsedBase.search && !parsedBase.hash,
 'Expected a credential-free supported temporary HTTPS origin');
const report = { startedAt: new Date().toISOString(), base, mode: process.argv.includes('--generate')?'real_generation':'read_only', checks:{}, transportFailures:[] };
const output = path.join(root, `artifacts/local-preview/verification-${report.startedAt.replace(/[:.]/g,'-')}.json`);
const save = () => fs.writeFileSync(output,JSON.stringify(report,null,2));
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
const safeError = error => ['ECONNRESET','ETIMEDOUT','ECONNREFUSED','ENOTFOUND','UND_ERR_CONNECT_TIMEOUT'].find(code=>String(error.message).includes(code))
 || (error.name==='TimeoutError'?'TIMEOUT':error.name==='AssertionError'?'VALIDATION_FAILED':'REQUEST_FAILED');
async function get(context,url){
 for(let attempt=1;attempt<=3;attempt++){
  try{return await context.request.get(url,{timeout:15000});}
  catch(error){report.transportFailures.push({method:'GET',attempt,code:safeError(error)});save();if(attempt===3)throw error;await pause(700);}
 }
}
(async()=>{
 const health=await fetch(base+'/api/health',{signal:AbortSignal.timeout(20000)});
 report.stage='health';
 assert.equal(health.status,200); assert.equal((await health.json()).ok,true); report.checks.health=true;
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'});
 try {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const page=await context.newPage(); const pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  report.stage='browser_home';save();
  const home=await page.goto(base,{waitUntil:'networkidle',timeout:45000});
  report.homeStatus=home.status();save();
  assert.equal(home.status(),200); await page.locator('#product-url').waitFor();
  const cookies=await context.cookies(base);
  const session=cookies.find(c=>c.name==='product_session');
  report.stage='session';save();
  assert.ok(session?.httpOnly&&session.secure&&session.sameSite==='Strict');
  report.checks.secureSession=true;
  const config=await get(context,base+'/api/config');
  const configuration=await config.json(); assert.ok(configuration.modelConfigured);
  report.checks.modelConfigured=true; report.checks.visionEnabled=configuration.visionEnabled;
  const ownHistory=await get(context,base+'/api/tasks'); assert.equal(ownHistory.status(),200);
  report.checks.historyAccess=true; save();
  if(process.argv.includes('--generate')){
   report.stage='submit';save();
   const start=Date.now();
   const created=await context.request.post(base+'/api/tasks',{data:{url:'https://www.amazon.com/dp/B0FHJT1GML'},timeout:25000});
   assert.equal(created.status(),202); const admission=await created.json();assert.equal(admission.reused,false);
   const id=admission.task.id; let task=admission.task;report.admittedTaskId=id;save();
   report.stage='poll';save();
   while(['queued','running'].includes(task.status)){
    assert.ok(Date.now()-start<240000,'Task observation deadline exceeded');
    await pause(2000);const next=await get(context,base+'/api/tasks/'+id);
    assert.equal(next.status(),200);task=(await next.json()).task;
   }
   report.task={id,status:task.status,code:task.error?.code||null,elapsedMs:Date.now()-start,
    modelCalls:task.diagnostics.totalModelCalls,vision:task.result?.vision?.status||null,
    requests:task.diagnostics.attempts.flatMap(a=>a.requests||[]).map(r=>({status:r.status,purpose:r.purpose,
     error:r.error?{code:r.error.code,phase:r.error.phase,networkCode:r.error.networkCode}:null}))};
   save(); assert.equal(task.status,'completed','Actual business generation failed');
   report.stage='content';save();
   assert.ok(task.result.qualityCheck.passed);assert.ok(task.result.videoScriptLength<=150);
   report.task.characters=task.result.videoScriptLength;
   assert.equal(task.result.hooks.length,3);
   assert.equal(task.rawProduct.source.identity.status,'verified');
   assert.equal(task.result.storyboard.map(s=>s.spokenLine).join(''),task.result.videoScript);
   report.checks.content=true;report.checks.exports={};
   for(const format of ['text','markdown','json']){
    report.stage='export_'+format;save();
    const exported=await get(context,`${base}/api/tasks/${id}/export?format=${format}`);
    assert.equal(exported.status(),200);assert.ok(verifyExportContent(format,await exported.text(),task.result.videoScript));
    report.checks.exports[format]=true;
   }
   const other=await browser.newContext();
   report.stage='isolation';save();
   try{const isolated=await get(other,base+'/api/tasks/'+id);assert.equal(isolated.status(),404);report.checks.isolation=true;}
   finally{await other.close();}
   report.stage='browser_restore';save();
   await page.reload({waitUntil:'networkidle'});
   await page.locator(`.history-row[data-id="${id}"] .history-item`).click();
   await page.locator('.script').waitFor();
   assert.equal(await page.locator('.script').textContent(),task.result.videoScript);report.checks.restored=true;
   await page.screenshot({path:path.join(root,'artifacts/local-preview/desktop.png'),fullPage:true});
   await page.setViewportSize({width:390,height:844});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));report.checks.mobileFits=true;
   await page.screenshot({path:path.join(root,'artifacts/local-preview/mobile.png'),fullPage:true});
  }
  assert.deepEqual(pageErrors,[]);report.checks.pageErrors=pageErrors;
 }finally{await browser.close();}
 report.finishedAt=new Date().toISOString();report.ok=true;save();console.log(JSON.stringify(report));
})().catch(error=>{report.ok=false;report.error=safeError(error);report.finishedAt=new Date().toISOString();save();console.error(JSON.stringify(report));process.exitCode=1;});

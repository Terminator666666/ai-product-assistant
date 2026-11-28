// Explicit opt-in for paid generation: node scripts/validate-live.js --generate
require('dotenv').config();
const fs=require('node:fs');
const path=require('node:path');
const {fetchAmazonProduct}=require('../src/amazonFetcher');
const {analyzeProductWithLlm}=require('../src/llmAnalyzer');
const samples=[
 {asin:'B09B8V1LZ3',category:'智能音箱'}, {asin:'B0CXT9RSGQ',category:'户外家具'},
 {asin:'B00004OCIP',category:'厨房工具'}, {asin:'B003ELVLKU',category:'办公外设'},
 {asin:'B00NHQFA1I',category:'玩具'}, {asin:'B00TTD9BRC',category:'个人护理'}
];
const generate=process.argv.includes('--generate');
const vision=process.argv.includes('--vision');
const from=process.argv.find(a=>a.startsWith('--from='))?.slice(7);
const chosen=process.argv.find(a=>a.startsWith('--asin='))?.slice(7);
const output=path.resolve('docs/validation',`live-${new Date().toISOString().replace(/[:.]/g,'-')}.json`);
fs.mkdirSync(path.dirname(output),{recursive:true});
const report={startedAt:new Date().toISOString(),environment:'local Windows Node '+process.version,model:process.env.LLM_MODEL,visionRequested:vision,mode:generate?'collection_and_generation':'collection_only',samples:[]};
const previous=from?JSON.parse(fs.readFileSync(from,'utf8')).samples:[];
function save(){fs.writeFileSync(output,JSON.stringify(report,null,2));}
async function run(sample){
 const start=Date.now();
 const item={...sample,url:`https://www.amazon.com/dp/${sample.asin}`};
 report.samples.push(item);save();
 try{
  item.rawProduct=previous.find(p=>p.asin===sample.asin)?.rawProduct||await fetchAmazonProduct(item.url,sample.asin,{signal:AbortSignal.timeout(55000)});
  item.collection={ok:true,elapsedMs:Date.now()-start};
  console.log(JSON.stringify({asin:sample.asin,phase:'collection',ok:true,title:item.rawProduct.title,elapsedMs:item.collection.elapsedMs}));save();
  if(generate){
   const begun=Date.now();
   item.requests=[];
   try{
    item.result=await analyzeProductWithLlm(item.rawProduct,undefined,{signal:AbortSignal.timeout(180000),deadlineAt:begun+180000,visionEnabled:vision,
      onCallEvent:event=>{const index=item.requests.findIndex(r=>r.number===event.number);if(index<0)item.requests.push(event);else item.requests[index]=event;save();}});
    item.generation={ok:true,elapsedMs:Date.now()-begun};
    console.log(JSON.stringify({asin:sample.asin,phase:'generation',ok:true,elapsedMs:item.generation.elapsedMs,length:item.result.videoScriptLength,vision:item.result.vision.status,calls:item.result.usage.calls}));
   }catch(error){item.generation={ok:false,elapsedMs:Date.now()-begun,code:error.code,error:error.message};item.usage=error.usage;console.log(JSON.stringify({asin:sample.asin,phase:'generation',...item.generation}));}
  }
 }catch(error){item.collection={ok:false,elapsedMs:Date.now()-start,code:error.code,error:error.message};console.log(JSON.stringify({asin:sample.asin,phase:'collection',...item.collection}));}
 save();
}
(async()=>{
 const pending=samples.filter(s=>!chosen||s.asin===chosen);
 let index=0;
 await Promise.allSettled(Array.from({length:2},async()=>{while(index<pending.length)await run(pending[index++]);}));
 report.finishedAt=new Date().toISOString();save();console.log('REPORT '+output);
})();

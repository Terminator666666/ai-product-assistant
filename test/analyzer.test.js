const test=require('node:test');
const assert=require('node:assert/strict');
const {analyzeProductWithLlm,callChatCompletion}=require('../src/llmAnalyzer');
const {enrichProduct}=require('../src/productEvidence');
const {attachReviewEvidence,normalizeReviewImport}=require('../src/reviewEvidence');
const product={asin:'B0CXT9RSGQ',title:'Foldable Camping Chair',category:'Outdoors',price:'$59.99',features:['Foldable sun shade','Cup holder'],specs:{Weight:'2.5kg'},imageUrl:'https://m.media-amazon.com/images/I/chair.jpg'};
const script='户外看球总被太阳晒？这把露营椅自带折叠遮阳棚，水杯可以放在杯架里。先核对尺寸和重量，再看看是否适合你的出行。';
function reply(){
 const starts=['户外看球总被太阳晒？','水杯总没地方放？','露营想找个遮阴座位？'];
 const shot=text=>[{spokenLine:text,visual:'建议展示遮阳棚展开',caption:'户外遮阴',evidenceIds:['F4']}];
 return {productInfo:{name:'折叠露营椅',price:'$9.99',specifications:['承重999kg']},
  productAnalysis:{positioning:'为户外看球人群提供座位与遮阴。',targetUsers:'户外看球的人',useScenarios:'看球休息时展开遮阳棚',painPoints:'坐下后缺少遮阴位置',sellingPoints:'可折叠遮阳棚与杯架',prioritizedSellingPoints:[{feature:'可折叠遮阳棚',benefit:'提供遮阴',scenario:'户外看球',evidenceIds:['F4']}]},
  videoScript:script,storyboard:shot(script),
  hooks:['scene','problem','detail'].map((id,i)=>{
   const text=script.replace(starts[0],starts[i]);
   return {id,angle:['看球','随手收纳','遮阳结构'][i],spokenLine:starts[i],visual:'建议展示遮阳棚展开',caption:'户外遮阴',reason:'回应户外看球情境',evidenceIds:['F4'],script:text,storyboard:shot(text)};
  })};
}
test('empty model outputs are repaired at most once then rejected',async()=>{
 let calls=0;
 await assert.rejects(()=>analyzeProductWithLlm(product,async()=>{calls++;return JSON.stringify({productInfo:{},productAnalysis:{},videoScript:''});}),/结构|文案|结果|检查/);
 assert.equal(calls,2);
});
test('source price and specifications cannot be overwritten by the model',async()=>{
 const out=await analyzeProductWithLlm(product,async()=>JSON.stringify(reply()));
 assert.equal(out.productInfo.price,'$59.99');
 assert.ok(!JSON.stringify(out.productInfo.specifications).includes('999'));
 assert.equal(out.reviewAnalysis.status,'not_provided');
 assert.equal(out.vision.status,'disabled');
 assert.ok(out.videoScriptLength<=150);
});
test('malformed JSON is repaired within the same two-call budget',async()=>{
 let calls=0;
 const out=await analyzeProductWithLlm(product,async()=>++calls===1?'not json':JSON.stringify(reply()));
 assert.equal(calls,2);assert.equal(out.usage.calls,2);
});
test('overlong copy is rewritten as a complete grounded result, not silently truncated',async()=>{
 let calls=0;
 const out=await analyzeProductWithLlm(product,async()=>JSON.stringify(++calls===1?{...reply(),videoScript:'露营想找个座位？'+'这把椅子可以折叠。'.repeat(20)}:reply()));
 assert.equal(calls,2);assert.equal(out.videoScript,script);
});
test('vision receives actual image content when enabled and is honestly reported',async()=>{
 let messages;
 const out=await analyzeProductWithLlm(product,async m=>{messages=m;return JSON.stringify({...reply(),visionObservations:[{observation:'图片中可见杯架',evidenceIds:['IMAGE1']}]});},{visionEnabled:true,imageLoader:async()=>({url:'data:image/jpeg;base64,/9j/AA==',bytes:4})});
 const content=messages[1].content;
 assert.ok(Array.isArray(content));assert.ok(content.some(p=>p.type==='image_url'));
 assert.equal(out.vision.status,'analyzed');
});
test('numeric performance and invented references are not accepted as image observations',async()=>{
 const out=await analyzeProductWithLlm(product,async()=>JSON.stringify({...reply(),visionObservations:[{observation:'承重999kg',evidenceIds:['IMAGE1']},{observation:'杯架',evidenceIds:['FAKE']},{observation:'可以放进洗碗机清洗',evidenceIds:['IMAGE1']},{observation:'使用食品级硅胶',evidenceIds:['IMAGE1']},{observation:'隔热效果出色',evidenceIds:['IMAGE1']}]}),{visionEnabled:true,imageLoader:async()=>({url:'data:image/jpeg;base64,/9j/AA=='})});
 assert.equal(out.vision.status,'unavailable');assert.deepEqual(out.vision.observations,[]);
});
test('an image-rejecting provider falls back to text inside the two-call budget',async()=>{
 let calls=0;
 const out=await analyzeProductWithLlm(product,async messages=>{
  if(++calls===1)throw Object.assign(new Error('Unsupported image'),{code:'MODEL_HTTP_ERROR',status:400});
  assert.equal(typeof messages[1].content,'string');
  return JSON.stringify(reply());
 },{visionEnabled:true,imageLoader:async()=>({url:'data:image/jpeg;base64,/9j/AA=='})});
 assert.equal(calls,2);assert.equal(out.vision.status,'unavailable');
});
test('duplicate openings and ungrounded storyboards are rejected',async()=>{
 const duplicate=reply();duplicate.hooks[1]=duplicate.hooks[0];
 await assert.rejects(()=>analyzeProductWithLlm(product,async()=>JSON.stringify(duplicate)),/开头|重复/);
 const invalid=reply();invalid.storyboard=[{spokenLine:script,visual:'建议画面',caption:'字幕',evidenceIds:['FAKE']}];
 await assert.rejects(()=>analyzeProductWithLlm(product,async()=>JSON.stringify(invalid)),/分镜|依据/);
});
test('a cited numeric claim in product analysis still requires the right attribute',async()=>{
 const invalid=reply();invalid.productAnalysis.prioritizedSellingPoints[0].benefit='承重999kg';
 await assert.rejects(()=>analyzeProductWithLlm(product,async()=>JSON.stringify(invalid)),/依据|参数|分析/);
});
test('image/text differences retain both references as issues needing confirmation',async()=>{
 const data={...reply(),visionObservations:[{observation:'图中可见绿色椅背',evidenceIds:['IMAGE1']}],visionConflicts:[{detail:'图片颜色与标题描述不一致，请核对变体。',evidenceIds:['IMAGE1','F1']}]};
 const out=await analyzeProductWithLlm(product,async()=>JSON.stringify(data),{visionEnabled:true,imageLoader:async()=>({url:'data:image/jpeg;base64,/9j/AA=='})});
 assert.equal(out.vision.conflicts.length,1);
 assert.deepEqual(out.vision.conflicts[0].evidenceIds,['IMAGE1','F1']);
 assert.equal(out.vision.conflicts[0].status,'needs_confirmation');
});
test('reported image/text disputes cannot substantiate numerical copy',async()=>{
 const data=reply();data.videoScript='露营想找个座位？这把椅子自重2.5kg，可以折叠。';
 data.storyboard=[{spokenLine:data.videoScript,visual:'建议展示椅子',caption:'户外座位',evidenceIds:['F4']}];
 data.visionConflicts=[{detail:'商品参数关联有疑问，请核对变体。',evidenceIds:['IMAGE1','F6']}];
 await assert.rejects(()=>analyzeProductWithLlm(product,async()=>JSON.stringify(data),{visionEnabled:true,imageLoader:async()=>({url:'data:image/jpeg;base64,/9j/AA=='})}),/参数|检查/);
});
test('failed repair retains the earlier usable draft and diagnostic issues',async()=>{
 let calls=0;
 let caught;
 try{await analyzeProductWithLlm(product,async()=>{
  if(++calls===1)return JSON.stringify({...reply(),hooks:[]});
  throw Object.assign(new Error('provider down: private transport details'),{code:'MODEL_UNAVAILABLE'});
 });}catch(error){caught=error;}
 assert.equal(caught.draft.script,script);
 assert.equal(caught.draft.qualityCheck.passed,true);
 assert.ok(caught.draft.issues.some(message=>/开头|完整/.test(message)));
 assert.ok(!JSON.stringify(caught.draft.issues).includes('private transport details'));
 assert.ok(caught.draft.issues.some(message=>/模型.*暂不可用/.test(message)));
 assert.equal(caught.usage.calls,2);
});
test('repair request contains the previous structured response so mistakes can be targeted',async()=>{
 let calls=0;
 await analyzeProductWithLlm(product,async messages=>{
  if(++calls===1)return JSON.stringify({...reply(),videoScript:'露营想找个座位？这把椅子支持999kg。'});
  assert.ok(messages.some(m=>m.role==='assistant'&&m.content.includes('999kg')));
  return JSON.stringify(reply());
 });
});
test('usage reports survive invalid content and separate unknown tokens from zero',async()=>{
 const events=[];let calls=0;
 const out=await analyzeProductWithLlm(product,async()=>++calls===1?{content:'bad json',model:'test',usage:{prompt_tokens:12,completion_tokens:3}}:{content:JSON.stringify(reply()),model:'test',usage:{}},{onUsage:event=>events.push(event)});
 assert.equal(events.length,2);
 assert.deepEqual(events[0],{model:'test',inputTokens:12,outputTokens:3});
 assert.deepEqual(events[1],{model:'test',inputTokens:null,outputTokens:null});
 assert.equal(out.usage.reportedCalls,1);
 assert.equal(out.usage.inputTokens,12);
 const unknown=await analyzeProductWithLlm(product,async()=>JSON.stringify(reply()));
 assert.equal(unknown.usage.inputTokens,null);assert.equal(unknown.usage.outputTokens,null);
});
test('caller-requested speech pace is applied consistently to every script estimate',async()=>{
 const out=await analyzeProductWithLlm(product,async()=>JSON.stringify(reply()),{speechCharactersPerSecond:3});
 assert.equal(out.qualityCheck.speechRate,3);
 assert.equal(out.qualityCheck.scriptEstimatedSeconds,Number((Array.from(script).length/3).toFixed(1)));
});
test('a rejected candidate is published before repair starts, including known image disputes',async()=>{
 const drafts=[];let calls=0;
 const data={...reply(),hooks:[],visionConflicts:[{detail:'主图颜色需要核对',evidenceIds:['IMAGE1','F1']}]};
 await assert.rejects(()=>analyzeProductWithLlm(product,async()=>{
  if(++calls===1)return JSON.stringify(data);
  assert.equal(drafts.length,1);assert.equal(drafts[0].script,script);
  throw Object.assign(new Error('repair transport failure'),{code:'MODEL_UNAVAILABLE'});
 },{visionEnabled:true,imageLoader:async()=>({url:'data:image/jpeg;base64,/9j/AA=='}),onDraft:draft=>drafts.push(structuredClone(draft))}));
 assert.ok(drafts[0].visualConflicts[0].evidenceIds.includes('F1'));
});
test('missing production credentials do not charge a request that was never sent',async()=>{
 const previous=process.env.LLM_API_KEY;delete process.env.LLM_API_KEY;
 let charged=0;
 try{await assert.rejects(()=>analyzeProductWithLlm(product,undefined,{onModelCall:()=>charged++}),/LLM_API_KEY/);assert.equal(charged,0);}
 finally{if(previous!==undefined)process.env.LLM_API_KEY=previous;}
});
test('blank provider content retains its reported token usage before validation fails',async()=>{
 const originalFetch=global.fetch;
 const previous=process.env.LLM_API_KEY;process.env.LLM_API_KEY='test-local-no-network';
 global.fetch=async()=>new Response(JSON.stringify({choices:[{message:{content:''}}],usage:{prompt_tokens:7,completion_tokens:2}}));
 const reports=[];
 try{
  let error;
  try{await analyzeProductWithLlm(product,callChatCompletion,{onUsage:report=>reports.push(report)});}catch(e){error=e;}
  assert.equal(reports.length,2);assert.equal(error.usage.inputTokens,14);assert.equal(error.usage.outputTokens,4);
 }finally{global.fetch=originalFetch;if(previous===undefined)delete process.env.LLM_API_KEY;else process.env.LLM_API_KEY=previous;}
});
test('review themes retain source quotations and cannot turn review numbers into product facts',async()=>{
 const reviewed=attachReviewEvidence(enrichProduct(product),normalizeReviewImport({asin:product.asin,items:[{text:'合成测试材料：杯架使用方便，但收纳需要空间。',rating:3}]},product.asin,'https://www.amazon.com/dp/'+product.asin));
 const out=await analyzeProductWithLlm(reviewed,async messages=>{
  assert.ok(messages[1].content.includes('R1'));
  return JSON.stringify({...reply(),reviewThemes:[{label:'收纳空间顾虑',type:'concern',evidenceIds:['R1'],quotes:['假的引语'],count:999}]});
 });
 assert.equal(out.reviewAnalysis.status,'analyzed');assert.equal(out.reviewAnalysis.themes[0].count,1);
 assert.equal(out.reviewAnalysis.themes[0].quotes[0].text,reviewed.reviews[0].text);
 const bad=reply();bad.productAnalysis.prioritizedSellingPoints[0].evidenceIds=['R1'];bad.reviewThemes=[{label:'收纳顾虑',type:'concern',evidenceIds:['R1']}];
 await assert.rejects(()=>analyzeProductWithLlm(reviewed,async()=>JSON.stringify(bad)),/依据/);
 const badTheme={...reply(),reviewThemes:[{label:'伪造主题',type:'positive',evidenceIds:['R999']}]};
 await assert.rejects(()=>analyzeProductWithLlm(reviewed,async()=>JSON.stringify(badTheme)),/评论|引用/);
});

test('successful retry retains both request outcomes and waits without sending repair instructions for transport failures', async () => {
 const events=[], waits=[];let calls=0;
 const out=await analyzeProductWithLlm(product,async messages=>{
  if(++calls===1)throw Object.assign(new Error('private upstream secret'),{code:'MODEL_HTTP_ERROR',status:503,transport:{phase:'body',httpStatus:503,responseReceived:true,requestId:'upstream-1',retryAfterMs:2000}});
  assert.equal(messages.length,2);
  return {content:JSON.stringify(reply()),transport:{phase:'protocol',responseReceived:true,httpStatus:200,requestId:'upstream-2'}};
 },{onCallEvent:event=>events.push(structuredClone(event)),waitForRetry:async ms=>waits.push(ms),random:()=>0});
 assert.deepEqual(waits,[2000]);
 assert.equal(events[0].status,'started');
 assert.equal(out.usage.requests.length,2);
 assert.equal(out.usage.requests[0].error.code,'MODEL_HTTP_ERROR');
 assert.equal(out.usage.requests[0].nextAction,'retry');
 assert.equal(out.usage.requests[1].status,'passed');
 assert.ok(!JSON.stringify(out.usage.requests).includes('private upstream secret'));
});

test('content repairs are diagnosed separately from transport retries', async () => {
 let calls=0;
 const out=await analyzeProductWithLlm(product,async()=>++calls===1?'not-json':JSON.stringify(reply()));
 assert.equal(out.usage.requests[0].error.code,'CONTENT_INVALID');
 assert.equal(out.usage.requests[0].nextAction,'repair');
 assert.equal(out.usage.requests[1].purpose,'repair');
 assert.equal(out.usage.requests[0].validationCategory,'json');
});

test('content validation failure keeps the received HTTP metadata and a safe failure category',async()=>{
 let calls=0;
 const out=await analyzeProductWithLlm(product,async()=>({
  content:JSON.stringify(++calls===1?{...reply(),hooks:[]}:reply()),
  transport:{phase:'protocol',responseReceived:true,httpStatus:200,requestId:'content-failure'}
 }));
 const first=out.usage.requests[0];
 assert.equal(first.validationCategory,'hooks');
 assert.equal(first.error.responseReceived,true);assert.equal(first.error.httpStatus,200);
 assert.equal(first.error.phase,'validation');assert.equal(first.error.requestId,'content-failure');
});

test('authentication failure is not retried and cancellation during backoff sends no extra call', async () => {
 let calls=0;
 await assert.rejects(analyzeProductWithLlm(product,async()=>{calls++;throw Object.assign(new Error('private'),{code:'MODEL_HTTP_ERROR',status:401});}),e=>{
  assert.equal(e.usage.requests[0].nextAction,'stop');return e.code==='MODEL_HTTP_ERROR';
 });
 assert.equal(calls,1);
 const controller=new AbortController();calls=0;
 await assert.rejects(analyzeProductWithLlm(product,async()=>{calls++;throw Object.assign(new Error('offline'),{code:'MODEL_UNAVAILABLE'});},{
  signal:controller.signal,waitForRetry:async()=>{controller.abort(new Error('cancelled'));}
 }));
 assert.equal(calls,1);
});

test('native HTTP 503 recovers after backoff and still performs full content validation',async t=>{
 const {createServer}=require('node:http');
 const {requestCompletion}=require('../src/modelReliability');
 let calls=0;
 const server=createServer((req,res)=>{
  req.resume();
  if(++calls===1){res.writeHead(503,{'x-request-id':'local-failure'});res.end('upstream private response');return;}
  res.writeHead(200,{'content-type':'application/json','x-request-id':'local-recovery'});
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply())}}]}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();server.close();});
 const start=Date.now();
 const out=await analyzeProductWithLlm(product,(messages,options)=>requestCompletion(`http://127.0.0.1:${server.address().port}`,messages,'local-test',options),{random:()=>0});
 assert.equal(calls,2);assert.ok(Date.now()-start>=1000);
 assert.equal(out.qualityCheck.passed,true);assert.equal(out.videoScript,script);
 assert.equal(out.usage.requests[0].error.httpStatus,503);
 assert.equal(out.usage.requests[1].transport.requestId,'local-recovery');
 assert.ok(!JSON.stringify(out.usage.requests).includes('upstream private response'));
});

test('production endpoint preflight rejects invalid configuration before reserving calls',async()=>{
 const previous={key:process.env.LLM_API_KEY,base:process.env.LLM_BASE_URL};
 process.env.LLM_API_KEY='local-only';process.env.LLM_BASE_URL='not a valid endpoint';
 let charged=0;
 try{
  await assert.rejects(analyzeProductWithLlm(product,undefined,{onModelCall:()=>charged++}),{code:'MODEL_CONFIGURATION_INVALID'});
  assert.equal(charged,0);
 }finally{
  if(previous.key===undefined)delete process.env.LLM_API_KEY;else process.env.LLM_API_KEY=previous.key;
  if(previous.base===undefined)delete process.env.LLM_BASE_URL;else process.env.LLM_BASE_URL=previous.base;
 }
});

test('production instructions in an alternative script require repair, preserving full narration and storyboards',async()=>{
 let calls=0;
 const out=await analyzeProductWithLlm(product,async()=>{
  const data=reply();
  if(++calls===1){
   data.hooks[1].script+='视频建议把杯架拍清楚。';
   data.hooks[1].storyboard[0].spokenLine=data.hooks[1].script;
  }
  return JSON.stringify(data);
 });
 assert.equal(calls,2);assert.equal(out.usage.requests[0].nextAction,'repair');
 assert.ok(out.hooks.every(h=>!h.script.includes('视频建议')));
 assert.equal(out.hooks[1].storyboard.map(s=>s.spokenLine).join(''),out.hooks[1].script);
});

test('an original main script may differ from all alternatives without falsely claiming it was edited',async()=>{
 const data=reply();data.videoScript+='选购前也核对收纳方式。';data.storyboard[0].spokenLine=data.videoScript;
 const result=await analyzeProductWithLlm(product,async()=>JSON.stringify(data));
 const {exportTask}=require('../src/exporter');
 const output=exportTask({status:'completed',asin:product.asin,canonicalUrl:'https://www.amazon.com/dp/'+product.asin,
  result,rawProduct:enrichProduct(product),versions:[{id:'initial',script:result.videoScript,qualityCheck:result.qualityCheck}]}).body;
 assert.ok(output.includes('这份稿件没有对应的角度说明，请结合正文重新判断。'));
 assert.ok(!output.includes('当前稿已修改'));
 assert.ok(output.includes('2026-11-27.dimensions'));
});

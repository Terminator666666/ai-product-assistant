// Isolated browser-test server: real application/storage/audit, injected external I/O.
const {createApp}=require('../src/server');
const {analyzeProductWithLlm}=require('../src/llmAnalyzer');
const failed=new Set();
const script='户外看球总被太阳晒？这把露营椅自带折叠遮阳棚，水杯可以放在杯架里。先核对尺寸和重量，再看看是否适合你的出行。';
const board=text=>[{spokenLine:text,visual:'建议拍摄遮阳棚展开及杯架放水杯',caption:'户外遮阴与随手收纳',evidenceIds:['F4']}];
const modelReply=()=>({productInfo:{name:'折叠遮阳露营椅'},productAnalysis:{
 positioning:'为户外看球和休息人群提供可折叠的座位与遮阴。',targetUsers:'户外看球、需要坐下休息的人',useScenarios:'在户外观赛时展开椅子与遮阳棚',painPoints:'根据功能推断，坐下后需要遮阴和放水杯的位置',sellingPoints:'折叠遮阳棚和杯架；购买前核对尺寸重量',
 prioritizedSellingPoints:[{feature:'可折叠遮阳棚',benefit:'为坐下休息提供遮阴',scenario:'户外看球',evidenceIds:['F4']}],objections:[{concern:'是否便于携带？',response:'支持折叠，携带前仍需核对重量与收纳尺寸。',evidenceIds:['F4']}],unsuitableFor:[]},
 videoScript:script,storyboard:board(script),hooks:['户外看球总被太阳晒？','水杯总没地方放？','露营想找个遮阴座位？'].map((spokenLine,i)=>{
  const text=script.replace('户外看球总被太阳晒？',spokenLine);
  return {id:['scene','problem','detail'][i],angle:['看球休息','随手收纳','遮阳结构'][i],spokenLine,script:text,visual:'建议拍摄遮阳棚展开',caption:'户外遮阴',reason:'根据商品功能选择的创作角度',evidenceIds:['F4'],storyboard:board(text)};
 }),visionObservations:[]});
const app=createApp({env:{LLM_API_KEY:'browser-test-no-network',TASK_RATE_LIMIT:'100',TASK_MAX_ATTEMPTS:'2',SPEECH_CHARACTERS_PER_SECOND:'5'},
 fetchAmazonProduct:async(url,asin)=>{
  if(asin==='B0RETRY001'&&!failed.has(asin)){failed.add(asin);throw Object.assign(new Error('Fixture fetch failed'),{code:'FETCH_FAILED'});}
  return {asin,title:asin==='B0CONFL001'?'Red chair':'Foldable Camping Chair',category:'Sports & Outdoors',price:'$59.99',features:['Foldable sun shade','Cup holder'],specs:{Weight:'2.5kg'}};
 },
 analyzeProductWithLlm:(product,_,options)=>{
  const conflict=product.asin==='B0CONFL001';
  const result=modelReply();
  if(product.reviews?.length)result.reviewThemes=[{label:'收纳空间顾虑',type:'concern',evidenceIds:['R1']}];
  if(conflict){result.visionObservations=[{observation:'主图中可见绿色椅背',evidenceIds:['IMAGE1']}];result.visionConflicts=[{detail:'主图绿色与标题Red不一致，请核对商品变体。',evidenceIds:['IMAGE1','F1']}];product.imageUrl='https://m.media-amazon.com/images/I/test.jpg';}
  let calls=0;
  const caller=async()=>{
   if(product.asin==='B0DRAFT001'){
    if(++calls===1)return {content:JSON.stringify({...result,hooks:[]}),usage:{prompt_tokens:100,completion_tokens:25},model:'browser-fixture'};
    throw Object.assign(new Error('fixture private transport details'),{code:'MODEL_UNAVAILABLE'});
   }
   return JSON.stringify(result);
  };
  return analyzeProductWithLlm(product,caller,conflict?{...options,visionEnabled:true,imageLoader:async()=>({url:'data:image/jpeg;base64,/9j/AA=='})}:options);
 }
});
const server=app.listen(4178,'127.0.0.1');
function stop(){app.locals.close();server.closeAllConnections();server.close();}
process.once('SIGTERM',stop);process.once('SIGINT',stop);

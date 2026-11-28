const test = require('node:test');
const assert = require('node:assert/strict');
const { auditScript } = require('../src/contentQuality');
const product = {title:'Foldable Chair',price:'$150.00',features:['Foldable canopy'],specs:{Weight:'2.5kg',Capacity:'100kg'}};

test('a price substring does not support wattage', () => {
  const out = auditScript('还在为充电慢烦恼？这款椅子支持50W快充。', product);
  assert.deepEqual(out.qualityCheck.unverifiedNumbers,['50W']);
  assert.equal(out.qualityCheck.passed,false);
});
test('quantity units and attributes must match the source', () => {
  assert.equal(auditScript('出门不想搬大椅子？这把椅子重2.5kg，可以折叠。',product).qualityCheck.passed,true);
  assert.equal(auditScript('出门不想搬大椅子？这把椅子承重2.5kg，可以折叠。',product).qualityCheck.passed,false);
  assert.equal(auditScript('出门不想搬大椅子？这把椅子重100kg，可以折叠。',product).qualityCheck.passed,false);
});
test('a following capacity claim does not change the preceding weight attribute',()=>{
 const out=auditScript('露营想找个座位？这把椅子仅重2.5kg且承重100kg，可以折叠。',product);
 assert.deepEqual(out.qualityCheck.unverifiedNumbers,[]);
});
test('empty/English/truncated/overlimit scripts do not pass', () => {
  for(const script of ['', 'Hello there! Buy this product now.', '露营'.repeat(80)+'。','这是一个没有结束的句子']) assert.equal(auditScript(script,product).qualityCheck.passed,false);
});
test('exaggeration is flagged rather than replaced by unsupported praise', () => {
  const out=auditScript('露营怕太阳晒？全网第一的椅子保证100%防晒。',product);
  assert.equal(out.script,'露营怕太阳晒？全网第一的椅子保证100%防晒。');
  assert.equal(out.qualityCheck.passed,false);
  assert.ok(out.qualityCheck.hardChecks.some(c=>c.id==='claims'&&!c.passed));
});
test('Unicode counts are shared and no numeric-only hook certification exists', () => {
  const out=auditScript('这是一个普通商品。',product);
  assert.equal(out.qualityCheck.hasHook,false);
  assert.ok(out.qualityCheck.advisories.some(s=>s.includes('钩子')));
});
test('width cannot substantiate height, and protection ratings match whole numbers',()=>{
 assert.equal(auditScript('收纳怕尺寸不合适？这款支架高50cm。',{...product,specs:{Width:'50cm'}}).qualityCheck.passed,false);
 assert.equal(auditScript('户外怕晒太阳？这款椅子标注UPF50。',{...product,features:['UPF500 canopy']}).qualityCheck.passed,false);
});

test('explicit inch axis specifications support matching translated dimensions, never swapped axes or power',()=>{
 const p={...product,specs:{'Product Dimensions':'11.85"L x 3.07"W'}};
 assert.equal(auditScript('厨房打蛋先看尺寸？这款打蛋器长度11.85英寸，宽度3.07英寸。',p).qualityCheck.passed,true);
 for(const text of [
  '厨房打蛋先看尺寸？这款打蛋器宽度11.85英寸。',
  '厨房打蛋先看尺寸？这款打蛋器高度3.07英寸。',
  '厨房打蛋先看尺寸？这款打蛋器功率3.07W。'
 ])assert.equal(auditScript(text,p).qualityCheck.passed,false);
 const chair={...product,specs:{'Product Dimensions':'20”D × 10″W × 30"H'}};
 assert.equal(auditScript('露营怕尺寸不合适？这把椅子深度20英寸，宽度10英寸，高度30英寸。',chair).qualityCheck.passed,true);
 // Numbers/quote punctuation with no explicit unit-axis pair stay unverified.
 assert.equal(auditScript('厨房打蛋先看尺寸？这款打蛋器长度11.85英寸。',{...p,specs:{Note:'11.85L x 3.07W'}}).qualityCheck.passed,false);
});
test('Japanese yen and Chinese yuan are not interchangeable',()=>{
 assert.equal(auditScript('出门想找个座位？这款椅子售价150人民币。',{...product,price:'150日元'}).qualityCheck.passed,false);
});
test('neither side of an unresolved visual color difference can be promoted to fact',()=>{
 const p={...product,title:'Red Chair',evidence:[{id:'F1',field:'title',text:'Red Chair'}],visualConflicts:[{detail:'主图绿色与标题Red不一致',evidenceIds:['IMAGE1','F1']}]};
 for(const color of ['红色','绿色'])assert.equal(auditScript(`露营想找个座位？这把${color}椅子可以折叠。`,p).qualityCheck.passed,false);
});
test('speech estimates use a bounded configured pace without claiming real playback',()=>{
 const {resolveSpeechRate}=require('../src/contentQuality');
 assert.equal(resolveSpeechRate('3.5'),3.5);
 assert.equal(resolveSpeechRate('100'),4);
 assert.equal(resolveSpeechRate('not a number'),4);
 const text='露营想找个座位？这把椅子可以折叠。';
 const out=auditScript(text,product,{speechCharactersPerSecond:3.5});
 assert.equal(out.qualityCheck.speechRate,3.5);
 assert.equal(out.qualityCheck.scriptEstimatedSeconds,Number((Array.from(text).length/3.5).toFixed(1)));
});

test('consumer narration rejects explicit production instructions without silently deleting them',()=>{
 const examples=[
  '晚饭要削土豆，凹坑处怎么处理？这把削皮器能旋转。视频建议把刀头和去芽眼位置分别拍清楚。',
  '露营想找个座位？建议拍摄遮阳棚展开动作，再切到椅背特写。',
  '露营想找个座位？这把椅子能折叠，字幕提醒核对收纳尺寸。'
  ,'露营想找个座位？镜头切到遮阳棚。'
  ,'露营想找个座位？字幕标注核对尺寸。'
 ];
 for(const script of examples){
  const out=auditScript(script,product);
  assert.equal(out.qualityCheck.passed,false);
  assert.equal(out.script,script);
  assert.equal(out.qualityCheck.hardChecks.find(c=>c.id==='narration').passed,false);
 }
 for(const script of ['出门想拍清楚远景？这款相机镜头支持手动对焦。','想看清门前来访者？画面支持在手机上查看，购买前核对兼容设备。','想记录做饭过程？这款支架用于固定手机，先核对尺寸再选择。',
 '出门想拍清楚远景？镜头需要手动对焦才能拍清楚，购买前核对机身卡口。','想记录孩子的比赛？镜头需要稳定支撑，才能拍出清晰画面。']){
  assert.equal(auditScript(script,product).qualityCheck.hardChecks.find(c=>c.id==='narration').passed,true);
 }
});

// Deterministic checks establish a limited set of guarantees. They do not
// certify product performance, advertising compliance, or conversion rates.
const countCharacters = value => Array.from(String(value || '')).length;
function resolveSpeechRate(value = process.env.SPEECH_CHARACTERS_PER_SECOND) {
  const pace=Number(value);
  return Number.isFinite(pace)&&pace>=2&&pace<=8?pace:4;
}
const cleanScript = value => String(value || '').trim()
  .replace(/^```(?:\w+)?\s*/, '').replace(/\s*```$/, '')
  .replace(/^(?:压缩后文案|精简后文案|口播文案|文案)\s*[：:]\s*/, '')
  .replace(/^[“「『"]|[”」』"]$/g, '').replace(/\s+/g, ' ').trim();

const UNITS = {
  kg:['mass',1000], kilogram:['mass',1000], kilograms:['mass',1000], 公斤:['mass',1000], 千克:['mass',1000],
  g:['mass',1], 克:['mass',1], 斤:['mass',500], lb:['mass',453.59237], lbs:['mass',453.59237], pound:['mass',453.59237], pounds:['mass',453.59237], 磅:['mass',453.59237], oz:['mass',28.349523125], 盎司:['mass',28.349523125],
  mm:['length',1], 毫米:['length',1], cm:['length',10], 厘米:['length',10], m:['length',1000], 米:['length',1000], inch:['length',25.4], inches:['length',25.4], 英寸:['length',25.4],
  ml:['volume',1], 毫升:['volume',1], l:['volume',1000], 升:['volume',1000],
  mah:['battery',1], 毫安时:['battery',1], w:['power',1], 瓦:['power',1], 瓦特:['power',1], v:['voltage',1], 伏:['voltage',1], 伏特:['voltage',1],
  '%':['percent',1], 秒:['time',1], s:['time',1], 分钟:['time',60], 小时:['time',3600], 年:['years',1],
  hz:['frequency',1], khz:['frequency',1000], ghz:['frequency',1e9], 英尺:['length',304.8],
  平方英尺:['area',1], 'sq. ft.':['area',1], 'sq ft':['area',1]
};
const unitPattern = Object.keys(UNITS).sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
const quantityRegex = () => new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${unitPattern})(?![a-z])`, 'gi');

function attributeOf(context, dimension) {
  if(dimension==='length') {
    const labels=[['height',/高度|座高|高\s*\d|height/gi],['width',/宽度|宽\s*\d|width/gi],['depth',/深度|深\s*\d|depth/gi],['thickness',/厚度|厚\s*\d|thickness/gi],['length',/长度|长\s*\d|length/gi]];
    const found=labels.flatMap(([attribute,regex])=>[...context.matchAll(regex)].map(m=>({attribute,index:m.index})));
    if(found.length)return found.sort((a,b)=>b.index-a.index)[0].attribute;
    return 'dimension_unspecified';
  }
  if (/承重|载重|负重|capacity|support(?:s|ing)?\s|maximum weight|weight (?:limit|recommendation)|load/i.test(context)) return 'capacity';
  if (/重量|自重|净重|重\s*\d|轻至|weigh|mass/i.test(context)) return 'weight';
  if (/续航|battery life|playback|持续|运行时间/i.test(context)) return 'runtime';
  if (/充电|charging/i.test(context) && dimension === 'time') return 'charge_time';
  if (dimension === 'mass') return 'weight';
  return dimension;
}

function extractQuantities(text) {
  text=String(text || '');
  const results = [];
  // Amazon dimension tables use explicit inch marks followed by axis labels.
  // The quote is required: an ordinary “3.07W” still denotes power, not width.
  const axes={l:'length',w:'width',d:'depth',h:'height'};
  for(const match of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*["″”]\s*([LWDH])\b/gi)) {
    results.push({text:match[0],value:Number(match[1].replace(/,/g,''))*25.4,
      dimension:'length',attribute:axes[match[2].toLowerCase()]});
  }
  for (const match of text.matchAll(quantityRegex())) {
    const unit = match[2].toLowerCase();
    const [dimension, factor] = UNITS[unit];
    const sentence = String(text).slice(Math.max(0, match.index-34),match.index+match[0].length).split(/[。！？!?;；]/).at(-1);
    results.push({text:match[0],value:Number(match[1].replace(/,/g,''))*factor,dimension,attribute:attributeOf(sentence,dimension)});
  }
  return results;
}

function auditScript(raw, product = {}, options = {}) {
  const script = cleanScript(raw);
  const disputedIds=new Set((product.visualConflicts||[]).flatMap(c=>c.evidenceIds||[]));
  const disputedEvidence=(product.evidence||[]).filter(e=>disputedIds.has(e.id));
  const disputedFields=new Set(disputedEvidence.map(e=>e.field));
  product={...product,title:disputedFields.has('title')?'':product.title,
    price:disputedFields.has('price')?'':product.price,
    features:(product.features||[]).filter((_,i)=>!disputedFields.has(`features.${i}`)),
    specs:Object.fromEntries(Object.entries(product.specs||{}).filter(([key])=>!disputedFields.has(`specs.${key}`)))};
  const sourceParts = [product.title, ...(product.features || []), ...Object.entries(product.specs || {}).map(([k,v])=>`${k}: ${v}`)].filter(Boolean);
  const quantities = sourceParts.flatMap(extractQuantities);
  const unverifiedNumbers = extractQuantities(script).filter(claim => !quantities.some(source =>
    claim.dimension === source.dimension && claim.attribute === source.attribute &&
    Math.abs(claim.value-source.value) <= Math.max(0.01, Math.abs(source.value)*0.005)
  )).map(claim=>claim.text);
  // Money is checked independently: the presence of the same digits anywhere
  // in a product name or a dimension does not substantiate a price.
  const moneyRegex = /(?:USD|CAD|AUD|JPY|CNY|RMB|US\$|CA\$|AU\$|[$€£¥₹])\s*\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:美元|欧元|英镑|日元|人民币|元)/gi;
  const moneyKey = text => {
    const value=Number(text.match(/\d[\d,]*(?:\.\d+)?/)[0].replace(/,/g,''));
    let currency;
    if(/CA\$|CAD/i.test(text)) currency='CAD';
    else if(/AU\$|AUD/i.test(text)) currency='AUD';
    else if(/USD|US\$|美元/i.test(text)) currency='USD';
    else if(/JPY|日元/i.test(text)) currency='JPY';
    else if(/€|欧元/.test(text)) currency='EUR';
    else if(/£|英镑/.test(text)) currency='GBP';
    else if(/CNY|RMB|人民币|元/i.test(text)) currency='CNY';
    else if(/₹/.test(text)) currency='INR';
    else if(/¥/.test(text)) currency=/amazon\.co\.jp\//.test(product.source?.url||'')?'JPY':'YEN_UNSPECIFIED';
    else currency=/amazon\.ca\//.test(product.source?.url||'')?'CAD':/amazon\.com\.au\//.test(product.source?.url||'')?'AUD':'USD';
    return `${currency}:${value}`;
  };
  const sourceMoney = String(product.price || '').match(moneyRegex)?.map(moneyKey) || [];
  for (const claim of script.match(moneyRegex) || []) if (!sourceMoney.includes(moneyKey(claim))) unverifiedNumbers.push(claim);
  // SPF/UPF and ratings aren't quantities with ordinary engineering units.
  const ratings=(sourceParts.join(' ').match(/(?:UPF|SPF|IP)\s*\d+(?:\+)?/gi)||[]).map(s=>s.replace(/\s+/g,'').toLowerCase());
  for (const claim of script.match(/(?:UPF|SPF|IP)\s*\d+(?:\+)?/gi) || []) {
    if (!ratings.includes(claim.replace(/\s+/g,'').toLowerCase())) unverifiedNumbers.push(claim);
  }
  const absoluteClaims = script.match(/100%\s*(?:有效|根治|治愈|防晒|防水|安全|好评)|全网(?:第一|最低|最强|独一无二|唯一)|永久不坏|绝对第一|世界第一|零差评|包治百病|保证(?:有效|治愈|防晒|安全)|(?:医学|权威)认证|永久防水/g) || [];
  const ungroundedTestimonials = /(?:我(?:亲测|用了|使用了|买了)|实测(?:证明|发现|有效)|(?:销量|好评率|满意度)(?:达到|高达)|[一二三四五六七八九十百]+(?:倍|秒)|百分之[一二三四五六七八九十百]+)/.test(script);
  const hook = script.match(/^[^。！？!?]+[。！？!?]?/)?.[0]?.trim() || '';
  const speechRate=resolveSpeechRate(options.speechCharactersPerSecond);
  const hookSeconds = Number((countCharacters(hook)/speechRate).toFixed(1));
  const scriptSeconds = Number((countCharacters(script)/speechRate).toFixed(1));
  const hasHook = countCharacters(hook) >= 4 && countCharacters(hook) <= 30 &&
    (/[？?]/.test(hook) || /(?:每次|还在|总是|有没有|想要|想在|别再|先看|试试|出门|出差|露营|看球|早上|桌面|厨房|收纳|担心|烦恼|怕)/.test(hook));
  const lengthOk = countCharacters(script)>0 && countCharacters(script)<=150;
  const chineseChars = (script.match(/[\u3400-\u9fff]/g)||[]).length;
  // These explicit directing phrases belong in shot notes. Do not match camera
  // features such as “镜头支持” or “画面可以在手机上查看”. This is a limited rule.
  const productionDirection=/(?:视频|画面|字幕)(?:中)?(?:建议|请)[^。！？!?]{0,30}(?:拍|切|展示|标|呈现)|建议拍摄|建议补拍|请拍摄|请补拍|镜头切到|切到[^。！？!?]{0,12}(?:镜头|特写)|打上字幕|加上字幕|字幕提醒|字幕标注/.test(script);
  const hardChecks = [
    {id:'length',label:'文案非空且不超过 150 字',passed:lengthOk,detail:`${countCharacters(script)} / 150 字（含标点与空格）`},
    {id:'language',label:'中文口播',passed:chineseChars>=4 && chineseChars/Math.max(1,countCharacters(script))>=0.15,detail:'检查中文字符比例，保留品牌及型号'},
    {id:'complete',label:'完整收尾',passed:/[。！？!?！]$/.test(script),detail:'文案需要完整结束，不能以截断半句交付'},
    {id:'narration',label:'口播未混入明确拍摄指令',passed:!productionDirection,detail:productionDirection?'请把拍摄、镜头或字幕操作移到分镜，正文只保留面向观众的讲述。':'未发现规则覆盖的拍摄指令；是否自然好读仍需人工判断。'},
    {id:'numbers',label:'已识别的数字参数有来源',passed:unverifiedNumbers.length===0,detail:unverifiedNumbers.length?`待核实：${[...new Set(unverifiedNumbers)].join('、')}`:'按数值、单位及可识别属性比对；不代表所有事实均已核实'},
    {id:'claims',label:'未发现规则覆盖的夸大或虚构体验',passed:absoluteClaims.length===0&&!ungroundedTestimonials,detail:absoluteClaims.length?absoluteClaims.join('、'):ungroundedTestimonials?'请移除未经用户材料支持的亲历、销量或保证性描述':'规则范围内未发现；非广告合规认证'},
    {id:'opening',label:'有场景或问题式开头',passed:hasHook,detail:'只检查句式，是否吸引人还要试读判断'}
  ];
  if(disputedEvidence.length){
    const colorGroups=[/\bred\b|红色/i,/\bgreen\b|绿色/i,/\bblue\b|蓝色/i,/\bblack\b|黑色/i,/\bwhite\b|白色/i,/\byellow\b|黄色/i,/\bpink\b|粉色/i,/\bbrown\b|棕色/i,/\bpurple\b|紫色/i,/\borange\b|橙色/i];
    const colorDispute=colorGroups.some(group=>disputedEvidence.some(e=>group.test(e.text))||(product.visualConflicts||[]).some(c=>group.test(c.detail||'')));
    const colorConflict=colorDispute&&colorGroups.some(group=>group.test(script));
    hardChecks.push({id:'source_conflict',label:'未使用已报告的争议属性',passed:!colorConflict,detail:colorConflict?'文案包含图文差异中尚未确认的颜色。':'已报告的争议字段不作为参数依据；其他语义差异仍需人工核对。'});
  }
  const advisories = [
    `钩子约 ${hookSeconds} 秒，整稿约 ${scriptSeconds} 秒，按每秒 ${speechRate} 字估算；英文、数字与停顿会改变时长，未验证真实配音。`,
    '这些检查没有实际测试商品性能，发布前请核对表述与画面。'
  ];
  if (!hasHook) advisories.push('钩子待优化：请使用具体场景或购买者的问题，避免普通介绍句。');
  if (hookSeconds>5) advisories.push('建议缩短开头，让核心问题更早出现。');
  return {script,hook,qualityCheck:{ruleVersion:'2026-11-27.dimensions',passed:hardChecks.every(c=>c.passed),lengthOk,hasHook,
    exaggerationFixed:[],flaggedExaggerations:absoluteClaims,unverifiedNumbers:[...new Set(unverifiedNumbers)],hardChecks,advisories,speechRate,scriptEstimatedSeconds:scriptSeconds,hookEstimatedSeconds:hookSeconds}};
}

module.exports = {auditScript,countCharacters,cleanScript,extractQuantities,resolveSpeechRate};

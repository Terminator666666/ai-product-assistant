const characterCount=value=>Array.from(value).length;
function invalid(message){return Object.assign(new Error(message),{code:'INVALID_REVIEW_IMPORT',status:400});}

function normalizeReviewImport(input, asin, productUrl) {
  if(input===undefined||input===null)return [];
  if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.asin!=='string'||input.asin.toUpperCase()!==asin)throw invalid('评论资料的 ASIN 必须与当前商品编号一致。');
  if(!Array.isArray(input.items)||input.items.length<1||input.items.length>50)throw invalid('评论资料需要1至50条原文。');
  const site=new URL(productUrl).hostname.replace(/^www\./,'');
  const seen=new Set(),reviews=[];
  let total=0;
  const today=new Date(Date.now()+8*3600*1000).toISOString().slice(0,10);
  for(const row of input.items){
    if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.text!=='string')throw invalid('每条评论都需要原文 text。');
    const text=row.text.trim(),length=characterCount(text);
    if(length<8||length>2000)throw invalid('每条评论原文需要8至2000个字符。');
    total+=length;if(total>30000)throw invalid('评论正文合计不能超过30000字符。');
    const rating=row.rating??null;
    if(rating!==null&&(!Number.isInteger(rating)||rating<1||rating>5))throw invalid('评论评分需要是1至5的整数，未知时请省略。');
    const date=row.date??null;
    if(date!==null&&(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>today))throw invalid('评论日期需要有效的 YYYY-MM-DD，不能晚于今天。');
    let sourceUrl='';
    if(row.sourceUrl){
      let link;try{link=new URL(row.sourceUrl);}catch{throw invalid('评论来源链接格式无效。');}
      if(link.protocol!=='https:'||link.username||link.password||link.port||link.hostname.replace(/^www\./,'')!==site||!/^\/(?:gp\/customer-reviews\/[A-Z0-9]+|product-reviews\/[A-Z0-9]{10})(?:\/(?:ref=[A-Za-z0-9_-]*)?)?$/i.test(link.pathname))throw invalid('评论来源须为同一 Amazon 站点含评论编号或商品编号的 HTTPS 评论页面。');
      const relatedAsin=link.pathname.match(/^\/product-reviews\/([a-zA-Z0-9]{10})(?:\/|$)/)?.[1];
      if(relatedAsin&&relatedAsin.toUpperCase()!==asin)throw invalid('评论来源链接关联了其他商品。');
      sourceUrl=link.href;
    }
    const key=text.replace(/\s+/g,' ');
    if(seen.has(key))continue;
    seen.add(key);
    reviews.push({id:`R${reviews.length+1}`,text,rating,date,sourceUrl});
  }
  return reviews;
}

function reviewMetadata(reviews, asin) {
  const rated=reviews.filter(r=>r.rating!==null),dated=reviews.map(r=>r.date).filter(Boolean).sort();
  return {asin,sampleSize:reviews.length,ratedCount:rated.length,
    averageRating:rated.length?Number((rated.reduce((sum,r)=>sum+r.rating,0)/rated.length).toFixed(2)):null,
    datedCount:dated.length,dateRange:dated.length?{from:dated[0],to:dated.at(-1)}:null,
    sampling:'user_provided',detail:'用户导入的评论样本，来源与购买身份未经独立核实；主题仅描述这批原文，不能代表全部买家。'};
}

function attachReviewEvidence(product, reviews = []) {
  return {...product,reviews,
    reviewMetadata:reviews.length?reviewMetadata(reviews,product.asin):null,
    evidence:[...(product.evidence||[]).filter(e=>!/^R\d+$/.test(e.id)),...reviews.map(review=>({
      id:review.id,field:`reviews.${review.id}`,label:`用户导入评论 ${review.id.slice(1)}`,text:review.text,
      sourceType:'user_review_import',sourceUrl:review.sourceUrl,location:'用户提供的评论原文；非自动获取'}))]};
}

function summarizeReviews(themes, product) {
  const reviews=product.reviews||[];
  if(!reviews.length)return {status:'not_provided',detail:'本次未导入可关联的评论原文；人群与需求是基于商品功能的分析，不是买家统计。'};
  if(!Array.isArray(themes)||!themes.length||themes.length>6)throw invalid('评论分析需要1至6个有原文引用的主题。');
  const byId=new Map(reviews.map(r=>[r.id,r]));
  const normalized=themes.map(theme=>{
    if(!theme||typeof theme.label!=='string'||!theme.label.trim()||characterCount(theme.label)>120||!['positive','concern','request'].includes(theme.type)||!Array.isArray(theme.evidenceIds)||!theme.evidenceIds.length||theme.evidenceIds.some(id=>!byId.has(id)))throw invalid('评论主题缺少有效分类、名称或原文引用。');
    if(/\d|[一二三四五六七八九十百]+(?:成|倍|%|％)|多数|大部分|普遍|所有买家|好评率|满意度/.test(theme.label))throw invalid('评论主题不得编造数量、总体比例或外推到全部买家。');
    const evidenceIds=[...new Set(theme.evidenceIds)];
    return {label:theme.label.trim(),type:theme.type,evidenceIds,count:evidenceIds.length,
      quotes:evidenceIds.map(id=>{const r=byId.get(id);return {reviewId:id,text:r.text,sourceUrl:r.sourceUrl};})};
  });
  return {status:'analyzed',...reviewMetadata(reviews,product.asin),themes:normalized};
}

module.exports={normalizeReviewImport,attachReviewEvidence,summarizeReviews};

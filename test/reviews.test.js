const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeReviewImport,attachReviewEvidence,summarizeReviews}=require('../src/reviewEvidence');
const {enrichProduct}=require('../src/productEvidence');
const asin='B0CXT9RSGQ',url='https://www.amazon.com/dp/'+asin;
const imported={asin,items:[{text:'合成测试评论：杯架使用起来比较方便。',rating:4,date:'2026-11-01',sourceUrl:'https://www.amazon.com/gp/customer-reviews/RTEST'},{text:'合成测试评论：收纳以后仍需确认车内空间。',rating:2}]};
test('review imports are scoped, deduplicated and bounded with verified types',()=>{
 const normalized=normalizeReviewImport({...imported,items:[...imported.items,imported.items[0]]},asin,url);
 assert.equal(normalized.length,2);assert.equal(normalized[0].id,'R1');assert.equal(normalized[1].date,null);
 for(const bad of [
  {...imported,asin:'B09B8V1LZ3'}, {...imported,items:[{text:'太短'}]},
  {...imported,items:[{text:'这是一个合成的测试评论。',rating:6}]},
  {...imported,items:[{text:'这是一个合成的测试评论。',date:'2026-02-30'}]},
  {...imported,items:[{text:'这是一个合成的测试评论。',sourceUrl:'https://evil.test/gp/customer-reviews/RTEST'}]}
 ])assert.throws(()=>normalizeReviewImport(bad,asin,url));
});
test('review evidence is distinct from merchant facts and survives enrichment',()=>{
 const raw=enrichProduct({asin,title:'Camping chair',features:['Foldable canopy'],specs:{}} ,{url});
 const product=attachReviewEvidence(raw,normalizeReviewImport(imported,asin,url));
 assert.equal(product.reviewMetadata.sampleSize,2);assert.equal(product.reviewMetadata.ratedCount,2);
 assert.equal(product.reviewMetadata.averageRating,3);assert.equal(product.reviewMetadata.dateRange.from,'2026-11-01');
 assert.equal(product.reviewMetadata.datedCount,1);
 assert.equal(product.evidence.find(e=>e.id==='R1').sourceType,'user_review_import');
 assert.equal(enrichProduct(product).evidence.filter(e=>e.id.startsWith('R')).length,2);
});
test('theme counts and quotations are derived from actual cited sample records',()=>{
 const product=attachReviewEvidence(enrichProduct({asin,title:'Chair',features:['Foldable'],specs:{}},{url}),normalizeReviewImport(imported,asin,url));
 const out=summarizeReviews([{label:'收纳顾虑',type:'concern',evidenceIds:['R2','R2'],count:999,quotes:['假的好评']}],product);
 assert.equal(out.status,'analyzed');assert.equal(out.themes[0].count,1);
 assert.equal(out.themes[0].quotes[0].text,imported.items[1].text);
 assert.throws(()=>summarizeReviews([{label:'伪造主题',type:'positive',evidenceIds:['R999']}],product),/评论|引用/);
 assert.equal(summarizeReviews([],enrichProduct({asin,title:'Chair',features:['Foldable'],specs:{}})).status,'not_provided');
});
test('review source URLs require a real review path or a matching product ASIN',()=>{
 for(const sourceUrl of ['https://www.amazon.com/else/gp/customer-reviews/RTEST','https://www.amazon.com/product-reviews/','https://www.amazon.com/gp/customer-reviews/','https://www.amazon.com/product-reviews/NOT_AN_ASIN','https://www.amazon.com/product-reviews/B09B8V1LZ3']){
  assert.throws(()=>normalizeReviewImport({asin,items:[{text:'这是合成测试评论原文。',sourceUrl}]},asin,url));
 }
 assert.equal(normalizeReviewImport({asin,items:[{text:'这是合成测试评论原文。',sourceUrl:'https://www.amazon.com/product-reviews/'+asin}]},asin,url).length,1);
});

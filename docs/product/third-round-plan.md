# 第三轮：评论证据、商品身份与部署验收

继续执行已批准设计7.3（有真实资料才做评论增强）、8.2（变体与来源身份）和10（正式交付）。所有依赖、缓存、镜像、临时文件放D盘。不会编造评论、评审结论或上线链接。

## 评论导入合同

创建任务的可选字段：

```json
{"reviews":{"asin":"B0CXT9RSGQ","items":[{"text":"用户持有的原始评论正文","rating":4,"date":"2026-11-01","sourceUrl":"https://www.amazon.com/gp/customer-reviews/R123"}]}}
```

- ASIN必须与输入商品编号相同；1..50条；正文8..2000 Unicode字符；总正文≤30000字符；rating可省略，否则整数1..5；date可省略，否则有效YYYY-MM-DD、不晚于客户端约定的Asia/Shanghai当日；sourceUrl可省略，否则HTTPS官方Amazon同站域名的/gp/customer-reviews/评论编号或/product-reviews/同商品编号路径。用户明确提供，不宣称自动采集或购买身份已验证。
- 归一化去除完全重复正文，保留 `reviews:[{id:'R1',text,rating:null|1..5,date:null|string,sourceUrl:''|url}]`；HTML作为文本；导入不触发远程抓取。
- `reviewMetadata={asin,sampleSize,ratedCount,averageRating:null|number,dateRange:{from,to}|null,sampling:'user_provided',detail}`；缺失日期不推定完整采样范围。
- 全部评论加入rawProduct.evidence，ID为R1..、sourceType:'user_review_import'；F参数依据保持原含义。评论中出现的性能数字不得成为商品事实的依据。
- reviewAnalysis在有样本时为 `{status:'analyzed',detail,sampleSize,ratedCount,averageRating,dateRange,themes:[{label,type:'positive'|'concern'|'request',evidenceIds:['R1'],count,quotes:[{reviewId,text,sourceUrl}]}]}`。count及quotes仅后端按引用计算，不接受模型编造百分比或原话。无样本保持not_provided。
- 模型生成主题和购买顾虑时可引用R；产品主推卖点、口播与分镜必须有F依据，评论不能代替型号、功率、认证等客观规格。主题必须引用实际评论，不以标题/星级代替正文。
- reviews参与任务去重fingerprint；raw商品短期cache不得混入上一任务的评论，下次未导入应无评论；同ASIN不同评论仍复用自动采集资料，不复用创作结果。
- UI新增折叠的“导入评论资料”JSON文本框，可从本地JSON读取，显示格式与归属声明。默认主路径仍只要链接。结果显示样本数、评分样本、时间范围与缺失情况，主题可展开原文。补充资料重提保留原评论。
- Markdown/JSON导出保留导入身份、样本范围、主题和原文；纯口播导出不变。

## 商品身份与变体

- URL规范化明确保留安全变体参数（th,psc,variation,variant），不保留追踪参数。
- 页面隐藏ASIN、当前商品表单、规格ASIN或canonical能提供当前身份时，若与请求ASIN不同则不作为正确商品静默成功，尝试备用；全部不符返回PRODUCT_IDENTITY_MISMATCH并提示核对变体。不能用推荐区任意dp链接判断身份。
- 没有可确认ASIN时不冒充已确认，source.identity.status='unverified'并提示；有一致身份则verified。多条当前身份冲突则明确拒绝。
- 有限页面响应大小，Curl禁用非HTTP/HTTPS重定向；不引入任意地址采集功能。

## 文件归属与验证

- 主代理：`src/reviewEvidence.js`,`src/productEvidence.js`,`src/llmAnalyzer.js`,`src/taskManager.js`,`src/exporter.js`,评论测试、接口测试、e2e联调。
- UI代理：`public/**`，严格按上述合同；不改后端。
- 采集代理：`src/urlParser.js`,`src/amazonFetcher.js`,`test/collection.test.js`，身份与变体及响应边界；不改productEvidence。
- 容器代理：现有Dockerfile/compose的无密钥构建运行验证及报告，不替换为来源不明镜像，不更改系统代理。镜像存D:\DockerDesktopWSL。注册表不可达时保留事实，准备D盘交付包。
- 新行为先写失败回归，再实现；全套单元/API与浏览器回归，评论夹具明确是合成测试材料，不宣称真实用户评审。需要时做一次有限真实模型调用验证新JSON合同。

## 执行结果

评论后端、导入界面、主题原文展示和导出已实现，失败重提保留当前样本，缓存不会串入上一任务的评论。身份校验、变体保留、响应大小约束已实现；已发现身份冲突后，缺少编号的备用页面不能静默恢复。

最终自动化验证：78项单元/API与6项浏览器测试通过。一次真实模型调用通过新合同（111字主稿，使用明确标注的合成评论），三个真实商品重新采集并确认ASIN一致。独立复核三个P2均关闭。详细证据见 `docs/validation/verification.md`。

交付脚本生成D盘源码ZIP并逐文件复核，排除实际密钥与用户数据。Docker配置静态校验通过；官方注册表超时使容器运行验收仍未完成。公网网址、GitHub远程链接、最终地区盲测和真实人评尚未落实，不把这些条件标为完成。

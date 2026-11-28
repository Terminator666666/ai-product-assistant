# 第三轮独立代码复核

以下结果记录复核时的实现。复现使用合成页面和评论，未调用付费模型。

| 优先级 | 位置 | 复现与影响 |
| --- | --- | --- |
| P2 | `src/amazonFetcher.js`，`extractHtmlIdentity` 的 canonical 判断 | 传入请求 ASIN `B0CXT9RSGQ`，在带标题和卖点的 HTML 中添加 canonical `https://www.amazon.com/Chair/dp/B012345678`。实测身份返回 `unverified`，因此其他商品的资料可以进入分析。应通过同一商品 URL 解析器识别带名称的 Amazon 路径。 |
| P2 | `src/amazonFetcher.js`，隐藏 ASIN 选择器 | 当前商品隐藏字段为 `B0CXT9RSGQ`，推荐区购物车表单另有 `<input type="hidden" name="ASIN" value="B012345678">`。实测抛出 `PRODUCT_IDENTITY_MISMATCH`。应限定当前商品表单或身份节点。 |
| P2 | `src/reviewEvidence.js`，`normalizeReviewImport` | 将同站 `https://www.amazon.com/example/product-reviews/` 作为来源，ASIN 与输入匹配，实测成功导入并保留此链接。路径缺少商品或评论标识。应核对具体评论路由与标识，再使用可识别的商品 ASIN 校验归属。 |
| 口径已确认 | `src/reviewEvidence.js`，日期上限 | 客户端约定使用 Asia/Shanghai 的当前日期。巴黎冬令时 11 月 27 日 18:00 对应上海 11 月 28 日 01:00，此时可提交 11 月 28 日的评论，符合该约定。 |

`node --test test/reviews.test.js` 三项通过。按代码追踪，主题引语及数量由所引原文生成；参数数值审核读取商品标题、特性和规格；任务指纹包含评论，资料缓存查询按所有者和商品键隔离，并在复用时重新附加本次评论。导出界面与服务端均使用 GET 和 `format=markdown|json|text`，对应 MIME 为 `text/markdown`、`application/json`、`text/plain`。本次结论不包含真实部署或浏览器端到端验收。
# 修复复验

独立重跑上表三个 P2 的原始输入，三个断言全部通过。带名称的其他商品 canonical 返回 `PRODUCT_IDENTITY_MISMATCH`，含其他推荐商品表单的当前商品返回 `verified`，错误路径的同站评论来源返回 `INVALID_REVIEW_IMPORT`。三项均已关闭。

## 主代理补充回归

随后发现跨通道身份状态边界：错误商品之后的缺少编号页面会被接受。新增回归先得到“Missing expected rejection”，再增加仅允许 `verified` 备用页面消除既有身份冲突的判断。20项采集测试及完整78项单元/API测试通过，编号一致的第三通道仍能正常恢复。此项是主代理补充验证，不冒称独立复核结论。

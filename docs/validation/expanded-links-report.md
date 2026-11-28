# 扩大真实链接测试与失败复盘

日期：2026-11-27，Asia/Shanghai。环境：本地 Windows、Node.js 24.14.0、现有 Amazon 网络和已配置的真实模型服务。外部请求没有注入夹具，没有使用手动资料，没有为了通过而增加任务预算。

## 首轮结果与统计边界

- 新增目的链接 48 条：美国站 40 条、英国/德国/日本/加拿大各 2 条。采集首轮 **41/48**；美国 **39/40**，加拿大 **2/2**，英国、德国、日本各 **0/2**。
- 从这批链接中预选的 12 条真实完整流程，首轮 **9/12**，实际模型请求 16 次。8 条一次模型请求通过，1 条经内容修复后通过；另 1 条内容失败、2 条模型连接失败。完整流程成绩包含采集、模型、内容规则、三个备选、分镜、导出与会话隔离。
- 9 条成功主稿为 107–120 字，均实际完成图片观察。成功任务端到端耗时 74.0–140.5 秒，中位数 86.0 秒；只描述本次成功样本，不是 P95、SLA 或长期性能结论。
- 三条真实结果在浏览器打开，正文与接口完全一致；390px 手机无横向溢出，刷新恢复成功，未捕获页面错误为 0。9 个成功任务各验证 text/Markdown/JSON，另一个匿名会话读取 12 个任务均为 404。
- 41 个可采集页面全部核对 ASIN 一致；其中 18 个没有可确认价格，保持缺失/暂无货说明，不由模型补价。能采集资料不等于当前可购买，更不等于完整创作成功。

## 链接如何选取

先请求 12 个固定来源页面，8 个 HTTP 200、4 个 HTTP 404。对每个可用来源，按 DOM 顺序取前五个带商品名的新 /dp/ 链接，排除此前两组共 60 个候选及早期六个完整生成商品；在测试目的页面前锁定 40 个美国链接，再加入 8 个跨站候选。完整流程按来源轮询预选 12 个，失败不换样。发现阶段的 4 个 404 单列，未混入 48 个目的链接分母。

来源标签不等于真实品类：“宠物用品候选”实际来源为 Sharpie 记号笔，推荐得到打印纸；桌游页包含 Kindle。测试覆盖以采集到的真实商品名为准，包含厨房工具、阅读设备、护肤品、家具、键盘、玩具和办公耗材。推荐区有相关性与可访问性偏差；跨站候选仅复用已知美国 ASIN，未证实当地上架。不能称随机抽样，也不能将跨站失败断言为商品下架。

锁定清单：[expanded-links-manifest.json](expanded-links-manifest.json)，SHA-256：`68f7a7b893a5187b67d5df4ddef4bf2d852e832bfa1003f316e62ba25843c235`。可分享的逐条结果：[expanded-links-summary.json](expanded-links-summary.json)。原始完整记录仍在本机 artifacts 中，包含任务资料，不默认打入源码包。

## 真实失败：能确认什么、修了什么

| 事件 | 证据与原因 | 处理与剩余边界 |
| --- | --- | --- |
| Sorry! 桌游首轮采集失败 | HTTP 200，正确 ASIN，6 项功能和 40 项规格。旧规则把 Sorry 开头的商品名统统当成错误页；Markdown 也有同类判断。 | 共享精确错误页判定，保留资料不足与 ASIN 拦截。先复现失败再修复；定向真实采集成功 4.9 秒。首轮仍记 39/40。 |
| 英国、德国共 4 条候选失败 | Node、Curl 明确观察到 Amazon 访问验证，Jina 请求失败。 | 返回 ROBOT_CHECK 并保留通道记录；定向英国复测仍被拦截，不冒充成功。需可用数据源或用户补充资料，后者不能计自动采集。 |
| 日本 2 条候选失败 | Node/Jina fetch failed，Curl 约 18 秒后退出码 28。 | 只能确认当前访问超时/请求失败，不能证明商品不存在或确定 DNS/TLS 根因。 |
| U-Taste 打蛋器内容失败 | 两次 HTTP 200。第一次分析的 11.85/3.07 英寸被校验拒绝；原始规格实际写作 11.85"L × 3.07"W。第二次开头未过启发式规则，草稿保留。 | 发现尺寸校验不能识别带引号轴标，新增精确解析，支持中文长宽核对；错轴/功率仍拒绝。原草稿仍未通过开头规则。不能把全部失败说成模型胡编。 |
| OXO 甩干器、TruSkin 面霜连接失败 | 两个任务各两次请求均为 connect 阶段 UND_ERR_CONNECT_TIMEOUT、无 HTTP 响应。 | 预算内等待重试后停止，未返回伪完成。后续新任务均成功，但不能证明外部网络根因已解决。 |
| Sorry! Markdown 导出测试误报 | 独立复测任务状态 completed，文字通过；测试用原始字符串匹配，却未处理正确的 Markdown 转义 Sorry\!。 | 修正测试核验：提取口播节后仅解码规定的转义，再逐字比较；text/JSON 同样核对当前正文，不靠任意字段包含字符串。原误报保留。 |

代码改动没有取消字数、客观参数、商品身份、分析结构、三个开头或分镜检查，没有截断正文、删除失败任务、无限重试、绕过限额，亦未将文字降级标为图片成功。数字规则更新为 2026-11-27.dimensions，旧稿需重新复检。

## 48 条目的链接首轮采集明细

| 编号 | 链接 | 实际商品名或发现页锚点 | 首轮 | 秒 |
| --- | --- | --- | --- | --- |
| new-01 | [B0D9P182QJ](https://www.amazon.com/dp/B0D9P182QJ) | U-Taste Wire Whisk for Cooking, 18/10 Stainless Steel Balloon Wisk, L/Red | 成功，ASIN一致 | 4.2 |
| new-02 | [B07TMHKV74](https://www.amazon.com/dp/B07TMHKV74) | Amazon Basics Stainless Steel Wire Whisk Set for Cooking, Different Sizes, Easy to Hold Ergonomic Handle, 3 Piece, Black/Silver | 成功，ASIN一致 | 3.4 |
| new-03 | [B07ZLDY79R](https://www.amazon.com/dp/B07ZLDY79R) | KitchenAid Classic Utility Whisk, 10.5 Inch, Black | 成功，ASIN一致 | 2.6 |
| new-04 | [B07ZLDXBXJ](https://www.amazon.com/dp/B07ZLDXBXJ) | KitchenAid Classic Utility Whisk, 10.5-Inch, Pistachio | 成功，ASIN一致 | 3.5 |
| new-05 | [B09WGTDPN5](https://www.amazon.com/dp/B09WGTDPN5) | Misen Stainless Steel Balloon Whisk - Dishwasher Safe - Ergonomic Silicone Grip, Versatile Cooking Whisk for Eggs, Durable Construction - Professional-Grade Kitchen Tool - Blue | 成功，ASIN一致 | 2.7 |
| new-06 | [B0FHJT1GML](https://www.amazon.com/dp/B0FHJT1GML) | Amazon Basics Salad Spinner with Non-Skid Base and Spin Knob, Removable Basket Colander, 4.2 qt., BPA-Free, Linen Gray | 成功，ASIN一致 | 4.1 |
| new-07 | [B000ND5C9I](https://www.amazon.com/dp/B000ND5C9I) | OXO Good Grips Stainless Steel Salad Spinner | 成功，ASIN一致 | 3.2 |
| new-08 | [B0BTY21DR3](https://www.amazon.com/dp/B0BTY21DR3) | Ourokhome 6.3 QT Salad Spinner with Fully Removable Lid, Large Lettuce Dryer with One-Hand Press Pump, Instant Stop Brake Button and Retractable Handle, Vegetable Washer & Spinner for Greens and Herbs | 成功，ASIN一致 | 3.9 |
| new-09 | [B0CRB16Y4L](https://www.amazon.com/dp/B0CRB16Y4L) | Brigii Salad Spinner, 4.24 Quart Lettuce Spinner, Vegetable Spinner | 成功，ASIN一致 | 3.3 |
| new-10 | [B0DF6MLJ4S](https://www.amazon.com/dp/B0DF6MLJ4S) | Stainless Steel Salad Spinner, BPA Free, Quick Dry & Stop, 5.3 Qt | 成功，ASIN一致 | 2.7 |
| new-11 | [B07741S7Y8](https://www.amazon.com/dp/B07741S7Y8) | International Version – Kindle Paperwhite – (previous generation - 2018 release) Now Waterproof with 2x the Storage - 8 GB | 成功，ASIN一致 | 2.8 |
| new-12 | [B08J8BQN82](https://www.amazon.com/dp/B08J8BQN82) | Amazon Basics Junior 4-to-Score Giant Premium Plastic Party Game for Kids & Adults, Indoor & Outdoor, BPA-Free with Carrying Bag, Blue, Yellow, Red, Green, Large | 成功，ASIN一致 | 2.8 |
| new-13 | [B098QC75DW](https://www.amazon.com/dp/B098QC75DW) | Pup Go 4 in a Row Connect Game, Christmas Games Gift for Family Party Night | 成功，ASIN一致 | 2.8 |
| new-14 | [B076HK9H7Z](https://www.amazon.com/dp/B076HK9H7Z) | Sorry! Board Game for Kids Ages 6 and Up; Classic Hasbro Board Game; Each Player Gets 4 Pawns; Family Game（仅发现页名称） | FETCH_FAILED | 16.8 |
| new-15 | [B09V28QJYP](https://www.amazon.com/dp/B09V28QJYP) | Pup Go Travel Size 4 in a Row Connect Board Game for Kids 3+, 5.2x3.7 in | 成功，ASIN一致 | 2.6 |
| new-16 | [B016LBICJW](https://www.amazon.com/dp/B016LBICJW) | TruSkin Vitamin C Brightening Face Wash with Rosehip Oil, 4 fl oz | 成功，ASIN一致 | 3.2 |
| new-17 | [B0166W9GMI](https://www.amazon.com/dp/B0166W9GMI) | TruSkin Vitamin C Face Cream - Brightening Daily Moisturizer, 2 fl oz | 成功，ASIN一致 | 3.2 |
| new-18 | [B09V98Q9Z2](https://www.amazon.com/dp/B09V98Q9Z2) | TruSkin SPF 30 Mineral Face Sunscreen with Zinc Oxide, 1.7 fl oz | 成功，ASIN一致 | 3.6 |
| new-19 | [B0DX4M3GDJ](https://www.amazon.com/dp/B0DX4M3GDJ) | TruSkin SPF 30 Tinted Mineral Sunscreen Serum with Zinc Oxide - 1 fl oz | 成功，ASIN一致 | 3.2 |
| new-20 | [B00K32VXTW](https://www.amazon.com/dp/B00K32VXTW) | TruSkin Hyaluronic Acid Serum for Face - Hydrating and Plumping - 1 fl oz | 成功，ASIN一致 | 3.9 |
| new-21 | [B0HM6MHWWZ](https://www.amazon.com/dp/B0HM6MHWWZ) | Outsunny Wooden Rocking Chair Slatted Design Oversized Back Carbonized | 成功，ASIN一致 | 3.3 |
| new-22 | [B0GVRTRLB2](https://www.amazon.com/dp/B0GVRTRLB2) | EVER ADVANCED Double Camping Chairs with Canopy, 800lbs 2 Person Loveseat | 成功，ASIN一致 | 3.0 |
| new-23 | [B0HB3XMHGK](https://www.amazon.com/dp/B0HB3XMHGK) | Camping Folding Chair, Outdoor Portable Lawn Chair with Cup Holder, Blue | 成功，ASIN一致 | 2.7 |
| new-24 | [B0HCN44DGW](https://www.amazon.com/dp/B0HCN44DGW) | Portable Camping Chair, 400LBS Capacity Compact Folding Chair | 成功，ASIN一致 | 3.0 |
| new-25 | [B0HCZ6W1J2](https://www.amazon.com/dp/B0HCZ6W1J2) | XWILD Folding Camping Chair, Portable Beach Chair with Armrests, Support 300lbs Field Chair for Outdoor, Picnic, Travel & Fishing Low Back - Khaki | 成功，ASIN一致 | 3.2 |
| new-26 | [B005DVQZM8](https://www.amazon.com/dp/B005DVQZM8) | Logitech Touch Keyboard K400 | 成功，ASIN一致 | 3.4 |
| new-27 | [B01M0YI3EE](https://www.amazon.com/dp/B01M0YI3EE) | Logitech MK320 Wireless Desktop Keyboard and Mouse Combo — Entertainment Keyboard and Mouse, 2.4GHz Encrypted Wireless Connection, Long Battery Life (Renewed) | 成功，ASIN一致 | 3.3 |
| new-28 | [B00LL4QQ7U](https://www.amazon.com/dp/B00LL4QQ7U) | iKKEGOL USB Mini Slim Wired 78 Key Small Super Thin Compact Keyboard for Desktop Laptop PC Win 7 Mac (Black) | 成功，ASIN一致 | 3.1 |
| new-29 | [B07C66PFDR](https://www.amazon.com/dp/B07C66PFDR) | Logitech K350 2.4Ghz Wireless Keyboard (Renewed) | 成功，ASIN一致 | 3.3 |
| new-30 | [B07SD98VP7](https://www.amazon.com/dp/B07SD98VP7) | Logitech K270 Wireless Keyboard and M185 Wireless Mouse Combo — Keyboard and Mouse Included, Long Battery Life (Black with Mouse) | 成功，ASIN一致 | 2.9 |
| new-31 | [B009EB90XO](https://www.amazon.com/dp/B009EB90XO) | Lego 40527 Easter Chicks | 成功，ASIN一致 | 3.8 |
| new-32 | [B01N8X64XV](https://www.amazon.com/dp/B01N8X64XV) | LEGO Classic Orange Creativity Box 10709 Building Kit | 成功，ASIN一致 | 3.2 |
| new-33 | [B07GXC4R9R](https://www.amazon.com/dp/B07GXC4R9R) | LEGO Architecture Paris Model Building Set - Detailed Display Building Block Set for Kids, Boys and Girls, Ages 12+ - Unique Gift for Travel & Architecture Enthusiasts - 21044 | 成功，ASIN一致 | 4.1 |
| new-34 | [B07GXMPSRS](https://www.amazon.com/dp/B07GXMPSRS) | LEGO Classic Basic Brick Set 11002 Building Kit (300 Pieces) | 成功，ASIN一致 | 3.6 |
| new-35 | [B07WD5WY7F](https://www.amazon.com/dp/B07WD5WY7F) | LEGO Classic Bricks and Houses 11008 Kids’ Building Toy Starter Set with Fun Builds to Stimulate Young Minds (270 Pieces) | 成功，ASIN一致 | 3.0 |
| new-36 | [B01FV0F13E](https://www.amazon.com/dp/B01FV0F13E) | Amazon Basics Multipurpose Copy Printer Paper, 20 lb, 8.5 x 11 Inches, 10 Reams (5,000 Sheets), 92 Bright White | 成功，ASIN一致 | 3.1 |
| new-37 | [B072FVQNWM](https://www.amazon.com/dp/B072FVQNWM) | Hammermill Printer Paper, 20 lb Copy, 8.5 x 11-8 Ream (4,000 Sheets) - 92 Bright, Made in the USA | 成功，ASIN一致 | 3.0 |
| new-38 | [B0FMDVKS2C](https://www.amazon.com/dp/B0FMDVKS2C) | (24 Pads) Sticky Notes 3x3 Inches,Bright Colors Self-Stick Pads | 成功，ASIN一致 | 3.0 |
| new-39 | [B0D6RPPK9H](https://www.amazon.com/dp/B0D6RPPK9H) | (18 Pads) Sticky Notes 3x3 inch, 9 Bright Colors Self-Stick Pads | 成功，ASIN一致 | 3.4 |
| new-40 | [B0DSH5V1TT](https://www.amazon.com/dp/B0DSH5V1TT) | Amazon Basics Cardstock Paper, 8.5" x 11", 65 lb/176 gsm, 96 Bright White, 250 Sheets | 成功，ASIN一致 | 2.9 |
| market-1 | [B09B8V1LZ3](https://www.amazon.co.uk/dp/B09B8V1LZ3) | — | FETCH_FAILED | 13.0 |
| market-2 | [B00004OCIP](https://www.amazon.co.uk/dp/B00004OCIP) | — | FETCH_FAILED | 12.2 |
| market-3 | [B09B8V1LZ3](https://www.amazon.de/dp/B09B8V1LZ3) | — | FETCH_FAILED | 13.5 |
| market-4 | [B00004OCIP](https://www.amazon.de/dp/B00004OCIP) | — | FETCH_FAILED | 13.0 |
| market-5 | [B09B8V1LZ3](https://www.amazon.co.jp/dp/B09B8V1LZ3) | — | FETCH_FAILED | 39.3 |
| market-6 | [B00004OCIP](https://www.amazon.co.jp/dp/B00004OCIP) | — | FETCH_FAILED | 38.8 |
| market-7 | [B09B8V1LZ3](https://www.amazon.ca/dp/B09B8V1LZ3) | Amazon Echo Dot (5th gen), Vibrant sounding Alexa speaker, Great for bedrooms, dining rooms and offices, Designed for Alexa+, Charcoal | 成功，ASIN一致 | 10.0 |
| market-8 | [B00004OCIP](https://www.amazon.ca/dp/B00004OCIP) | OXO Good Grips Swivel Peeler, Black | 成功，ASIN一致 | 7.4 |

## 12 条预选完整流程明细

| 编号 | 商品 | 首轮结果 | 秒 | 模型请求 | 字数 | 图片 |
| --- | --- | --- | --- | --- | --- | --- |
| new-01 | [U-Taste Wire Whisk for Cooking, 18/10 Stainless Steel Balloon Wisk, L/Red](https://www.amazon.com/dp/B0D9P182QJ) | CONTENT_INVALID | 149.7 | 2 | — | 未完成 |
| new-06 | [Amazon Basics Salad Spinner with Non-Skid Base and Spin Knob, Removable Basket Colander, 4.2 qt., BPA-Free, Linen Gray](https://www.amazon.com/dp/B0FHJT1GML) | 完整通过 | 78.6 | 1 | 107 | analyzed |
| new-11 | [International Version – Kindle Paperwhite – (previous generation - 2018 release) Now Waterproof with 2x the Storage - 8 GB](https://www.amazon.com/dp/B07741S7Y8) | 完整通过 | 84.6 | 1 | 114 | analyzed |
| new-16 | [TruSkin Vitamin C Brightening Face Wash with Rosehip Oil, 4 fl oz](https://www.amazon.com/dp/B016LBICJW) | 完整通过 | 89.1 | 1 | 110 | analyzed |
| new-21 | [Outsunny Wooden Rocking Chair Slatted Design Oversized Back Carbonized](https://www.amazon.com/dp/B0HM6MHWWZ) | 完整通过 | 86.0 | 1 | 114 | analyzed |
| new-26 | [Logitech Touch Keyboard K400](https://www.amazon.com/dp/B005DVQZM8) | 完整通过 | 80.0 | 1 | 113 | analyzed |
| new-31 | [Lego 40527 Easter Chicks](https://www.amazon.com/dp/B009EB90XO) | 完整通过 | 89.1 | 1 | 111 | analyzed |
| new-36 | [Amazon Basics Multipurpose Copy Printer Paper, 20 lb, 8.5 x 11 Inches, 10 Reams (5,000 Sheets), 92 Bright White](https://www.amazon.com/dp/B01FV0F13E) | 完整通过 | 74.0 | 1 | 120 | analyzed |
| new-02 | [Amazon Basics Stainless Steel Wire Whisk Set for Cooking, Different Sizes, Easy to Hold Ergonomic Handle, 3 Piece, Black/Silver](https://www.amazon.com/dp/B07TMHKV74) | 完整通过 | 140.5 | 2 | 112 | analyzed |
| new-07 | [OXO Good Grips Stainless Steel Salad Spinner](https://www.amazon.com/dp/B000ND5C9I) | MODEL_UNAVAILABLE | 40.7 | 2 | — | 未完成 |
| new-12 | [Amazon Basics Junior 4-to-Score Giant Premium Plastic Party Game for Kids & Adults, Indoor & Outdoor, BPA-Free with Carrying Bag, Blue, Yellow, Red, Green, Large](https://www.amazon.com/dp/B08J8BQN82) | 完整通过 | 89.2 | 1 | 110 | analyzed |
| new-17 | [TruSkin Vitamin C Face Cream - Brightening Daily Moisturizer, 2 fl oz](https://www.amazon.com/dp/B0166W9GMI) | MODEL_UNAVAILABLE | 39.3 | 2 | — | 未完成 |

## 独立后续复测（不改写首轮成绩）

这些是新匿名会话中的新任务，重新走真实采集和模型；不是旧任务原地重试，也未复用旧会话权限。首次后续复测发生在尺寸规则修复加载前，因而不能归因于该修复。

### 后续记录 1

原始记录：`artifacts/expanded-workflow-followup-2026-11-27T12-17-22-682Z.json`；模型请求 5 次。

| 编号 | 应用状态 | 全链核验 | 秒 | 图片 | 备注 |
| --- | --- | --- | --- | --- | --- |
| new-01 | completed | 通过 | 152.7 | analyzed | 三个导出及会话隔离通过 |
| new-07 | completed | 通过 | 77.1 | analyzed | 三个导出及会话隔离通过 |
| new-17 | completed | 通过 | 77.1 | analyzed | 三个导出及会话隔离通过 |
| new-14 | completed | 未通过 | 84.6 | unavailable | markdown export does not contain current script |

浏览器：手机布局 通过，刷新恢复 通过，页面错误 0。

### 后续记录 2

原始记录：`artifacts/expanded-workflow-followup-2026-11-27T12-24-56-994Z.json`；模型请求 2 次。

| 编号 | 应用状态 | 全链核验 | 秒 | 图片 | 备注 |
| --- | --- | --- | --- | --- | --- |
| new-14 | completed | 通过 | 104.3 | unavailable | 三个导出及会话隔离通过 |

浏览器：手机布局 通过，刷新恢复 通过，页面错误 0。

最后一次 Sorry! 复测在最终尺寸规则下完成，三个导出均核验通过；主图读取仍超时，保持文字降级。模型首次连接超时后，在原有两次调用预算内重试成功，说明恢复路径可用，也说明外部网络仍会波动。

尺寸修复另用首次真实采集资料离线回放：11.85 英寸长度及 3.07 英寸宽度通过，交换轴失败；原来那份普通开头草稿仍失败。这是规则回归，不计新模型成功。

自动化回归：`npm test` 105 项通过、0 失败；`npm run test:e2e` 11 项通过、0 失败。新增覆盖商品名错误页边界、通道错误分类、明确轴标尺寸与错轴/功率反例，以及包含 Markdown 特殊符号的导出正文核验。自动化中的外部服务使用受控材料，与上述真实联网成绩分开统计。

## 成功主稿供面试走查

以下为首轮真实输出，未人工改写。展示内容不代表已有人工评审或投放效果。

**new-06 · 107 字**

做沙拉前，洗好的菜还在滴水吗？这款Amazon Basics沙拉甩干篮，把洗好的叶菜放进篮里，盖好后转动旋钮，甩去多余水分。接着通过盖上的排水孔倒水，不用再把盖子揭开。想把洗菜后的去水步骤接得更顺手，可以看看这款。

**new-11 · 114 字**

周末坐在公园里，想读几页书吗？这款Kindle Paperwhite是2018款国际版，防眩光屏幕支持在明亮阳光下阅读。天色暗下来，可以调节内置阅读灯，继续看手头的章节。想在户外空闲时读书，可以关注这两项功能，购买前先确认库存。

**new-16 · 110 字**

晚上洗脸，想把脸上的污垢洗掉？这瓶TruSkin维C洁面乳，主打日常清洁，帮助去除污垢和残妆。取少量加水后，轻轻揉洗面部和颈部，闭眼彻底冲净，再轻拍擦干。第一次用，提前二十四小时做局部测试；想找日常洁面，可以先看看这瓶。

**new-21 · 114 字**

浇完花，想在门廊坐着歇一会儿？这把Outsunny摇椅，可以放进你的休息角。坐下后轻轻摇动，让忙完院子后的空当留给自己。两边的车轮造型扶手，让手臂有地方搭着，也添一点乡村味道。挑好位置前，先确认是硬质地面，再核对尺寸和摆放空间。

**new-26 · 113 字**

电脑连着电视，搜片名还得找鼠标？Logitech K400把键盘和触控板放在一起，输入片名后，手移到触控板就能继续控制指针。它采用无线连接，适合想在同一块键盘上完成输入和指针操作的人。下单前，记得核对设备兼容性和实际发货版本。

**new-31 · 111 字**

复活节想给桌面添点自己拼的装饰吗？这款乐高40527复活节小鸡，是一套积木拼搭玩具。留一段空闲，把零件逐步拼成主题造型，再摆到桌面，让节日布置多一个亲手完成的小物件。页面标注三百一十八片，购买前记得核对适用年龄和到手价格。

**new-36 · 120 字**

开会前要印一摞资料，纸备够了吗？这款Amazon Basics打印复印纸，一箱十令，共五千张，适合有批量打印任务的办公室集中备纸。打印前先检查纸盒，再按设备要求补入纸张。它是八点五乘十一英寸的Letter尺寸，下单前记得核对设备和文档设置。

**new-02 · 112 字**

早餐打蛋，该选哪支打蛋器？Amazon Basics这套有不同尺寸，可以先看碗的大小，再选一支打散蛋液。选的时候，留意搅拌头在碗里有没有活动空间。用完支持放进洗碗机清洗，方便安排餐后收拾。下单前，记得核对完整尺寸和清洁说明。

**new-12 · 110 字**

生日聚会，想安排一个轮流玩的游戏？这套Amazon Basics四连棋，两个人从棋架顶部轮流投环，边看棋盘边决定下一步往哪放。一局结束，操作释放滑块让棋环落下，就能准备下一局。想给聚会加个面对面的互动环节，可以看看这套。

## 如何复现

在项目根目录、可用网络和真实模型配置下：

```powershell
node scripts/validate-expanded-links.js --phase=collection
# 下一条会按正常额度消耗真实模型请求，先启动 npm start。
node scripts/validate-expanded-links.js --phase=workflow --generate
# 单独复测必须显式标为 followup，不能替换首轮清单。
node scripts/validate-expanded-links.js --phase=workflow --generate --followup --sample-ids=new-14
npm test
npm run test:e2e
```

发现脚本 discover-validation-links.js 不覆盖既有锁定清单；再次运行目的测试会生成新时间戳的原始记录。汇总脚本 summarize-expanded-validation.js 读取本次固定首轮与后续记录；源码包不包含原始记录，收件人可阅读汇总，也可自行复跑生成自己的记录。

本轮按用户要求只验证本地。PDF 的公网网址与 GitHub 仍是原题提交要求，未完成项保持标注。两名人工内容评审、正式环境与持续可用率不在本次结果内。

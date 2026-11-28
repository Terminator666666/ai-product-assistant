# AI 产品分析助手

[GitHub代码仓库（私有）](https://github.com/Terminator666666/ai-product-assistant)。提交笔试时需授予评审者仓库访问权限。

面向中文电商内容运营的商品洞察与口播创作工作台。输入 Amazon 商品链接，自动取得商品资料，解释购买价值，并交付可编辑、可核查的 150 字以内中文口播及拍摄提示。

这个项目把“理解商品、选择表达、交付成稿”作为一个工作任务。设计重点是让每个表达有资料可核对、每次修改有对应版本、每次失败能解释和恢复。先读[六个设计决定](docs/product/decisions.md)，再看[题目符合性分析](题目符合性分析.md)与[真实验证记录](docs/validation/verification.md)；面试走查顺序和可复现依据见[讲解提纲](docs/product/interview-guide.md)。

## 交付能力

- **商品资料有出处**：标题、价格、规格及商家描述保留原文、来源链接和获取时间。页面缺失项不补造；重复规格冲突展示出来并排除出确定参数。支持多个 Amazon 国家站及常见详情链接格式。
- **核对当前商品与变体**：保留支持的变体参数，以当前购买区、商品规格或 canonical 中的 ASIN 核对身份；错误商品转备用通道，已发现的身份冲突必须由编号一致的资料消除。页面不含编号时明确显示未确认。
- **分析围绕购买决策**：具体人群、使用动作、需求推断、功能收益、卖点优先级、购买顾虑与适用限制，并可展开对应资料。
- **内容可执行**：一段主口播、三个不同角度的开头和对应完整稿，配合建议画面、字幕和分镜。完整稿最多 150 个 Unicode 字符，含标点和空格；单独展示的开头已包含在正文。
- **表达有判断**：当前整稿显示匹配的角度、选择理由和资料依据；手工改稿后不沿用旧理由。理由属于创作判断，尚无投放效果验证。明确拍摄指令放在分镜，避免混入口播；旧规则保存的稿件可直接复检，无需再次请求模型。
- **透明检查**：非空中文、长度、完整句子、已识别数字参数的属性/数值/单位、部分夸大及虚构体验规则。规则范围和人工建议可查看。检查通过不表示独立实测、完整事实认证、平台合规认证或保证销售效果。
- **真实图片输入**：可选将 Amazon 主图以受限大小的实际图片传给支持图像的模型。只展示可见结构观察；未配置、图片不可读、接口拒绝图片等情况明确标记。本功能默认关闭，需验证接口后开启。
- **可选评论资料增强**：粘贴 JSON 或读取本地 JSON 文件，导入同商品的原文样本；显示样本数、评分及日期覆盖、主题与原话。数量和引语由后端从实际导入记录计算，不由模型编造，不外推为全体买家结论。
- **可恢复的任务**：服务端阶段、刷新恢复、失败后复用已有资料、7 天匿名历史、编辑复检、版本与对应分镜恢复，支持纯正文、Markdown 交付稿和 JSON 导出。
- **深色创作工作台**：主区优先展示口播、复制和编辑；商品资料与购买洞察在旁侧切换，切换时保留未保存正文。手机使用单栏与可关闭任务抽屉，支持键盘页签和焦点约束。视觉决策见 [DESIGN.md](DESIGN.md)。
- **保留失败草稿**：结果未通过完整验收或修复请求中断时，保留已取得的中文稿件。可修改、复检、复制和单独导出草稿；文字规则通过也不会把失败或中断任务标成已完成。
- **任务诊断**：完成页与失败页均可查看每次尝试的实际阶段时长、累计模型请求和已报告 token；供应商未返回用量时显示未知。口播预计时长按可配置语速估算，不宣称实测配音。
- **分类恢复**：每次模型请求独立保存耗时、HTTP状态、允许记录的网络错误和内容验收类别；修复成功也保留首轮失败。临时故障带抖动等待后重试，尊重服务端等待时间；鉴权、证书或响应过大直接停止。超时与重启保留供应商执行结果未知的记录，不假定未计费。
- **运行约束**：签名匿名会话隔离历史；模型调用前计入每日额度；默认最多两次调用、任务统一 180 秒截止、有限并发与队列。密钥仅存服务端。

图片观察与商家描述都不代表实测。系统未自动采集评论正文；只有用户导入样本时才展示评论主题，并标明来源与购买身份未经独立核实。没有评论数据时仍可基于功能给出清楚标明的需求分析。评论中的性能数字不能成为商品客观规格或口播参数的依据。

评论导入使用以下结构，`items` 请填写你持有的原始评论；此处仅展示格式，不提供虚构买家证言：

```json
{"asin":"B0CXT9RSGQ","items":[{"text":"请替换为你持有的原始评论正文","rating":4,"date":"2026-11-01"}]}
```

ASIN 必须与商品链接一致。支持 1–50 条，每条 8–2000 字符，正文合计最多 30000 字符，JSON 文件最多 150 KB。评分、日期及 `sourceUrl` 均可省略；日期不晚于 Asia/Shanghai 当日，来源链接须为同一 Amazon 站点的有效评论路径。相同正文去重，样本随当前任务保存；下个任务未导入时不会沿用。导入不触发远程评论抓取，Markdown 和 JSON 导出保留样本范围与原文。

## 本地运行

本机生产部署及临时公网试用记录见[本机部署说明](docs/validation/local-deployment.md)。后续Cloudflare免费入口已通过一次真实公网完整链路，网址、管理命令、方案比较和网络波动范围见[免费公网方案实测](docs/validation/local-public-options.md)；此前免费隧道的失败记录保留。

推荐 **Node.js 24.14.0**，最低 22.13.0；需要系统 `curl` 命令作为备用采集通道。SQLite 使用 Node 内置 `node:sqlite`，当前运行时会发出实验性提示，数据存储在 `DATA_DIR`。

本机项目依赖保存在 `D:\ai-coding\node_modules`，npm 下载缓存固定到 `D:\npm-cache`。Docker Desktop 的实际镜像磁盘位于 `D:\DockerDesktopWSL`；C盘 Docker WSL 路径为指向该目录的链接。后续依赖和镜像下载使用D盘，不迁移现有用户数据。

```powershell
npm ci
Copy-Item .env.example .env
```

在 `.env` 设置已有的 OpenAI Chat Completions 兼容模型服务：

```dotenv
LLM_API_KEY=你的密钥
LLM_BASE_URL=https://你的接口/v1
LLM_MODEL=你的模型
LLM_VISION_ENABLED=false
```

`LLM_BASE_URL` 使用域名或 `/v1` 根地址，程序调用 `/chat/completions`。不要填完整的 `/chat/completions` URL。图片理解还要求模型与中转服务接受 `image_url`；模型名称本身不能证明兼容性。

```powershell
npm start
```

访问 [http://localhost:3000](http://localhost:3000)。没有模型密钥时页面仍可访问，会明确提示未配置；不能完成真实生成。请保持页面最初设置的匿名 cookie，同一浏览器找回自己的任务；清除 cookie 后无法读取此前历史。

## 配置

| 变量 | 默认 / 行为 |
|---|---|
| `PORT` | 3000 |
| `LLM_API_KEY` | 必需；不返回到浏览器 |
| `LLM_BASE_URL` / `LLM_MODEL` | 沿用项目兼容接口配置，可替换 |
| `LLM_TIMEOUT_MS` | 单次请求默认 120000；仍受任务总时限约束 |
| `LLM_VISION_ENABLED` | false；开启后实际发送主图，可能增加用量 |
| `LLM_VISION_MODEL` | 可选；未设置时使用文字模型 |
| `DATA_DIR` | `./data`；SQLite 与持久化会话密钥目录 |
| `SESSION_SECRET` | 可选；生产建议固定随机强密钥。未填时自动生成并存入 SQLite |
| `SESSION_COOKIE_SECURE` | false；HTTPS 公网设置 true |
| `TASK_TIMEOUT_MS` | 180000，含排队时间 |
| `TASK_CONCURRENCY` | 2 |
| `TASK_QUEUE_LIMIT` | 20 |
| `TASK_RATE_LIMIT` | 每 IP 每分钟最多 12 次变更请求 |
| `TASK_MAX_ATTEMPTS` | 同任务总尝试默认5轮，配置上限10轮；达到上限仍保留资料和草稿 |
| `MODEL_DAILY_CALL_LIMIT` | 100，按 UTC 日统计每次真实模型请求；设为 0 禁止调用 |
| `SPEECH_CHARACTERS_PER_SECOND` | 4，范围 2–8，口播与开头预计时长的每秒字符数 |

每轮任务尝试最多两次模型请求，共用创作修复与图片降级预算；用户主动重试开启下一轮，默认同任务最多5轮，仍受每日总额度限制。token 用量来自接口返回；未配置准确计费信息，界面不会编造金额。服务重启后未完成任务标记为中断，用户主动重试，避免无记录重复收费。

单次模型超时包含连接与正文读取，正文最多2MiB。临时连接错误、408/429及指定5xx只在剩余预算允许时再试一次；等待通常1–1.5秒，服务端Retry-After更长则遵守，超过30秒或任务剩余时限不足时停止本轮。内容修复仍执行原验收，不以网络重试指令改写成稿。

## 验证

```powershell
npm test
npm run test:e2e
```

单元与 API 测试不调用付费模型。浏览器测试启动独立内存数据库应用，外部采集/模型使用夹具；真实结果解析、审核、任务和界面仍运行实际代码。

本机服务已通过 `npm start` 启动时，可运行 `node scripts/capture-ui-redesign.js` 生成桌面、手机、编辑和失败草稿截图，并检查四种视口溢出及实际样式的文字对比度。截图和报告保存在 `artifacts/ui-redesign`；截图商品是受控测试材料，不代表新增真实联网验证。

浏览器测试在 Windows 自动使用标准安装路径下的 Edge。其他环境可设置 `BROWSER_EXECUTABLE`，或先安装 Playwright Chromium：

```powershell
npx playwright install chromium
```

本机如需下载浏览器，先设置 `$env:PLAYWRIGHT_BROWSERS_PATH='D:\playwright-browsers'`；测试和运行时沿用该设置，浏览器依赖落在 D 盘。当前测试使用既有 Edge，无需额外下载。

真实采集验证不会自动调用模型；显式 `--generate` 才会产生模型费用：

```powershell
npm run validate:live
node scripts/validate-live.js --generate --vision
node scripts/benchmark-collection.js
node scripts/benchmark-collection.js --manifest=collection-discovered-manifest.json
```

最新扩大测试新增 48 条目的链接，首轮采集 **41/48**（美国 39/40、加拿大 2/2；英国、德国、日本各 0/2）。预选 12 条真实完整流程首轮 **9/12**，成功稿 107–120 字，均实际完成图片观察，三个导出及匿名会话隔离通过。三条失败样本后续独立新任务均完成，但首轮仍记 9/12；网络根因不能因恢复成功而宣布消除。逐条链接、真实稿件、失败原因和采样限制见[扩大测试报告](docs/validation/expanded-links-report.md)。

本轮发现并修复“Sorry!”商品名被当成错误页，以及带引号长宽规格不能识别的问题。Sorry! 桌游最终本地完整文字链路通过，图片读取超时如实标为降级；Markdown 的正确转义另引发测试误报，已修正测试比对并保留原记录。更早两组采集分别为18/30、30/30，早期六品类首轮完整生成4/6，记录均保留，未合并冒充随机抽样或稳定性指标。详见[验证记录](docs/validation/verification.md)与[历史采集报告](docs/validation/collection-report.md)。

两名人工评审可分别打开[六份真实稿件评审表](docs/validation/human-review.html)填写并打印。判断栏保持空白，尚未取得真实人评结果。

第四轮故障回归包含原生HTTP故障恢复、正文卡住、连接重置、超大响应、重试等待与取消、配置预检、逐次诊断及旧记录未知统计。三个真实商品再次核对当前 ASIN 成功。评论新合同另经一次真实模型调用验证，输入的两条评论明确为合成测试资料，不能算真实买家分析。最新测试数量、真实链路范围与限制见[验证记录](docs/validation/verification.md)。

`node scripts/review-recorded.js` 可对本地保留的旧真实稿离线回放规则，不调用模型。它需要源码包默认排除的原始调用记录，报告不会把旧样本被新规则拒绝改写成成功。第五轮由真实稿中的拍摄指令问题反推新增检查，保留反例及规则范围，详见验证记录。

## 运行监测

业务失败后的处理顺序、真实原因、解决方案及关闭条件见[业务失败分析与解决方案](docs/validation/business-failure-plan.md)。`node scripts/diagnose-dependencies.js`可做不带密钥、无模型生成的DNS/TCP/TLS和HTTP只读诊断；它证明当次可达性，不能代替完整创作验收。

```powershell
node scripts/operations-report.js
```

此脚本只读本机SQLite，仅输出计数：保留窗口内的提交、首次完整成功、用户重试恢复、手动资料、自动采集/缓存、模型修复/网络重试、图片与失败码。旧任务诊断不全时单列未知，不计成失败或补造成成功；首次请求成功率明确给出分母。请求时延样本不足20条时不输出P95。全站数据没有公开HTTP接口。

这是保留7天且尚未删除任务的观测，不是永久账本或SLA。需长期比较时保存带日期的报表；当前没有自动定时或告警任务。健康接口只证明进程响应，不能代替真实业务成功率。故障处理与发布条件见[运行手册](docs/validation/stability-runbook.md)。

## Docker 与公网交付

```powershell
docker compose up --build -d
```

镜像固定 Node 24.14.0，安装 Curl，非 root 运行，SQLite 使用命名数据卷；密钥不进入镜像。健康接口：`GET /api/health`。

公网部署选择一个支持 **Node 长运行服务、持久化卷与单实例** 的环境，挂载 `DATA_DIR`，通过 HTTPS 反向代理访问。设置固定 `SESSION_SECRET` 和 `SESSION_COOKIE_SECURE=true`，代理超时至少覆盖任务时限。任务状态可以轮询，不依赖长连接一直保持。

当前队列为单进程协调，**不要启动多个 worker 或副本共享数据库**；多实例需另做队列领取与恢复。默认不信任任意转发 IP 头，反向代理后的限流会按代理 IP 汇总；部署到可信代理时需要按实际代理拓扑配置并验证，不能直接无条件信任外部头。

公开部署前在最终地区复测 Amazon 采集、模型和图片接口，检查两个匿名浏览器的历史隔离。免费采集通道会受到 Amazon 地区和访问验证影响；手动资料是恢复选项，不能作为自动采集成功的成绩。需要更高稳定性时可接入授权数据 API 或商业采集服务。

本仓库已提供部署配置，本机Cloudflare临时公网入口已有一次完整验收；它仍有网络波动与有效期限制，详见[免费公网方案实测](docs/validation/local-public-options.md)。GitHub代码仓库已建立；尚未配置持续托管的公网主机或自有域名。提交前须复核部署网址可持续访问并授予评审者私有仓库访问权限。

在 Windows 可运行 `node scripts/package-submission.js`，生成 `artifacts/submission.zip`。源码包含测试、配置样例与交付文档，排除实际 `.env`、用户任务、会话、日志、依赖和原始模型记录；解压后需要重新安装依赖并配置密钥。逐文件校验与包哈希见[打包记录](docs/validation/submission-package.md)。

## 模块

| 路径 | 职责 |
|---|---|
| `src/amazonFetcher.js` / `urlParser.js` | 链接规范化、多通道采集与页面有效性 |
| `src/productEvidence.js` | 原始资料、来源及证据 |
| `src/reviewEvidence.js` | 评论导入边界、样本统计和原文引用 |
| `src/llmAnalyzer.js` / `contentQuality.js` | 模型创作、图片输入、结构验收与规则核对 |
| `src/modelReliability.js` | 有界HTTP响应、故障分类、重试等待与脱敏诊断 |
| `src/taskStore.js` / `taskManager.js` | SQLite、所有者隔离、队列、额度与版本 |
| `src/server.js` / `exporter.js` | HTTP、事件进度与导出 |
| `public/js/` | 工作台模块，原生 ES modules，无构建服务依赖 |

默认网页与 API 同源，不需要独立前端服务器。`/api/analyze` 保留原同步响应格式；新版界面使用 `/api/tasks` 创建任务并读取状态。

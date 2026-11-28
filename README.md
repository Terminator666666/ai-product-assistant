# AI 产品分析助手

输入 Amazon 商品链接，整理商品资料，分析适用人群和卖点，再生成一段150字以内的中文短视频口播。稿件可以编辑、复检、切换版本，并连同拍摄分镜一起导出。

[在线试用](https://instrumental-leading-miles-educational.trycloudflare.com) · [GitHub 源码](https://github.com/Terminator666666/ai-product-assistant) · [设计取舍](docs/product/decisions.md) · [测试记录](docs/validation/verification.md)

首次运行可直接看[运行步骤](RUNNING.md)，分别说明当前电脑试用和解压源码后的安装方法。

试用服务运行在本机，通过 Cloudflare 临时隧道开放。电脑需要保持开机联网，地址可能失效或变化。当前地址于2026-11-28更新，提交前请再次检查。

## 怎么使用

1. 粘贴一个公开的 Amazon 商品详情链接，点击“开始分析”。可以补充目标受众、发布平台和表达风格。
2. 查看商品资料和分析结果。价格、规格保留页面原文；缺少的字段会注明，模型不会补造。
3. 阅读主稿，比较三个完整备选稿，查看对应画面、字幕和资料依据。
4. 修改后重新检查，或恢复已保存的版本。支持复制正文，以及TXT、Markdown、JSON导出。

商品采集和模型请求需要等待，真实成功样本有超过两分钟的情况。刷新页面不会取消后台任务；同一浏览器保留匿名Cookie，才能找回自己的历史。

页面抓取失败时可以补充商品资料，结果会注明来源。评论也支持手动导入，但目前不会自动采集评论正文。

## 几个设计选择

- **资料和分析分开。** 商品名称、价格、规格来自采集结果；模型解释谁会需要、用在哪里、先讲什么。卖点可以展开查看原文。
- **按商品编号核对身份。** 页面ASIN与输入不符时，不会拿另一个商品继续生成。支持的变体参数会保留。
- **备选开头对应完整稿。** 切换开头时同时切换正文和分镜，避免只换第一句导致前后不接。手动改稿后，原来的角度说明不再自动沿用。
- **检查具体错误。** 程序核对字数、中文、收尾、已识别数值的属性和单位，并检查部分夸大说法、虚构体验和混入口播的拍摄指令。自然程度和开头吸引力仍需试读判断。
- **失败保留已有内容。** 商品资料、中文草稿和请求记录会保存。每轮最多两次模型调用，整轮180秒截止，不靠无限重试消耗额度。
- **图片只解释可见内容。** 启用后实际发送主图；图文不一致时提示核对。图片读取失败会转为文字分析，并显示图片未完成。

详细取舍和实际反例见[设计决定](docs/product/decisions.md)。发布前可展开商品原文，核对参数和拍摄内容。

## 验证情况

| 验证 | 结果 | 说明 |
| --- | --- | --- |
| 单元/API测试 | 105项通过 | 涵盖采集、参数核验、模型修复、存储、额度、会话和导出；外部接口使用受控返回 |
| 浏览器测试 | 11项通过 | 验证编辑、版本、失败恢复、评论导入、手机布局和键盘操作 |
| 新增48条真实链接采集 | 首轮41/48 | 美国39/40、加拿大2/2；英国、德国、日本各0/2，保留失败记录 |
| 预选12条真实生成 | 首轮9/12 | 9条成功稿均有实际图片分析；1条内容失败，2条模型连接失败，后续恢复另记 |
| 临时公网完整流程 | 已有成功记录 | 验证生成、图片、三种导出、会话隔离和刷新；同时记录隧道超时 |

样本包含推荐链接，存在来源偏差，以上结果不能当作任意商品或长期成功率。逐条链接、真实稿件和失败原因见[扩大测试报告](docs/validation/expanded-links-report.md)。

2026-11-28用当前公网地址复测，生成109字主稿，实际图片分析、三个导出、刷新、手机布局和匿名隔离通过，约147秒完成。首次开头检查未通过，在原有两次预算内修复成功。同日此前一次任务生成成功，但刷新恢复超时，也保留在记录中。提交核对见[当前交付情况](docs/validation/submission-readiness.md)。

测试发现过两类程序误判：把“Sorry!”桌游当成错误页，以及不认识`11.85"L x 3.07"W`这类尺寸格式。修复后，正确资料可以通过，错商品、长宽互换和把尺寸当功率仍会被拦截。另一次Markdown导出误报来自测试没处理转义，也保留了原记录。

## 本地运行

需要Node.js 24.14.0（最低22.13.0）和系统Curl。前端无需单独构建，网页和API由同一个Express服务提供。

```powershell
git clone https://github.com/Terminator666666/ai-product-assistant.git
cd ai-product-assistant
npm ci
Copy-Item .env.example .env
```

在`.env`中配置支持Chat Completions的模型接口：

```dotenv
LLM_API_KEY=你的密钥
LLM_BASE_URL=https://你的接口/v1
LLM_MODEL=你的模型
LLM_VISION_ENABLED=false
```

`LLM_BASE_URL`填接口根地址或`/v1`地址，程序会追加`/chat/completions`。模型和服务商支持`image_url`后，再将图片分析设为`true`；可通过`LLM_VISION_MODEL`单独指定图片模型。

```powershell
npm start
```

打开 <http://localhost:3000>。未配置密钥时可以查看页面，不能生成结果。任务和会话保存在`DATA_DIR`指定的SQLite目录；本仓库不包含真实配置、用户数据和隧道凭据。

本机使用D盘保存依赖、缓存、日志和部署工具，项目`.npmrc`的缓存路径为`D:/npm-cache`，其他环境可自行调整。Windows后台服务和公网入口的管理命令见[本机部署说明](docs/validation/local-deployment.md)与[公网方案实测](docs/validation/local-public-options.md)。

## 常用配置

| 变量 | 默认值或用途 |
| --- | --- |
| `PORT` | 3000 |
| `DATA_DIR` | `./data`，保存任务和持久化会话密钥 |
| `SESSION_SECRET` | 可选；未填时生成并保存到SQLite，公网运行建议固定强随机值 |
| `SESSION_COOKIE_SECURE` | 本地HTTP设为false，公网HTTPS设为true |
| `LLM_TIMEOUT_MS` | 120000，包含连接和响应正文读取 |
| `TASK_TIMEOUT_MS` | 180000，包含本轮排队与生成 |
| `TASK_CONCURRENCY` / `TASK_QUEUE_LIMIT` | 并发2，排队20 |
| `TASK_RATE_LIMIT` | 每IP每分钟12次变更请求 |
| `TASK_MAX_ATTEMPTS` | 同任务最多5轮，配置上限10轮 |
| `MODEL_DAILY_CALL_LIMIT` | 按UTC日统计100次；设为0禁止调用 |
| `SPEECH_CHARACTERS_PER_SECOND` | 4，可设2–8；仅估算朗读时长 |

每轮最多两次调用，共用首次生成、内容修复和网络重试预算。用户重试会开启下一轮，仍计入日额度。响应正文限2MiB；任务过期或服务重启时，未完成请求记为中断，不自动重放。接口没返回token用量时显示未知。

## 运行测试

```powershell
npm test
npm run test:e2e
```

浏览器测试在Windows默认使用Edge。其他环境设置`BROWSER_EXECUTABLE`，或安装Playwright Chromium；在本机下载时先将`PLAYWRIGHT_BROWSERS_PATH`设为D盘目录。

```powershell
npm run validate:live
# 以下命令会调用真实模型，产生供应商用量。
node scripts/validate-live.js --generate --vision
```

历史原始模型记录未放入仓库，依赖这些文件的离线回放脚本需使用本机记录。公开的脱敏汇总和复测方法见[验证记录](docs/validation/verification.md)。

## 运行限制与后续工作

Amazon地区限制、访问验证以及模型接口连接故障仍可能造成失败。目前美国站和加拿大站有成功样本；英国、德国遇到访问验证，日本站连接超时。持续跨站服务需要可用的独立数据源。具体原因、方案和验收条件见[失败分析](docs/validation/business-failure-plan.md)。

任务由单个Node进程协调，共享数据库的多实例部署需另做任务领取机制。公网运行需要持久化目录和HTTPS；反向代理后的限流默认按代理IP汇总，需结合实际拓扑配置。Docker配置已提供，但本机受镜像仓库连接影响，容器实际运行尚未验证。健康接口`/api/health`仅证明进程响应。

```powershell
node scripts/operations-report.js
```

该命令只读本机SQLite，输出提交、首次成功、重试、图片、用量和错误计数，不输出用户原文。统计仅覆盖尚未删除的7天数据；持续观测需保存带日期的报告。目前未设置自动告警或完成备份恢复演练。

人工内容评审尚未完成，[评审表](docs/validation/human-review.html)保留空白。建议实际试读，检查语气、节奏和开头。

## 提交与文档

题目要求部署网址和GitHub代码链接，录屏为可选材料。仓库现已公开，无需邀请即可阅读；提交前请用手机流量等另一网络打开试用页并完成一次新商品分析，评审期间保持服务在线。

- [题目逐项对照](题目符合性分析.md)
- [设计取舍](docs/product/decisions.md)与[界面设计](DESIGN.md)
- [真实测试与失败记录](docs/validation/verification.md)
- [运行手册](docs/validation/stability-runbook.md)

主要代码：`src/amazonFetcher.js`负责采集，`productEvidence.js`保存资料依据，`llmAnalyzer.js`调用模型，`contentQuality.js`检查结果，`taskManager.js`管理任务与预算，`taskStore.js`保存SQLite数据。`public/js/`为原生JavaScript前端。

Windows下运行`node scripts/package-submission.js`可生成源码ZIP，按文件清单排除密钥、用户数据、依赖和运行产物。

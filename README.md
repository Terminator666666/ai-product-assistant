# AI 产品分析助手

输入Amazon商品链接，整理名称、品类、价格、功能和规格，分析适用人群与卖点，再生成150字以内的中文短视频口播。稿件可以编辑、比较三个完整备选，并连同拍摄分镜一起导出。

[在线试用](https://instrumental-leading-miles-educational.trycloudflare.com) · [GitHub源码](https://github.com/Terminator666666/ai-product-assistant) · [运行步骤](RUNNING.md) · [题目对照与测试](docs/SUBMISSION.md)

试用服务通过临时隧道连接本机，评审期间保持开机联网；地址更新于2026-11-28。

## 使用

1. 粘贴一个公开Amazon商品详情链接，点击“开始分析”。可选填受众、平台和风格。
2. 查看商品资料与分析。缺价、缺参数和来源冲突会标出，卖点可展开查看原文。
3. 阅读主稿或切换完整备选，查看对应画面与字幕建议。
4. 修改后重新检查，复制正文或导出TXT、Markdown、JSON。

任务在后台执行，同一浏览器刷新后可恢复。页面无法获取时可以补充商品资料；评论支持导入同商品JSON原文，当前不自动采集评论正文。

## 本地运行

需要Node.js 24.14.0（最低22.13.0）和Curl。网页与API由同一个Express服务提供，无需单独构建前端。

```powershell
npm ci
Copy-Item .env.example .env
```

填写`.env`中的模型配置：

```dotenv
LLM_API_KEY=你的密钥
LLM_BASE_URL=https://你的接口/v1
LLM_MODEL=你的模型
LLM_VISION_ENABLED=false
```

接口需支持Chat Completions，程序会在根地址后追加`/chat/completions`。服务支持图片输入后，可将`LLM_VISION_ENABLED`设为`true`，也可用`LLM_VISION_MODEL`指定图片模型。

```powershell
npm start
```

打开 <http://localhost:3000>。密钥留在服务端，任务保存在`data`目录；配置样例和更完整的运行步骤见[RUNNING.md](RUNNING.md)。

## 实现

- 原始资料和模型分析分开，价格与规格沿用页面信息，按ASIN核对当前商品。
- 主稿和三个备选均检查150字限制、中文、收尾、已识别数字及部分夸大表述，备选各有对应分镜。
- 图片分析记录可见结构与图文差异；图片读取失败时显示文字分析状态。
- 编辑保存新版本，恢复时同步分镜。SQLite保存任务，匿名会话隔离历史。
- 每轮最多两次模型请求，含排队180秒截止，默认日额度100次；失败保存资料、草稿和诊断。

## 测试

```powershell
npm test
npm run test:e2e
```

105项单元/API、11项浏览器测试通过，外部接口使用受控返回。浏览器测试在Windows默认使用Edge，其他环境可设置`BROWSER_EXECUTABLE`。

真实测试包括48条新链接首轮采集41/48、12条预选生成首轮9/12，后续恢复分别记录。当前公网也有完整生成、图片、导出、会话隔离和刷新恢复的成功记录。样本选择、故障原因及剩余问题见[交付说明](docs/SUBMISSION.md)。

```powershell
npm run validate:live
# 以下命令会调用真实模型。
node scripts/validate-live.js --generate --vision
```

## 部署

应用使用单个Node进程协调任务，数据目录需持久化。HTTPS环境设置`SESSION_COOKIE_SECURE=true`，会话密钥固定保存。Docker配置可用`docker compose up --build -d`启动；本机容器运行测试受镜像下载超时影响，尚未完成。

```powershell
node scripts/operations-report.js
```

运行报告只读SQLite，输出任务、请求、图片、用量及错误计数。当前历史保留7天。多实例队列、长期监控和备份恢复演练列为后续工作。

题目必交部署网址和GitHub代码链接，录屏可选。源码包与远程仓库保留相同的运行代码、配置、测试和必要说明，开发过程记录单独保存在本地。

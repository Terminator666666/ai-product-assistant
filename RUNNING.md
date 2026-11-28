# 运行与提交

## 在当前电脑试用

服务已经启动，直接打开：

- 本机：<http://localhost:3000>
- 外网：<https://instrumental-leading-miles-educational.trycloudflare.com>

粘贴公开Amazon商品详情链接，点击“开始分析”。完成后可以查看商品资料、比较口播、编辑并导出。任务保存在当前浏览器的匿名工作区，刷新后可继续查看。

外网地址由临时隧道提供，评审期间保持电脑开机联网。重新分配地址后，需要同步更新提交链接。

当前电脑重启后，在PowerShell执行：

```powershell
cd D:\ai-coding
powershell -NoProfile -File scripts/local-server.ps1 -Action Start
powershell -NoProfile -File scripts/cloudflare-preview.ps1 -Action Start
```

查看运行状态：

```powershell
powershell -NoProfile -File scripts/local-server.ps1 -Action Status
powershell -NoProfile -File scripts/cloudflare-preview.ps1 -Action Status
```

隧道脚本使用这台电脑D盘的Cloudflare工具和本地凭据。状态中的`PublicUrl`是当次检查通过的地址。

## 在另一台电脑从源码启动

1. 安装Node.js 24.14.0和Curl。Windows通常自带Curl，可用`curl.exe --version`检查。
2. 将源码包解压到D盘，例如`D:\ai-product-assistant`。
3. 打开PowerShell，安装依赖并准备配置：

```powershell
cd D:\ai-product-assistant
$env:TEMP='D:\tmp'
$env:TMP='D:\tmp'
New-Item -ItemType Directory -Path D:\tmp -Force | Out-Null
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

填入模型服务提供的配置：

```dotenv
LLM_API_KEY=你的密钥
LLM_BASE_URL=https://你的模型接口/v1
LLM_MODEL=你的模型名称
LLM_VISION_ENABLED=false
SESSION_COOKIE_SECURE=false
```

接口应支持Chat Completions。`LLM_BASE_URL`填根地址或`/v1`地址，程序会追加`/chat/completions`。服务支持图片输入后，可将`LLM_VISION_ENABLED`设为`true`。

启动应用：

```powershell
npm start
```

打开 <http://localhost:3000>。该终端需保持运行，按`Ctrl+C`停止。任务和会话保存在项目`data`目录，依赖缓存按`.npmrc`写入`D:/npm-cache`。

源码包含配置样例，模型密钥需要自行填写。Cloudflare客户端、临时隧道凭据和已有任务保留在原电脑；在新电脑开放公网需另建入口，步骤见[公网方案](docs/validation/local-public-options.md)。

## 检查安装是否正常

```powershell
node --version
curl.exe --version
npm test
npm run test:e2e
```

浏览器测试默认使用Windows标准位置的Edge；其他环境可通过`BROWSER_EXECUTABLE`指定浏览器。测试使用受控外部返回。真实商品验证请在页面提交链接，会计入模型服务用量。

端口3000已被占用时，先检查是否已有本项目服务，避免重复启动。需要另一个端口时，可在`.env`中设置`PORT`，按实际端口访问。

## 提交材料

题目必交的是部署网址和GitHub代码链接：

- 部署网址：以当前可访问地址为准。
- 源码：<https://github.com/Terminator666666/ai-product-assistant>
- 录屏：可选，可用于补充演示。

提交前用手机流量或另一网络打开网址，输入一个新商品链接，检查生成、刷新和导出。详细完成情况见[提交核对](docs/validation/submission-readiness.md)。

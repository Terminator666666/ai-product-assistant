# 安装与运行

## 环境

- Node.js 24.14.0，最低22.13.0。
- Curl。Windows可用`curl.exe --version`检查。
- 支持Chat Completions的模型服务账号和密钥。

## Windows启动

将源码包解压到`D:\ai-product-assistant`，在PowerShell执行：

```powershell
cd D:\ai-product-assistant
$env:TEMP='D:\tmp'
$env:TMP='D:\tmp'
New-Item -ItemType Directory -Path D:\tmp -Force | Out-Null
npm ci --cache D:\npm-cache
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

填写：

```dotenv
LLM_API_KEY=你的密钥
LLM_BASE_URL=https://你的模型接口/v1
LLM_MODEL=你的模型名称
LLM_VISION_ENABLED=false
SESSION_COOKIE_SECURE=false
```

`LLM_BASE_URL`填接口根地址或`/v1`地址，程序追加`/chat/completions`。服务支持`image_url`时，可开启图片分析；`LLM_VISION_MODEL`可指定图片模型。

```powershell
npm start
```

打开 <http://localhost:3000>，粘贴Amazon详情链接提交分析。保持终端运行，按`Ctrl+C`停止。默认任务和会话保存在`data`目录。

源码包包含配置样例，模型密钥需自行填写。端口3000已占用时，先检查是否已有服务；需要其他端口时在`.env`设置`PORT`并按对应地址访问。

## macOS / Linux

```sh
npm ci
cp .env.example .env
# 编辑.env，填写模型服务配置。
npm start
```

系统需另行安装Curl。配置和访问方法与Windows相同。

## 验证

```sh
npm test
npm run test:e2e
```

浏览器测试在Windows默认使用Edge。其他环境通过`BROWSER_EXECUTABLE`指定浏览器，或安装Playwright Chromium。测试不调用付费模型；真实验证请在页面提交链接。

## 公网访问

当前试用网址：<https://instrumental-leading-miles-educational.trycloudflare.com>。

它通过临时隧道连接交付者本机，电脑需要在线，地址可能变化。源码可直接本地运行；在另一台机器开放公网时，需选择自己的服务器或隧道入口。

生产配置使用HTTPS、持久化`DATA_DIR`和单个Node进程。HTTPS设置`SESSION_COOKIE_SECURE=true`，本地HTTP保持`false`。`SESSION_SECRET`可填写固定强随机值，未填写时程序会生成并保存到SQLite。

提交时提供当前可访问的网址和[GitHub代码链接](https://github.com/Terminator666666/ai-product-assistant)。录屏可选。功能、设计和测试概况见[交付说明](docs/SUBMISSION.md)。

# 本机部署与临时公网验证

日期：2026-11-27。应用在Windows本机生产模式运行，数据、日志、工具和依赖均在D盘；没有创建Docker镜像，没有更改系统DNS或代理。

**后续进展：Cloudflare免费入口已通过一次公网真实完整流程。** 当前地址及失败边界见[免费公网方案实测](local-public-options.md)。下文保留此前localhost.run失败记录，不能将历史未通过改写为成功。

## 当前可用范围

- 本机访问：<http://localhost:3000>，健康接口与网页可用，真实模型及图片配置已启用。
- 持久化目录：`D:\ai-coding\data`。现有SQLite会话签名设置继续使用，未清空历史。
- 生产服务隐藏后台运行，日志位于`artifacts/local-preview/server.stdout.log`和`server.stderr.log`。
- 已实际重启生产服务，之后24个任务仍在；两次通过公网提交的商品任务均为completed，各调用一次模型，中文口播分别103、101字。
- 公网完整验收**未通过**：两次浏览器通过临时HTTPS入口提交任务，但读取进度遇到连接重置与超时，未完成同一公网会话下的导出、刷新及隔离验收。不能将本机数据库中的完成状态冒充公网完整流程成功。

临时地址由localhost.run分配并会轮换；最初的`34a2a9aa837092.app.lhr.life`已经失效，不应提交给面试官。后续地址也出现超时/不可用。Localtunnel备用入口连接超时；Serveo匿名接入被拒绝；Cloudflared官方下载及分段下载未成功，未运行未经完整SHA-256核对的可执行文件。工具和未完成下载均在D盘。

当前阻点是可稳定访问的公网通道。本地启动、真实后台生成和任务持久化已有证据，不能据此声称已满足PDF公网提交要求。下一步需在可用出口下验证受支持的隧道入口，或使用有稳定公网入口的服务器；不通过继续增加模型调用来解决隧道故障。

## 本机服务管理

在项目根目录执行：

```powershell
powershell -NoProfile -File scripts/local-server.ps1 -Action Status
powershell -NoProfile -File scripts/local-server.ps1 -Action Start
powershell -NoProfile -File scripts/local-server.ps1 -Action Restart
```

脚本使用现有Node和依赖，不再次安装；默认生产模式、固定D盘数据目录和Secure Cookie，适合HTTPS隧道。仅本地HTTP或局域网HTTP测试时可用`-LocalHttp`启动。重启/停止前检查活动任务，有任务时拒绝中断；端口被非托管进程占用时拒绝重复启动。没有配置Windows开机自动启动或自动重启守护，电脑重启后需再次执行Start。

## 公网隧道管理

```powershell
powershell -NoProfile -File scripts/local-preview.ps1 -Action Start
powershell -NoProfile -File scripts/local-preview.ps1 -Action Status
powershell -NoProfile -File scripts/local-preview.ps1 -Action Stop
```

Start只连接既有健康服务，不启动第二个数据库worker。SSH使用独立D盘known_hosts，不读取或上传用户SSH身份。Status区分隧道进程存在与公网健康；只有健康接口实际通过，才显示PublicUrl，否则保留CandidateUrl用于排错。Stop只关闭该脚本管理的隧道，本机服务和资料保留。进程存在不意味着公网可用。

使用`node scripts/validate-preview.js --generate`可对当时最新的隧道地址做真实生成及浏览器验收，会消耗正常模型额度；只读检查不带`--generate`。测试会保留GET瞬时故障，不自动重发POST以免重复消耗。报告只记录错误码，不写入Cookie或请求头。验证原始记录位于`artifacts/local-preview/verification-*.json`，不默认放进源码包。

电脑关机、休眠或断网时，本机服务和隧道无法供外部访问；免费地址也可能变化。正式提交需要持续可访问的地址和GitHub仓库，不能使用localhost代替。

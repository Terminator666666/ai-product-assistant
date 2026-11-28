# 本机运行、外部访问：免费部署方案与实测

记录日期：2026-11-27，地址更新于2026-11-28。应用运行在Windows本机，通过免费隧道开放；数据库、密钥、工具和日志保存在D盘。

## 当前可试用的方案

**Cloudflare Quick Tunnel已取得一次真实公网完整链路成功。** 当前试用地址为：

<https://instrumental-leading-miles-educational.trycloudflare.com>

此前的 `implied-market-pack-does.trycloudflare.com` 已失效。下文2026-11-27的测试对应旧地址，保留为历史记录；新地址在2026-11-28重新启用。

访问路径：浏览器 → Cloudflare公网HTTPS入口 → 本机cloudflared出站HTTP/2连接 → 本机127.0.0.1:3000 → 既有Node应用与D盘SQLite。无须账号、域名、路由器端口映射或Windows防火墙入站放行。

这是免费临时入口，没有长期可用保证。公网测试是从本机客户端访问公网域名完成，已经走真实公网隧道；尚未取得另一地区/另一运营商设备的独立验收。面试官所在网络仍应实际复测，不宣传“全国稳定访问”。

## 真正验证了什么

完整记录：`artifacts/local-preview/verification-2026-11-27T15-33-08-597Z.json`。

| 项目 | 本次结果 |
| --- | --- |
| 公网HTTPS首页 | 正确工作台，HTTP200 |
| 会话 | HttpOnly、Secure、SameSite=Strict |
| 真实商品 | Amazon Basics沙拉甩干器B0FHJT1GML，自动采集，ASIN已核对 |
| 实际模型 | 1次调用，主稿125字，完整规则和三个备选通过 |
| 图片 | 实际图像输入及可核对观察，vision=analyzed |
| 时延 | 从提交到完成约105.8秒，含隧道进度观察；单样本，不是性能保证 |
| 导出 | text、Markdown、JSON逐字核对通过 |
| 匿名隔离 | 另一浏览器会话读取任务返回404 |
| 刷新/移动端 | 同会话任务恢复、正文一致、390px不横向溢出、无未捕获页面错误 |
| 瞬时故障 | 1次进度GET超时，有限重试后恢复；没有重发POST或额外模型调用 |

本次完整成功之前还有两次检查失败：一次首页验收未通过，一次健康接口返回非预期结果，原记录均保留。独立连续健康观测12次中10次成功、2次10秒超时。这与本次完整流程成功并不矛盾：功能链路可用，但网络仍有波动。

隧道管理脚本实际Restart后，当前凭据和地址可继续使用，连接恢复为4条；一次后续只读检查仍有请求失败，最后一轮公网健康接口和首页分别约2.2/3.5秒返回正确内容。该次重连成功不构成永久保留域名或持续在线承诺。脱敏逐次证据见[公网验证汇总](local-public-summary.json)。

## 本机免费方案比较

| 方案 | 需要什么 | 当前实测/证据 | 适用判断 |
| --- | --- | --- | --- |
| Cloudflare Quick Tunnel | 无账号、无域名；下载客户端 | 本轮一次完整链路通过；连续请求10/12成功 | 当前可免费试用，保持电脑在线；正式提交前再检验实际访问网络 |
| localhost.run免费匿名SSH | 系统SSH，无账号 | 能生成地址和提交任务，轮换/重置/超时导致完整公网验收未通过；官网也说明免费域名定期变化和限速 | 本机网络下不作为首选；不能继续使用此前失效地址 |
| Localtunnel | 免费客户端 | 安装在D盘，分配地址后当前出口连接超时 | 当前不可交付 |
| cpolar免费隧道 | 需免费注册、鉴权；实际免费权益按后台为准 | 官方网站当前可达，支持本地HTTP转公网HTTP/HTTPS；没有账号，未完成隧道实测 | 若Cloudflare访问不佳，优先比较国内可用节点；固定地址是否免费须核验，不能假定 |
| Sakura Frp普通用户 | 注册及服务要求的验证，节点/协议规则需核对 | 官网列普通用户免费10Mibps、2条隧道、月5GiB；未登录、未选节点、未实测网站HTTPS | 备选；端口/域名/节点要求与可访问性需实际确认，官网可达不代表隧道已验证 |
| Tailscale等组网 | 访问双方通常安装并登录 | 本轮未安装 | 适合指定成员访问，不符合“面试官直接点开普通网址”的低门槛目标；Funnel有额外条件，未验证 |
| 自建frp或SSH反向代理 | 一台公网中继主机 | 当前没有；frp官方明确需要公网节点转发 | 应用可留本机，但中继资源不会因frp开源而自动免费 |
| 路由器端口映射直连 | 公网IP、路由器控制权、入站放行和HTTPS | 当前校园WLAN地址10.179.181.233、网关10.179.255.254；没有发现非链路本地IPv6 | 目前不具备可验证条件，不直接开放3000端口尝试绕过校园网 |

上表未注册的服务仅做方案调查，不冒称免费套餐、固定域名或国内访问长期不变。来源见文末官网；最终以开户与使用时实际规则为准。

## 这次为什么Cloudflare能通

此前大体积EXE从GitHub下载超时。本轮通过GitHub官方Release API取得官方MSI发布资产，下载19841024字节，SHA-256核对为`b74b40da283fdbb45122b32af4d00b4227c80fb222c3b5ec0634a82f712c5836`。在D盘用Windows Installer只读接口提取CAB并解包，未执行系统安装。解出的EXE通过Cloudflare有效数字签名及官方EXE哈希核对：`555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113`。

官方客户端最初向Quick Tunnel分配API请求超时，而Node向同一官方API的请求成功，返回临时凭据。按该版本cloudflared公开源码的凭据结构写入本机配置，使用官方二进制运行，强制IPv4和HTTP/2 TCP模式；没有禁用TLS证书验证、没有改系统DNS或代理。客户端能建立多条边缘连接，单条断开后有自动重连记录。

这个办法解决了当前工具下载与启动路径，不能消除校园网到海外的所有波动。API分配成功不代表公网已经通，仍以上述浏览器、业务与持续观测结果为准。

## 你怎样使用和管理

```powershell
cd D:\ai-coding
# 本机应用状态；退出Codex后进程仍需保持运行。
powershell -NoProfile -File scripts/local-server.ps1 -Action Status
# 电脑重启后，先启动本机应用，再启动公网连接。
powershell -NoProfile -File scripts/local-server.ps1 -Action Start
powershell -NoProfile -File scripts/cloudflare-preview.ps1 -Action Start
# 查看实际连接和公网健康；进程存在与公网可访问分开显示。
powershell -NoProfile -File scripts/cloudflare-preview.ps1 -Action Status
# 重连公网入口，不重启应用，不重新生成任务。
powershell -NoProfile -File scripts/cloudflare-preview.ps1 -Action Restart
# 停止对外访问，本机任务与资料保留。
powershell -NoProfile -File scripts/cloudflare-preview.ps1 -Action Stop
```

启动脚本复用D盘既有临时凭据，不把凭据放进命令参数或打印出来；配置位于被排除的`artifacts/cloudflare-preview`，源码ZIP不包含。初次分配或凭据失效后，临时域名可能改变，不能承诺重连永久保留网址。换域名后，浏览器Cookie和匿名历史访问范围也会变化，不能通过公开全部历史来解决。

工具固定为本轮核验的cloudflared版本，后续更新应重新验证官方哈希。脚本未设置Windows开机自启，也不能阻止电脑休眠；当前不需要为试用改动这些系统设置。

## 对笔试提交的建议

现阶段先用当前网址做跨网络试用；如果提交前可以连续完成陌生链接生成、导出和刷新，可把它作为“本机＋临时公网入口”的部署方式，并如实说明在线时间和链接有效性。PDF要求提交环境可访问并会实际测试，免费临时链接没有豁免这一要求。

本机关闭或断网后，隧道也无法提供服务。需要较长时间开放时，可以比较国内隧道节点，或改用持续运行的公网主机；这些方案尚未完成实测。

官方网站及源码依据：

- [Cloudflare客户端官方发布](https://github.com/cloudflare/cloudflared/releases/tag/2026.11.2)
- [Quick Tunnel实现源码](https://github.com/cloudflare/cloudflared/blob/2026.11.2/cmd/cloudflared/tunnel/quick_tunnel.go)
- [localhost.run免费计划与域名限制](https://localhost.run/docs/forever-free/)
- [cpolar官网](https://www.cpolar.com/)
- [Sakura Frp官网](https://www.natfrp.com/)
- [frp官方概览](https://gofrp.org/zh-cn/docs/overview/)

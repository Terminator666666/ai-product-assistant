# 容器部署验证

2026-11-27 07:26 UTC，在本地 Windows Docker Desktop 验证。

- Docker Desktop 启动后，`docker version` 确认 Linux 引擎版本为 29.6.1。Compose 版本为 5.2.0。
- `docker compose config --quiet --no-env-resolution` 退出码为 0，验证了 Compose 配置与插值，未输出环境配置。
- `docker build -t ai-product-assistant:verification .` 读取了 Dockerfile，在获取 `node:24.14.0-bookworm-slim` 元数据时退出码为 1。Docker Desktop 直连 `registry-1.docker.io:443` 超时。主机用 `curl.exe` 请求注册表也超时，且本地镜像列表为空。
- Dockerfile 声明了 `USER node`、`DATA_DIR=/app/data` 和健康检查。由于镜像构建未完成，实际容器健康检查、运行 UID、SQLite 持久化及重启恢复仍待验证。此次未创建容器或数据卷，未占用端口，也未调用付费模型。

## 磁盘位置核对

用户明确要求依赖和镜像放D盘。读取 Docker Desktop 的 `vm.resources.wslDataFolder` 得到 `D:\DockerDesktopWSL`；本机 `C:\Users\32342\AppData\Local\Docker\wsl` 是目标为该D盘目录的 Junction。实际VHDX为 `D:\DockerDesktopWSL\disk\docker_data.vhdx` 和 `D:\DockerDesktopWSL\main\ext4.vhdx`。容器内 `/var/lib/docker` 位于上述D盘磁盘内，不是Windows C盘。未更改Docker存储位置或迁移现有镜像。

项目 `node_modules` 位于 `D:\ai-coding`；npm用户缓存和本项目 `.npmrc` 均设置为 `D:\npm-cache`，用户全局前缀设置为既有Node安装目录 `D:\npm`。

## 第三轮复核

2026-11-27 07:36 UTC，Docker Linux 引擎 29.6.1 在线，`docker compose config --quiet --no-env-resolution` 再次通过。`vm.resources.wslDataFolder` 与本机 Docker WSL Junction 均指向 `D:\DockerDesktopWSL`。

使用 `curl.exe --silent --show-error --output NUL --write-out '%{http_code}' --connect-timeout 8 --max-time 15 https://registry-1.docker.io/v2/` 复查，约 8 秒后连接超时，HTTP 状态为 `000`。沿用官方基镜像，保留原 DNS 和代理设置。已通过 Compose 静态校验，容器镜像构建和运行验收仍受镜像仓库连通性阻塞。

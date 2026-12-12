# 本地 Docker 运行

## 已实现的运行方式
- Node 22 Alpine；npm 锁文件安装；多阶段构建。
- 前端生产资源由 Fastify 同源提供，非 Vite 开发服务器。
- 主机仅监听 `127.0.0.1:18080`，可通过 `docker/deploy.env` 的 `APP_PORT` 修改。
- 容器内部 `0.0.0.0:3000`；健康检查 `/api/health`，由镜像自带 Node 发起 HTTP 请求。
- 非 root、只读根目录、临时 `/tmp`、日志轮转和 `unless-stopped`。

## 操作入口
在仓库根目录运行：

```bash
./scripts/docker.sh deploy   # 构建成功后更新，仅作用于本项目 app
./scripts/docker.sh restart  # 使用已有镜像重建 app，不编译新代码
./scripts/docker.sh stop
./scripts/docker.sh start    # 使用已有镜像启动并等待健康
./scripts/docker.sh status
./scripts/docker.sh logs
./scripts/docker.sh config   # 静态验证，不输出展开配置
./scripts/docker.sh down     # 移除本项目容器及网络，不加 -v
```

首次运行复制 `docker/deploy.env.example` 为忽略提交的 `docker/deploy.env`，不执行 source/eval。
`APP_PORT` 只流向 Compose 主机端口；`HOST/PORT/STATIC_ROOT` 通过 Compose environment 传入容器。
前端 API 使用同源 `/api`，不将 Compose 服务名写入浏览器地址。

部署脚本不会执行 Git 拉取、停止其他容器、启动额外 MySQL 或修改全局 Docker 配置。构建失败不会先停止旧 app。
本项目是新工作区，不属于既有食堂项目；既有 Windows Runner 的部署流程不受影响。

## 数据库与持久化
复用现有 MySQL，仅使用 `smart_practice` 库。账号、题库、原始文件、题目、版本、作答、错题和考试均存储在该库，不依赖容器根目录持久化。
运行时 `CONFIG_FILE=/run/secrets/runtime.json`，从项目外 `../.smart-practice-secrets/runtime.json` 只读挂载。
`DB_HOST=host.docker.internal` 仅覆盖连接地址，并通过 `host-gateway` 解析到宿主机；容器访问 MySQL 的网络已由登录及业务验收实际验证。
用户名、密码不写入环境变量示例、Dockerfile 或构建参数。无需新建 MySQL 容器或修改既有 MySQL 配置。
启动时在专用库执行幂等建表，包括独立的作答与导入草稿表。对外开放前需改用仅有本项目权限的数据库账号。
凭据初始化及初始管理员使用见 `本地使用指南.md`。

## 备份与隔离恢复验证

在运行应用的 WSL 环境中执行 `node scripts/backup-local.mjs`。脚本使用匹配当前 MySQL 8.0.33 的 Docker 镜像，从运行配置读取连接信息。备份默认保存到项目外 `../.smart-practice-secrets/backups/`，文件权限为 600。

脚本只导出 `smart_practice`，随后在无网络、无持久卷的临时 MySQL 容器中恢复同名库。重新导出后，统一列定义中由排序规则隐含的字符集写法，再比较整个 SQL 的 SHA-256。临时容器随后移除，正式库只用于读取。运行配置中的 AI 加密密钥仍需单独妥善备份，恢复加密的 AI 配置时需要原密钥。

## 验证结果
详见 `验证记录.md`：镜像构建、启动健康、页面访问、重启与停止后恢复已验证。
测试完成后 app 容器保留运行，可访问 <http://localhost:18080/>。
Docker 引擎停止、主机关机或休眠时服务不可用；健康检查失败本身不保证自动重启。

# 知序 · 智能刷题平台

面向电脑网页的通用刷题平台，重点是私人题库、错题分析与针对性训练。

## 当前交付范围（v0.4）
已接入 MySQL：用户名密码登录、邀请注册、管理员创建用户、私人题库、Word/PDF预览入库、五类题型编辑与练习、整套考试、答案修订历史、错题集和真实统计。
支持个人/平台 AI 配置、授权与额度、参考答案、错题分析和可选题型的生成训练。
新增公共题库投稿、逐题/批量审核、匿名贡献、分类与多题库归属、加入个人练习及公共更新选择。**真实模型服务尚需用户配置后验证。**

公共题库操作见 [公共题库使用指南](docs/公共题库使用指南.md)。

AI 配置与使用见 [AI使用指南](docs/AI使用指南.md)。

- 刷题工作台：`http://localhost:18080/`
- 题库工作台：`http://localhost:18080/manage`。普通用户管理自己的题库，管理员可进入公共题库审核和账号配置。
- 历年真题与考点专项：`/papers`、`/topics`。真题看板位于刷题工作台首页。
- 私人教研待办：`/manage/quality`。题库编辑器中的「知识点：名称」标签可以补充专项分类。
- 健康接口：`http://localhost:18080/api/health`（包含数据库连通检查）
- 初始账号与操作步骤：[本地使用指南](docs/本地使用指南.md)。随机管理员密码仅保存在项目外受限目录，不提供固定默认密码。

## 本地 Docker

```bash
./scripts/docker.sh deploy
./scripts/docker.sh status
```

首次构建需要网络下载镜像及 npm 依赖。默认仅绑定本机 `127.0.0.1:18080`。
修改 `docker/deploy.env` 中的 `APP_PORT` 后可重新部署或重启；详情见 [Docker 文档](docs/docker-deployment.md)。
本项目独立于既有食堂项目和 Windows Runner，不操作其他项目容器。

## Linux 开发

Node 22（>=22.12），npm 10。不要使用 Windows npm 包装器。

```bash
npm ci
npm run build
npm test
# 两个终端分别运行
CONFIG_FILE="$PWD/../.smart-practice-secrets/runtime.json" npm run dev:api
npm run dev:web
```

前端 `http://localhost:5173`，后端 `http://127.0.0.1:3000`；Vite 将 `/api` 转发到后端。
生产启动可运行 `CONFIG_FILE="$PWD/../.smart-practice-secrets/runtime.json" STATIC_ROOT="$PWD/apps/web/dist" npm start`，直接由后端提供同源页面。

仓库存在时安装钩子：`npm run hooks:install`。提交钩子执行构建与测试，不应绕过。
依赖锁定在 `package-lock.json`，升级应显式执行并重新验证。

## 文档
- [需求讨论记录](需求讨论记录.md)：已确认需求与待定项。
- [设计约定](DESIGN.md)：页面结构、视觉、空状态、可访问性。
- [实施计划](docs/实施计划.md)：分阶段任务及验收。
- [架构说明](docs/架构说明.md)：分层及设计模式。

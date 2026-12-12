# 知序 · 智能刷题平台

知序是面向桌面浏览器的刷题与题库管理应用。你可以把 Word 或 PDF 试题导入私人题库，核对题目后开始练习、模拟考试和错题复习，也可以按历年真题和知识点查看学习进度。

应用提供两个工作台，共用同一账号。刷题工作台负责练习和复盘，题库工作台负责整理题目、核对答案和维护题库。

## 功能

| 模块 | 可以做什么 |
| --- | --- |
| 题库管理 | 导入 `.docx` 和可提取文字的 `.pdf`，预览并核对缺答案、选项异常及疑似重复题。支持手动录题、答案确认和修订历史。 |
| 练习与考试 | 逐题练习、即时反馈、顺序或随机组卷、限时交卷、答卷自动保存与续答。支持单选、多选、判断、填空和简答。 |
| 真题与考点 | 高项综合知识支持按年份、考期和批次选卷，按原题号作答，或跨卷练习同一知识点。 |
| 错题与统计 | 今日错题复习、待巩固记录、7 天和 30 天练习趋势，以及分卷完成度和考点表现。 |
| 教研待办 | 按试卷检查答案冲突、图表引用、解析缺失、待确认答案和跨卷重复，从待办进入题目修订。 |
| 公共题库 | 主动投稿、匿名贡献、管理员审核、加入个人练习及选择是否采用公共更新。 |
| AI 辅助 | 配置个人或平台模型后，可生成参考答案、分析错题和生成专项练习。模型服务需要单独配置。 |

客观题按已确认的个人答案判分。未确认答案可供参考，暂不计入正确率。真题看板按每题最近一次非空作答统计，历史记录保留作答当时的题目版本。

## 本地启动

需要 Linux 或 WSL、Node.js 22（至少 22.12）、npm 10、Docker Compose，以及应用可连接的 MySQL 8。Compose 仅启动应用，使用已有 MySQL。

### 1. 准备数据库和运行配置

在 MySQL 中准备专用的 `smart_practice` 数据库和有权初始化该库的应用账号。应用启动时自动建表。

在项目根目录安装依赖、安装 Git 钩子，并在首次运行时生成本地配置。脚本从标准输入接收一行 JSON，字段为 `host`、`port`、`user`、`password`。

```bash
npm ci
npm run hooks:install

read -r -s -p '输入数据库连接 JSON，然后按回车：' db_connection
printf '\n'
printf '%s\n' "$db_connection" | node scripts/configure-local.mjs
unset db_connection
```

运行配置和随机生成的管理员凭据保存在项目外的 `../.smart-practice-secrets/`。已有配置时可直接使用。首次登录的账号及密码见 [本地使用指南](docs/本地使用指南.md)。

### 2. 启动应用

```bash
./scripts/docker.sh deploy
./scripts/docker.sh status
```

默认仅监听本机 `127.0.0.1:18080`。使用 Docker 时，MySQL 需要允许来自容器的连接。端口、网络配置及备份方式见 [Docker 运行指南](docs/docker-deployment.md)。

| 入口 | 默认地址 |
| --- | --- |
| 刷题工作台 | <http://localhost:18080/> |
| 题库工作台 | <http://localhost:18080/manage> |
| 历年真题 | <http://localhost:18080/papers> |
| 考点专项 | <http://localhost:18080/topics> |
| 教研待办 | <http://localhost:18080/manage/quality> |
| 健康检查 | <http://localhost:18080/api/health> |

### 3. 开始刷题

1. 登录「题库工作台」，新建私人题库并上传试题。
2. 在预览中核对题干、选项和解析，把已经查证的答案标为已确认，再提交入库。
3. 在「刷题工作台」开始练习或考试，再从错题集和学习概览查看结果。也可以在题库编辑器中使用 `知识点：名称` 标签补充专项分类。

仓库只带自动化测试所需的样例。正式题库由你自己导入。导入器面向文本，扫描件、图片、表格结构及复杂公式需要人工核对和补录。

## 开发与验证

前端使用 React、TypeScript 和 Vite，后端使用 Fastify 和 MySQL，共享题目模型和判分逻辑。

```text
apps/web/        前端页面
apps/api/        后端和集成测试
packages/core/   共享模型与判分
scripts/         本地配置、部署和备份脚本
docs/            使用指南、设计与验证记录
```

从项目根目录分别启动前端和后端。

```bash
# 终端 1
CONFIG_FILE="$PWD/../.smart-practice-secrets/runtime.json" npm run dev:api

# 终端 2
npm run dev:web
```

开发页面默认使用 `http://localhost:5173`，Vite 将 `/api` 转发到本地 Fastify 服务。

```bash
npm run build
npm test

# 使用已准备好的本地配置运行 MySQL 集成测试
INTEGRATION_CONFIG="$PWD/../.smart-practice-secrets/runtime.json" npm test
```

提交钩子会运行构建和测试。私有题库、真实账号凭据、API Key 及数据库备份应保存在本地。

## 文档

- [本地使用指南](docs/本地使用指南.md) · 初始账号、导入、练习和判分
- [Docker 运行指南](docs/docker-deployment.md) · 部署、端口、持久化和备份
- [AI 使用指南](docs/AI使用指南.md) · 模型配置、授权与使用方式
- [公共题库使用指南](docs/公共题库使用指南.md) · 投稿、审核和更新
- [架构说明](docs/架构说明.md) · 项目结构及核心流程
- [实施计划](docs/实施计划.md) · 已交付阶段和验收范围

# 项目工作约定

- 开始前阅读 `需求讨论记录.md`、`DESIGN.md`、`docs/实施计划.md` 和 README。
- 在 Linux 下使用 Node 22、npm 10。当前项目不属于既有食堂工作区，不触碰其他容器或 Windows Runner。
- 安装依赖使用 `npm ci`；提交前执行 `npm run build`、`npm test`。
- Git checkout 需运行 `npm run hooks:install`，不绕过提交钩子。
- 用户数据、API Key 不写入 Git、前端 bundle 或日志。个人内容默认隔离。
- MySQL 仅操作本项目 `smart_practice` 库；不得修改其他数据库或删除其他项目文件。数据库管理密码不得进入代码、文档、日志或命令行参数。
- 已确认个人答案优先；未经用户确认的 AI 参考答案不得直接变为可靠判分依据。
- 不伪造功能、统计、测试或部署结果。开发完成后同步阶段进度及验证证据。
- 设计模式围绕实际扩展点使用，避免提前搭建通用抽象框架。

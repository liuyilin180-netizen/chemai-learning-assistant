# 化学学习助手 · ChemAI

[在线体验 · 教师 / 学生 / 家长](https://liuyilin180-netizen.github.io/chemai-learning-assistant/)

免安装、免GitHub登录的三端交互演示，使用演示数据与预置AI内容，不调用付费服务。

面向高中化学教学的三端Web项目，提供教师题目与任务发布、学生线上作答、纸质材料处理、辅助评分与复核、错题和复习功能。

教师和学生文字问答、有限出题/变式、辅助评分、百度OCR及百炼Embedding具有真实服务适配。教师学情、诊断画像、学习计划、家长概览/报告/消息及家长助手包含预置资料和本地交互，不表示真实通知投递、自动诊断或跨端报告同步。

## 环境

- Windows，Python 3.12，Node.js 22.12或更新的兼容版本。
- uv、npm及PowerShell。
- 前端：React、TypeScript、Vite。
- 后端：FastAPI、SQLAlchemy、SQLite、Alembic。

## 首次运行

在仓库根目录打开PowerShell，执行：

```powershell
.\scripts\Initialize-Project.ps1
```

初始化根据锁文件安装依赖，建立本机数据库、签名配置和随机测试密码。它不调用AI服务，不包含本项目现有账号、作答或成绩。不要把依赖安装步骤当作AI连通或质量验证。

然后双击“启动项目.cmd”。浏览器地址为 http://127.0.0.1:4185/ ，后端使用8185端口。

使用“查看测试账号.cmd”查看本机生成的虚构身份，使用“停止项目.cmd”停止本实例。docs目录提供独立的三端在线交互演示，与本地运行项目使用不同的演示数据。

## 外部服务

示例配置见`chemai-portfolio/backend/ai-services.env.example`。需要使用时，将其复制到本机`chemai-portfolio/.local/ai-services.env`并自行填写服务凭据。

默认不启用外部调用，不设置费用额度。服务凭据、调用范围与费用策略须分别配置；填写Key不等于授权所有页面或批次无限调用。家长助手仍使用本地预置内容。

## 数据与目录

- `docs`：教师、学生、家长三端在线交互演示及统一入口。

- `chemai-portfolio/frontend`：前端源代码及依赖锁文件。
- `chemai-portfolio/backend`：后端、迁移和依赖锁文件。
- `scripts`及中文CMD文件：安装、启动与停止入口。
- `.runtime`：必要课程知识、试题和原页素材，保留现有相对目录以支持初始化和来源核对。
- `.scratch/chemai-portfolio/ai-pilot-quality-plan-v1.json`：固定课程样本及索引/OCR校验所需的输入清单。
- `chemai-portfolio/.local`：本机私有配置、数据库和上传资料，Git忽略，不上传。

仓库不包含现有私有AI运行缓存、索引数据、上传材料或本机作答。首次初始化提供基础测试身份和课程题目；历史语义索引和AI输出不会随代码恢复。新的服务配置、索引准备和真实质量验证需要按明确范围另行进行。

课程素材沿用已有来源，仅服务本项目的内容核对；本仓库不对这些素材授予额外版权许可。

## 前端开发检查

```powershell
Set-Location chemai-portfolio/frontend
npm run typecheck
npm test
npm run build
```

运行数据、本机密钥、账号交接文件、日志、依赖目录和构建缓存均由`.gitignore`排除。

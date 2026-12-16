# 本地开发与验证

[回到首页](../README.md) · [使用指南](WORKSPACE.md) · [功能目录](../packages/organization-assembly/catalog.json) · [如何接入新功能](ORGANIZATION-ASSEMBLY.md#接入一项功能)

前端在 [apps/web](../apps/web)，使用 Next.js 和 React。后端在 [apps/api](../apps/api)，使用 NestJS。两边共用 [packages](../packages) 里的功能目录、权限和通知配置。下面的命令都在仓库根目录执行。

## 启动开发服务

安装 Node.js 24 和 npm。首次运行前，复制 [配置样例](../.env.example) 为 `.env`。已有配置请保留。

```powershell
# Windows PowerShell
if (!(Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

```sh
# macOS 或 Linux
test -f .env || cp .env.example .env
```

用编辑器把 `BOOTSTRAP_ADMIN_PASSWORD` 改为自选的管理员密码，另给 `JWT_SECRET` 设置随机长字符串。确认数据目录和数据库地址后再启动。

```sh
npm ci
npm run dev
```

打开 <http://localhost:3000>，用 `admin` 登录。Web 默认在 3000 端口，API 在 3001 端口。Windows 上如果 PowerShell 无法运行 `npm.ps1`，可以用 `npm.cmd` 执行同一条命令。

### 数据放在哪里

- 单组织默认用 PGlite，数据库和本地文件都在 `.data/` 下。设置 `DATA_DIR` 可切换目录。填写 `DATABASE_URL` 后，API 改用外部 PostgreSQL。
- 当前开发版首次初始化需要新目录或空库。[数据库启动逻辑](../apps/api/src/db.ts)会校验结构版本。遇到版本不匹配，请保留原数据，换一个空目录试用。
- 只有账号表为空时才会创建初始管理员。改 `BOOTSTRAP_ADMIN_PASSWORD` 不会修改已有账号。
- 总后台使用独立的 `.data/deployment-v1/`，也可指定 `DEPLOYMENT_STATE_DIR`。旧目录 `.data/deployment/` 下的组织和账号不会自动导入。[组织备份与恢复](DEPLOYMENT.md#按组织备份到电脑)

### 运行编译后的版本

先用 Ctrl+C 停止开发服务，再执行以下命令。

```sh
npm run build
npm run start:local
```

打开 <http://127.0.0.1:3000/login>。Windows 的「重新编译.cmd」可以自动判断是否需要重装依赖。两个 Windows 启动入口共用这次构建。[总后台的首次启动和组织激活](DEPLOYMENT.md#在本机启动部署后台)

如果启动器报告端口占用，先检查是否已有实例在运行。编译脚本还会检查总后台端口 43890。主应用日志在 `.data/logs/`，每次启动单独建目录。Web 异常退出时，启动器保留 API 并自动重试两次。

## 准备演示数据

只想检查演示流程时，运行 `npm run test:showcase`。它会在临时库中重复初始化两次，检查账号、项目范围和审核权限。

如果想在页面里浏览演示项目，请先用单独的空数据目录启动主应用，保持默认 API 端口。打开第二个 PowerShell 窗口，进入仓库根目录。下面的脚本会在**当前运行的主应用**里写入示例账号、项目、任务和文件，已有同名项目和账号会被复用。

```powershell
$env:SHOWCASE_ADMIN_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host '当前 admin 密码' -AsSecureString)).Password
$env:SHOWCASE_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host '演示成员密码，至少 10 位' -AsSecureString)).Password
try {
    node scripts/setup-showcase.mjs
} finally {
    Remove-Item Env:SHOWCASE_ADMIN_PASSWORD, Env:SHOWCASE_PASSWORD -ErrorAction SilentlyContinue
}
```

在工作台打开「新骨营」或「观远讲堂」。换用 `zhixing` 登录，可以从执行者的角度看待办。演示脚本默认连接 `http://127.0.0.1:3001/api`，需要换地址时设置 `SHOWCASE_API_BASE`。[查看演示脚本](../scripts/setup-showcase.mjs)

## 如何验证改动

先做结构检查、前后端测试和构建。根目录的 `npm test` 只运行后端测试，网页测试需要单独执行。

```sh
npm run check:architecture
npm test
npm run test --workspace @org-os/web
npm run build
```

构建后，可按改动范围选择下列命令。完整的自动检查顺序见 [CI 配置](../.github/workflows/ci.yml)。

| 改动范围 | 命令 | 重点检查 |
| --- | --- | --- |
| 核心业务 | `npm run test:e2e` | 纪要、日期、文件版本、人员、模板、通知 |
| Web 与 API | `npm run test:web` | 页面响应、代理登录、上传。真实浏览器交互需另测 |
| 在线文档 | `node scripts/documents-e2e.mjs` | 协同编辑、问卷、任务绑定、导出 |
| 表格 | `node --import tsx scripts/sheet-model-test.ts` | 表格数据和操作逻辑 |
| 管理设置 | `node scripts/admin-settings-e2e.mjs` | 部门关联、模型设置、用量和重启 |
| AI 助手 | `npm run test:ai-entry`、`npm run test:ai-offline` | 用模拟响应验证审批、日期联动、异常处理 |
| 助手工作区 | `node scripts/assistant-workspace-e2e.mjs` | 草案、权限、归档与版本冲突 |
| 多轮对话 | `node scripts/assistant-session-e2e.mjs` | 候选选择、会话和文档读取。PDF 测试需要 `pdftotext` |
| 恢复 | `npm run test:recovery` | 服务重启、事件重放、内嵌数据库快照 |
| 多组织和更新 | `npm run test:deployment`、`npm run test:update` | 协作、组织隔离、备份、更新包校验 |

**真实模型会产生调用费用。** `node scripts/ai-entry-live.mjs` 在临时库中使用 `.env` 的模型配置。另一个旧脚本 [model-smoke.mjs](../scripts/model-smoke.mjs) 使用固定的本机测试地址和账号，运行前先检查目标。两者都不在上面的常规测试中。

需要追查一次 AI 操作时，管理员可通过 `/api/admin/ai/audit` 查询请求、检索记录、校验与审批反馈。支持的操作见 [助手操作手册](../apps/api/src/assistant-manual.ts)。

## 独立 API 的生产配置

以下配置适用于直接以 `NODE_ENV=production` 运行的 API。总后台管理的组织按 [Ubuntu 部署指南](UBUNTU.md) 配置。上线前请检查 [部署边界](DEPLOYMENT.md#正式部署的边界) 和 [API 启动检查](../apps/api/src/config.ts)。

| 配置 | 用途 |
| --- | --- |
| `DATABASE_URL` | 外部 PostgreSQL 连接地址 |
| `S3_BUCKET` | 私有对象存储桶。按服务配置区域、端点和访问密钥 |
| `VIRUS_SCAN_COMMAND` | 文件扫描程序的可执行路径。程序接收一个隔离文件路径，只在判定文件安全时返回 0 |
| `JWT_SECRET` | 至少 32 个字符的随机密钥 |
| `BOOTSTRAP_ADMIN_PASSWORD` | 至少 14 个字符的初始管理员密码 |

Web 在运行时通过 `API_UPSTREAM` 转发 `/api/*`，默认目标是 `http://127.0.0.1:3001`。分开部署时，确认 Web 进程能访问该地址，按网络环境设置 API 的 `API_HOST`，并让 `WEB_ORIGIN` 与真实访问地址一致。

对外访问请配置 HTTPS。上线前请用实际的 PostgreSQL、对象存储和文件扫描服务验证上传下载，备份数据库与文件，并演练恢复。内嵌数据库的快照测试不能证明生产环境可按时间点恢复。

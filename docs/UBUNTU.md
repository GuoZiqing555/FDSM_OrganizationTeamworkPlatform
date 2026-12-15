# Ubuntu 部署

本指南按 Ubuntu 24.04 LTS、Node.js 24 LTS 和本地存储编写。总后台负责启动各组织的 API，并共用网页构建。首次编译和升级使用独立脚本，启动与重启直接使用构建产物。Node.js 需要能从服务的 PATH 找到，建议安装在 `/usr/local/bin` 或 `/usr/bin`。[Node.js 发布与支持周期](https://nodejs.org/en/about/previous-releases)

## 准备机器

```bash
sudo apt update
sudo apt install git ca-certificates python3 util-linux nginx poppler-utils fonts-noto-cjk
node --version
npm --version
```

`poppler-utils` 提供 PDF 文本读取与首页渲染。示例将应用放在 `/opt/org-os`，以专用账号 `orgos` 运行，持久数据存放在 `/var/lib/org-os`。

```bash
id orgos >/dev/null 2>&1 || sudo useradd --system --create-home --shell /usr/sbin/nologin orgos
sudo install -d -o orgos -g orgos -m 0750 /opt/org-os
sudo install -d -o orgos -g orgos -m 0700 /var/lib/org-os
```

把源码签出到 `/opt/org-os`，并让 `orgos` 拥有该目录。使用 Git 迁移时可从本地裸仓库导出 Git bundle，再在服务器签出指定提交。Windows 上的 `node_modules`、`dist`、`.next` 和 `.env` 应留在原机器。Ubuntu 使用自己的依赖和构建产物。

## 编译并初始化总后台

```bash
cd /opt/org-os
sudo -u orgos -H ./scripts/rebuild-ubuntu.sh
sudo -u orgos -H env DEPLOYMENT_STATE_DIR=/var/lib/org-os ./scripts/start-ubuntu.sh --init
```

初始化会提示输入总后台密码，只创建初始账户便退出。已有账户的站点可以略过。前台试运行可执行 `sudo -u orgos -H env DEPLOYMENT_STATE_DIR=/var/lib/org-os ./scripts/start-ubuntu.sh`，用 Ctrl+C 停止。

需要独立运行单组织时，可用 `./scripts/start-ubuntu.sh --standalone`。该入口使用 `DATA_DIR` 和独立配置，默认为回环地址的 3000 网页端口。平台创建的组织从总后台启动。

## 注册系统服务

```bash
sudo install -m 0644 deploy/ubuntu/org-os.service /etc/systemd/system/org-os.service
sudo systemctl daemon-reload
sudo systemctl enable --now org-os
sudo systemctl status org-os
sudo journalctl -u org-os -n 80 --no-pager
```

总后台默认监听 `127.0.0.1:43890`，组织网关监听 `127.0.0.1:43891`。通过 SSH 转发打开总后台，在自己的电脑执行：

```bash
ssh -N -L 43890:127.0.0.1:43890 <服务器运维账号>@<服务器地址>
```

然后打开 [部署后台](http://127.0.0.1:43890/)。在端口模式下，可以同样转发某个组织的网页端口。采用内网穿透时，把该组织的网页端口转发出去，并在总后台为组织填入穿透后的公开网址。[systemd 服务配置](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)

## 域名与 HTTPS

1. 将域名解析到服务器，准备该域名的 TLS 证书。复制 `deploy/ubuntu/org-os.nginx.conf` 到 Nginx 的 `sites-available`，填写真实域名及证书路径。启用站点后执行 `sudo nginx -t`，校验通过后执行 `sudo systemctl reload nginx`。[Ubuntu Nginx 配置指南](https://ubuntu.com/server/docs/how-to/web-services/configure-nginx/)
2. 在总后台的「服务器管理」选域名访问模式并填写主域名，在组织配置里填写路径名。组织访问地址形如 `https://example.org/training`。模板保留原始 Host，支持组织路径、流式上传与下载和跨服务器共享。
3. 浏览器打开组织 HTTPS 地址，检查登录、文件上传下载与公开分享。总后台通过 SSH 或受限网络访问，所有组织 API 端口留在回环地址。

## 数据目录

本开发版只支持全新初始化。请将 DEPLOYMENT_STATE_DIR 设为新的持久目录，限制为服务账号读写。应用更新会复用数据目录，不能将本版覆盖安装到旧数据上。

## 从总后台更新

先按本指南安装一遍带更新启动器的版本。随后在总后台打开「服务器管理 → 应用更新」。启动器随 `scripts/start-ubuntu.sh` 运行。直接运行 `node scripts/deployment.mjs` 或使用独立单组织入口时，在线更新不可用。服务器需安装 Python 3.10 或更高版本，解压只使用标准库。

### 使用预编译发布包

在「服务器管理 → 应用更新」点击右侧「提示」，可对照准备事项、两种来源和切换流程。请先备份平台数据和所有组织数据。在线更新只切换应用目录。

- **GitHub** 填写 `owner/repository`。默认 `latest` 使用[最新正式发布版](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)，也可以填指定的发布标签。只获取与平台及架构匹配的[发布附件](https://docs.github.com/en/rest/releases/assets#get-a-release-asset)，例如 `org-os-linux-x64.zip`。无匹配附件、校验不符或运行环境不兼容时停止更新。
- **ZIP** 从发布页下载同名文件，核对发布者提供的 SHA-256 后上传。两种方式都需再次输入平台管理员密码。预编译版跳过 API 和网页编译，服务器仍需联网从 npm 安装锁定依赖。也可使用 `npm run package:update` 制作的旧版源码 ZIP，上传这种包时服务器仍会编译。

### 制作 ZIP

请在干净的 Git 检出目录、与服务器相同的系统和 CPU 架构、匹配的 Node.js 24 环境中构建。

```bash
bash scripts/rebuild-ubuntu.sh --install
npm run package:release
```

生成的 ZIP 和摘要保存在 `.backups/<短提交号>/`。打包工具收集已提交的应用代码、构建后的 `apps/api/dist` 和 `apps/web/.next`，排除构建缓存。清单记录运行环境、提交、源码及锁文件摘要、Next 构建编号和每份编译产物的 SHA-256。不能把 Windows 上的包改名给 Ubuntu 使用。

仓库带有[发布工作流](../.github/workflows/release.yml)。在启用了 GitHub Actions 并允许写入发布版本的仓库中推送 `v*` 标签后，工作流会在 Ubuntu 24.04 x64 上构建，验证升级和回退，成功后发布 ZIP 和校验文件。ARM64 服务器需要在匹配架构的环境另行构建和上传相应附件。

### 指定 GitHub 仓库

默认允许平台管理员选择公开仓库。生产环境建议在服务器上锁定仓库。私有仓库须同时提供只读令牌。可以在 `/etc/org-os-update.env` 写入以下配置，文件由 root 保管，权限设为 0600。公开仓库省略令牌。

```ini
ORG_OS_GITHUB_REPOSITORY=owner/repository
ORG_OS_GITHUB_TOKEN=替换为只读令牌
```

示例 systemd 单元会读取此文件。已有服务可用 `sudo systemctl edit org-os` 添加以下配置，再执行 `sudo systemctl daemon-reload` 和 `sudo systemctl restart org-os`。令牌只用于访问绑定仓库的 GitHub API，下载跳转、编译命令和部署子进程均不传递该环境变量。

```ini
[Service]
EnvironmentFile=-/etc/org-os-update.env
```

### 切换与恢复

1. 更新会以服务账号运行目标版本的依赖安装和构建脚本。请只使用可信来源，先对平台数据、组织目录和外部存储做备份。保持总后台仅在回环地址和受控网络中使用。
2. 更新包采用固定目录结构。支持仓库根目录或单层外包装目录，要求包含 `org-os-update.json`、根依赖清单、锁文件、前后端源码及更新脚本。只提取 `apps`、`packages`、`scripts`、`deploy` 和根清单。拒绝越界路径、链接、重名、环境文件、运行数据及清单未授权的构建目录。压缩包上限 64 MiB，单文件 32 MiB，展开总量 256 MiB，最多 10000 个条目。
3. 启动器在平台数据目录的 `updates/releases/<任务号>` 安装依赖，核对架构，校验构建记录。旧服务在此期间继续提供访问。一次只执行一个任务，至少保留 2 GiB 可用空间，并为新旧版本、依赖和编译缓存预留余量。
4. 切换时总后台与组织服务会短暂停止。新版必须通过共享网页和所有已启用组织的启动检查，随后才写入 `updates/active.json`。浏览器需要重新登录。更新详情可从「服务器管理」查看，失败时检查 `updates/build.log` 和 `journalctl -u org-os`。解压、安装或编译失败会保留原服务，启动检查失败时启动器会重新启动原版。
5. 「回退到上个版本」复用上一份构建。更新与回退沿用同一份组织数据，**程序回退无法撤销数据库迁移**。涉及不兼容的数据变更时，先确认备份和还原方案。启动器本身、systemd 和 Nginx 配置位于版本切换范围之外。升级启动器协议时按下方手动流程处理。

### 平台接口

所有接口沿用总后台 Bearer 登录。写请求还须用 `X-Update-Password` 传递经 `encodeURIComponent` 编码的管理员密码。写请求返回 HTTP 202 和任务号，在状态接口查看完成结果。重启后需重新登录。

| 方法 | 路径 | 请求或响应 |
| --- | --- | --- |
| GET | `/api/server/updates` | 返回 `enabled`、`busy`、`phase`、当前与上一版本及最近任务。 |
| POST | `/api/server/updates/github` | JSON 请求体使用 `{"repository":"owner/repository","ref":"latest"}`。 |
| POST | `/api/server/updates/zip` | 请求体为原始 `application/zip`，可传 `X-Archive-SHA256` 核对摘要。 |
| POST | `/api/server/updates/rollback` | 切换至上一版本。 |

## 手动升级

使用过在线更新时，启动器优先读取 `updates/active.json`。如需重新启用安装目录的手动构建，请先停服并保留数据备份，再将该文件改名留存。之前的版本目录和组织数据应予保留。

```bash
sudo systemctl stop org-os
cd /opt/org-os
# 备份已停止服务的数据目录，并签出要部署的提交。
sudo -u orgos -H ./scripts/rebuild-ubuntu.sh
sudo systemctl start org-os
sudo journalctl -u org-os -n 80 --no-pager
```

默认的 `--auto` 会复用相符的依赖，仅在依赖缺失、锁文件或运行环境变化时安装。改完源码后可指定 `--build-only`，此模式使用现有依赖，检查失败时直接退出。需要修复依赖时使用 `--install` 完整重装。

安装成功后会立即记录依赖状态，编译失败后重试可继续复用。构建失败时保留失败标记，启动器会提示重新编译。应用资料与启动记录无需随源码目录替换。

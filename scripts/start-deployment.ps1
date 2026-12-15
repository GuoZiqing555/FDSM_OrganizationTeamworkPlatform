$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')

try {
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
        throw '请先安装 Node.js 24，并确认 Node.js 在 PATH 中。'
    }
    $nodeVersion = & node.exe --version
    if ($nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24) {
        throw '部署平台需要 Node.js 24 或更高版本。'
    }

    $port = 43890
    if ($env:DEPLOYMENT_PORT -and
        (-not [int]::TryParse($env:DEPLOYMENT_PORT, [ref]$port) -or $port -lt 1024 -or $port -gt 65535)) {
        throw 'DEPLOYMENT_PORT 必须是 1024 至 65535 之间的端口。'
    }
    $url = "http://127.0.0.1:${port}/"
    $existing = $null
    try {
        $existing = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2 -MaximumRedirection 0
    } catch {
        if ($_.Exception.Response) { throw "端口 $port 已被其他服务占用。" }
    }
    if ($existing) {
        if ($existing.Content -notlike '*<form id="login-form">*' -or
            $existing.Content -notlike '*<script type="module" src="/console.mjs"></script>*') {
            throw "端口 $port 已被其他服务占用。"
        }
        Write-Host "总后台已运行，正在打开 $url"
        Start-Process $url
        exit 0
    }

    if (Test-Path -LiteralPath '.data/rebuild-incomplete') {
        throw '重新编译正在进行或上次未完成。请等待完成，或双击「重新编译.cmd」重试。'
    }
    if (-not (Test-Path -LiteralPath 'node_modules/next/dist/bin/next' -PathType Leaf) -or
        -not (Test-Path -LiteralPath 'apps/api/dist/main.js' -PathType Leaf) -or
        -not (Test-Path -LiteralPath 'apps/web/.next/BUILD_ID' -PathType Leaf)) {
        throw '缺少运行依赖或构建产物。请先双击「重新编译.cmd」，再启动总后台。'
    }
    $env:DEPLOYMENT_RELEASE = ''
    try {
        $record = Get-Content -Raw -Encoding UTF8 -LiteralPath '.data/deployment-release.json' | ConvertFrom-Json
        $buildId = (Get-Content -Raw -Encoding UTF8 -LiteralPath 'apps/web/.next/BUILD_ID').Trim()
        if ($record.buildId -eq $buildId) { $env:DEPLOYMENT_RELEASE = $record.source }
    } catch {
        # Builds created directly with npm can be started without a release record.
    }

    $account = & node.exe --disable-warning=ExperimentalWarning --input-type=module -e "import {accountStatus} from './scripts/deployment-state.mjs'; console.log(accountStatus())"
    if ($account -eq 'incompatible') {
        throw '总后台数据库格式不匹配。请保留原目录，并将 DEPLOYMENT_STATE_DIR 指向新的空目录。'
    }
    if ($LASTEXITCODE -ne 0 -or $account -notin 'new','existing') {
        throw '无法读取总后台的账户状态，请查看上方输出。'
    }
    if ($account -eq 'new') {
        Write-Host '将初始化空白总后台，已有组织和账号不会自动导入。'
        if (-not $env:DEPLOYMENT_ADMIN_PASSWORD) {
            do {
                $secret = Read-Host '首次启动，请设置总后台密码（14 至 256 个字符）' -AsSecureString
                if ($secret.Length -lt 14 -or $secret.Length -gt 256) {
                    Write-Host '密码长度须为 14 至 256 个字符。'
                }
            } while ($secret.Length -lt 14 -or $secret.Length -gt 256)
            $env:DEPLOYMENT_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $secret).Password
            $secret.Dispose()
        }
    }

    Write-Host "正在启动总后台 $url"
    Write-Host '请保留此窗口运行。按 Ctrl+C 可停止总后台及其管理的组织服务。'
    & node.exe scripts/deployment.mjs --open-browser
    exit $LASTEXITCODE
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}

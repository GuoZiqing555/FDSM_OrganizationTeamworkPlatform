param(
    [ValidateSet('auto','build','install')]
    [string] $Mode
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')

$buildLock = $null
try {
    if (-not $Mode) {
        Write-Host '1  仅编译               复用现有依赖'
        Write-Host '2  自动判断（默认）     依赖缺失或版本变化时才安装'
        Write-Host '3  重装依赖并编译       首次配置或修复依赖时使用'
        Write-Host '0  退出'
        do {
            $choice = (Read-Host '选择模式，按回车使用自动判断').Trim()
            switch ($choice) {
                '1' { $Mode = 'build' }
                '2' { $Mode = 'auto' }
                ''  { $Mode = 'auto' }
                '3' { $Mode = 'install' }
                '0' { exit 0 }
                default { Write-Host '请输入 0、1、2 或 3。' }
            }
        } until ($Mode)
    }

    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or
        -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        throw '请先安装 Node.js 24，并确认 Node.js 和 npm 在 PATH 中。'
    }
    $nodeVersion = & node.exe --version
    if ($nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24) {
        throw '重新编译需要 Node.js 24 或更高版本。'
    }

    $dataPath = Join-Path (Get-Location) '.data'
    [void][IO.Directory]::CreateDirectory($dataPath)
    try {
        $buildLock = [IO.File]::Open((Join-Path $dataPath 'rebuild.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw '已有重新编译脚本在运行，请等待完成。'
    }

    # Both launchers use the same API and web build output.
    $ports = foreach ($entry in @(
        @{ Value = $env:DEPLOYMENT_PORT; Default = 43890 }
        @{ Value = $env:WEB_PORT; Default = 3000 }
        @{ Value = $env:PORT; Default = 3001 }
    )) {
        $number = 0
        if ([int]::TryParse($entry.Value, [ref]$number) -and $number -ge 1 -and $number -le 65535) {
            $number
        } else {
            $entry.Default
        }
    }
    $listening = @(Get-NetTCPConnection -State Listen -LocalPort $ports -ErrorAction SilentlyContinue)
    if ($listening.Count) {
        $used = ($listening.LocalPort | Sort-Object -Unique) -join '、'
        throw "检测到运行端口 $used 仍在监听。请先在启动窗口按 Ctrl+C 停止服务，再重新编译。"
    }

    $releaseJson = & node.exe scripts/deployment-build.mjs status
    if ($LASTEXITCODE -ne 0) { throw '无法读取项目构建信息。' }
    $release = $releaseJson | ConvertFrom-Json
    if ($Mode -eq 'build' -and -not $release.dependenciesFresh) {
        throw '现有依赖缺失或与当前配置不匹配。请选择「自动判断」安装所需依赖。'
    }

    # Leave a marker after an interrupted or failed build so startup cannot load partial output.
    $marker = Join-Path $dataPath 'rebuild-incomplete'
    [IO.File]::WriteAllText($marker, [string]$PID)

    if ($Mode -eq 'install' -or -not $release.dependenciesFresh) {
        Write-Host '正在安装构建依赖……'
        & node.exe scripts/deployment-build.mjs invalidate-dependencies
        if ($LASTEXITCODE -ne 0) { throw '无法更新依赖记录。' }
        & npm.cmd ci --include=dev --include=optional
        if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，请查看上方输出后重试。' }
        & node.exe scripts/deployment-build.mjs record-dependencies $release.dependencies
        if ($LASTEXITCODE -ne 0) { throw '无法确认依赖安装状态。' }
    } else {
        Write-Host '复用已安装依赖。'
    }
    Write-Host '正在重新编译 API 和网页……'
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw '重新编译失败，请查看上方输出后重试。' }
    if (-not (Test-Path -LiteralPath 'apps/api/dist/main.js' -PathType Leaf)) {
        throw '编译完成后未找到 API 构建产物。'
    }
    & node.exe scripts/deployment-build.mjs record $release.source
    if ($LASTEXITCODE -ne 0) { throw '未能确认构建版本，请重新编译。' }

    Remove-Item -LiteralPath $marker
    Write-Host '重新编译完成。现在可以用「启动总后台.cmd」或「启动主应用.cmd」运行新版。' -ForegroundColor Green
    exit 0
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    if ($buildLock) { $buildLock.Dispose() }
}

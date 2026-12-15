#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if [[ $# -gt 1 || (${1:-} != '' && $1 != --init && $1 != --standalone) ]]; then
  echo '用法：scripts/start-ubuntu.sh [--init | --standalone]' >&2
  exit 2
fi
if ! command -v node >/dev/null || ! command -v flock >/dev/null; then
  echo '请安装 Node.js 24 和 util-linux，并确认它们在 PATH 中。' >&2
  exit 1
fi

node -e 'if (Number(process.versions.node.split(".")[0]) < 24) { console.error("需要 Node.js 24 或更高版本"); process.exit(1); }'

mkdir -p -- .data
exec 9>>.data/ubuntu-release.lock
if ! flock -n -s 9; then
  echo '正在编译，请等待完成后再启动。' >&2
  exit 1
fi
if [[ -z ${1:-} ]]; then
  exec node scripts/update-supervisor.mjs
fi
export DEPLOYMENT_RELEASE
DEPLOYMENT_RELEASE=$(node scripts/deployment-build.mjs launch-check)

if [[ ${1:-} == --init ]]; then
  if [[ -z ${DEPLOYMENT_ADMIN_PASSWORD:-} ]]; then
    if [[ ! -t 0 ]]; then
      echo '请在终端运行 --init，或通过 DEPLOYMENT_ADMIN_PASSWORD 提供初始管理员密码。' >&2
      exit 1
    fi
    read -r -s -p '设置总后台密码（14 至 256 个字符）: ' DEPLOYMENT_ADMIN_PASSWORD
    printf '\n'
    export DEPLOYMENT_ADMIN_PASSWORD
  fi
  exec node scripts/deployment.mjs --initialize-only
fi
if [[ ${1:-} == --standalone ]]; then
  exec node scripts/start-local.mjs
fi

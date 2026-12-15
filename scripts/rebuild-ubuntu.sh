#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

usage() {
  echo '用法：scripts/rebuild-ubuntu.sh [--build-only | --auto | --install]'
}
mode=${1:---auto}
if [[ $# -gt 1 ]]; then
  usage >&2
  exit 2
fi
case "$mode" in
  --build-only|--auto|--install) ;;
  --help|-h) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
if ! command -v node >/dev/null || ! command -v npm >/dev/null || ! command -v flock >/dev/null; then
  echo '请安装 Node.js 24、npm 和 util-linux，并确认它们在 PATH 中。' >&2
  exit 1
fi
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) { console.error("需要 Node.js 24 或更高版本"); process.exit(1); }'

mkdir -p -- .data
exec 9>>.data/ubuntu-release.lock
if ! flock -n -x 9; then
  echo '总后台正在运行或另一个编译正在进行。停止服务后再编译。' >&2
  exit 1
fi

release=$(node scripts/deployment-build.mjs status)
source_id=$(node -e 'console.log(JSON.parse(process.argv[1]).source)' "$release")
dependencies_fresh=$(node -e 'console.log(JSON.parse(process.argv[1]).dependenciesFresh)' "$release")
if [[ $mode == --build-only && $dependencies_fresh != true ]]; then
  echo '现有依赖缺失或与当前配置不匹配。请使用 --auto 安装所需依赖。' >&2
  exit 1
fi
printf '%s\n' "$$" > .data/rebuild-incomplete
if [[ $mode == --install || $dependencies_fresh != true ]]; then
  dependencies_id=$(node -e 'console.log(JSON.parse(process.argv[1]).dependencies)' "$release")
  node scripts/deployment-build.mjs invalidate-dependencies
  npm ci --include=dev --include=optional
  node scripts/deployment-build.mjs record-dependencies "$dependencies_id"
else
  echo '复用已安装依赖。'
fi
export NEXT_TELEMETRY_DISABLED=1
npm run build
node scripts/deployment-build.mjs record "$source_id"
rm -- .data/rebuild-incomplete
echo '编译完成。可以运行 scripts/start-ubuntu.sh 或启动 org-os 服务。'

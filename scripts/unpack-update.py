"""Extract only a bounded, fresh Org OS source or compiled release tree. Run with python3 -I."""
import hashlib
import json
import re
import shutil
import stat
import sys
import unicodedata
import zipfile
from pathlib import Path

MIB = 1024 * 1024
ROOT_FILES = {"package.json", "package-lock.json", "org-os-update.json"}
TREES = {"apps", "scripts", "packages", "deploy"}
REQUIRED = ROOT_FILES | {
    "apps/api/package.json", "apps/api/src/main.ts",
    "apps/web/package.json", "apps/web/src/app/layout.tsx",
    "packages/organization-assembly/catalog.json",
    "scripts/deployment.mjs", "scripts/deployment-build.mjs",
    "scripts/deployment-updates.mjs", "scripts/rebuild-ubuntu.sh",
    "scripts/check-architecture.mjs",
}
RESERVED = {".git", ".data", ".next", ".next-dev", ".npmrc", ".backups",
            "node_modules", "dist", "registry.key", "registry.sqlite"}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def parts(entry):
    name = entry.orig_filename
    check(name and len(name) <= 512 and not re.search(r"[\x00-\x1f\\:]", name),
          "文件名无效")
    path = name.removesuffix("/").split("/")
    check(len(path) <= 30 and all(p and p not in (".", "..") and
          not p.endswith((" ", ".")) for p in path), "目录路径无效")
    check(not entry.flag_bits & 1 and entry.compress_type in
          (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED), "不支持加密或特殊压缩方式")
    mode = stat.S_IFMT(entry.external_attr >> 16)
    check(mode in (0, stat.S_IFREG, stat.S_IFDIR), "禁止链接或特殊文件")
    check(entry.file_size <= 32 * MIB, "单个文件超过 32 MiB")
    return path


def extract(source, target):
    check(source.stat().st_size <= 64 * MIB, "压缩包超过 64 MiB")
    with zipfile.ZipFile(source) as archive:
        entries = archive.infolist()
        check(0 < len(entries) <= 10000, "文件数量超限")
        check(sum(e.file_size for e in entries) <= 256 * MIB, "解压后超过 256 MiB")
        rows = [(e, parts(e)) for e in entries]
        # GitHub archives and git archive --prefix have one enclosing folder.
        prefix = int(len({p[0] for _, p in rows}) == 1)
        seen = set()
        selected = {}
        built = set()
        for entry, raw in rows:
            path = raw[prefix:]
            if not path:
                check(entry.is_dir(), "缺少源码目录")
                continue
            name = "/".join(path)
            key = unicodedata.normalize("NFC", name).casefold()
            check(key not in seen, "存在重名文件")
            seen.add(key)
            compiled = (name.startswith(("apps/api/dist/", "apps/web/.next/")) or
                        entry.is_dir() and name in ("apps/api/dist", "apps/web/.next"))
            if compiled:
                check(not name.startswith("apps/web/.next/cache/"), "禁止包含缓存")
                if not entry.is_dir():
                    built.add(name)
            for index, part in enumerate(key.split("/")):
                if index == 2 and compiled:
                    continue
                check(part not in RESERVED and (not part.startswith(".env") or part == ".env.example"),
                      "禁止包含环境配置、依赖或运行数据")
            if entry.is_dir() or (path[0] not in TREES and name not in ROOT_FILES):
                continue
            selected[name] = entry
        check(REQUIRED.issubset(selected), "缺少更新清单或必要源码")
        def data(name):
            check(selected[name].file_size < MIB, "清单过大")
            return json.loads(archive.read(selected[name]))
        manifest = data("org-os-update.json")
        if isinstance(manifest, dict) and manifest.get("format") == "org-os-release-v1":
            hashes = manifest.get("compiled")
            check(manifest.get("launcher") == 1 and isinstance(hashes, dict)
                  and isinstance(manifest.get("commit"), str)
                  and re.fullmatch("[0-9a-f]{40}", manifest["commit"])
                  and set(hashes) == built, "预编译清单无效")
            check({"apps/api/dist/main.js", "apps/web/.next/BUILD_ID",
                   "apps/web/.next/routes-manifest.json", "apps/web/.next/required-server-files.json"}.issubset(built)
                  and any(n.startswith("apps/web/.next/static/") for n in built)
                  and any(n.startswith("apps/web/.next/server/") for n in built), "预编译文件不完整")
            for name in built:
                check(hashlib.sha256(archive.read(selected[name])).hexdigest() == hashes[name],
                      "预编译文件校验失败")
        else:
            check(not built and manifest == {"format":"org-os-source-v1","launcher":1},
                  "更新清单格式或启动器版本不匹配")
        check(data("package.json").get("name") == "org-os", "应用名称不匹配")
        target.mkdir(mode=0o700, exist_ok=False)
        for name, entry in selected.items():
            dst = target / name
            dst.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as src, dst.open("xb") as out:
                shutil.copyfileobj(src, out, 128 * 1024)
                check(out.tell() == entry.file_size, "文件长度不一致")
            if name.endswith(".sh"):
                dst.chmod(0o700)


if __name__ == "__main__":
    try:
        extract(Path(sys.argv[1]), Path(sys.argv[2]))
    except (ValueError, zipfile.BadZipFile, OSError, RuntimeError, AttributeError) as error:
        sys.exit(f"更新包无效或无法解压。{error}")

#!/bin/sh
set -eu
root=/opt/natunasakti
export GIT_EXEC_PATH="$root/runtime/git/usr/libexec/git-core"
export PATH="$root/runtime/git/usr/bin:$root/runtime/node/bin:$root/runtime/python/bin:/usr/bin:/bin"
export PUPPETEER_SKIP_DOWNLOAD=true
export npm_config_cache="$root/downloads/npm-cache"
export npm_config_build_from_source=true npm_config_nodedir="$root/runtime/node"
export CC="$root/runtime/compiler/cc" CXX="$root/runtime/compiler/c++"
cd "$root/app"
test "$(git symbolic-ref --short HEAD)" = main
git pull --ff-only origin main
npm --prefix backend ci --omit=dev --no-audit --no-fund
npm --prefix frontend ci --include=dev --no-audit --no-fund
python -m pip install --disable-pip-version-check -r backend/requirements.txt
npm --prefix frontend run build -- --base=/natunasakti/
# better-sqlite3 >=13 memakai Node-API dan mengirim prebuild linux-x64 yang
# membutuhkan GLIBC 2.34; CentOS 7 hanya punya 2.17. Prebuild yang ada membuat
# node-gyp melewati kompilasi, jadi modul baru gagal dimuat saat runtime.
# Hapus prebuild lalu bangun dari sumber dengan Zig (C++20, glibc 2.17).
load_better_sqlite3() {
    node -e 'const db=new (require("./backend/node_modules/better-sqlite3"))(":memory:"); db.close()'
}
if ! load_better_sqlite3 2>/dev/null; then
    echo "better-sqlite3 prebuild tidak dapat dimuat; membangun dari sumber..." >&2
    rm -rf backend/node_modules/better-sqlite3/prebuilds
    npm --prefix backend rebuild better-sqlite3 --no-audit --no-fund
    if ! load_better_sqlite3; then
        echo "better-sqlite3 gagal dibangun di CentOS 7; service TIDAK di-restart." >&2
        echo "Kembalikan ke versi sebelumnya: cd $root/app && git reset --hard HEAD~1 && sh deploy/update-centos.sh" >&2
        exit 1
    fi
fi
systemctl restart natunasakti.service

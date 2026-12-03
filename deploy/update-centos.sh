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
node -e 'const db=new (require("./backend/node_modules/better-sqlite3"))(":memory:"); db.close()'
systemctl restart natunasakti.service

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
# membutuhkan GLIBC 2.29+, sedangkan CentOS 7 hanya 2.17. Prebuild yang ada
# membuat node-gyp melewati kompilasi, jadi modul baru gagal dimuat saat runtime.
# Perlu dibangun dari sumber dengan Zig (C++20, target glibc 2.17).
# Catatan: `npm rebuild` melaporkan sukses tanpa mengompilasi apa pun untuk
# paket ini, jadi node-gyp dipanggil langsung.
load_better_sqlite3() {
    node -e 'const db=new (require("./backend/node_modules/better-sqlite3"))(":memory:"); db.exec("CREATE TABLE t(a)"); db.close()'
}
if ! load_better_sqlite3 2>/dev/null; then
    echo "better-sqlite3 tidak dapat dimuat; membangun dari sumber..." >&2
    rm -rf backend/node_modules/better-sqlite3/prebuilds
    ( cd backend/node_modules/better-sqlite3 &&
      node "$root/runtime/node/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js" rebuild --release )
    if ! load_better_sqlite3; then
        echo "better-sqlite3 gagal dibangun; service TIDAK di-restart." >&2
        echo "Rollback: cd $root/app && git reset --hard \$(cat /root/deploy-prev-commit.txt || echo HEAD~1) && sh deploy/update-centos.sh" >&2
        exit 1
    fi
fi

# Verifikasi renderer kartu WA (@resvg/resvg-wasm + font TTF, tanpa Chromium)
node -e 'const r=require("./backend/lib/sicepuCardRenderer"); r.renderSiCepuCardPng({title:"TEST",subtitle:"OK",findingCount:0,caseCount:0,sections:[]}).then(res=>{if(!Buffer.isBuffer(res.buffer)||res.buffer.length<100) throw new Error("Buffer PNG kosong"); console.log("Renderer WASM siap:", res.width+"x"+res.height, res.buffer.length+"B");}).catch(e=>{console.error("Peringatan renderer WASM:", e.message);})'

# Sinkronkan skrip MIS terbaru jika direktori runner sipp-auto-sinkron ada (jangan sentuh config/mis-admin.json)
if [ -d /opt/sipp-auto-sinkron/mis ] && [ -f "$root/app/deploy/sync-nightly/auto-sinkron.mjs" ]; then
    cp "$root/app/deploy/sync-nightly/auto-sinkron.mjs" /opt/sipp-auto-sinkron/mis/auto-sinkron.mjs
    if id sipp-sync >/dev/null 2>&1; then
        chown sipp-sync:sipp-sync /opt/sipp-auto-sinkron/mis/auto-sinkron.mjs || true
    fi
fi

systemctl restart natunasakti.service

if systemctl is-active --quiet natunasakti-sync-runner.service 2>/dev/null || systemctl is-enabled --quiet natunasakti-sync-runner.service 2>/dev/null; then
    systemctl restart natunasakti-sync-runner.service || true
fi

# Cek masa berlaku sertifikat TLS loopback MIS (non-destruktif)
if [ -f /opt/sipp-auto-sinkron/config/settings.json ]; then
    node -e '
      const fs = require("fs");
      const { X509Certificate } = require("crypto");
      try {
        const s = JSON.parse(fs.readFileSync("/opt/sipp-auto-sinkron/config/settings.json", "utf8"));
        if (s.misCert && fs.existsSync(s.misCert)) {
          const cert = new X509Certificate(fs.readFileSync(s.misCert));
          const daysLeft = Math.ceil((Date.parse(cert.validTo) - Date.now()) / 86400000);
          if (daysLeft <= 0) console.error("PERINGATAN: Sertifikat TLS loopback MIS sudah kedaluwarsa:", cert.validTo);
          else if (daysLeft < 30) console.warn("PERINGATAN: Sertifikat TLS loopback MIS tersisa", daysLeft, "hari:", cert.validTo);
          else console.log("Sertifikat TLS loopback MIS valid (" + daysLeft + " hari tersisa).");
        }
      } catch (e) {}
    ' || true
fi

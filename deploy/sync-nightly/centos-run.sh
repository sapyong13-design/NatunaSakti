#!/bin/bash
set -euo pipefail
root=/opt/sipp-auto-sinkron
if [[ $# -gt 1 || ( $# -eq 1 && $1 != --check && $1 != --no-reset ) ]]; then
    echo 'Gunakan tanpa argumen, --check, atau --no-reset.' >&2
    exit 2
fi
[[ $(id -u) = 0 ]] || { echo 'Jalankan dari PuTTY dengan sudo.' >&2; exit 1; }
uid=$(id -u sipp-sync)
gid=$(id -g sipp-sync)
exec /usr/bin/flock -n "$root/run.lock" /usr/bin/unshare --mount /bin/bash -s -- "$uid" "$gid" "$@" <<'ISOLATED'
set -euo pipefail
uid=$1 gid=$2
shift 2
root=/opt/sipp-auto-sinkron
jail=$root/runtime/debian
if ! grep -q "^sipp-sync:" "$jail/etc/group"; then
    printf 'sipp-sync:x:%s:\n' "$gid" >> "$jail/etc/group"
fi
if ! grep -q "^sipp-sync:" "$jail/etc/passwd"; then
    printf 'sipp-sync:x:%s:%s::%s:/bin/sh\n' "$uid" "$gid" "$root" >> "$jail/etc/passwd"
fi
mount --make-rslave /
mount -t proc -o nosuid,nodev,noexec proc "$jail/proc"
for device in null urandom random zero; do
    touch "$jail/dev/$device"
    mount --bind "/dev/$device" "$jail/dev/$device"
done
rm -f "$jail/tmp"/.X*-lock "$jail/tmp/.X11-unix"/X* 2>/dev/null || true
for name in jobs mis reports private wine-prefix config; do
    install -d -m 0755 "$jail$root/$name"
    mount --bind "$root/$name" "$jail$root/$name"
done
app=/opt/natunasakti/app/deploy/sync-nightly
for src in "$app" /opt/natunasakti/runtime/node; do
    install -d -m 0755 "$jail$src"
    mount --bind "$src" "$jail$src"
    mount -o remount,bind,ro "$jail$src"
done
exec /usr/sbin/chroot --userspec="$uid:$gid" "$jail" /usr/bin/env -i \
    HOME="$root/wine-prefix" PATH=/usr/bin:/bin TZ=Asia/Jakarta \
    SIPP_SYNC_HOME="$root" SIPP_SYNC_TRIGGER="${SIPP_SYNC_TRIGGER:-cron}" SIPP_SYNC_STAGE="${SIPP_SYNC_STAGE:-all}" \
    SIPP_SYNC_STAGES="${SIPP_SYNC_STAGES:-}" SIPP_SYNC_PARTS="${SIPP_SYNC_PARTS:-}" \
    SIPP_SYNC_TABLES="${SIPP_SYNC_TABLES:-}" SIPP_SYNC_FORCE_RESET="${SIPP_SYNC_FORCE_RESET:-0}" \
    SIPP_SYNC_EIS_CORE="${SIPP_SYNC_EIS_CORE:-0}" \
    WINEARCH=win32 WINEDLLOVERRIDES='mscoree,mshtml=' \
    /opt/natunasakti/runtime/node/bin/node "$app/run.cjs" "$@"
ISOLATED

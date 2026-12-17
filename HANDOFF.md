# HANDOFF — NatunaSakti v0.2.4

Panduan operasional, arsitektur, tata letak server, prosedur update, dan deploy ulang dari nol untuk **NatunaSakti v0.2.4** di server SIPP lokal (`192.168.1.2`).

---

## 1. Peta Lingkungan

| Lingkungan | Lokasi | Akses | Peran |
|---|---|---|---|
| **Lokal (Dev PC)** | `C:\Users\faris\projects\NatunaSakti` | `http://127.0.0.1:5173/` (`Jalankan-NatunaSakti.cmd`) | Edit kode, uji UI/API/unit test, jalankan sinkron manual dari `D:\Sinkron` & `mis-auto-sinkron`. |
| **GitHub** | `https://github.com/sapyong13-design/NatunaSakti.git` (`main`) | Git CLI + Credential Manager | Sumber kode rilis. **Tidak** berisi database SQLite, sertifikat, kunci privat, password, DPAPI, atau XML SJA. |
| **Produksi (CentOS 7)** | `/opt/natunasakti/app` (fisik di `/home/opt/natunasakti/app`) | Kantor: `https://192.168.1.2/natunasakti/` · Admin PuTTY: `http://127.0.0.1:3017/natunasakti/` | Melayani kantor di subnet `192.168.1.0/24` & `192.168.3.0/24`; sinkron terjadwal dan manual. |

**Aplikasi lama tetap utuh:** SIPP (`/var/www/html/SIPP32`, HTTP `:80`), MIS (`/var/www/html/mis`), MariaDB (`sipp32`), `/opt/php-5.6-patched`, dan `/opt/rh` tidak diubah.

---

## 2. Spesifikasi Server & Tata Letak Penyimpanan (`192.168.1.2`)

- **OS / Kernel:** CentOS Linux `7.7.1908` (Core), `3.10.0-1062.12.1.el7.x86_64`, `glibc 2.17`, SELinux `Disabled`
- **CPU / RAM:** Intel Xeon `E-2134` @ 3.50 GHz (4 core / 8 thread), RAM 30 GiB (2×16 GB DDR4 2667 MT/s)
- **Disk:** RAID `PRAID CP400i` (`931 GB`) dengan dua partisi data utama:
  - `/` (`/dev/mapper/centos-root`, XFS, `50 GB`) — menyimpan OS, `/var/www`, `/var/lib/mysql`, `/var/log`
  - `/home` (`/dev/mapper/centos-home`, XFS, `865 GB`) — menyimpan data besar aplikasi tambahan

### Pemindahan `/opt/*` ke `/home/opt/*` (Bind Mount)

Karena partisi `/` hanya `50 GB` sedangkan `/home` `865 GB`, tiga aplikasi di `/opt` dipindahkan fisiknya ke `/home/opt/` dan dipasang kembali ke path `/opt/*` lewat `/etc/fstab`:

| Aplikasi | Lokasi Fisik (`centos-home`) | Mount Point (`/opt`) | Ukuran |
|---|---|---|---:|
| NatunaSakti | `/home/opt/natunasakti` | `/opt/natunasakti` | ~1,3 GB |
| Sinkron malam (MA/PT-Kepri/Web/MIS) | `/home/opt/sipp-auto-sinkron` | `/opt/sipp-auto-sinkron` | ~2,2 GB |
| CCTV Wall (`cctvntx`) | `/home/opt/cctvntx` | `/opt/cctvntx` | ~207 MB |

Entri `/etc/fstab` (cadangan asli di `/etc/fstab.bak-20261203`):

```fstab
/home/opt/natunasakti       /opt/natunasakti       none bind,x-systemd.requires-mounts-for=/home 0 0
/home/opt/sipp-auto-sinkron /opt/sipp-auto-sinkron none bind,x-systemd.requires-mounts-for=/home 0 0
/home/opt/cctvntx           /opt/cctvntx           none bind,x-systemd.requires-mounts-for=/home 0 0
```

Dengan bind mount ini, semua unit systemd, skrip update, path `python`/`zig`/`wine`, dan konfigurasi Apache tetap memakai `/opt/...` seperti biasa tanpa memakan partisi `/`. `/opt/php-5.6-patched` dan `/opt/rh` tetap berada di `/`.

---

## 3. Arsitektur Layanan di Server

```mermaid
flowchart LR
  PC["PC Kantor<br/>192.168.1.x / 192.168.3.x"] -->|HTTPS :443 /natunasakti/| HTTPD["Apache httpd<br/>TLS + IP allowlist"]
  HTTPD -->|ProxyPass| NODE["natunasakti.service<br/>127.0.0.1:3017"]
  NODE --> DB[("/opt/natunasakti/state/akurasi.db")]
  NODE -->|read-only SELECT| SIPP[("MariaDB sipp32<br/>127.0.0.1:3306")]
  NODE -->|read-only JSON| REP["/opt/sipp-auto-sinkron/reports/"]
  SYNC["centos-run.sh + Wine 32-bit<br/>(user sipp-sync)"] -->|tulis laporan| REP
```

### Rincian Direktori & Layanan

| Komponen | Path | Keterangan |
|---|---|---|
| Checkout Git (`main`) | `/opt/natunasakti/app/` | Jangan taruh rahasia/DB di sini agar `git pull --ff-only` selalu bersih. |
| Cache SQLite & kredensial DB | `/opt/natunasakti/state/` | `akurasi.db`, `sipp-db.json`, dan sesi WhatsApp Si Cepu `wa-auth/` (milik `natunasakti:natunasakti`, mode `0600`/`0700`). |
| Runtime privat NatunaSakti | `/opt/natunasakti/runtime/` | `node` (v22.23.5 glibc-217), `python` (3.12.16 + `paramiko`, `PyMySQL`), `git` (1.8.3.1), `zig` (0.13.0) + wrapper `compiler/{cc,c++}`, `apache/mod_ssl.so`. |
| Unit systemd | `/etc/systemd/system/natunasakti.service` | Salinan dari `deploy/natunasakti.service`; port `3017`, `NATUNASAKTI_SERVE_UI=1`, `NATUNASAKTI_BASE_PATH=/natunasakti`, `NATUNASAKTI_BACKGROUND=1`. |
| Refresh Monitoring EIS | `NATUNASAKTI_EIS_BACKGROUND=1` | Aktif di unit produksi untuk bulan berjalan (tiap 10 menit bersama Dashboard SIPP dan Si Cepu). Chromium tidak diperlukan. |
| Si Cepu & Sinkron 10 Menit | `NATUNASAKTI_SICEPU_ENABLED=1` | Mengaktifkan pemeriksaan pasca-sidang SIPP tiap 10 menit (Senin–Jumat jam kerja) serta evaluasi jadwal alarm WhatsApp Si Cepu. |
| Drop-in monitor & jadwal | `/etc/systemd/system/natunasakti.service.d/sync-reports.conf` | Salinan dari `deploy/sync-nightly/sync-reports.conf` (`SIPP_SYNC_REPORTS`, `SIPP_SYNC_TRIGGER_SOCKET`, `SIPP_SYNC_SCHEDULE`). |
| Daemon trigger manual sinkron | `/etc/systemd/system/natunasakti-sync-runner.service` | Salinan dari `deploy/natunasakti-sync-runner.service`; menyediakan Unix socket `/run/natunasakti-sync/trigger.sock` (`0660 root:natunasakti`) untuk menjalankan `centos-run.sh --no-reset` saat tombol web ditekan. |
| Cron sinkron harian | `/etc/cron.d/sipp-auto-sinkron` | Salinan dari `deploy/sync-nightly/cron.sipp-auto-sinkron`; menjalankan semua tujuan dengan `--no-reset` dan kunci `flock`. |
| Apache HTTPS LAN | `/etc/httpd/conf.d/natunasakti-lan.conf` | Salinan dari `deploy/natunasakti-lan.conf`. |
| Sertifikat internal | `/etc/httpd/natunasakti/` | `ca.crt` (CA publik), `server.crt` (SAN `IP:192.168.1.2`), `server.key` (`0600` root/apache). |
| Runner sinkron | `/opt/sipp-auto-sinkron/` | `jobs/`, `mis/`, `config/`, `reports/`, `private/`, `wine-prefix/`, `runtime/debian` (Debian Bookworm i386 + `wine-8.0` + `xvfb`). |

### Akun Sistem & Database yang Dipakai

- **`natunasakti`** (`987:981`, `/sbin/nologin`): menjalankan `node server.js` pada `127.0.0.1:3017`.
- **`sipp-sync`** (`986:980`, `/sbin/nologin`): menjalankan SJA via Wine dalam `chroot` + MIS launcher.
- **`natunasakti_tunnel`** (`/sbin/nologin`): akun SSH tunnel khusus dari PC Windows (hanya local forward ke `127.0.0.1:3306`).
- **`natunasakti_ro@localhost`**: akun MariaDB `SELECT`-only untuk membaca `sipp32`.

---

## 4. Cara Mengakses Aplikasi

### A. Dari Browser PC Kantor (Tanpa PuTTY, Tanpa Login)

1. Buka **`https://192.168.1.2/natunasakti/`** (mengetik `http://192.168.1.2/natunasakti` otomatis dialihkan ke HTTPS).
2. Jika muncul peringatan sertifikat (**Not secure**), pasang sertifikat CA internal sekali per akun Windows memakai paket **`NatunaSakti-HTTPS.zip`** (berisi `Pasang-NatunaSakti-HTTPS.cmd` + `NatunaSakti-Office-CA.crt`):
   - Ekstrak ZIP di PC kantor.
   - Jalankan **`Pasang-NatunaSakti-HTTPS.cmd`**.
   - Verifikasi nama **`NatunaSakti Office CA`** dan klik **Yes** pada dialog Security Warning Windows.
   - Installer otomatis memverifikasi SHA-256 sertifikat (`65C6C0062CF4CDC3324329A565A6D0F00EDC5835E73B747CE94DE8D22E80CA5F`) lalu memasangnya ke `Cert:\CurrentUser\Root`.
3. **Catatan keamanan:** akses terbuka tanpa login hanya untuk subnet `192.168.1.0/24` dan `192.168.3.0/24`. Jangan menambahkan subnet Wi-Fi tamu atau membuka port `3017` di firewall.

### B. Dari PC Admin via PuTTY

1. Di PuTTY: **Connection → SSH → Tunnels** → Source port **`3017`**, Destination **`127.0.0.1:3017`**, pilih **Local**, klik **Add** (jangan centang *Local ports accept connections from other hosts*).
2. Login SSH, lalu buka **`http://127.0.0.1:3017/natunasakti/`**.

### C. Dari PC Dev Windows (Lokal)

1. Jalankan **`Jalankan-NatunaSakti.cmd`** (membuka `http://127.0.0.1:5173`).
2. Di PC ini, menu **Monitoring → Monitoring Sinkron** membaca `D:\Sinkron` dan `Documents\mis-auto-sinkron` sehingga memiliki tombol **Jalankan sinkron** manual (MIS tetap mode `--no-reset`).
3. Detail akses SSH/DB DPAPI PC Windows ada di [docs/SIPP_SYNC.md](docs/SIPP_SYNC.md).

---

## 5. Prosedur Update Rutin dari GitHub (`main`)

### Update Kode Aplikasi (Frontend + Backend)

1. Di PC dev, pastikan perubahan sudah diuji, commit ke branch **`main`**, lalu push:
   ```sh
   git push origin main
   ```
2. Di server CentOS lewat PuTTY (sebagai `root` atau `sudo`):
   ```sh
   sudo sh /opt/natunasakti/app/deploy/update-centos.sh
   ```
   Skrip tersebut otomatis:
   - memastikan branch aktif adalah `main` dan menarik commit terbaru (`git pull --ff-only origin main`),
   - menjalankan `npm --prefix backend ci --omit=dev` (memakai Zig cc/c++ target `glibc 2.17` untuk `better-sqlite3`),
   - menjalankan `npm --prefix frontend ci --include=dev`,
   - memasang/mengecek dependensi Python (`backend/requirements.txt`),
   - mem-build frontend dengan `--base=/natunasakti/`,
   - memverifikasi load `better-sqlite3` dan rendering PNG `@resvg/resvg-wasm` (tanpa Chromium),
   - menyinkronkan `deploy/sync-nightly/auto-sinkron.mjs` ke `/opt/sipp-auto-sinkron/mis/` bila direktori tersebut ada (tanpa menyentuh `config/mis-admin.json`),
   - lalu me-restart `natunasakti.service` (dan `natunasakti-sync-runner.service` bila aktif).

### Jika Ada Perubahan Config Apache atau Systemd Unit

`update-centos.sh` **tidak** menimpa `/etc/httpd/` atau `/etc/systemd/system/`. Jika `deploy/natunasakti.service` atau `deploy/natunasakti-lan.conf` berubah di GitHub, terapkan manual setelah `update-centos.sh`:

```sh
# Jika deploy/natunasakti.service berubah:
sudo install -m 0644 /opt/natunasakti/app/deploy/natunasakti.service /etc/systemd/system/natunasakti.service
sudo systemctl daemon-reload
sudo systemctl restart natunasakti.service

# Jika deploy/natunasakti-sync-runner.service atau sync-reports.conf berubah:
sudo install -m 0644 /opt/natunasakti/app/deploy/natunasakti-sync-runner.service /etc/systemd/system/natunasakti-sync-runner.service
sudo install -m 0644 /opt/natunasakti/app/deploy/sync-nightly/sync-reports.conf /etc/systemd/system/natunasakti.service.d/sync-reports.conf
sudo systemctl daemon-reload
sudo systemctl restart natunasakti-sync-runner.service natunasakti.service

# Jika jadwal cron berubah, pasang juga file jadwalnya:
sudo install -m 0644 /opt/natunasakti/app/deploy/sync-nightly/cron.sipp-auto-sinkron /etc/cron.d/sipp-auto-sinkron

# Jika deploy/natunasakti-lan.conf berubah:
sudo install -m 0644 /opt/natunasakti/app/deploy/natunasakti-lan.conf /etc/httpd/conf.d/natunasakti-lan.conf
sudo /usr/sbin/httpd -t
sudo systemctl reload httpd
```

---

## 6. Sinkronisasi Data

### A. Cache Perkara Internal NatunaSakti (`sipp32` → SQLite)

- Di server produksi, `NATUNASAKTI_BACKGROUND=1`, `NATUNASAKTI_EIS_BACKGROUND=1`, dan `NATUNASAKTI_SICEPU_ENABLED=1` aktif bersamaan sehingga scheduler terpadu tiap **10 menit WIB** di `server.js` menyinkronkan cache Dashboard SIPP, Monitoring EIS, dan pemeriksaan **Si Cepu** (khusus Senin–Jumat jam kerja; sesi login WhatsApp Baileys tetap tersimpan di `/opt/natunasakti/state/wa-auth` di luar Git).
- Untuk memperbarui cache perkara di Dashboard secara manual: klik tombol **Sync SIPP** di halaman Dashboard, atau lewat SSH di server:
  ```sh
  curl -fsS -X POST http://127.0.0.1:3017/natunasakti/api/perkara/sipp/sync
  ```
- Ekspor PDF di CentOS memakai LibreOffice (`soffice --headless`), sedangkan di Windows memakai Microsoft Word COM.

### B. Sinkron Keluar: MA → PT-Kepri → Web SIPP → MIS Badilum

- Kode runner ada di Git (`/opt/natunasakti/app/deploy/sync-nightly/`), sedangkan XML operasional, binary `SJA.exe`, laporan, dan log berada **di luar Git** (`/opt/sipp-auto-sinkron/`).
- **Cara ganti `job.xml` atau `delegasi.xml`:** unggah file baru dengan nama yang sama lewat WinSCP/SFTP saat tidak ada sinkron berjalan, lalu pastikan kepemilikan & izin:
  ```sh
  chown sipp-sync:sipp-sync "/opt/sipp-auto-sinkron/jobs/Sinkron to MA/"*.xml
  chmod 0600 "/opt/sipp-auto-sinkron/jobs/Sinkron to MA/"*.xml
  ```
  Tidak perlu `git pull` atau restart NatunaSakti. Detail lengkap tiap folder & perintah ada di [deploy/sync-nightly/README.md](deploy/sync-nightly/README.md).
- **Perintah PuTTY:**
  ```sh
  # Uji offline Wine/SJA + MIS dry-run (tanpa mengirim data):
  sudo bash /opt/natunasakti/app/deploy/sync-nightly/centos-run.sh --check

  # Jalankan sinkron sungguhan ke MA, PT-Kepri, Web, lalu MIS (tanpa reset MIS):
  sudo bash /opt/natunasakti/app/deploy/sync-nightly/centos-run.sh --no-reset
  ```
- **Jadwal otomatis (00.00, 01.00, 02.00, 04.00, 06.00, 10.00, dan 22.00 WIB) dan tombol web manual:** aktif melalui `/etc/cron.d/sipp-auto-sinkron` dan `natunasakti-sync-runner.service`. Keduanya menjalankan `--no-reset` dengan kunci bersama `/opt/sipp-auto-sinkron/run.lock`. Jadwal dilewati jika sinkron sebelumnya masih aktif. Hasil dan detail per tujuan tersedia di **Monitoring → Monitoring Sinkron**.

---

## 7. Deploy dari Nol di Server CentOS 7 Baru

Jika memindahkan aplikasi ke server CentOS 7 lain:

1. **Siapkan direktori di partisi besar (`/home/opt`) + bind mount ke `/opt`:**
   ```sh
   install -d -m 0755 /home/opt/natunasakti /home/opt/sipp-auto-sinkron
   install -d -m 0755 /opt/natunasakti
   install -d -m 0711 /opt/sipp-auto-sinkron
   # Tambahkan bind mount ke /etc/fstab (lihat Bagian 2), lalu mount.
   ```
2. **Buat akun & folder state privat:**
   ```sh
   useradd -r -U -M -d /opt/natunasakti/state -s /sbin/nologin natunasakti
   useradd -r -U -M -d /opt/sipp-auto-sinkron -s /sbin/nologin sipp-sync
   install -d -m 0700 -o natunasakti -g natunasakti /opt/natunasakti/state
   ```
3. **Pasang runtime privat di `/opt/natunasakti/runtime/`** (tanpa mengubah paket RPM sistem CentOS):
   - Node.js `v22.23.5` `linux-x64-glibc-217` → `/opt/natunasakti/runtime/node`
   - Python `3.12.16` `python-build-standalone` → `/opt/natunasakti/runtime/python`
   - Git `1.8.3.1` dari RPM CentOS 7 (`rpm2cpio | cpio`) → `/opt/natunasakti/runtime/git`
   - Zig `0.13.0` → `/opt/natunasakti/runtime/zig` + shim `compiler/{cc,c++}` yang menambahkan `-target x86_64-linux-gnu.2.17` (dan membuang `-Wl,--exclude-libs` untuk `ld.lld` pada `c++`)
   - `mod_ssl.so` dari RPM `mod_ssl-2.4.6-90.el7.centos.x86_64.rpm` → `/opt/natunasakti/runtime/apache/mod_ssl.so`
4. **Clone repository & build awal:**
   ```sh
   export GIT_EXEC_PATH=/opt/natunasakti/runtime/git/usr/libexec/git-core
   export PATH=/opt/natunasakti/runtime/git/usr/bin:/opt/natunasakti/runtime/node/bin:/opt/natunasakti/runtime/python/bin:/usr/bin:/bin
   git clone --branch main https://github.com/sapyong13-design/NatunaSakti.git /opt/natunasakti/app
   cd /opt/natunasakti/app
   PUPPETEER_SKIP_DOWNLOAD=true npm_config_build_from_source=true npm_config_nodedir=/opt/natunasakti/runtime/node \
     CC=/opt/natunasakti/runtime/compiler/cc CXX=/opt/natunasakti/runtime/compiler/c++ \
     npm --prefix backend ci --omit=dev
   npm --prefix frontend ci --include=dev
   npm --prefix frontend run build -- --base=/natunasakti/
   python -m pip install -r backend/requirements.txt
   ```
5. **Konfigurasi database SIPP read-only:**
   Isi `/opt/natunasakti/state/sipp-db.json` (`{"db_password":"..."}`) milik `natunasakti:natunasakti` mode `0600`, uji dengan:
   ```sh
   runuser -u natunasakti -- env NATUNASAKTI_DB_CONFIG=/opt/natunasakti/state/sipp-db.json \
     /opt/natunasakti/runtime/python/bin/python3 /opt/natunasakti/app/backend/scripts/read-sipp-db.py --schema
   ```
6. **Pasang systemd service, drop-in, sertifikat internal, dan Apache:**
   - Salin `deploy/natunasakti.service` → `/etc/systemd/system/natunasakti.service` + drop-in `SIPP_SYNC_REPORTS=/opt/sipp-auto-sinkron/reports`.
   - Buat CA internal & sertifikat server dengan `subjectAltName=IP:<IP-server>` di `/etc/httpd/natunasakti/`.
   - Salin `deploy/natunasakti-lan.conf` → `/etc/httpd/conf.d/natunasakti-lan.conf`, uji `httpd -t`, jalankan `systemctl enable --now natunasakti` dan `systemctl reload httpd`.
7. **Isi cache awal:** jalankan `curl -X POST http://127.0.0.1:3017/natunasakti/api/perkara/sipp/sync`.

---

## 8. Verifikasi & Troubleshooting Cepat

| Pemeriksaan | Perintah di server | Hasil normal |
|---|---|---|
| Status layanan | `systemctl is-active natunasakti httpd mariadb cctvntx` | Semua `active` |
| Bind mount aktif | `cat /proc/self/mountinfo \| grep /opt/` | Muncul 3 mount dari `/dev/mapper/centos-home` |
| Ruang disk | `df -h -x tmpfs -x devtmpfs` | `/` ~42G terpakai (~8,9G sisa), `/home` ~3,8G terpakai |
| Kesehatan API & cache | `curl -fsS http://127.0.0.1:3017/natunasakti/api/perkara/sipp/status` | JSON `total` > 0 |
| Monitor & HTTPS kantor | `curl --cacert /etc/httpd/natunasakti/ca.crt -fsS https://192.168.1.2/natunasakti/api/sync-monitor` | `{"configured":true,"runs":[...]}` |
| Log service NatunaSakti | `journalctl -u natunasakti -n 50 --no-pager` | Tidak ada error berulang |
| Log Apache NatunaSakti | `tail -n 50 /var/log/httpd/natunasakti-error_log` | Tidak ada error 502/TLS |

### Catatan Pemeliharaan Berkala

- **Masa berlaku sertifikat TLS:** `server.crt` berlaku 365 hari (sampai **3 Desember 2027**), `ca.crt` sampai **4 Januari 2028**. Perpanjang `server.crt` memakai `ca.crt` sebelum kedaluwarsa agar PC kantor tidak perlu memasang ulang sertifikat CA.
- **Rotasi partisi `/`:** bila penggunaan `/` kembali naik di masa depan, cek `/var/www` (~30 GB) dan `/var/log` (~4 GB); tiga aplikasi di `/opt` sudah dipindahkan ke `/home/opt`.

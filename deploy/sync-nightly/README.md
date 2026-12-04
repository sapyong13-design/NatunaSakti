# Sinkron malam SIPP

Runner ini menjalankan MA → PT-Kepri → Web SIPP → MIS Badilum. Jika satu tujuan gagal, runner mencatat kegagalan dan tetap menjalankan tujuan berikutnya, seperti batch Windows. Runner tidak mencoba ulang operasi tulis yang hasilnya belum jelas.

## CentOS Natuna

Kode runner ikut GitHub `main` di `/opt/natunasakti/app/deploy/sync-nightly/`. Berkas operasional berada di luar Git (fisik di `/home/opt/`, di-bind-mount ke `/opt/` lewat `/etc/fstab`):

| Tujuan | Folder |
| --- | --- |
| MA | `/opt/sipp-auto-sinkron/jobs/Sinkron to MA/` |
| PT-Kepri | `/opt/sipp-auto-sinkron/jobs/Sinkron to PT-Kepri/` |
| Web | `/opt/sipp-auto-sinkron/jobs/Sinkron Web/` |
| MIS | `/opt/sipp-auto-sinkron/mis/` |

Ganti `job.xml` atau `delegasi.xml` dengan nama yang sama lewat WinSCP/SFTP saat tidak ada sinkron aktif. MA dan PT-Kepri memakai `before.xml` → `delegasi.xml` → `job.xml` → `after.xml`. Web tidak memakai `delegasi.xml`. Setelah upload sebagai root, pastikan file milik `sipp-sync:sipp-sync` dan mode `0600`. Jangan mempublikasikan file ini: XML memuat kredensial koneksi. `git pull` dan restart NatunaSakti tidak diperlukan untuk penggantian XML.

Runtime Wine 32-bit berada dalam Debian privat di `/opt/sipp-auto-sinkron/runtime/debian`. Launcher perlu root untuk membentuk isolasi dan mengambil kunci `flock`, lalu menurunkan hak ke `sipp-sync` sebelum menjalankan job. Laporan terstruktur ditulis ke `reports/`, sedangkan log mentah tetap di `private/`. Tombol manual di web berkomunikasi lewat Unix socket privat `natunasakti-sync-runner.service` (`0660 root:natunasakti`) dan menjalankan `--no-reset`; monitor tidak dapat mengedit XML.

```sh
# Uji SJA offline dan MIS tanpa mengirim data
sudo bash /opt/natunasakti/app/deploy/sync-nightly/centos-run.sh --check

# Pengiriman sungguhan ke MA, PT-Kepri, Web dan MIS; lewati reset MIS
sudo bash /opt/natunasakti/app/deploy/sync-nightly/centos-run.sh --no-reset
```

`config/settings.json` menunjuk ke Wine dan sertifikat/kunci HTTPS loopback untuk MIS. Untuk mengizinkan reset, administrator harus menyiapkan `config/mis-admin.json` berisi `username` dan `password` akun SIPP; keduanya harus tetap milik `sipp-sync` dengan mode `0600`. Jalankan tanpa `--no-reset` hanya jika reset diizinkan. Jangan masukkan kredensial ke Git, cron, atau NatunaSakti.

Jadwal `cron.sipp-auto-sinkron` berjalan setiap hari pukul **00.00, 01.00, 02.00, 04.00, 06.00, 10.00, dan 22.00 WIB** dengan mode `--no-reset`. Jika sinkron sebelumnya masih berjalan, jadwal berikutnya dilewati, bukan diantrikan: cron, pemicu manual web, dan PuTTY memakai kunci `flock` yang sama. Pastikan Task Scheduler Windows untuk `D:\Sinkron` tidak menjalankan pengiriman yang sama. Jangan mengulang reset hanya karena hitungan setelah pengiriman masih berbeda.

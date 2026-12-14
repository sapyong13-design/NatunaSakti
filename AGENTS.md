# Panduan Agen & Aturan Rilis NatunaSakti (`AGENTS.md`)

Dokumen ini adalah aturan kerja wajib untuk setiap agen AI yang membantu pengembangan dan rilis **NatunaSakti** pada repositori ini.

## 1. Aturan Wajib Setiap Rilis / Bump Versi / Push ke GitHub

Setiap kali diminta membuat rilis baru, menaikkan versi (mis. `v0.2.2`, `v0.3.0`), atau menyiapkan perubahan fitur untuk di-push ke GitHub, **WAJIB** memperbarui seluruh file rilis berikut secara serentak tanpa perlu diminta ulang oleh pengguna:

1. **Modal Catatan Rilis UI ([frontend/src/data/releaseNotes.js](frontend/src/data/releaseNotes.js)):**
   - Naikkan `CURRENT_VERSION` (format `'vX.Y.Z'`).
   - Tambahkan entri rilis baru di indeks paling atas array `RELEASE_HISTORY` (`version`, `date`, `badge`, `badgeTone`, `summary`, `changes`), tetap pertahankan riwayat versi sebelumnya sampai `v0.1` (*Initial Release*).
   - Perbarui `APP_QUICK_NOTES` bila ada modul atau pilar utama baru yang aktif.
2. **Changelog ([CHANGELOG.md](CHANGELOG.md)):**
   - Tambahkan bagian `## vX.Y.Z (<Tanggal>)` di bagian paling atas dengan poin perubahan yang jelas dalam bahasa Indonesia.
3. **README ([README.md](README.md)):**
   - Perbarui judul `# NatunaSakti vX.Y.Z`.
   - Perbarui deskripsi fitur yang berubah/ditambahkan serta daftar ringkasan pada bagian **## Antarmuka, Quick Notes & Riwayat Rilis**.
4. **Panduan Operasional ([HANDOFF.md](HANDOFF.md)) & Versi Paket:**
   - Perbarui header versi di `HANDOFF.md` (`# HANDOFF — NatunaSakti vX.Y.Z`).
   - Naikkan field `"version"` pada `frontend/package.json`, `frontend/package-lock.json` (root + `packages[""]`), `backend/package.json`, dan `backend/package-lock.json` (root + `packages[""]`).
5. **Audit Kebersihan & Pengujian Sebelum Commit/Push:**
   - Pastikan **tidak ada** database lokal (`*.db`, `*.sqlite`), `.env`, kredensial DPAPI, atau sesi WhatsApp (`backend/data/wa-auth/`) yang ikut ter-stage (`git status --porcelain`).
   - Jalankan seluruh tes & build:
     - `python -m unittest backend/scripts/test_sicepu_sipp.py`
     - `npm --prefix backend test`
     - `npm --prefix frontend test`
     - `npm --prefix frontend run build`
   - Kemas dalam **1 commit** (kecuali diminta memecah), buat annotated tag `vX.Y.Z`, lalu push branch `main` dan tag ke `origin`.

## 2. Batasan Desain & Teknis Penting

- **Aturan Desain (`DESIGN.md`):** Hormati sistem warna *SEES Daylight Split-Chrome* (Light) dan *Dark Hour Midnight* (Dark), lebar kontainer `1480px`, dan jangan memakai `:global([data-mode="light"]) .child` di dalam `<style scoped>` Vue (gunakan `[data-mode="light"] .child`).
- **Kerahasiaan Referensi Desain:** Arah desain *Persona 3 Reload (P3R)* / *SEES Daylight* / *Dark Hour* hanya dicatat sebagai panduan internal di `DESIGN.md` dan `AGENTS.md`. **Jangan pernah** menuliskan istilah `Persona 3 Reload`, `P3R`, `SEES`, atau `Dark Hour` di teks antarmuka pengguna (`frontend/src/**`), modal catatan rilis (`releaseNotes.js`), `CHANGELOG.md`, `README.md`, maupun `HANDOFF.md` — gunakan istilah umum (mis. *Redesign UI modern*, *Mode Terang & Mode Gelap*, *Animasi Antarmuka*).
- **Akses SIPP Read-Only:** Skrip `backend/scripts/*` tidak boleh pernah menulis/mengubah database SIPP (`sipp32`), hanya membaca via akun read-only `natunasakti_ro`.

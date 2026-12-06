# Plan: Notes sebagai bubble melayang di header chat

Status: **rencana saja** (belum ada kode yang diubah).
Keputusan user:
- Bubble di header chat menampilkan **note milik teman** (pemilik avatar).
- Card Notes di halaman detail profil teman **tetap ada**.
- Bentuk: bubble "pikiran" (titik-titik) yang menyambung ke bubble note; klik bubble → dialog berisi emoji + isi note.

## Ringkasan
Fitur Notes sudah ada (tabel `profile_notes`, API `GET /profiles/{id}`, editor di tab Profile). Perubahan ini murni frontend: menampilkan note aktif teman sebagai tip melayang di samping avatar pada header `Chat.tsx`, plus dialog detail.

## 1. Data
- Sumber: `GET /profiles/{id}` yang sudah ada (mengembalikan `{ user, note }`; hanya untuk kontak — chat memang antar kontak).
- Tidak perlu perubahan backend/DB.
- Fetch di `Chat.tsx` saat mount (Chat sudah di-key per peer id, jadi otomatis per percakapan).
- Simpan `note: ProfileNote | null` + `noteLoading`.
- Anggap tidak ada realtime (v1). Opsional murah: refetch saat tab kembali `visible`.
- Sembunyikan bubble bila `note === null` atau `new Date(note.expires_at) <= now`.

## 2. UI bubble (header chat)
Header sekarang: `[back] [avatar+nama (tombol profil)] [video call]`.
- Tambah bubble note sebagai elemen **absolutely positioned** di dalam `header` yang `relative`, supaya tidak menggeser nama.
- Posisi usulan: menempel di kanan avatar, sedikit di bawah garis header (melayang di atas area pesan), dengan ekor 3 titik mengecil mengarah ke avatar.
  - Container: `absolute left-12 top-full -mt-1 z-10` (nilai final disesuaikan saat implementasi).
- Isi bubble:
  - `button` `rounded-2xl border bg-card px-3 py-1.5 text-xs shadow-sm`
  - `${note.emoji} ${note.body}` dengan `max-w-[45vw] truncate` (1 baris).
  - `aria-label="Lihat notes {nama}"`.
- Ekor titik: 3 `span` bulat (`size-1.5`, `size-1`, `size-1`) dengan `bg-card border`, miring ke arah avatar (pure CSS/Tailwind, tanpa aset).
- Bubble harus tetap terlihat di atas scroller (`z-10`) dan tidak menghalangi tombol video/back.
- Kalau posisi ternyata menutupi nama/foto, alternatif: taruh bubble di bawah avatar (masih "melayang di samping foto") — diputuskan saat uji visual 390px.

## 3. Dialog saat bubble diklik
- Pakai `Dialog` dari `radix-ui` (sudah dipakai di `Chat.tsx` untuk konfirmasi video call).
- Konten:
  - Emoji besar (`text-5xl`, tengah).
  - Isi note (`whitespace-pre-wrap break-words`, tengah).
  - Info kecil "Berlaku 24 jam" / sisa waktu.
  - Tombol tutup (X kanan atas +/atau "Tutup").
- `Dialog.Title`: "Notes {nama}"; `Dialog.Description` berisi teks note (atau aria-describedby).
- Tidak ada aksi edit di dialog (note hanya bisa diedit pemilik dari tab Profile).

## 4. Komponen
- Opsi A (minimal): implementasi langsung di `Chat.tsx` (~60 baris).
- Opsi B: komponen baru `src/components/NoteBubble.tsx` berisi bubble + dialog, dipakai `Chat.tsx`.
- Rekomendasi: **Opsi B** supaya `Chat.tsx` tidak makin besar dan bisa dites terpisah.

## 5. File yang tersentuh
- `frontend/src/components/Chat.tsx` (fetch note, render bubble).
- `frontend/src/components/NoteBubble.tsx` (baru; bubble + dialog).
- Tidak ada perubahan backend, `types.ts` sudah punya `ProfileNote`.

## 6. Edge case
- Note kosong/kedaluwarsa → bubble tidak dirender.
- Note sangat panjang → bubble `truncate`, dialog menampilkan penuh.
- Note berubah saat chat terbuka → tidak update sampai chat dibuka ulang (v1).
- Fetch gagal / bukan kontak → anggap tidak ada note (bubble disembunyikan), tanpa error di UI.
- Layar sempit (360px) → `max-w` bubble ~45vw; uji tabrakan dengan nama dan tombol video.

## 7. Test
- `npx tsc -b`.
- Playwright 390px:
  1. Set note teman lewat API (`PUT /me/note` sebagai user teman).
  2. Buka chat teman → bubble muncul dengan emoji + potongan teks.
  3. Klik bubble → dialog tampil emoji + teks lengkap; tombol tutup bekerja.
  4. Hapus note teman → buka ulang chat → bubble hilang.
  5. Note kedaluwarsa (`expires_at` lampau) → bubble hilang.
- Uji visual iPhone untuk posisi/aman safe-area (belum bisa diotomasi).

## 8. Di luar scope
- Update realtime saat teman mengganti note.
- Notifikasi/indikator note di daftar chat.
- Edit note dari dialog.

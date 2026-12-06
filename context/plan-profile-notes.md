# Plan: Detail Profil Teman + Notes 24 Jam

Status: **rencana saja** (belum ada kode yang diubah).
Keputusan dari user:
- Halaman baru detail profil teman, dibuka dari halaman chat.
- Di bawah foto & info profil ada **2 card**:
  1. Card **Notes** — emoji di tengah, pesan di bawahnya.
  2. Card **username & nama**.
- Notes diisi **pemilik profil**; pengunjung (kontak) hanya melihat.
- Notes berlaku **24 jam**.

## Asumsi yang perlu dikonfirmasi (belum diputuskan user)
1. Notes hanya bisa dilihat **kontak** (konsisten dengan aturan chat/panggilan). Non-kontak → 404.
2. Pemilik mengisi Notes dari **tab Profile miliknya** (bukan dari halaman profil teman), lewat tombol edit.
3. Tidak ada update realtime di v1: notes diambil saat halaman profil dibuka. (Bisa ditambah frame WS `note` nanti.)
4. Batas pesan notes: 80 karakter, 1 emoji. Emoji dipilih dari daftar preset (tanpa dependency baru).
5. Card kedua hanya menampilkan username + nama (tanpa aksi).

## 1. Database
Migrasi baru di `backend/db/migrations.sql` (idempoten):

```sql
create table if not exists profile_notes (
  user_id    uuid primary key references users(id) on delete cascade,
  emoji      text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists profile_notes_expires_idx on profile_notes (expires_at);
```

- Note aktif = `expires_at > now()`.
- Simpan/replace = `insert ... on conflict (user_id) do update` dengan `expires_at = now() + interval '24 hours'`.
- Note kedaluwarsa tidak perlu dihapus manual; query selalu memfilter `expires_at > now()` (opsional: hapus saat upsert).

## 2. Backend API
Semua di paket `contacts` (sudah punya cek relasi kontak) atau paket baru `profiles`:

| Method | Path | Isi |
|---|---|---|
| GET | `/profiles/{id}` | Kontak: `{ user, note }`. `note` = `{emoji, body, expires_at}` atau `null` |
| PUT | `/me/note` | Body `{emoji, body}`; upsert note sendiri (24 jam) |
| DELETE | `/me/note` | Hapus note sendiri (204) |

Aturan:
- `GET /profiles/{id}`: hanya untuk diri sendiri atau kontak; selain itu 404 (jangan bocorkan keberadaan user).
- `PUT /me/note`: validasi emoji tidak kosong (maks 8 byte), `body` 1–80 karakter setelah trim; 400 kalau gagal.
- Auth via `UserFromRequest` yang sudah ada.
- Cek kontak: endpoint `GET /contacts` ada di `backend/contacts/contacts.go`; helper cek dua user bisa dipakai ulang/di-ekstrak dari sana.

## 3. Frontend — tipe & data
`frontend/src/types.ts`:

```ts
export type ProfileNote = { emoji: string; body: string; expires_at: string }
export type FriendProfile = { user: User; note: ProfileNote | null }
```

Pemakaian `api()` yang sudah ada; tidak perlu state global.

## 4. Frontend — halaman detail profil
Routing manual di `Home.tsx` (sekarang hanya `CHAT_PREFIX = '/chat/'`):
- Tambah `PROFILE_PREFIX = '/u/'` + parser id (pola UUID sama).
- State `profilePeerId`; render `FriendProfile` di pane kanan (desktop) / full-screen (mobile) seperti `Chat`.
- Tombol back: `history.back()` / kembali ke chat asal.
- Buka dari chat: avatar + nama di header `Chat.tsx` dijadikan tombol → `history.pushState('/u/{peer.id}')`.
- `popstate` sudah ada; tambahkan penanganan prefix profil.

Komponen baru `src/components/FriendProfile.tsx`:
- Header: tombol back + judul.
- Blok profil: avatar besar, nama, username.
- **Card 1 — Notes**: card `rounded-xl border bg-card p-5 text-center`; emoji besar di tengah, teks pesan di bawah; empty state "Belum ada notes".
- **Card 2 — Username & nama**: dua baris label/nilai.
- Note kedaluwarsa (dari server) otomatis `null`; tidak perlu timer di halaman pengunjung.

## 5. Frontend — editor Notes (pemilik)
Di tab Profile milik sendiri (`Home.renderProfile`):
- Card "Notes" menampilkan note aktif + tombol **Edit** (atau "Tambah notes").
- Dialog/sheet kecil `NoteEditor`:
  - Baris emoji preset (mis. 🙂 😄 😎 ❤️ 🔥 🎵 ☕ 🌙 dll), satu terpilih.
  - Textarea/Input maks 80 karakter.
  - Tombol **Simpan** (PUT) dan **Hapus** (DELETE, hanya jika ada note).
  - Info "Berlaku 24 jam".
- Setelah simpan/hapus, perbarui state lokal (note + sisa waktu).

## 6. Urutan pengerjaan
1. Migrasi tabel `profile_notes`.
2. Handler backend + validasi + cek kontak; update `backend/README.md`.
3. Tipe frontend + halaman `FriendProfile` + routing.
4. Card notes + card username/nama.
5. Editor notes di tab Profile.
6. Klik header chat → halaman profil.
7. Test & verifikasi.

## 7. Test
Backend (`go test ./contacts ./ws` dsb., butuh `DATABASE_URL`):
- PUT note → GET profil oleh kontak mengembalikan note.
- Note dengan `expires_at` lampau → GET mengembalikan `null`.
- Non-kontak → 404.
- Body kosong / >80 karakter → 400.
- DELETE → note hilang.

Frontend:
- `npx tsc -b`.
- Playwright 390px: buka profil dari header chat, cek 2 card; tab Profile: buka editor, simpan note, lihat hasil.

## 8. Di luar scope v1 (bisa menyusul)
- Realtime update note ke kontak via WS.
- Notifikasi/indikator note di daftar chat.
- Riwayat notes / multiple notes.
- Emoji picker lengkap.

## File yang akan tersentuh
- `backend/db/migrations.sql`
- `backend/contacts/contacts.go` (atau paket `profiles` baru)
- `backend/main.go` bila paket baru didaftarkan
- `backend/README.md`
- `frontend/src/types.ts`
- `frontend/src/components/Home.tsx`
- `frontend/src/components/Chat.tsx`
- `frontend/src/components/FriendProfile.tsx` (baru)
- `frontend/src/components/NoteEditor.tsx` (baru, jika dipisah)

# backend

Server Go untuk wilwoop. Sudah ada: `/health`, PostgreSQL + migrasi otomatis, login Google + sesi JWT + username, kontak (undang/terima/tolak), dan chat real-time (WebSocket) dengan riwayat, read receipt, presence, dan unread.

## Menjalankan

Butuh `DATABASE_URL` di `.env` (lihat `.env.example` di root proyek). Server membaca `.env` di folder ini atau root, lalu menjalankan migrasi sebelum listen. Gagal konek atau gagal migrasi = proses berhenti dengan exit code 1.

```bat
cd backend
go run .
```

Server listen di `http://localhost:8080` (ubah lewat env `PORT`).

```bat
set PORT=9090 && go run .
```

## Health check

```bat
curl http://localhost:8080/health
```

Respons: `{"status":"ok"}` dengan status 200 dan `Content-Type: application/json`.

Matikan server dengan Ctrl+C (SIGINT) atau SIGTERM; server menutup koneksi aktif maksimal 10 detik sebelum keluar.

## Endpoint

| Method | Path | Keterangan |
|---|---|---|
| GET | `/health` | `{"status":"ok"}` |
| GET | `/auth/google` | redirect ke Google, set cookie `oauth_state` 10 menit |
| GET | `/auth/google/callback` | validasi state, tukar code, upsert user, set cookie `session` (JWT 30 hari), redirect ke `FRONTEND_URL` |
| POST | `/auth/dev` | body `{"username":"..."}`; hanya ada kalau `DEV_LOGIN=true`. Login tanpa Google sebagai user yang sudah punya username (testing dari LAN) |
| POST | `/auth/logout` | hapus cookie session, balas 204 |
| GET | `/me` | user sendiri + `has_username` |
| POST | `/me/username` | body `{"username": "..."}`; 400 format salah, 409 sudah dipakai |
| POST | `/me/name` | body `{"display_name": "..."}`; 400 kalau kosong atau lebih dari 60 karakter |
| POST | `/me/avatar` | multipart field `avatar` (JPG/PNG/WebP, maks 5 MB); simpan ke disk |
| DELETE | `/me/avatar` | hapus foto kustom; tampil inisial, foto Google tidak dipakai lagi |
| GET | `/avatars/{file}` | menyajikan foto profil (cache immutable) |
| POST | `/contacts/request` | body `{"username": "..."}`; 404 tidak ada, 400 diri sendiri, 409 sudah kontak, 429 kena rate limit; otomatis diterima kalau lawan sudah mengundang |
| GET | `/contacts/requests` | undangan masuk berstatus pending |
| POST | `/contacts/requests/{id}/accept` | jadi kontak dua arah |
| POST | `/contacts/requests/{id}/reject` | tandai ditolak |
| GET | `/contacts` | daftar kontak + `online` |
| GET | `/profiles/{id}` | profil kontak (atau diri sendiri) + note aktif (`emoji`, `body`, `expires_at`) |
| PUT | `/me/note` | body `{"emoji":"...","body":"..."}`; simpan/ganti note profil sendiri, berlaku 24 jam |
| DELETE | `/me/note` | hapus note profil sendiri |
| GET | `/messages?with=&before_id=&limit=` | riwayat dengan satu kontak, urut `id desc`, maks 50 |
| GET | `/conversations` | daftar kontak + pesan terakhir + `unread` + `note` aktif |
| GET | `/calls` | 50 panggilan terakhir dengan kontak, `status` `incoming`/`outgoing`/`missed`, plus `started_at` |
| GET | `/ws` | WebSocket, autentikasi dari cookie `session` |

## WebSocket

Frame maksimal 4 KB, ping tiap 30 detik, batas 30 frame/menit per koneksi. User tanpa username ditolak (403).

Kirim (klien → server):

```json
{"type":"chat","to":"<user id>","payload":{"client_msg_id":"tmp-1","body":"hai"}}
{"type":"read","to":"<user id>","payload":{"up_to_id":12}}
```

Terima (server → klien): `chat` (dari lawan, atau echo ke pengirim dengan `client_msg_id`), `read`, `presence` (`{"user_id","online"}`), `note` (`{"note": {...}|null}` saat note kontak berubah), `contact-request` (ada undangan kontak baru), `error` (`{"code","message"}` dengan kode `not_contact`, `invalid`, `rate_limited`, `unknown_type`, `no_call`, `db`).

Pesan disimpan ke database sebelum di-broadcast. Penerima offline tidak menerima frame; klien menarik yang tertinggal lewat `GET /messages` saat reconnect.

## Panggilan (signaling)

Klien mengirim `offer`, `answer`, `ice-candidate`, `call-camera`, dan `call-end` dengan `payload` apa adanya; server meneruskan ke kontak tujuan dengan `from` diisi. `call-camera` (`{"on":bool}`) dipakai untuk memberi tahu lawan bahwa kamera dimatikan/nyala.

- `offer` ke lawan yang offline → pengirim dapat `{"type":"call-unavailable","to":<id>,"payload":{"reason":"offline"}}`; kalau salah satu pihak sedang dalam panggilan → `reason:"busy"`.
- Server mencatat panggilan aktif. Tanpa `answer` dalam 30 detik, kedua pihak menerima `call-end` dengan `reason:"timeout"`.
- Koneksi putus saat menelepon → lawan menerima `call-end` `reason:"disconnected"`.
- `call-end` dari klien: `reason` `"hangup"` atau `"reject"`.
- Hanya antar kontak; selain itu `error` `not_contact`.

Riwayat panggilan disimpan di tabel `calls`: baris dibuat saat `offer` diterima server, `answered_at` diisi saat `answer`, `ended_at` + `end_reason` diisi saat panggilan selesai (`hangup`, `reject`, `timeout`, `disconnected`, `timer`). Panggilan yang tidak pernah dijawab tampil sebagai `missed` bagi penerima, `outgoing` bagi pemanggil.

Env yang dipakai: `PORT`, `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL`, `GOOGLE_REDIRECT_URLS`, `JWT_SECRET`, `COOKIE_SECURE` (`true` hanya di HTTPS), `FRONTEND_URL`, `AVATAR_DIR` (default `data/avatars`), `DEV_LOGIN` (`true` membuka `POST /auth/dev`; jangan di produksi).

Username: 3-20 karakter, huruf kecil/angka/garis bawah, disimpan lowercase, unik, ada daftar reserved (`admin`, `me`, `ws`, dst). Username kosong sampai user memilihnya (onboarding).

## Cek kode

```bat
gofmt -l .
go vet ./...
go test ./...
```

`go test` butuh database; test membaca `DATABASE_URL` dari environment atau `../.env`, dan otomatis skip kalau tidak ada. Test yang ada: migrasi idempoten, constraint username, unique request pending, kontak diri sendiri, alur undang/terima/tolak, auto-accept undangan balik, penolakan orang lain, dan rate limit.

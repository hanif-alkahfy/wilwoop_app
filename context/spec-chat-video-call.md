# Spec Final: Chat + Video Call (wilwoop)

Dokumen ini menggantikan bagian yang ambigu di `implementation-plan-chat-video-call.md`.
Jika keduanya berbeda, **spec ini yang dipakai**.

Status: desain selesai, belum ada kode.

## 1. Keputusan yang sudah dikunci

| Topik | Keputusan |
|---|---|
| Login | Google OAuth saja, JWT 30 hari di cookie HttpOnly `session`, ada logout |
| Identitas untuk dibagikan | `username` pilihan user, 3-20 char `[a-z0-9_]`, unik case-insensitive |
| Tambah kontak | By username, butuh accept. Chat/call hanya antar kontak |
| Chat v1 | Teks saja + riwayat + read receipt. Tanpa file, tanpa typing indicator |
| Pesan saat lawan offline | Insert DB dulu, lalu broadcast. Frontend tarik yang tertinggal saat reconnect |
| Penanda unread | Badge angka di daftar percakapan + total di `document.title` |
| Panggilan | Video, audio-only lewat tombol matikan kamera. Ringing 30s, busy, auto-end |
| Dev DB | PostgreSQL native di Windows |
| Test | `go test` untuk authz kontak + hub. Sisanya manual |
| Urutan rilis | Chat jalan dulu, video call menyusul |
| Deploy | VPS + domain sudah ada, dikerjakan paling akhir |

## 2. Perubahan dari rencana awal

1. `public_id` 8 char diganti **username pilihan user**. Butuh layar onboarding: setelah login pertama, user wajib memilih username sebelum masuk app.
2. `messages.id` diganti dari UUID ke **bigserial**. Alasannya cursor pagination dan urutan pesan. UUID tidak memberi keuntungan di sini.
3. Read receipt masuk scope, jadi protokol WS bertambah frame `read`.
4. Panggilan butuh state di server, jadi bertambah frame server-ke-client `call-unavailable` (offline/busy) dan `presence`.
5. Frame `chat` membawa `client_msg_id` supaya pesan optimistis di UI bisa diganti tanpa duplikat.

## 3. Skema Database

```sql
create extension if not exists pgcrypto;

create table users (
  id           uuid primary key default gen_random_uuid(),
  username     text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  google_id    text not null unique,
  email        text not null,
  display_name text not null,
  avatar_url   text,
  created_at   timestamptz not null default now()
);

create table contact_requests (
  id           bigserial primary key,
  from_user_id uuid not null references users(id) on delete cascade,
  to_user_id   uuid not null references users(id) on delete cascade,
  status       text not null default 'pending'
               check (status in ('pending','accepted','rejected')),
  created_at   timestamptz not null default now(),
  check (from_user_id <> to_user_id)
);
create unique index contact_requests_one_pending
  on contact_requests (from_user_id, to_user_id) where status = 'pending';
create index contact_requests_inbox
  on contact_requests (to_user_id) where status = 'pending';

create table contacts (
  user_id    uuid not null references users(id) on delete cascade,
  contact_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, contact_id),
  check (user_id <> contact_id)
);

create table messages (
  id          bigserial primary key,
  sender_id   uuid not null references users(id) on delete cascade,
  receiver_id uuid not null references users(id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 4000),
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index messages_pair_a on messages (sender_id, receiver_id, id desc);
create index messages_pair_b on messages (receiver_id, sender_id, id desc);
create index messages_unread on messages (receiver_id, sender_id) where read_at is null;
```

Username disimpan lowercase; validasi format di server sebelum insert. Tidak ada `lower()` index karena nilai sudah dinormalisasi.

## 4. HTTP API

| Method | Path | Isi |
|---|---|---|
| GET | `/health` | `{"status":"ok"}` |
| GET | `/auth/google` | Set cookie `oauth_state` (TTL 10 menit), redirect ke Google |
| GET | `/auth/google/callback` | Cek state, tukar code, upsert user by `google_id`, set cookie `session`, redirect ke `/` |
| POST | `/auth/logout` | Hapus cookie `session` |
| GET | `/me` | User sendiri + `has_username` |
| POST | `/me/username` | Set/ganti username. 409 jika dipakai, 400 jika format salah |
| POST | `/contacts/request` | Body `{username}`. 404 tidak ada, 400 diri sendiri, 409 sudah kontak |
| GET | `/contacts/requests` | Undangan masuk berstatus pending |
| POST | `/contacts/requests/{id}/accept` | Buat 2 baris `contacts`, set status accepted |
| POST | `/contacts/requests/{id}/reject` | Set status rejected |
| GET | `/contacts` | Daftar kontak + presence |
| GET | `/conversations` | Per kontak: pesan terakhir dan `unread_count` |
| GET | `/messages?with=&before_id=&limit=50` | Riwayat, urut `id desc`, maks 50 |
| GET | `/ws` | Upgrade WebSocket, autentikasi dari cookie `session` |

Aturan tambahan:
- Jika A mengirim request ke B padahal ada request pending B→A, request itu otomatis **diterima** (jadi kontak), tidak membuat baris baru.
- Semua endpoint selain `/health`, `/auth/*` wajib session valid, selain itu 401.
- Semua endpoint kontak/pesan memeriksa relasi `contacts` **di server**, bukan hanya di UI.

## 5. Protokol WebSocket

Autentikasi dari cookie saat handshake; tidak ada token di query string. Ukuran frame maksimum 4 KB, `pong` keepalive 30 detik, write deadline 10 detik, satu writer goroutine per koneksi.

Frame client → server:

```json
{ "type": "chat", "to": "<user_id>", "payload": { "client_msg_id": "tmp-1", "body": "hai" } }
{ "type": "read", "to": "<user_id>", "payload": { "up_to_id": 123 } }
{ "type": "offer", "to": "<user_id>", "payload": { "sdp": "..." } }
{ "type": "answer", "to": "<user_id>", "payload": { "sdp": "..." } }
{ "type": "ice-candidate", "to": "<user_id>", "payload": { "candidate": {}, "sdpMid": "...", "sdpMLineIndex": 0 } }
{ "type": "call-end", "to": "<user_id>", "payload": { "reason": "hangup" } }
```

Frame server → client:

```json
{ "type": "chat", "from": "<user_id>", "payload": { "id": 124, "client_msg_id": "tmp-1", "body": "hai", "created_at": "..." } }
{ "type": "read", "from": "<user_id>", "payload": { "up_to_id": 123 } }
{ "type": "presence", "payload": { "user_id": "<user_id>", "online": true } }
{ "type": "call-unavailable", "to": "<user_id>", "payload": { "reason": "offline|busy" } }
{ "type": "call-end", "from": "<user_id>", "payload": { "reason": "timeout|hangup|disconnected" } }
{ "type": "error", "payload": { "code": "not_contact|rate_limited|invalid", "message": "..." } }
```

`offer`, `answer`, `ice-candidate` diteruskan apa adanya dengan `from` diisi server. Untuk panggilan, server mengisi `from` dari session, bukan dari frame.

Aturan hub:
- Setiap frame: cek session masih valid, cek `to` adalah kontak, cek rate limit.
- `chat`: insert DB → broadcast ke semua koneksi receiver → echo ke semua koneksi sender (dengan `client_msg_id`) → update unread.
- `read`: `update messages set read_at = now() where receiver_id = <pengirim frame> and sender_id = <to> and id <= up_to_id and read_at is null`, lalu kirim frame `read` ke lawan.
- Presence: user dianggap online selama punya ≥1 koneksi; broadcast hanya ke kontaknya.

## 6. Alur kunci

**Login pertama**
`/auth/google` → callback → upsert user (username null) → set session → redirect `/`.
Frontend cek `has_username`; jika false tampilkan form username (3-20 char, preview `wilwoop.app/u/<username>`). Setelah sukses baru masuk daftar chat.

**Kirim pesan**
Frontend render pesan optimistis (id `tmp-*`), kirim frame `chat`. Server insert lalu kembalikan frame `chat` berisi `id` asli dan `client_msg_id`. Frontend mengganti pesan `tmp-*`; jika tidak ada balasan (koneksi putus), pesan dihapus dari UI dan ditandai gagal.

**Reconnect**
Buka WS baru → `GET /conversations` → untuk percakapan aktif `GET /messages?with=&limit=50`. Cursor `before_id` dipakai saat scroll ke atas. Dedupe berdasarkan `id`.

**Read receipt**
Saat jendela chat aktif dan pesan terlihat: kirim `read` dengan `up_to_id` = id pesan terakhir yang terlihat. Penerima menampilkan tanda "dibaca" pada pesannya sendiri.

**Panggilan**
1. Penelepon `getUserMedia` → kirim `offer`.
2. Server cek penerima online dan tidak sedang dalam panggilan. Jika tidak, balas `call-unavailable` dan penelepon berhenti.
3. Server catat pasangan panggilan, mulai timer 30 detik.
4. Penerima menerima `offer`, menampilkan layar dering, `answer` membatalkan timer.
5. `call-end` dari salah satu pihak, timer habis, atau WS putus → state dibersihkan dan `call-end` dikirim ke pihak lain.
6. Selama panggilan, frame `chat` tetap boleh lewat (tidak diblokir), tapi panggilan kedua ditolak `busy`.

## 7. Batas dan keamanan

- Secret hanya dari environment: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL`, `JWT_SECRET`, `DATABASE_URL`, `TURN_SECRET`.
- `context/client_secret_*.json` **tidak boleh** masuk repo dan tidak boleh dibaca ke log. Tambahkan `.gitignore` sebelum `git init`.
- Cookie `session`: `HttpOnly`, `Secure` (kecuali localhost), `SameSite=Lax`, `Path=/`.
- Rate limit in-memory per user: request kontak 10/jam, frame WS 30/menit, login 20/menit per IP.
- Body pesan plain text; escape saat render. Link dijadikan anchor di sisi klien.
- TURN memakai `static-auth-secret` + kredensial ber-TTL dari endpoint `/turn-credentials`, bukan user/pass statis.

## 8. Urutan kerja

1. Setup: `/backend` Go + `/frontend` Vite + `/health`.
2. Database + migrasi + `.env.example`.
3. Auth Google + onboarding username.
4. Kontak (request/accept/reject/list).
5. Hub WS + chat + riwayat + read receipt + presence. **Rilis 1 selesai di sini.**
6. Frontend: login, onboarding, kontak, daftar percakapan, jendela chat, unread badge.
7. Signaling + UI video call (ringing, busy, mute, kamera).
8. TURN + deploy HTTPS ke VPS/domain, uji Chrome Android dan Safari iOS.
9. PWA (manifest + service worker, cache shell saja, jangan cache `/ws` dan API).

Setiap tahap selesai hanya jika bisa dijalankan dan diuji. Test wajib: otorisasi kontak di endpoint dan di hub.

## 9. Di luar scope

Group call, edit/hapus pesan, kirim file, typing indicator, web push, multi-device presence detail, Redis pub/sub, notifikasi email.

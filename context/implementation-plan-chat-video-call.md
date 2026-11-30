# Implementation Plan: Web Chat + Video Call (Mirip WhatsApp, Banyak User)

## Tujuan
Web app mirip WhatsApp untuk banyak user dengan chat real-time dan video call 1-on-1, desain mobile first. Login hanya lewat Google OAuth; kontak ditambahkan lewat user ID.

## Stack
- Backend: Go (net/http, gorilla/websocket, golang.org/x/oauth2), PostgreSQL
- Frontend: React + Vite + Tailwind CSS + shadcn/ui
- Video: WebRTC peer-to-peer (1-on-1), coturn untuk TURN
- Server: VPS dengan HTTPS (Caddy/Nginx); spek menyesuaikan jumlah user (awal: 2 vCPU, 2 GB RAM)

## Struktur Proyek
```
/backend
  main.go
  auth/      (google oauth, jwt)
  contacts/  (invite, accept, list)
  ws/        (hub: chat, presence, signaling)
  db/        (koneksi dan migrasi)
/frontend
  src/
```

## Skema Database
- users: id (UUID), public_id (unik, mudah dibagikan, mis. 8 karakter), google_id (unique), email, display_name, avatar_url, created_at
- contact_requests: id, from_user_id, to_user_id, status ("pending" / "accepted" / "rejected"), created_at
- contacts: user_id, contact_id, created_at (dibuat dua arah saat request diterima)
- messages: id, sender_id, receiver_id, body, created_at, read_at

## Autentikasi (Google OAuth saja)
- GET /auth/google: arahkan ke halaman login Google (dengan state anti-CSRF)
- GET /auth/google/callback: tukar code, ambil google_id, email, nama, avatar; buat user baru jika belum ada (generate public_id), kembalikan JWT (cookie HttpOnly)
- Tidak ada registrasi email/password dan tidak ada verifikasi email
- Konfigurasi: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URL, JWT_SECRET (environment variable)
- Buat OAuth Client ID di Google Cloud Console dan daftarkan redirect URL (HTTPS untuk produksi)

## Kontak via ID
- Setiap user punya public_id yang tampil di halaman profil dan bisa disalin/dibagikan
- POST /contacts/request {public_id}: kirim undangan (tolak jika ID tidak ada, ke diri sendiri, atau sudah jadi kontak)
- GET /contacts/requests: daftar undangan masuk
- POST /contacts/requests/{id}/accept dan /reject
- GET /contacts: daftar kontak
- Chat dan panggilan hanya diizinkan antar user yang sudah saling menjadi kontak
- Batasi laju permintaan (rate limit) agar public_id tidak bisa ditebak massal

## Tahapan Implementasi (kerjakan berurutan, uji tiap tahap)
1. **Setup**: inisialisasi proyek Go dan React (Vite + Tailwind + shadcn/ui), endpoint GET /health.
2. **Database**: buat tabel dan migrasi PostgreSQL.
3. **Auth Google**: alur OAuth, pembuatan user + public_id, JWT.
4. **Kontak**: endpoint invite, accept, reject, daftar kontak.
5. **Chat**: WebSocket /ws (validasi JWT), hub untuk banyak koneksi, kirim pesan hanya ke kontak, simpan ke DB, GET /messages untuk riwayat, status online/offline.
6. **Signaling**: relay offer, answer, ice-candidate, call-end antar 2 kontak lewat /ws.
7. **Frontend auth**: halaman login dengan tombol "Lanjutkan dengan Google".
8. **Frontend kontak**: tampilkan ID sendiri, form tambah kontak via ID, daftar undangan masuk, daftar kontak.
9. **Frontend chat**: daftar percakapan dan jendela chat real-time.
10. **Frontend video call**: RTCPeerConnection, getUserMedia, tombol panggil/terima/tolak/akhiri, mute, matikan kamera, ganti kamera.
11. **TURN**: pasang coturn dan masukkan konfigurasi iceServers ke frontend.
12. **PWA**: manifest + service worker agar bisa dipasang di layar utama.
13. **Deploy**: HTTPS di VPS dan uji di Chrome Android dan Safari iOS.

## Panduan UI (Mobile First)
- Desain mulai dari layar 360px lalu diperbesar untuk desktop.
- Komponen shadcn: Button, Input, Avatar, ScrollArea, Dialog, Sheet (navigasi mobile), Sonner (notifikasi), Badge (undangan baru).
- Daftar percakapan dan jendela chat tampil bergantian (layar penuh) di mobile.
- Halaman video call layar penuh: video lawan bicara besar, video sendiri kecil di pojok, tombol besar (mute, kamera, akhiri) di bawah.
- Ukuran tombol minimal 44px.
- Gunakan viewport meta dan unit dvh agar tidak terganggu address bar mobile.

## Format Pesan WebSocket
```json
{ "type": "chat | offer | answer | ice-candidate | call-end", "to": "user_id", "payload": {} }
```

## Skalabilitas
- Satu instance Go sanggup menangani ribuan koneksi WebSocket; jika perlu lebih, tambah instance dan gunakan Redis pub/sub untuk menyebarkan pesan antar instance.
- Bandwidth TURN adalah biaya utama saat user bertambah; pantau penggunaannya.
- Video call grup (lebih dari 2 orang) di luar cakupan; jika nanti dibutuhkan, gunakan SFU seperti LiveKit.

## Aturan
- Jangan hardcode secret; gunakan environment variable.
- WebRTC dan kamera/mikrofon wajib HTTPS.
- Validasi JWT dan status kontak di setiap pesan WebSocket.
- Setiap tahap dianggap selesai hanya jika bisa diuji dan berjalan.

# wilwoop

Web chat real-time + video call 1-on-1, mirip WhatsApp, mobile first. Login lewat Google OAuth, kontak ditambahkan lewat username.

- `context/spec-chat-video-call.md` — spec final (mengalahkan dokumen rencana lama)
- `context/implementation-plan-chat-video-call.md` — rencana awal, sebagian sudah diganti spec

## Struktur

```
/backend    Go (net/http, gorilla/websocket, oauth2) + PostgreSQL
/frontend   React + Vite + Tailwind + shadcn/ui
```

## Menjalankan (dev)

```bat
:: terminal 1
cd backend
go run .

:: terminal 2
cd frontend
npm install
npm run dev
```

Backend di `http://localhost:8080`, frontend di `http://localhost:5173` dengan proxy ke backend.

Vite juga mendengarkan di semua interface (`host: true`), jadi HP di Wi-Fi yang sama bisa membuka `http://<IP-komputer>:5173`. Alamatnya dicetak saat `npm run dev` (baris `Network`). Kalau tidak bisa dibuka, izinkan Node di Windows Firewall untuk port 5173.

Login Google dari perangkat itu belum bisa karena redirect URI OAuth terdaftar untuk `localhost:8080` saja. Untuk testing di LAN, set `DEV_LOGIN=true` di `.env`, restart backend, lalu di halaman login isi username yang sudah ada pada form "Login lokal". Login ini hanya tampil di build dev dan hanya aktif kalau `DEV_LOGIN=true`.

## Konfigurasi

Salin `.env.example` menjadi `.env` lalu isi. Secret tidak boleh di-commit.

- Google OAuth client: buat di Google Cloud Console, daftarkan redirect `http://localhost:8080/auth/google/callback` untuk dev.
- `context/client_secret_*.json` adalah kredensial asli Google dan sudah masuk `.gitignore`. Jangan commit, jangan tempel isinya ke chat.

## Status

Tahap 1 (setup) dan tahap 2 (database) selesai. Backend sekarang punya login Google, sesi JWT, dan username. Login lewat browser belum diuji karena butuh akun Google; endpoint yang bisa diuji tanpa Google sudah lulus. Berikutnya tahap kontak.

## Deploy

Lihat `deploy/README.md` (Vercel + VPS + GitHub Actions).

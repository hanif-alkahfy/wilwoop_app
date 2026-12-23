# Deploy wilwoop (Vercel + VPS + GitHub Actions)

Arsitektur:

- Frontend React/Vite di **Vercel** (domain mis. `https://wilwoop.vercel.app`), build dengan `VITE_API_BASE=https://api.<domain>`.
- Backend Go di **VPS** (`/home/ubuntu/wilwoop/backend`), listen di `127.0.0.1:8081`, diekspos lewat **Cloudflare Tunnel** yang sudah terpasang di VPS (`cloudflared.service`) ke `https://api.<domain>`.
- Database **PostgreSQL** lokal di VPS (database + role `wilwoop`).
- Push ke `main` yang menyentuh `backend/**` otomatis build + deploy binary lewat `.github/workflows/deploy-backend.yml`.

Karena frontend dan backend beda origin, backend mengizinkan CORS + WebSocket dari origin `FRONTEND_URL`, dan cookie sesi memakai `SameSite=None; Secure` saat `COOKIE_SECURE=true`.

## 1. Persiapan sekali di VPS

Butuh password sudo sekali (untuk install PostgreSQL, systemd unit, dan sudoers restart).

```bash
scp -P 23020 -r deploy ubuntu@202.155.143.185:deploy
ssh -p 23020 ubuntu@202.155.143.185
bash deploy/setup-vps.sh
```

Script akan:
- install PostgreSQL dan menjalankan service-nya,
- membuat role + database `wilwoop`,
- membuat `/home/ubuntu/wilwoop/backend/.env` (password DB + `JWT_SECRET` acak, mode 600),
- memasang `/etc/systemd/system/wilwoop-api.service`,
- mengizinkan `ubuntu` menjalankan `sudo -n systemctl restart wilwoop-api` (dipakai GitHub Actions).

Lalu edit `/home/ubuntu/wilwoop/backend/.env`:

```dotenv
PORT=8081
DATABASE_URL=postgres://wilwoop:<password-dari-script>@localhost:5432/wilwoop?sslmode=disable
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URL=https://api.<domain>/auth/google/callback
FRONTEND_URL=https://<domain-vercel>/
COOKIE_SECURE=true
JWT_SECRET=<sudah diisi script>
AVATAR_DIR=data/avatars
```

Nyalakan service:

```bash
sudo systemctl enable --now wilwoop-api
curl http://127.0.0.1:8081/health
```

## 2. Domain backend + Cloudflare Tunnel

Tambahkan hostname backend di `/etc/cloudflared/config.yml` (sebelum baris fallback `http_status:404`):

```yaml
  - hostname: api.<domain>
    service: http://localhost:8081
```

Arahkan DNS-nya ke tunnel yang sama (domain harus di akun Cloudflare yang sama dengan tunnel `9fabe0e7-45c1-42f6-b71e-69f34e54bd59`):

```bash
cloudflared tunnel route dns 9fabe0e7-45c1-42f6-b71e-69f34e54bd59 api.<domain>
sudo systemctl restart cloudflared
```

Alternatif: buat CNAME `api.<domain>` ke `9fabe0e7-45c1-42f6-b71e-69f34e54bd59.cfargotunnel.com` lewat dashboard Cloudflare. Jangan lupa `sudo systemctl restart cloudflared` setelah edit config.

## 3. Google OAuth

Di Google Cloud Console, tambahkan Authorized redirect URI:

```
https://api.<domain>/auth/google/callback
```

Pastikan `GOOGLE_REDIRECT_URL` di `.env` sama persis dan `FRONTEND_URL` berisi origin Vercel (dengan trailing slash).

## 4. Frontend di Vercel

Import repo GitHub di Vercel:

- Root Directory: `frontend`
- Framework: Vite
- Build Command: `npm run build`
- Output Directory: `dist`
- Environment Variable: `VITE_API_BASE=https://api.<domain>`

`frontend/vercel.json` sudah menangani SPA fallback. Setelah domain backend aktif atau env berubah, redeploy frontend (nilai `VITE_*` dibaca saat build).

## 5. GitHub Actions (deploy backend)

Buat SSH key khusus deploy:

```bash
ssh-keygen -t ed25519 -f wilwoop_deploy -N ""
```

Tambahkan isi `wilwoop_deploy.pub` ke `/home/ubuntu/.ssh/authorized_keys` di VPS.

Di repo GitHub → Settings → Secrets and variables → Actions, tambahkan:

| Secret | Nilai |
|---|---|
| `VPS_HOST` | `202.155.143.185` |
| `VPS_PORT` | `23020` |
| `VPS_USER` | `ubuntu` |
| `VPS_SSH_KEY` | isi file private key `wilwoop_deploy` |

Push ke `main` (atau jalankan workflow **Deploy backend** manual dari tab Actions). Workflow build `GOOS=linux GOARCH=amd64`, upload binary ke `/home/ubuntu/wilwoop/backend/wilwoop-api`, restart service, lalu cek `http://127.0.0.1:8081/health`.

## Catatan

- Frontend dan backend beda situs: sesi dikirim sebagai Bearer token (`Authorization: Bearer ...`, disimpan di localStorage; WebSocket lewat subprotocol `Sec-WebSocket-Protocol: wilwoop, <jwt>`), jadi tidak bergantung pada cookie lintas-situs Safari. Callback Google mengirim token lewat fragment `#token=...` (tidak terkirim ke server/log). Cookie sesi tetap dipasang untuk fallback dev/klien same-origin.
- Logout menghapus token di browser; JWT tetap stateless berlaku sampai 30 hari (tidak ada revoke server-side).
- `TURN_SECRET` belum dipakai kode (TURN/coturn belum diimplementasikan).
- Log backend: `journalctl -u wilwoop-api -f`. Avatar tersimpan di `/home/ubuntu/wilwoop/backend/data/avatars`, backup folder itu dan database (`pg_dump wilwoop`).

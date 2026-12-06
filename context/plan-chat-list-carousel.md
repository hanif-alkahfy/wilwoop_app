# Plan: Rombak halaman daftar chat — List & Carousel

Status: **rencana saja** (belum ada kode yang diubah).
Keputusan user:
- Carousel berisi daftar **percakapan** (sama seperti daftar chat sekarang).
- Isi card: **foto profil, nama, notes** (tanpa pesan terakhir/unread).
- Carousel **hanya di mobile**; desktop tetap list.
- **Carousel jadi tampilan default.**

## 1. Data — notes di daftar percakapan
Saat ini `GET /conversations` mengembalikan kontak + pesan terakhir + unread, tanpa notes. Carousel butuh note aktif tiap kontak.

- Extend query di `backend/ws/store.go` (`listConversations`):
  ```sql
  left join profile_notes n
    on n.user_id = u.id and n.expires_at > now()
  ```
  tambahkan `n.emoji, n.body, n.expires_at` ke SELECT/scan (nullable).
- Struct `Conversation` di backend tambah `Note *ProfileNote` (emoji, body, expires_at).
- Frontend `types.ts`: `Conversation` tambah `note: ProfileNote | null`.
- Tidak ada endpoint baru, tidak ada N+1 request.
- Catatan: note tidak update realtime; data ikut ter-refresh saat `/conversations` dimuat ulang (buka app/reconnect).

## 2. State tampilan
- Di `Home.tsx`: `chatView: 'carousel' | 'list'`, default `'carousel'`.
- Disimpan di `localStorage` (`wilwoop:chat-view`) supaya pilihan user bertahan; kunjungan pertama tetap carousel.
- Nilai hanya dipakai di mobile; untuk `md` ke atas selalu render list.

## 3. Header Chats
- Saat ini tombol tambah kontak absolute di kanan atas.
- Ubah jadi grup kanan: `[toggle view] [tambah kontak]`.
- Tombol toggle (hanya tampil `< md`):
  - Mode carousel → ikon list (`LayoutList`), aria-label "Tampilkan daftar".
  - Mode list → ikon carousel (`GalleryHorizontal`), aria-label "Tampilkan carousel".
- Header tetap: judul "Chats" + grup tombol.

## 4. Komponen carousel
Komponen baru `frontend/src/components/ChatCarousel.tsx`:

- Container: `flex overflow-x-auto snap-x snap-mandatory` + scrollbar disembunyikan; padding kiri/kanan (`px-[11vw]`) agar card pertama/terakhir bisa center.
- Card: `snap-center shrink-0 w-[78vw] max-w-xs rounded-2xl border bg-card p-5 text-center shadow-sm`.
  - Avatar `size-20` (foto/fallback inisial).
  - Nama (truncate).
  - Notes: `emoji + body` (line-clamp-2); jika tidak ada note → teks muted "Belum ada notes".
- Seluruh card = `<button>` → `openConversation(conversation.user)` (masuk chat + URL).
- Swipe kiri/kanan native (`scroll-snap`), tanpa library.
- Aksesibilitas: `aria-label="Buka chat {nama}"` per card; container `aria-label="Daftar percakapan (carousel)"`; kartu bisa difokus keyboard dan otomatis ter-snap saat fokus.
- State kosong/loading/error mengikuti list yang ada.

## 5. Render
- `renderChats()` sekarang:
  - `tab === 'chats' && chatView === 'carousel' && layar < md` → `<ChatCarousel ... />`
  - selain itu → list lama.
- Deteksi mobile untuk render: karena CSS `md:` tidak bisa mengganti komponen React, gunakan `matchMedia('(min-width: 768px)')` hook kecil (atau render carousel dengan class `md:hidden` + list `hidden md:block`, menjaga state). Rekomendasi: **CSS visibility** (dua-duanya dirender, carousel `md:hidden`, list `hidden md:block`) agar tidak perlu JS media query dan tidak flicker.
- Tombol toggle disembunyikan `md:hidden`.
- `openConversation` yang sudah ada dipakai ulang (set state + history).

## 6. File yang tersentuh
- `backend/ws/store.go` — query + struct conversations.
- `backend/ws/ws_test.go` (atau test terkait) — cek note muncul/kedaluwarsa.
- `backend/README.md` — dokumentasi response `/conversations`.
- `frontend/src/types.ts` — `Conversation.note`.
- `frontend/src/components/Home.tsx` — state, header toggle, render switch.
- `frontend/src/components/ChatCarousel.tsx` — baru.

## 7. Test
- Backend: insert `profile_notes` → `GET /conversations` memuat note; set `expires_at` lampau → note `null`.
- `npx tsc -b`.
- Playwright 390px:
  1. Buka Chats → default carousel, card di tengah.
  2. Isi note kontak via API → card menampilkan emoji + teks.
  3. Scroll horizontal (swipe) → card berikutnya center.
  4. Klik card → masuk halaman chat kontak.
  5. Toggle ke list → list lama; reload → pilihan bertahan.
  6. Desktop 1280px → list, tombol toggle tidak muncul.
- Uji iPhone asli untuk momentum scroll-snap (belum bisa diotomasi).

## 8. Edge case
- Note kosong/kedaluwarsa → placeholder di card.
- Note panjang → `line-clamp-2`.
- Kontak tanpa pesan tetap tampil (mengikuti query `/conversations` sekarang).
- Unread/last message tidak ditampilkan di carousel (sesuai keputusan).

## 9. Di luar scope
- Carousel di desktop.
- Realtime update note di card.
- Panah navigasi/dot indicator/autoplay.

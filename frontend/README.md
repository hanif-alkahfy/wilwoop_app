# wilwoop frontend

React + Vite + TypeScript, Tailwind CSS v4, shadcn/ui.

## Dev

```bash
npm install
npm run dev
```

Buka `http://localhost:5173`. Vite mem-proxy `/health`, `/auth`, `/me`, `/contacts`, `/conversations`, `/messages`, dan `/ws` ke backend Go di `http://localhost:8080`, jadi jalankan backend lebih dulu.

## Script

```bash
npm run dev      # dev server
npm run build    # typecheck + build produksi
npm run lint     # oxlint
npm run preview  # preview hasil build
```

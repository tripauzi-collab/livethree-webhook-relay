# LiveThree Studio — Personal Cloudflare Webhook Relay (Gratis & Permanen)

Server pribadi super ringan berbasis **Cloudflare Workers + Durable Objects (WebSocket Hibernation)** untuk menerima Webhook **SociaBuzz TRIBE** & **Saweria** (termasuk **Media Share**) langsung ke aplikasi **LiveThree Studio / Broadcast** di PC atau Mac Anda.

- **100% Gratis** di akun Cloudflare pribadi Anda (kuota gratis 100.000 request/hari, tanpa kartu kredit, tanpa beli domain).
- **URL Permanen seumur hidup** — pasang 1x saja di SociaBuzz/Saweria, tidak perlu ganti link setiap buka aplikasi.
- **0% Beban saat standby** — memakai Cloudflare WebSocket Hibernation.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tripauzi-collab/livethree-webhook-relay)

## Cara Pasang (30 Detik)
1. Klik tombol **Deploy to Cloudflare** di atas, lalu login/daftar akun Cloudflare gratis Anda.
2. Klik **Deploy** dan tunggu ~20 detik sampai muncul URL seperti `https://livethree-webhook-relay.<nama-anda>.workers.dev`.
3. Salin URL tersebut, tempel ke aplikasi **LiveThree → Notifikasi → Donasi → Mode A (Cloudflare Pribadi)** → klik **Hubungkan**.
4. Salin **URL Webhook SociaBuzz TRIBE** yang muncul di LiveThree lalu tempel ke **Dashboard SociaBuzz → TRIBE → Integrasi → Webhook → Simpan**. Selesai!

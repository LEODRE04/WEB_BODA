# Retos de la fiesta — backend (Cloudflare Worker + R2 + D1)

Los invitados escanean el QR de las mesas (`docs/qr/qr-retos.png` →
`https://boda-andre-krisli.vercel.app/retos.html`), escriben su nombre, giran
la ruleta (2 retos) y suben fotos o videos. Este Worker:

- guarda los archivos en **R2** (balde `boda-fiesta`, privado) con nombres
  legibles: `fiesta/20270109-213501_tia-rosa_selfie-novios_ab12cd.jpg`;
- guarda en **D1** quién es quién, sus retos y lo que subió;
- aplica los límites (en `wrangler.toml`): por celular 5 videos y 20 fotos (el tope de fotos no se muestra hasta llegar; ahí sale el link al Drive), fotos ≤ 20 MB,
  videos ≤ 60 MB (y ≤ 15 s, revisado en la página), y un tope total de 9,5 GB para
  no salir nunca de los 10 GB gratis de R2.

Los retos se editan en `src/retos.js` (luego `npm run deploy`). No cambies el
`id` de un reto una vez empezada la fiesta.

## Puesta en marcha (una sola vez)

1. En el panel de Cloudflare: **R2 → activar** (pide registrar una tarjeta; el uso
   de la boda entra en lo gratis).
2. Desde esta carpeta (`worker/`):
   ```sh
   npm install
   npx wrangler login                          # abre el navegador
   npx wrangler r2 bucket create boda-fiesta
   npx wrangler d1 create boda-fiesta          # copia el database_id a wrangler.toml
   npm run db:remote                           # crea las tablas
   npx wrangler secret put ADMIN_KEY           # la clave de la galería
   npm run deploy                              # da la URL https://boda-fiesta.<cuenta>.workers.dev
   ```
3. Pon esa URL en `js/config.js` → `fiesta.apiUrl` y sube la web.

Mientras `fiesta.apiUrl` esté vacío, `retos.html` solo dice que los retos se activan
el día de la boda.

## Galería y descarga

- `fotos.html` (pública, link desde retos.html): las fotos de todos con "Subida por Juan"; solo fotos, miniaturas de ~40 KB, se actualiza cada 30 s. Los videos solo los ven los novios.

- `galeria.html` (pide la clave `ADMIN_KEY`): todo lo subido (también videos), se actualiza cada 15 s; botón "Ocultar de la galería" para sacar una foto de fotos.html y del proyector;
  **Modo proyector** lo pasa a pantalla completa para la pantalla del local.
- Bajar todo a la Mac (se puede repetir; solo baja lo nuevo):
  ```sh
  FIESTA_API=https://boda-fiesta.<cuenta>.workers.dev node scripts/bajar-fiesta.mjs <ADMIN_KEY>
  ```
  Queda en `~/Downloads/fiesta-boda/`.

## Probar en local

```sh
cd worker && npm install && npm run db:local
echo 'ADMIN_KEY=prueba-andre' > .dev.vars
npm run dev                                   # http://localhost:8787 (R2 y D1 simulados)
# en otra terminal, desde la raíz:
python3 server/dev_api.py                     # http://localhost:5177/retos.html
```
En `localhost` la página usa sola `http://localhost:8787`. Galería local:
`http://localhost:5177/galeria.html?k=prueba-andre`.

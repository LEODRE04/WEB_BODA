#!/usr/bin/env node
// Baja todas las fotos y videos de la fiesta (retos.html) a tu Mac.
//   node scripts/bajar-fiesta.mjs <ADMIN_KEY> [carpeta] [apiUrl]
// carpeta: por defecto ~/Downloads/fiesta-boda. Los que ya están no se
// vuelven a bajar, así que se puede correr varias veces.
import { mkdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const [clave, carpeta = join(homedir(), "Downloads", "fiesta-boda"), api = process.env.FIESTA_API] = process.argv.slice(2);
if (!clave || !api) {
  console.error("Uso: FIESTA_API=https://boda-fiesta.<tu-cuenta>.workers.dev node scripts/bajar-fiesta.mjs <ADMIN_KEY> [carpeta]");
  process.exit(1);
}
const base = api.replace(/\/+$/, "");
const lista = await (await fetch(`${base}/api/admin/lista?k=${encodeURIComponent(clave)}`)).json();
if (!lista.ok) { console.error(lista.error); process.exit(1); }
await mkdir(carpeta, { recursive: true });
let bajados = 0;
for (const a of lista.archivos) {
  const nombre = a.clave.split("/").pop();
  const destino = join(carpeta, nombre);
  try { await stat(destino); continue; } catch {}
  const r = await fetch(`${base}/api/admin/archivo/${a.id}?k=${encodeURIComponent(clave)}`);
  if (!r.ok) { console.error("✗", nombre, r.status); continue; }
  await writeFile(destino, Buffer.from(await r.arrayBuffer()));
  bajados++;
  console.log("✓", nombre);
}
console.log(`\n${bajados} nuevos · ${lista.archivos.length} en total → ${carpeta}`);

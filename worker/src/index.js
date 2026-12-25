// API de los retos de la fiesta (retos.html). Los archivos van a R2 y el
// registro (quién, qué reto, cuándo) a D1. Ver worker/README.md.
//
// Invitado (sin clave; se identifica con el uuid de su celular):
//   GET    /api/config                 categorías de la ruleta y límites
//   POST   /api/inicio   {id, nombre}  registra o renombra
//   GET    /api/estado?id=             sus retos y lo que ya subió
//   POST   /api/girar    {id}          le reparte sus 2 retos de una vez (no pide nombre:
//                                       el nombre se pide al subir la primera foto)
//   PUT    /api/subir?id=&reto=&tipo=  cuerpo = el archivo
//   PUT    /api/mini/:archivo?id=      miniatura de una foto suya (JPEG chico)
//   GET    /api/mio/:archivo?id=[&mini=1]  ver un archivo suyo
//   DELETE /api/mio/:archivo?id=       borrar uno suyo (libera el cupo)
// Galería pública (todos los invitados; solo fotos, no ocultas):
//   GET    /api/galeria?antes=&desde=  fotos, lo más nuevo primero (60 por página)
//   GET    /api/ver/:archivo[?full=1]  la miniatura (o la foto completa)
// Novios (con ?k=ADMIN_KEY):
//   GET    /api/admin/lista?k=&desde=  todo lo subido, lo más nuevo primero
//   GET    /api/admin/archivo/:id?k=   el archivo
//   POST   /api/admin/ocultar/:id?k=&oculto=1|0  sacar/volver a la galería pública

import { CATEGORIAS, RETOS, LIBRE } from "./retos.js";

const RETOS_POR_PERSONA = 2;
// Una subida que quedó a medias (se cortó la señal) deja de ocupar cupo
// después de esto.
const SUBIDA_VENCE_MIN = 15;

export default {
  async fetch(req, env) {
    const cors = corsDe(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const res = await rutear(req, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      const status = e instanceof ErrorApi ? e.status : 500;
      if (status === 500) console.error(e && e.stack || e);
      return json({ ok: false, error: e instanceof ErrorApi ? e.message : "Error del servidor" }, status, cors);
    }
  },
};

class ErrorApi extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function corsDe(req, env) {
  const origen = req.headers.get("Origin") || "";
  const permitidos = String(env.ORIGENES || "").split(",").map((s) => s.trim());
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (permitidos.includes(origen)) h["Access-Control-Allow-Origin"] = origen;
  return h;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const limites = (env) => ({
  maxVideos: num(env.MAX_VIDEOS, 5),
  maxFotos: num(env.MAX_FOTOS, 20),
  maxFotoMB: num(env.MAX_FOTO_MB, 20),
  maxVideoMB: num(env.MAX_VIDEO_MB, 60),
  maxVideoSeg: num(env.MAX_VIDEO_SEG, 15),
  topeTotalGB: num(env.TOPE_TOTAL_GB, 9.5),
});

function idValido(id) {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(String(id || ""))) throw new ErrorApi(400, "Falta el identificador del celular.");
  return String(id);
}

function retoPorId(id) {
  if (id === LIBRE.id) return LIBRE;
  return RETOS.find((r) => r.id === id) || null;
}

async function cuerpo(req) {
  try { return await req.json(); } catch { throw new ErrorApi(400, "Pedido inválido."); }
}

async function rutear(req, env) {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, "");
  const m = req.method;

  if (p === "/api/config" && m === "GET") {
    return json({ ok: true, categorias: CATEGORIAS, retosPorPersona: RETOS_POR_PERSONA, ...limites(env) });
  }
  if (p === "/api/inicio" && m === "POST") {
    const b = await cuerpo(req);
    const id = idValido(b.id);
    const nombre = String(b.nombre || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (nombre.length < 2) throw new ErrorApi(400, "Escribe tu nombre.");
    await env.DB.prepare(
      "INSERT INTO invitados (id, nombre, creado) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET nombre = ?2"
    ).bind(id, nombre, new Date().toISOString()).run();
    return json(await estado(env, id));
  }
  if (p === "/api/estado" && m === "GET") {
    return json(await estado(env, idValido(url.searchParams.get("id"))));
  }
  if (p === "/api/girar" && m === "POST") {
    const b = await cuerpo(req);
    return json(await girar(env, idValido(b.id)));
  }
  if (p === "/api/subir" && m === "PUT") {
    return json(await subir(req, env, url));
  }
  let r = p.match(/^\/api\/mini\/([A-Za-z0-9-]+)$/);
  if (r && m === "PUT") return json(await subirMini(req, env, url, r[1]));
  if (p === "/api/galeria" && m === "GET") return json(await galeria(env, url));
  r = p.match(/^\/api\/ver\/([A-Za-z0-9-]+)$/);
  if (r && m === "GET") {
    const fila = await env.DB.prepare(
      "SELECT * FROM archivos WHERE id = ?1 AND tipo = 'foto' AND estado = 'listo' AND oculto = 0"
    ).bind(r[1]).first();
    if (!fila) throw new ErrorApi(404, "No encontramos esa foto.");
    const full = url.searchParams.get("full") === "1" || !fila.miniatura;
    // Nunca cambia (si la ocultan, deja de listarse): el celular la
    // guarda y no vuelve a pedirla.
    return servir(req, env, full ? fila : { ...fila, clave: fila.miniatura }, false, "public, max-age=31536000, immutable");
  }
  r = p.match(/^\/api\/mio\/([A-Za-z0-9-]+)$/);
  if (r) {
    const inv = idValido(url.searchParams.get("id"));
    const fila = await env.DB.prepare("SELECT * FROM archivos WHERE id = ?1 AND invitado = ?2").bind(r[1], inv).first();
    if (!fila) throw new ErrorApi(404, "No encontramos ese archivo.");
    if (m === "GET") return servir(req, env, url.searchParams.get("mini") === "1" && fila.miniatura ? { ...fila, clave: fila.miniatura } : fila);
    if (m === "DELETE") {
      await env.BUCKET.delete(fila.clave);
      if (fila.miniatura) await env.BUCKET.delete(fila.miniatura);
      await env.DB.prepare("DELETE FROM archivos WHERE id = ?1").bind(fila.id).run();
      return json(await estado(env, inv));
    }
  }
  if (p.startsWith("/api/admin/")) {
    if (!env.ADMIN_KEY || url.searchParams.get("k") !== env.ADMIN_KEY) throw new ErrorApi(401, "Clave incorrecta.");
    if (p === "/api/admin/lista" && m === "GET") return json(await listaAdmin(env, url));
    r = p.match(/^\/api\/admin\/ocultar\/([A-Za-z0-9-]+)$/);
    if (r && m === "POST") {
      await env.DB.prepare("UPDATE archivos SET oculto = ?1 WHERE id = ?2")
        .bind(url.searchParams.get("oculto") === "0" ? 0 : 1, r[1]).run();
      return json({ ok: true });
    }
    r = p.match(/^\/api\/admin\/archivo\/([A-Za-z0-9-]+)$/);
    if (r && m === "GET") {
      const fila = await env.DB.prepare("SELECT * FROM archivos WHERE id = ?1").bind(r[1]).first();
      if (!fila) throw new ErrorApi(404, "No encontramos ese archivo.");
      return servir(req, env, fila, url.searchParams.get("descargar") === "1");
    }
  }
  throw new ErrorApi(404, "No existe.");
}

async function invitado(env, id) {
  const fila = await env.DB.prepare("SELECT * FROM invitados WHERE id = ?1").bind(id).first();
  if (!fila) throw new ErrorApi(404, "Primero escribe tu nombre.");
  return fila;
}

async function estado(env, id) {
  const inv = await invitado(env, id);
  const { results } = await env.DB.prepare(
    "SELECT id, reto, tipo, creado, miniatura IS NOT NULL AS mini FROM archivos WHERE invitado = ?1 AND estado = 'listo' ORDER BY creado"
  ).bind(id).all();
  const lim = limites(env);
  const retos = JSON.parse(inv.retos || "[]").map(retoPorId).filter(Boolean);
  const de = (tipo) => results.filter((a) => a.tipo === tipo).length;
  return {
    ok: true,
    nombre: inv.nombre,
    retos,
    puedeGirar: retos.length < RETOS_POR_PERSONA,
    archivos: results,
    quedanFotos: Math.max(0, lim.maxFotos - de("foto")),
    quedanVideos: Math.max(0, lim.maxVideos - de("video")),
    ...lim,
  };
}

// El reto que le toca: de los que aún no tiene, el que menos veces se ha
// repartido (así se reparten todos y no salen 20 "selfie con los novios"),
// prefiriendo una categoría distinta a la que ya tiene. Entre empates, al
// azar.
async function girar(env, id) {
  // Sin nombre todavía: se registra vacío y se pide al subir.
  await env.DB.prepare("INSERT INTO invitados (id, nombre, creado) VALUES (?1, '', ?2) ON CONFLICT(id) DO NOTHING")
    .bind(id, new Date().toISOString()).run();
  const inv = await invitado(env, id);
  const tiene = JSON.parse(inv.retos || "[]");
  if (tiene.length >= RETOS_POR_PERSONA) throw new ErrorApi(409, "Ya tienes tus dos retos.");
  const { results } = await env.DB.prepare("SELECT retos FROM invitados").all();
  const veces = {};
  for (const f of results) for (const rid of JSON.parse(f.retos || "[]")) veces[rid] = (veces[rid] || 0) + 1;
  const nuevos = [];
  while (tiene.length < RETOS_POR_PERSONA) {
    const catsQueTiene = tiene.map((rid) => (retoPorId(rid) || {}).cat);
    let candidatos = RETOS.filter((r) => !tiene.includes(r.id));
    const otraCat = candidatos.filter((r) => !catsQueTiene.includes(r.cat));
    if (otraCat.length) candidatos = otraCat;
    // Entre los menos repartidos (con un margen de 2): si muchos giran en el
    // mismo segundo, no caen todos en el mismo par de retos.
    const min = Math.min(...candidatos.map((r) => veces[r.id] || 0));
    candidatos = candidatos.filter((r) => (veces[r.id] || 0) <= min + 2);
    const elegido = candidatos[Math.floor(Math.random() * candidatos.length)];
    tiene.push(elegido.id);
    veces[elegido.id] = (veces[elegido.id] || 0) + 1;
    nuevos.push(elegido);
  }
  await env.DB.prepare("UPDATE invitados SET retos = ?1 WHERE id = ?2").bind(JSON.stringify(tiene), id).run();
  return { ...(await estado(env, id)), nuevos };
}

const EXT = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/3gpp": "3gp",
};

function slug(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "invitado";
}

async function subir(req, env, url) {
  const id = idValido(url.searchParams.get("id"));
  const inv = await invitado(env, id);
  if (!inv.nombre) throw new ErrorApi(400, "Primero escribe tu nombre.");
  const retoId = url.searchParams.get("reto") || LIBRE.id;
  const reto = retoPorId(retoId);
  if (!reto) throw new ErrorApi(400, "Ese reto no existe.");
  if (reto !== LIBRE && !JSON.parse(inv.retos || "[]").includes(retoId)) throw new ErrorApi(400, "Ese reto no es tuyo.");

  const mime = (req.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  const tipo = mime.startsWith("video/") ? "video" : mime.startsWith("image/") ? "foto" : null;
  if (!tipo) throw new ErrorApi(415, "Solo se pueden subir fotos o videos.");
  const bytes = Number(req.headers.get("Content-Length") || 0);
  if (!bytes || !req.body) throw new ErrorApi(411, "El archivo llegó vacío.");
  const lim = limites(env);
  const maxMB = tipo === "video" ? lim.maxVideoMB : lim.maxFotoMB;
  if (bytes > maxMB * 1024 * 1024) throw new ErrorApi(413, `El archivo pesa más de ${maxMB} MB.`);

  // Se reserva el cupo antes de subir, en una sola instrucción: así dos
  // subidas a la vez desde el mismo celular no pasan juntas del límite.
  const ahora = new Date();
  const vence = new Date(ahora.getTime() - SUBIDA_VENCE_MIN * 60000).toISOString();
  // cid = id que el celular le pone a cada archivo de su cola. Si se cortó
  // la señal justo después de que el archivo llegó, el celular lo vuelve a
  // mandar: con el mismo cid se reconoce y no se guarda dos veces.
  const cid = url.searchParams.get("cid") || "";
  const archivoId = /^[A-Za-z0-9]{6,20}$/.test(cid) ? `${cid}-${id}`.slice(0, 90) : crypto.randomUUID();
  const previo = await env.DB.prepare("SELECT estado, clave FROM archivos WHERE id = ?1").bind(archivoId).first();
  if (previo && previo.estado === "listo") return { ...(await estado(env, id)), subido: archivoId, repetido: true };
  if (previo) {
    await env.BUCKET.delete(previo.clave).catch(() => {});
    await env.DB.prepare("DELETE FROM archivos WHERE id = ?1").bind(archivoId).run();
  }
  const sello = ahora.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const clave = `fiesta/${sello}_${slug(inv.nombre)}_${reto.id}_${archivoId.slice(0, 6)}.${EXT[mime] || (tipo === "video" ? "mp4" : "jpg")}`;
  const vigente = "(estado = 'listo' OR creado > ?9)";
  const reserva = await env.DB.prepare(
    `INSERT INTO archivos (id, invitado, reto, clave, tipo, mime, bytes, estado, creado)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'subiendo', ?8
     WHERE (SELECT COUNT(*) FROM archivos WHERE invitado = ?2 AND tipo = ?5 AND ${vigente}) < ?10
       AND (SELECT COALESCE(SUM(bytes), 0) FROM archivos WHERE ${vigente}) + ?7 < ?11`
  ).bind(archivoId, id, reto.id, clave, tipo, mime, bytes, ahora.toISOString(), vence,
    tipo === "video" ? lim.maxVideos : lim.maxFotos, Math.floor(lim.topeTotalGB * 1024 ** 3)).run();
  if (!reserva.meta.changes) {
    const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM archivos WHERE invitado = ?1 AND tipo = ?2 AND (estado = 'listo' OR creado > ?3)`)
      .bind(id, tipo, vence).first();
    if (tipo === "video" && n >= lim.maxVideos) throw new ErrorApi(429, `Ya subiste tus ${lim.maxVideos} videos.`);
    if (tipo === "foto" && n >= lim.maxFotos) throw new ErrorApi(429, `Ya subiste ${lim.maxFotos} fotos.`);
    throw new ErrorApi(507, "Se llenó el espacio para la fiesta.");
  }
  try {
    await env.BUCKET.put(clave, req.body, {
      httpMetadata: { contentType: mime },
      customMetadata: { nombre: inv.nombre, reto: reto.id },
    });
  } catch (e) {
    await env.DB.prepare("DELETE FROM archivos WHERE id = ?1").bind(archivoId).run();
    throw e;
  }
  await env.DB.prepare("UPDATE archivos SET estado = 'listo' WHERE id = ?1").bind(archivoId).run();
  return { ...(await estado(env, id)), subido: archivoId };
}

// Sirve un archivo de R2, con soporte de Range (Safari no reproduce un
// video sin él).
async function servir(req, env, fila, descargar = false, cache = "private, max-age=86400") {
  const rango = req.headers.get("Range");
  let opciones = {};
  let m = rango && rango.match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    if (m[1] === "") opciones.range = { suffix: Number(m[2]) };
    else opciones.range = { offset: Number(m[1]), ...(m[2] ? { length: Number(m[2]) - Number(m[1]) + 1 } : {}) };
  } else m = null;
  const obj = await env.BUCKET.get(fila.clave, opciones);
  if (!obj) throw new ErrorApi(404, "El archivo ya no está.");
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set("Accept-Ranges", "bytes");
  h.set("Cache-Control", cache);
  if (descargar) h.set("Content-Disposition", `attachment; filename="${fila.clave.split("/").pop()}"`);
  if (m && obj.range) {
    const ini = obj.range.offset ?? (obj.size - obj.range.suffix);
    const largo = obj.range.length ?? (obj.size - ini);
    h.set("Content-Range", `bytes ${ini}-${ini + largo - 1}/${obj.size}`);
    h.set("Content-Length", String(largo));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set("Content-Length", String(obj.size));
  return new Response(obj.body, { headers: h });
}

async function listaAdmin(env, url) {
  const desde = url.searchParams.get("desde") || "";
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.reto, a.tipo, a.bytes, a.creado, a.clave, a.oculto, i.nombre
       FROM archivos a JOIN invitados i ON i.id = a.invitado
      WHERE a.estado = 'listo' AND a.creado > ?1
      ORDER BY a.creado DESC LIMIT 2000`
  ).bind(desde).all();
  const tot = await env.DB.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes FROM archivos WHERE estado = 'listo'"
  ).first();
  const personas = await env.DB.prepare("SELECT COUNT(*) AS n FROM invitados").first();
  return {
    ok: true,
    total: tot.n,
    bytes: tot.bytes,
    personas: personas.n,
    archivos: results.map((a) => ({ ...a, retoTexto: (retoPorId(a.reto) || {}).es || a.reto })),
  };
}

// Miniatura de una foto ya subida (la arma el celular: ~480 px, JPEG).
// Es lo que carga la galería pública, para no bajar la foto completa.
async function subirMini(req, env, url, archivoId) {
  const id = idValido(url.searchParams.get("id"));
  const fila = await env.DB.prepare("SELECT * FROM archivos WHERE id = ?1 AND invitado = ?2").bind(archivoId, id).first();
  if (!fila) throw new ErrorApi(404, "No encontramos esa foto.");
  const bytes = Number(req.headers.get("Content-Length") || 0);
  const mime = (req.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!bytes || !req.body || !mime.startsWith("image/")) throw new ErrorApi(400, "Miniatura inválida.");
  if (bytes > 400 * 1024) throw new ErrorApi(413, "Miniatura muy pesada.");
  const clave = `mini/${archivoId}.jpg`;
  await env.BUCKET.put(clave, req.body, { httpMetadata: { contentType: mime } });
  await env.DB.prepare("UPDATE archivos SET miniatura = ?1 WHERE id = ?2").bind(clave, archivoId).run();
  return { ok: true };
}

// Galería de todos: solo fotos, sin las que ocultaron los novios.
// ?antes=<creado> pagina hacia atrás; ?desde=<creado> trae solo lo nuevo.
async function galeria(env, url) {
  const antes = url.searchParams.get("antes") || "9999";
  const desde = url.searchParams.get("desde") || "";
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.reto, a.creado, i.nombre
       FROM archivos a JOIN invitados i ON i.id = a.invitado
      WHERE a.tipo = 'foto' AND a.estado = 'listo' AND a.oculto = 0 AND a.creado < ?1 AND a.creado > ?2
      ORDER BY a.creado DESC LIMIT 60`
  ).bind(antes, desde).all();
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM archivos WHERE tipo = 'foto' AND estado = 'listo' AND oculto = 0").first();
  return {
    ok: true,
    total: n,
    hayMas: results.length === 60,
    fotos: results.map((a) => {
      const r = retoPorId(a.reto) || LIBRE;
      return { id: a.id, nombre: a.nombre, creado: a.creado, reto: { es: r.es, en: r.en } };
    }),
  };
}

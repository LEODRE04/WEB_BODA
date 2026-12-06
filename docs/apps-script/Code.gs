/**
 * Backend real del RSVP y de la Lista de regalos — vive dentro del Google
 * Sheet (Extensiones > Apps Script), no necesita hosting aparte. Mismo
 * contrato que server/dev_api.py (el mock que se usa en desarrollo
 * local), así que cambiar de uno a otro es solo cambiar rsvp.apiUrl en
 * js/config.js — nada del frontend tiene que cambiar.
 *
 * Espera un Google Sheet con estas pestañas:
 *
 *   Invitados   (una fila por invitado, la cargan ustedes a mano)
 *     código | nombre | acompañantes_permitidos | tipo_invitacion |
 *     abierto_en | ultima_apertura | aperturas
 *     (tipo_invitacion: "completa" = ceremonia + recepción, o
 *     "ceremonia" = solo ceremonia, o "significativa" = sabemos que no
 *     podrán venir: ven todo menos regalos y confirmación, más la galería
 *     de fotos — deja la celda vacía y cuenta como "completa")
 *     (las tres últimas se llenan solas cuando el invitado abre su link:
 *     ustedes solo ponen el encabezado y no las tocan más)
 *
 *   Respuestas  (se llena sola cuando alguien confirma)
 *     codigo | nombre | num_asistentes | asistencia | enviado_en | actualizado_en
 *     (formulario simplificado: nombre y num_asistentes ya vienen fijados
 *     por la invitación, la única decisión real del invitado es asistencia)
 *
 *   Regalos     (una fila por regalo, la cargan ustedes a mano — ver
 *               docs/REGALOS-BACKEND.md)
 *     id | nombre | descripcion | foto_url | precio
 *
 *   Aportes     (se llena sola cuando alguien aporta a un regalo)
 *     regalo_id | nombre | monto | mensaje | comprobante_url | fecha
 *     (el "recaudado" de cada regalo se calcula sumando estas filas, no
 *     se guarda por separado — así nunca queda desincronizado)
 *
 * Deploy: Extensiones > Apps Script > pega este archivo > Desplegar >
 * Nueva implementación > tipo "Aplicación web" > Ejecutar como "Yo" >
 * Quién tiene acceso "Cualquier usuario" > Desplegar. Copia la URL que
 * termina en /exec y ponla en js/config.js como rsvp.apiUrl. Si ya
 * tenías una implementación (por el RSVP), no hace falta crear una
 * nueva: "Gestionar implementaciones" > lápiz de editar > "Nueva
 * versión" > Desplegar — la URL /exec no cambia.
 */

var SHEET_INVITADOS = "Invitados";
var SHEET_RESPUESTAS = "Respuestas";
var SHEET_REGALOS = "Regalos";
var SHEET_APORTES = "Aportes";

var RESPUESTA_COLUMNAS = ["codigo", "nombre", "num_asistentes", "asistencia", "enviado_en", "actualizado_en"];
// Primera de las 3 columnas de seguimiento en Invitados (E, F y G):
// abierto_en | ultima_apertura | aperturas.
var APERTURA_COL = 5;
var APORTE_COLUMNAS = ["regalo_id", "nombre", "monto", "mensaje", "comprobante_url", "fecha"];
var APORTE_COL_FECHA = 6;       // F
// Id del antiguo aviso "¿Ya nos hiciste un regalo?" (un depósito sin regalo
// de la lista). Ese aviso se quitó de la web y la API ya no lo acepta; el
// id se conserva solo para que el resumen siga separando las filas viejas
// que hayan quedado en Aportes.
var APORTE_DEPOSITO = "deposito";

// Topes a lo que puede escribir un invitado. El frontend ya comprime las
// capturas a 1000px (~100-300 KB), así que el tope de la imagen solo
// frena envíos anómalos que llenarían el Drive.
var MAX_NOMBRE = 120;
var MAX_MENSAJE = 1000;
var MAX_COMPROBANTE_B64 = 6 * 1024 * 1024;

// Inyección de fórmulas: en Sheets, un texto que empieza con = + - @ se
// guarda como FÓRMULA, no como texto. Un "mensaje para los novios" como
// =IMPORTXML("https://...";...) se ejecutaría al abrir la hoja y podría
// sacar datos hacia afuera. El apóstrofo inicial fuerza texto literal
// (no se ve en la celda). Solo se aplica a strings: los números
// (num_asistentes, monto) se escriben tal cual.
function celda(v, max) {
  if (typeof v !== "string") return v == null ? "" : v;
  var s = v.trim();
  if (max && s.length > max) s = s.slice(0, max);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return s;
}

// Carpeta de Drive donde se guardan las capturas de las transferencias.
// Se crea sola la primera vez (no hay que crearla a mano) y queda
// guardada en Propiedades del script para no tener que buscarla cada
// vez ni arriesgarse a crear una carpeta nueva por cada aporte.
var CARPETA_COMPROBANTES = "Comprobantes de regalos — boda";

// Nota: ContentService no permite devolver códigos de estado HTTP propios
// (Apps Script Web Apps siempre responden 200). Por eso el frontend
// (submitRSVP en js/site.js) decide éxito/error mirando el campo "error"
// del JSON, no el status HTTP — funciona igual contra este backend real
// que contra server/dev_api.py.
//
// Justamente por eso TODO tiene que devolver JSON sí o sí: si acá se
// escapa una excepción, Apps Script responde una página HTML de error, el
// frontend no la puede parsear y (antes de esta versión) la trataba como
// "backend caído" — guardando la confirmación solo en el navegador del
// invitado, sin que nadie se enterara. De ahí los try/catch de doGet y
// doPost: cualquier fallo inesperado sale igual como {"error": "..."}.

var LOCK_ESPERA_MS = 15000;
// Cómo se muestran las fechas que escribe el script (Respuestas y
// Aportes): solo el día. El valor guardado sigue siendo una fecha
// completa, así que se puede ordenar y filtrar.
var FORMATO_FECHA = "dd/mm/yyyy";
var CACHE_REGALOS_SEG = 30;

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    if ((params.tipo || "") === "regalos") {
      return jsonOut({ regalos: listRegalosCacheado() });
    }

    var codigo = normalizarCodigo(params.codigo);
    if (!codigo) return jsonOut({ error: "falta 'codigo'" });

    var guest = findGuest(codigo);
    if (!guest) return jsonOut({ found: false });

    // Aviso de "abrió el sobre" (ver registrarApertura): solo anota.
    if ((params.tipo || "") === "apertura") {
      registrarApertura(codigo, guest.fila);
      return jsonOut({ ok: true });
    }

    // El sitio nuevo pide los datos con sin_apertura=1 y avisa aparte al
    // abrir el sobre. Sin ese parámetro (una versión vieja del sitio que
    // quedó en caché) se sigue anotando al cargar, como antes.
    if (params.sin_apertura !== "1") registrarApertura(codigo, guest.fila);

    var respuesta = findRespuesta(codigo);
    return jsonOut({
      found: true,
      nombre: guest.nombre,
      acompanantes_permitidos: guest.acompanantes_permitidos,
      tipo_invitacion: guest.tipo_invitacion,
      respuesta: respuesta ? respuesta.data : null,
    });
  } catch (err) {
    return errorReintentable(err);
  }
}

function doPost(e) {
  try {
    var data;
    try {
      data = JSON.parse(e.postData.contents);
    } catch (err) {
      return jsonOut({ error: "JSON inválido" });
    }

    if (data.tipo === "aporte") return handleAporte(data);
    if (data.tipo === "admin") return handleAdmin(data);

    // Se valida ANTES de tocar la hoja: si falta algo, no gastamos una
    // lectura de Invitados para nada.
    if (!data.nombre || !data.asistencia) {
      return jsonOut({ error: "faltan campos requeridos" });
    }
    // Solo "si" o "no". Antes se guardaba lo que llegara, y el frontend
    // usa este valor dentro de un selector CSS al volver a cargar la
    // invitación: un valor raro (con comillas) rompía la página de ese
    // invitado.
    var asistencia = String(data.asistencia).trim();
    if (asistencia !== "si" && asistencia !== "no") {
      return jsonOut({ error: "respuesta de asistencia no válida" });
    }

    var codigo = normalizarCodigo(data.codigo);
    var nombre = String(data.nombre).trim().slice(0, MAX_NOMBRE);
    var num = parseInt(data.num_asistentes, 10);
    // Sin link personal no se confirma. Antes se aceptaba cualquier nombre
    // (hasta 10 personas) y así entraron filas como "ANDRE" o "asd" que no
    // corresponden a ningún invitado. La página ya no muestra el
    // formulario sin código; esto cierra la puerta también para quien
    // llame a la API directo. No es reintentable: reintentar no lo arregla.
    if (!codigo) {
      return jsonOut({ error: "Para confirmar necesitas tu link personal de invitación. Escríbenos por WhatsApp y te lo enviamos." });
    }
    var guest = findGuest(codigo);
    if (!guest) return jsonOut({ error: "código de invitado no reconocido" });
    // num_asistentes es de solo lectura en el formulario — esto es más una
    // red de seguridad que una validación real, por si alguien lo edita a
    // mano en el navegador.
    var esperado = 1 + guest.acompanantes_permitidos;
    if (isNaN(num) || num < 0) num = asistencia === "si" ? esperado : 0;
    // Quien no viene ocupa 0 lugares. Antes se guardaba el número que
    // mandara el formulario (2 o 3 aunque dijera "no") y la hoja confundía.
    if (asistencia === "no") num = 0;
    if (num > esperado) {
      return jsonOut({ error: "supera los asistentes de tu invitación (" + esperado + ")" });
    }
    // Con código, el nombre es el de la hoja de Invitados, no el que
    // mande el navegador.
    nombre = String(guest.nombre).trim();

    // Se arma la fila con los campos permitidos y nada más: antes se
    // copiaba el objeto del navegador entero, y con él las fechas
    // enviado_en/actualizado_en, que cualquiera podía falsear.
    var previa = findRespuesta(codigo);
    upsertRespuesta(codigo, {
      codigo: codigo,
      nombre: nombre,
      num_asistentes: num,
      asistencia: asistencia,
    });
    registrarCambioRespuesta(codigo, nombre, previa, { asistencia: asistencia, num_asistentes: num });
    return jsonOut({ ok: true });
  } catch (err) {
    return errorReintentable(err);
  }
}

// — helpers —

// Mismo criterio que codigoDelLink en js/site.js: minúsculas y sin la
// puntuación que se pega al copiar el link desde un mensaje.
function normalizarCodigo(v) {
  return String(v || "").trim().toLowerCase().replace(/[.,;:!?)\]}'"»”]+$/, "");
}

// Cualquier excepción inesperada (hoja renombrada, lock que expiró por
// contención, cuota de Apps Script) se devuelve como error REINTENTABLE:
// no es culpa del invitado ni de sus datos, así que el frontend lo trata
// como un problema de conexión — guarda la respuesta y la reenvía sola
// más tarde — en vez de descartarla como haría con "código inválido".
function errorReintentable(err) {
  // El detalle técnico queda en el log del script (Ejecuciones, en el
  // editor de Apps Script); al invitado se le devuelve algo accionable.
  try { console.error(err && err.stack ? err.stack : err); } catch (e) {}
  return jsonOut({
    error: "No pudimos guardar tu respuesta en este momento. Lo reintentamos solos en un minuto.",
    reintentable: true,
  });
}

// Igual que getSheet pero falla con un mensaje claro en vez de devolver
// null y reventar más adelante con "cannot call getDataRange of null".
function requireSheet(name) {
  var sheet = getSheet(name);
  if (!sheet) throw new Error('Falta la pestaña "' + name + '" en la hoja de cálculo.');
  return sheet;
}

function getSheet(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

// Lee SOLO la columna A (la de claves) para ubicar la fila. Antes se
// traía la hoja entera con getDataRange().getValues() y se recorría en
// memoria; con 200 invitados eso son ~800 celdas por request en vez de
// ~200, y el traslado de celdas es lo que domina el tiempo de respuesta
// de Apps Script. Devuelve el número de fila (1-indexado) o 0.
function buscarFilaPorClave(sheet, clave) {
  var ultimaFila = sheet.getLastRow();
  if (ultimaFila < 2) return 0; // solo encabezados (o vacía)
  var claves = sheet.getRange(2, 1, ultimaFila - 1, 1).getValues();
  for (var i = 0; i < claves.length; i++) {
    if (String(claves[i][0]).trim() === clave) return i + 2; // +2: fila 1 = encabezados
  }
  return 0;
}

// — invitados en caché —
// Cada visita con ?codigo= buscaba al invitado leyendo la columna A de
// Invitados, y después registrarApertura la volvía a leer para ubicar la
// fila. La lista casi no cambia, así que se guarda entera en caché (unos
// pocos KB para ~170 invitados) con su número de fila: la mayoría de las
// visitas ya no leen la hoja para encontrar a nadie.
//
// Si ustedes editan un nombre o los pases en la hoja, la página lo verá
// en como mucho CACHE_INVITADOS_SEG. Un código que no está en la caché
// (un invitado recién agregado) se busca igual en la hoja, así que nunca
// se le dice "no reconocemos tu link" a alguien que sí está.
var CACHE_INVITADOS_SEG = 600;

function mapaInvitados() {
  var cache = CacheService.getScriptCache();
  try {
    var hit = cache.get("invitados");
    if (hit) return JSON.parse(hit);
  } catch (err) {}
  var sheet = requireSheet(SHEET_INVITADOS);
  var ultima = sheet.getLastRow();
  var mapa = {};
  if (ultima >= 2) {
    var filas = sheet.getRange(2, 1, ultima - 1, 4).getValues();
    for (var i = 0; i < filas.length; i++) {
      var c = String(filas[i][0]).trim();
      if (c && !mapa[c]) mapa[c] = [i + 2, filas[i][1], Number(filas[i][2] || 0), String(filas[i][3] || "").trim()];
    }
  }
  try { cache.put("invitados", JSON.stringify(mapa), CACHE_INVITADOS_SEG); } catch (err) {}
  return mapa;
}

function invitadoDesdeFila(codigo, fila, nombre, acomp, tipo) {
  return {
    codigo: codigo,
    fila: fila,
    nombre: nombre,
    acompanantes_permitidos: Number(acomp || 0),
    tipo_invitacion: tipoValido(tipo),
  };
}

function findGuest(codigo) {
  var g = mapaInvitados()[codigo];
  if (g) return invitadoDesdeFila(codigo, g[0], g[1], g[2], g[3]);
  // No está en la caché: puede ser un invitado agregado hace un rato.
  var sheet = requireSheet(SHEET_INVITADOS);
  var fila = buscarFilaPorClave(sheet, codigo);
  if (!fila) return null;
  try { CacheService.getScriptCache().remove("invitados"); } catch (err) {}
  var v = sheet.getRange(fila, 1, 1, 4).getValues()[0];
  return invitadoDesdeFila(v[0], fila, v[1], v[2], v[3]);
}

// — "¿ya abrió el link?" —
// Desde el 2026-10-27 cuenta cuando el invitado abre el sobre (el sitio
// manda ?tipo=apertura&codigo=… al tocarlo), no cuando carga la página:
// las vistas previas de enlaces (iMessage, la hoja de compartir del
// iPhone) y los novios revisando links desde el panel cargaban la página
// sin que nadie la leyera, y quedaban como "Leyó". Las aperturas
// anteriores a ese día se contaron a la antigua y no se tocan.
//
// Escribe 3 columnas en Invitados: abierto_en (la primera vez, nunca se
// pisa — es la que dice "ya lo vio"), ultima_apertura y aperturas.
//
// Todo va dentro de try/catch a propósito: esto es telemetría, y si
// falla (faltan las columnas, se acabó la cuota de escritura del día)
// el invitado TIENE que ver su invitación igual. Nunca puede tumbar el
// doGet.
//
// Sin LockService, al revés que upsertRespuesta: dos invitados distintos
// escriben filas distintas y no se estorban. El único choque posible es
// el mismo código abriendo dos veces en el mismo instante, y ahí lo peor
// que pasa es que se pierda un +1 del contador — no vale la pena
// serializar todas las cargas de página por eso.
function registrarApertura(codigo, filaConocida) {
  try {
    var sheet = requireSheet(SHEET_INVITADOS);
    // Hoja todavía sin las columnas nuevas: no es un error, simplemente
    // aún no las agregaron. Se sale en silencio.
    if (sheet.getMaxColumns() < APERTURA_COL + 2) return;
    // La fila viene de la caché. Se comprueba que siga siendo la de ese
    // código antes de escribir (si insertaron o reordenaron filas en los
    // últimos minutos, la apertura caería en otro invitado); si no
    // coincide, se busca como antes.
    var fila = filaConocida || 0;
    if (fila && String(sheet.getRange(fila, 1).getValue()).trim() !== codigo) fila = 0;
    if (!fila) fila = buscarFilaPorClave(sheet, codigo);
    if (!fila) return;
    var rango = sheet.getRange(fila, APERTURA_COL, 1, 3);
    var v = rango.getValues()[0];
    var ahora = new Date();
    rango.setValues([[v[0] || ahora, ahora, Number(v[2] || 0) + 1]]);
  } catch (err) {
    // Telemetría: se pierde el dato, no la invitación.
  }
}

function findRespuesta(codigo) {
  var sheet = requireSheet(SHEET_RESPUESTAS);
  var fila = buscarFilaPorClave(sheet, codigo);
  if (!fila) return null;
  return leerRespuestaEnFila(sheet, fila);
}

function leerRespuestaEnFila(sheet, fila) {
  var v = sheet.getRange(fila, 1, 1, RESPUESTA_COLUMNAS.length).getValues()[0];
  var data = {};
  RESPUESTA_COLUMNAS.forEach(function (col, j) { data[col] = v[j]; });
  return { rowIndex: fila, data: data };
}

// El upsert es leer-y-después-escribir, así que dos invitados confirmando
// en el mismo segundo (muy probable apenas se reparten los links) podían
// leer los dos "no existe" y terminar en dos filas duplicadas para la
// misma persona. Apps Script sí corre requests en paralelo, así que hace
// falta el lock explícito — server/dev_api.py ya usaba uno equivalente.
function upsertRespuesta(codigo, data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_ESPERA_MS);
  try {
    var sheet = requireSheet(SHEET_RESPUESTAS);
    var existing = findRespuestaExistente(sheet, codigo, data.nombre);

    var row = RESPUESTA_COLUMNAS.map(function (col) { return celda(data[col], MAX_NOMBRE); });
    // Un Date y no un texto ISO: antes se guardaba "2026-09-26T18:04:11Z",
    // que la hoja trata como texto (no se puede ordenar ni filtrar por
    // fecha) y que además está en UTC, cinco horas adelantado a Lima.
    var ahora = new Date();
    row[RESPUESTA_COLUMNAS.indexOf("enviado_en")] = ahora;

    var fila;
    if (existing) {
      row[RESPUESTA_COLUMNAS.indexOf("enviado_en")] = existing.data.enviado_en; // conserva la fecha original
      row[RESPUESTA_COLUMNAS.indexOf("actualizado_en")] = ahora;
      fila = existing.rowIndex;
      sheet.getRange(fila, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
      fila = sheet.getLastRow();
    }
    // Solo la fecha, sin hora: es lo que les sirve para leer la hoja.
    sheet.getRange(fila, RESPUESTA_COLUMNAS.indexOf("enviado_en") + 1, 1, 2).setNumberFormat(FORMATO_FECHA);
  } finally {
    lock.releaseLock();
  }
}

// Con código, busca por código (columna A). Sin código, busca por nombre
// (columna B) pero SOLO entre las filas que tampoco tienen código. Antes
// buscaba por nombre en todas: alguien sin link podía pisar la respuesta
// de un invitado real con solo escribir su nombre en el formulario.
function findRespuestaExistente(sheet, codigo, nombre) {
  if (codigo) {
    var fila = buscarFilaPorClave(sheet, codigo);
    return fila ? leerRespuestaEnFila(sheet, fila) : null;
  }
  var ultimaFila = sheet.getLastRow();
  if (ultimaFila < 2) return null;
  var ab = sheet.getRange(2, 1, ultimaFila - 1, 2).getValues();
  for (var i = 0; i < ab.length; i++) {
    if (!String(ab[i][0]).trim() && String(ab[i][1]).trim() === nombre) {
      return leerRespuestaEnFila(sheet, i + 2);
    }
  }
  return null;
}

// — lista de regalos —

// La lista de regalos es, de lejos, lo más pedido del sitio (se carga
// entera cada vez que alguien abre regalos.html) y es idéntica para
// todos, así que se cachea unos segundos. El cache se invalida solo al
// registrar un aporte, así que el avance nunca se ve viejo después de
// aportar — que es el único momento donde la frescura importa de verdad.
function listRegalosCacheado() {
  var cache = CacheService.getScriptCache();
  try {
    var hit = cache.get("regalos");
    if (hit) return JSON.parse(hit);
  } catch (err) {
    // Cache caído o JSON corrupto: se sigue de largo y se lee la hoja.
  }
  var regalos = listRegalos();
  try {
    cache.put("regalos", JSON.stringify(regalos), CACHE_REGALOS_SEG);
  } catch (err) {
    // Si no se pudo cachear (p. ej. supera el límite de tamaño), da igual.
  }
  return regalos;
}

function invalidarCacheRegalos() {
  try { CacheService.getScriptCache().remove("regalos"); } catch (err) {}
}

function listRegalos() {
  var sheet = getSheet(SHEET_REGALOS);
  if (!sheet) return [];
  var ultimaFila = sheet.getLastRow();
  if (ultimaFila < 2) return [];

  // Solo las 5 columnas del contrato (id..precio), no getDataRange(): si
  // alguien deja notas en una columna F de la hoja, no viajan por la red.
  var rows = sheet.getRange(2, 1, ultimaFila - 1, 5).getValues();
  var aportes = sumAportesPorRegalo();

  var regalos = [];
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i][0]).trim();
    if (!id) continue;
    regalos.push({
      id: id,
      nombre: rows[i][1],
      descripcion: rows[i][2],
      foto_url: rows[i][3],
      precio: Number(rows[i][4] || 0),
      recaudado: aportes[id] || 0,
    });
  }
  return regalos;
}

// Todo aviso de aporte suma a la barra del regalo al instante. Hubo una
// versión con casilla "verificado" y tope por lo que faltaba; se quitaron
// a pedido de los novios: si alguien se pasa o avisa antes de tiempo, da
// igual, el depósito llega igual y lo ven en su banco.
function sumAportesPorRegalo() {
  var sheet = getSheet(SHEET_APORTES);
  var totales = {};
  if (!sheet) return totales;
  var ultimaFila = sheet.getLastRow();
  if (ultimaFila < 2) return totales;

  // Solo regalo_id y monto (columnas A-C), más "estado" si existe: un
  // aporte marcado "duplicado" desde el panel deja de sumar.
  var rows = sheet.getRange(2, 1, ultimaFila - 1, 3).getValues();
  var colEstado = columnaPorEncabezado(sheet, "estado");
  var estados = colEstado ? sheet.getRange(2, colEstado, ultimaFila - 1, 1).getValues() : null;
  for (var i = 0; i < rows.length; i++) {
    var id = String(rows[i][0]).trim();
    if (!id) continue;
    if (estados && String(estados[i][0]).trim() === "duplicado") continue;
    totales[id] = (totales[id] || 0) + Number(rows[i][2] || 0);
  }
  return totales;
}

// Valida que el regalo exista leyendo SOLO la columna de ids. Antes esto
// llamaba a listRegalos(), que además se traía la hoja de aportes entera
// solo para descartar el resultado.
// El precio del regalo (columna E), o null si no existe. Lee la columna
// de ids y una sola celda, no la hoja entera.
function precioDeRegalo(regaloId) {
  var sheet = getSheet(SHEET_REGALOS);
  if (!sheet) return null;
  var fila = buscarFilaPorClave(sheet, regaloId);
  if (!fila) return null;
  return Number(sheet.getRange(fila, 5).getValue() || 0);
}

function handleAporte(data) {
  var regaloId = String(data.regalo_id || "").trim();
  var monto = Number(data.monto);
  var nombre = String(data.nombre || "").trim();

  if (!regaloId) return jsonOut({ error: "falta el regalo" });

  // La captura ya viene comprimida desde el frontend; algo de este tamaño
  // no la manda la página, y sin tope se podría llenar el Drive.
  var b64 = String(data.comprobante_base64 || "");
  if (b64.length > MAX_COMPROBANTE_B64) return jsonOut({ error: "la imagen es demasiado pesada" });
  if (b64 && b64.indexOf("data:") === 0 && b64.indexOf("data:image/") !== 0) {
    return jsonOut({ error: "la constancia tiene que ser una imagen" });
  }

  if (!nombre) return jsonOut({ error: "falta el nombre" });
  if (!monto || !isFinite(monto) || monto <= 0) return jsonOut({ error: "el monto tiene que ser mayor a 0" });
  var precio = precioDeRegalo(regaloId);
  if (precio === null) return jsonOut({ error: "ese regalo ya no existe" });
  // Tope: un aporte no puede superar el precio del regalo. Sin esto, un
  // error de tipeo (15000 en vez de 150) daba el regalo por completo. No
  // se topa contra "lo que falta": dos personas aportando a la vez
  // podrían rechazarse entre sí, y pasarse un poco no le hace daño a nadie.
  if (precio > 0 && monto > precio) {
    return jsonOut({ error: "el aporte no puede ser mayor al precio del regalo (S/ " + precio + ")" });
  }

  // Subir la captura a Drive es lo más lento de todo el request (varios
  // segundos con una foto de celular), así que se hace FUERA del lock —
  // si no, dos personas aportando a la vez se quedarían esperando una a
  // la otra sin necesidad.
  var comprobanteUrl = "";
  if (b64) {
    try {
      comprobanteUrl = guardarComprobante(b64, data.comprobante_nombre, nombre.slice(0, MAX_NOMBRE));
    } catch (err) {
      // Un problema guardando la captura no debería tumbar todo el
      // aporte — se guarda igual, sin el link, y ya lo piden a mano por
      // WhatsApp si hace falta ver la constancia.
      comprobanteUrl = "";
    }
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_ESPERA_MS);
  try {
    var hojaAportes = requireSheet(SHEET_APORTES);
    hojaAportes.appendRow([
      celda(regaloId),
      celda(nombre, MAX_NOMBRE),
      monto,
      celda(String(data.mensaje || ""), MAX_MENSAJE),
      comprobanteUrl,
      new Date(), // fecha real, no texto ISO (ver upsertRespuesta)
    ]);
    var filaNueva = hojaAportes.getLastRow();
    hojaAportes.getRange(filaNueva, APORTE_COL_FECHA).setNumberFormat(FORMATO_FECHA);
  } finally {
    lock.releaseLock();
  }

  // Recién aportado: el avance cambió, así que el próximo que abra la
  // lista tiene que ver el número nuevo y no el cacheado.
  invalidarCacheRegalos();
  return jsonOut({ ok: true });
}

function guardarComprobante(base64, nombreArchivo, nombreAportante) {
  // El data URL trae el prefijo "data:image/jpeg;base64," — si viene así,
  // se lo quitamos; si el frontend ya manda solo el base64, esto no hace
  // nada.
  var comma = base64.indexOf(",");
  if (base64.indexOf("base64") !== -1 && comma !== -1) base64 = base64.slice(comma + 1);

  var bytes = Utilities.base64Decode(base64);
  var blob = Utilities.newBlob(bytes, "image/jpeg", String(nombreArchivo || "comprobante").slice(0, 80) + ".jpg");
  var folder = getOrCreateCarpetaComprobantes();
  var file = folder.createFile(blob);
  file.setName((nombreAportante || "Sin nombre") + " — " + file.getName());
  // Antes cada captura quedaba "cualquiera con el enlace puede ver": son
  // constancias bancarias (nombre, banco, parte del número de cuenta). El
  // archivo hereda los permisos de la carpeta, que se comparte solo con
  // quienes ya pueden editar la hoja (ver asegurarCarpetaPrivada).
  return file.getUrl();
}

function getOrCreateCarpetaComprobantes() {
  var props = PropertiesService.getScriptProperties();
  var folderId = props.getProperty("carpeta_comprobantes_id");
  if (folderId) {
    try {
      var existente = DriveApp.getFolderById(folderId);
      asegurarCarpetaPrivada(existente, props);
      return existente;
    } catch (err) {
      // La carpeta se borró o ya no es accesible — se crea otra abajo.
    }
  }
  var folder = DriveApp.createFolder(CARPETA_COMPROBANTES);
  props.setProperty("carpeta_comprobantes_id", folder.getId());
  asegurarCarpetaPrivada(folder, props);
  return folder;
}

// Una sola vez por carpeta: la comparte con los editores de la hoja (así
// la pareja puede abrir las constancias desde cualquiera de sus cuentas)
// y le quita el acceso público a las capturas que se subieron antes de
// este cambio, que quedaban abiertas a cualquiera con el enlace.
function asegurarCarpetaPrivada(folder, props) {
  var marca = "carpeta_privada_" + folder.getId();
  if (props.getProperty(marca)) return;
  try {
    folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  } catch (err) {}
  try {
    SpreadsheetApp.getActiveSpreadsheet().getEditors().forEach(function (u) {
      try { folder.addViewer(u); } catch (e) {} // el dueño ya tiene acceso
    });
  } catch (err) {}
  var archivos = folder.getFiles();
  while (archivos.hasNext()) {
    try { archivos.next().setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (err) {}
  }
  props.setProperty(marca, "1");
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


// ══ prepararHoja — se corre UNA vez, a mano, desde el editor ══════════
// Extensiones > Apps Script > elegir "prepararHoja" arriba > Ejecutar.
// No hace falta volver a desplegar para esto. Se puede correr de nuevo
// sin problema: rehace lo mismo, no duplica nada.
//
// Hace cuatro cosas:
//   1. Pone la zona horaria de la hoja en Lima, para que las fechas no
//      salgan corridas un día cuando alguien responde de noche.
//   2. Convierte a fecha real las fechas viejas que quedaron como texto
//      ISO en Respuestas y Aportes (las de antes de este cambio).
//   3. En Invitados usa la columna "estado" que ya existe (o la crea si
//      no hay) y agrega "recordatorio" en la primera columna libre (ver
//      columnasDeSeguimiento).
//   4. Crea (o rehace) la pestaña "Resumen" con los totales.
//
// Todo son fórmulas de la hoja, no valores: se actualizan solas con cada
// respuesta nueva, sin volver a correr nada.
var SHEET_RESUMEN = "Resumen";
var URL_INVITACION = "https://boda-andre-krisli.vercel.app/";

function prepararHoja() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone("America/Lima");

  convertirFechasTexto(requireSheet(SHEET_RESPUESTAS), [5, 6]);
  var aportes = getSheet(SHEET_APORTES);
  if (aportes) convertirFechasTexto(aportes, [APORTE_COL_FECHA]);

  var F = adaptadorDeFormulas(ss);
  var colEstado = columnasDeSeguimiento(requireSheet(SHEET_INVITADOS), F);
  hojaResumen(ss, colEstado, F);
}

// ── el separador de las fórmulas depende del idioma de la hoja ─────────
// setFormula NO usa siempre la sintaxis inglesa: en una hoja en español
// (coma decimal) los argumentos van con ";" y las columnas de un {array}
// con "\". Escritas con comas, salían todas "#ERROR!" (error de
// análisis). En vez de adivinar por el código de idioma, se prueba: se
// escribe =SUM(1,2) en una celda y se mira si da 3.
//
// Las fórmulas de este archivo se escriben en inglés (con comas) y
// adaptadorDeFormulas devuelve la función que las traduce si hace falta.
// Solo cambia las comas que están FUERA de un texto entre comillas: el
// mensaje del recordatorio lleva comas que tienen que quedar como comas.
function adaptadorDeFormulas(ss) {
  var hoja = ss.getSheetByName(SHEET_RESUMEN) || ss.insertSheet(SHEET_RESUMEN, 0);
  var celdaPrueba = hoja.getRange(1, 1);
  celdaPrueba.setFormula("=SUM(1,2)");
  SpreadsheetApp.flush();
  var inglesa = celdaPrueba.getDisplayValue() === "3";
  celdaPrueba.clearContent();
  if (inglesa) return function (f) { return f; };
  return function (f) {
    var out = "", enTexto = false, pila = [];
    for (var i = 0; i < f.length; i++) {
      var c = f.charAt(i);
      if (c === '"') { enTexto = !enTexto; out += c; continue; }
      if (!enTexto) {
        if (c === "(" || c === "{") pila.push(c);
        else if (c === ")" || c === "}") pila.pop();
        else if (c === ",") { out += pila[pila.length - 1] === "{" ? "\\" : ";"; continue; }
      }
      out += c;
    }
    return out;
  };
}

function convertirFechasTexto(sheet, columnas) {
  var ultima = sheet.getLastRow();
  if (ultima < 2) return;
  columnas.forEach(function (col) {
    var rango = sheet.getRange(2, col, ultima - 1, 1);
    var v = rango.getValues().map(function (r) {
      var x = r[0];
      if (typeof x === "string" && /^\d{4}-\d{2}-\d{2}T/.test(x)) {
        var d = new Date(x);
        if (!isNaN(d.getTime())) return [d];
      }
      return [x];
    });
    rango.setValues(v);
    rango.setNumberFormat(FORMATO_FECHA);
  });
}

// Columnas "estado" y "recordatorio" en Invitados.
//
// ESTADO: la hoja real ya tiene su propia columna "estado" (una fórmula
// por fila que da confirmado / rechazado / leído / sin abrir). Si existe,
// se usa TAL CUAL y no se toca. Solo si no hay ninguna se crea una, con
// esas mismas cuatro etiquetas para que todo hable igual.
//
// RECORDATORIO: para "sin abrir" y "leído", un enlace que abre WhatsApp
// con el mensaje ya escrito, con su nombre y su link personal. La hoja
// no tiene teléfonos, así que WhatsApp pregunta a qué contacto mandarlo.
// Va en la columna "recordatorio" si ya existe, o en la primera columna
// libre DESPUÉS de todo lo que haya (nunca encima de otra cosa: la hoja
// real tiene enlaces armados en J, K y L con encabezados vacíos).
//
// Cada fórmula nueva es UNA sola en la fila del encabezado y se extiende
// sola a todas las filas, así que un invitado agregado después ya sale
// con su estado sin copiar nada. Se escriben en sintaxis inglesa
// (comas) y pasan por F, que las adapta al idioma de la hoja.
// Exactamente como las escribe la fórmula de la hoja real, tilde incluida:
// con "leido" sin tilde, el Resumen contaba 0 leídos y esos invitados no
// recibían enlace de recordatorio.
var ESTADOS = { si: "confirmado", no: "rechazado", leido: "leído", sinAbrir: "sin abrir" };

// Por el texto del encabezado, o por la fórmula que lo genera: una
// columna nuestra que quedó con error muestra "#ERROR!" en vez de su
// nombre, y sin mirar la fórmula se crearía otra al lado en cada intento.
function columnaPorEncabezado(sheet, nombre) {
  var ultima = sheet.getLastColumn();
  if (ultima < 1) return 0;
  var rango = sheet.getRange(1, 1, 1, ultima);
  var enc = rango.getValues()[0];
  var formulas = rango.getFormulas()[0];
  for (var i = 0; i < enc.length; i++) {
    if (String(enc[i]).trim().toLowerCase() === nombre) return i + 1;
    if (formulas[i] && formulas[i].indexOf('{"' + nombre + '"') !== -1) return i + 1;
  }
  return 0;
}

// Letras de columna que aparecen en las fórmulas de la fila 2 ($L$2,
// J2, Respuestas!A2:A…). Las referencias a otras pestañas se ignoran:
// solo importa no pisar columnas de esta misma hoja.
function columnasReferenciadas(sheet) {
  var usadas = {};
  var ultima = sheet.getLastColumn();
  if (ultima < 1 || sheet.getMaxRows() < 2) return usadas;
  sheet.getRange(2, 1, 1, ultima).getFormulas()[0].forEach(function (f) {
    if (!f) return;
    var sinOtrasHojas = f.replace(/(?:'[^']+'|[A-Za-zÀ-ÿ_][\wÀ-ÿ]*)!\$?[A-Z]{1,2}\$?\d*(?::\$?[A-Z]{1,2}\$?\d*)?/g, "");
    var re = /\$?([A-Z]{1,2})\$?\d+/g, m;
    while ((m = re.exec(sinOtrasHojas))) usadas[m[1]] = true;
  });
  return usadas;
}

function letraDeColumna(sheet, col) {
  return sheet.getRange(1, col).getA1Notation().replace(/\d+/g, "");
}

function columnasDeSeguimiento(sheet, F) {
  var colEstado = columnaPorEncabezado(sheet, "estado");
  if (!colEstado) {
    colEstado = sheet.getLastColumn() + 1;
    if (sheet.getMaxColumns() < colEstado) sheet.insertColumnsAfter(sheet.getMaxColumns(), 1);
    var asistencia = 'IFERROR(VLOOKUP(A2:A, {Respuestas!A2:A, Respuestas!D2:D}, 2, FALSE), "")';
    sheet.getRange(1, colEstado).setFormula(F(
      '=ARRAYFORMULA({"estado"; IF(A2:A = "", "", ' +
        'IF(' + asistencia + ' = "si", "' + ESTADOS.si + '", ' +
        'IF(' + asistencia + ' = "no", "' + ESTADOS.no + '", ' +
        'IF(E2:E <> "", "' + ESTADOS.leido + '", "' + ESTADOS.sinAbrir + '"))))})'
    ));
  }
  var E = letraDeColumna(sheet, colEstado);

  // Columnas que usan las fórmulas de la hoja (mirando la fila 2): esas
  // no se pueden ocupar aunque estén vacías. En la hoja real, K arma los
  // links con =$J$2&A2&$L$2, así que L tiene que quedar vacía — si el
  // recordatorio cayera ahí, se pegaría al final de todos esos links.
  var usadas = columnasReferenciadas(sheet);
  var colRec = columnaPorEncabezado(sheet, "recordatorio");
  if (colRec && usadas[letraDeColumna(sheet, colRec)]) {
    // Quedó en una columna prestada (pasó en un intento anterior): se
    // saca de ahí y se ubica de nuevo abajo.
    sheet.getRange(1, colRec, sheet.getMaxRows(), 1).clearContent();
    colRec = 0;
  }
  if (!colRec) {
    colRec = sheet.getLastColumn() + 1;
    while (usadas[letraDeColumna(sheet, Math.min(colRec, sheet.getMaxColumns()))] && colRec <= sheet.getMaxColumns()) colRec++;
    if (sheet.getMaxColumns() < colRec) sheet.insertColumnsAfter(sheet.getMaxColumns(), colRec - sheet.getMaxColumns());
  }
  // Las filas de abajo tienen que estar vacías para que la fórmula se
  // extienda; esta columna es nuestra, así que se puede limpiar.
  sheet.getRange(2, colRec, Math.max(sheet.getMaxRows() - 1, 1), 1).clearContent();
  var mensaje = '"Hola " & B2:B & ", te recordamos confirmar tu asistencia a nuestra boda antes del 15 de diciembre. ' +
    'Aquí está tu invitación: ' + URL_INVITACION + '?codigo=" & A2:A & " — André y Krisli"';
  sheet.getRange(1, colRec).setFormula(F(
    '=ARRAYFORMULA({"recordatorio"; IF((' + E + '2:' + E + ' = "' + ESTADOS.sinAbrir + '") + (' +
      E + '2:' + E + ' = "' + ESTADOS.leido + '"), ' +
      'HYPERLINK("https://wa.me/?text=" & ENCODEURL(' + mensaje + '), "Enviar recordatorio"), "")})'
  ));
  sheet.getRange(1, colRec).setFontWeight("bold");
  return E;
}

function hojaResumen(ss, E, F) {
  var est = "Invitados!" + E + "2:" + E;
  var sheet = ss.getSheetByName(SHEET_RESUMEN) || ss.insertSheet(SHEET_RESUMEN, 0);
  sheet.clear();
  var filas = [
    ["Confirmaciones", ""],
    ["Invitaciones enviadas", '=COUNTA(Invitados!A2:A)'],
    ["Pases en total", '=COUNTA(Invitados!A2:A) + SUM(Invitados!C2:C)'],
    ["Confirmaron", '=COUNTIF(' + est + ', "' + ESTADOS.si + '")'],
    ["No asisten", '=COUNTIF(' + est + ', "' + ESTADOS.no + '")'],
    ["Leyeron y no respondieron", '=COUNTIF(' + est + ', "' + ESTADOS.leido + '")'],
    ["Sin abrir el link", '=COUNTIF(' + est + ', "' + ESTADOS.sinAbrir + '")'],
    ["Respondieron (%)", '=IFERROR((B4 + B5) / B2, 0)'],
    // Solo las respuestas con código: las que llegan sin link (pruebas,
    // o alguien que escribió cualquier nombre) no cuentan como gente real.
    ["Personas que vienen", '=SUMIFS(Respuestas!C2:C, Respuestas!D2:D, "si", Respuestas!A2:A, "<>")'],
    ["Días para el cierre (15 dic)", '=MAX(0, DATE(2026, 12, 15) - TODAY())'],
    ["", ""],
    ["Regalos", ""],
    ["Aportado a regalos (S/)", '=SUMIFS(Aportes!C2:C, Aportes!A2:A, "<>deposito", Aportes!A2:A, "<>")'],
    ["Aportes a regalos", '=COUNTIFS(Aportes!A2:A, "<>deposito", Aportes!A2:A, "<>")'],
    ["Avisos de «Ya transferí»", '=COUNTIF(Aportes!A2:A, "deposito")'],
  ];
  // Etiquetas con setValues y cálculos con setFormulas: así las fórmulas
  // entran como fórmulas y no dependen de cómo interprete el texto la hoja.
  sheet.getRange(1, 1, filas.length, 1).setValues(filas.map(function (f) { return [f[0]]; }));
  sheet.getRange(1, 2, filas.length, 1).setFormulas(filas.map(function (f) { return [F(f[1])]; }));
  sheet.getRange("B8").setNumberFormat("0%");
  sheet.getRange("B13").setNumberFormat("#,##0");
  [1, 12].forEach(function (f) { sheet.getRange(f, 1).setFontWeight("bold").setFontSize(12); });
  sheet.setColumnWidth(1, 240);
  sheet.setColumnWidth(2, 110);
  sheet.getRange(1, 2, filas.length, 1).setHorizontalAlignment("right");
}


// ══ Resumen por correo cada 3 días ══════════════════════════════════
// Un correo a las 8 p.m. (hora de Lima) cada RESUMEN_CADA_DIAS días, para
// el dueño de la hoja y quienes pueden editarla. Trae:
//   - las confirmaciones NUEVAS desde el último resumen, nombre por
//     nombre, y los que avisaron que no van;
//   - totales de confirmación: confirmados, personas, no asisten y
//     pendientes (este último solo como número);
//   - regalos: monto total aportado, lo nuevo desde
//     el último resumen, y los avisos de "Ya transferí".
//
// Para activarlo: Extensiones > Apps Script > elegir "activarResumen" >
// Ejecutar (una vez; pide permiso para enviar correos). Para probarlo sin
// esperar: "probarResumen" lo manda ya y no mueve la fecha del último
// resumen. "desactivarResumen" lo apaga. No hace falta volver a desplegar.
var RESUMEN_CADA_DIAS = 3;
var RESUMEN_HORA = 20;
var PROP_ULTIMO_RESUMEN = "ultimo_resumen";
var FECHA_CIERRE = new Date(2026, 11, 15); // 15 de diciembre de 2026
var MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
  "agosto", "setiembre", "octubre", "noviembre", "diciembre"];

function activarResumen() {
  desactivarResumen();
  ScriptApp.newTrigger("enviarResumen").timeBased()
    .everyDays(RESUMEN_CADA_DIAS).atHour(RESUMEN_HORA).inTimezone("America/Lima").create();
}

function desactivarResumen() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "enviarResumen") ScriptApp.deleteTrigger(t);
  });
}

function enviarResumen() { mandarResumen(true); }
function probarResumen() { mandarResumen(false); }

function fechaDe(v) {
  if (v instanceof Date) return v.getTime();
  var t = Date.parse(v);
  return isNaN(t) ? 0 : t;
}

function fechaLarga(d) {
  var p = Utilities.formatDate(d, "America/Lima", "d/M/yyyy").split("/");
  return p[0] + " de " + MESES[Number(p[1]) - 1];
}

function escaparHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
  });
}

function mandarResumen(moverFecha) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  var desde = Number(props.getProperty(PROP_ULTIMO_RESUMEN)) || 0;
  var ahora = new Date();

  // — confirmaciones (solo las que tienen código: las de prueba sin link
  // no son invitados) —
  var resp = requireSheet(SHEET_RESPUESTAS);
  var filasResp = resp.getLastRow() >= 2 ? resp.getRange(2, 1, resp.getLastRow() - 1, 6).getValues() : [];
  var respondieron = {};
  var nuevosSi = [], nuevosNo = [];
  var confirmados = 0, personas = 0, noAsisten = 0;
  filasResp.forEach(function (r) {
    var codigo = String(r[0]).trim();
    if (!codigo) return;
    respondieron[codigo] = true;
    var asistencia = String(r[3]).trim();
    var num = Number(r[2]) || 0;
    if (asistencia === "si") { confirmados++; personas += num; }
    else if (asistencia === "no") noAsisten++;
    if (Math.max(fechaDe(r[4]), fechaDe(r[5])) > desde) {
      if (asistencia === "si") nuevosSi.push({ nombre: r[1], num: num });
      else if (asistencia === "no") nuevosNo.push({ nombre: r[1] });
    }
  });

  var inv = requireSheet(SHEET_INVITADOS);
  var filasInv = inv.getLastRow() >= 2 ? inv.getRange(2, 1, inv.getLastRow() - 1, APERTURA_COL).getValues() : [];
  var invitaciones = 0, pendientes = 0, leyeron = 0;
  filasInv.forEach(function (r) {
    var codigo = String(r[0]).trim();
    if (!codigo) return;
    invitaciones++;
    if (respondieron[codigo]) return;
    pendientes++;
    if (r[APERTURA_COL - 1] !== "" && r[APERTURA_COL - 1] != null) leyeron++;
  });

  // — regalos —
  var ap = getSheet(SHEET_APORTES);
  var aportado = 0, nuevoMonto = 0, nuevosAportes = 0;
  var avisosNuevos = 0, avisosTotal = 0;
  if (ap && ap.getLastRow() >= 2) {
    var filasAp = ap.getRange(2, 1, ap.getLastRow() - 1, APORTE_COL_FECHA).getValues();
    filasAp.forEach(function (r) {
      var id = String(r[0]).trim();
      if (!id) return;
      var nuevo = fechaDe(r[APORTE_COL_FECHA - 1]) > desde;
      if (id === APORTE_DEPOSITO) { avisosTotal++; if (nuevo) avisosNuevos++; return; }
      var monto = Number(r[2]) || 0;
      aportado += monto;
      if (nuevo) { nuevosAportes++; nuevoMonto += monto; }
    });
  }

  var dias = Math.max(0, Math.ceil((FECHA_CIERRE.getTime() - ahora.getTime()) / 86400000));
  var soles = function (n) { return "S/ " + Math.round(n).toLocaleString("es-PE"); };
  var desdeTxt = desde ? "desde el " + fechaLarga(new Date(desde)) : "hasta hoy";

  var listaSi = nuevosSi.length
    ? "<ul>" + nuevosSi.map(function (p) {
        return "<li>" + escaparHtml(p.nombre) + " — " + p.num + (p.num === 1 ? " persona" : " personas") + "</li>";
      }).join("") + "</ul>"
    : "<p style=\"color:#777\">Nadie nuevo.</p>";
  var listaNo = nuevosNo.length
    ? "<p><b>Avisaron que no van:</b> " + nuevosNo.map(function (p) { return escaparHtml(p.nombre); }).join(", ") + "</p>"
    : "";

  var html =
    "<div style=\"font-family:Georgia,serif;color:#364c2f;max-width:560px\">" +
    "<h2 style=\"margin:0 0 4px\">Resumen de la boda</h2>" +
    "<p style=\"margin:0 0 18px;color:#777\">" + fechaLarga(ahora) + " · faltan " + dias + " días para el cierre del 15 de diciembre</p>" +
    "<h3 style=\"margin:0 0 6px\">Confirmaron " + desdeTxt + " (" + nuevosSi.length + ")</h3>" + listaSi + listaNo +
    "<h3 style=\"margin:18px 0 6px\">Totales</h3>" +
    "<p style=\"margin:0\">Confirmados: <b>" + confirmados + "</b> invitaciones · <b>" + personas + "</b> personas<br>" +
    "No asisten: <b>" + noAsisten + "</b><br>" +
    "Pendientes: <b>" + pendientes + "</b> de " + invitaciones + " (" + leyeron + " leyeron el link, " + (pendientes - leyeron) + " no lo abrieron)</p>" +
    "<h3 style=\"margin:18px 0 6px\">Regalos</h3>" +
    "<p style=\"margin:0\">Total aportado: <b>" + soles(aportado) + "</b><br>" +
    "Nuevo " + desdeTxt + ": <b>" + soles(nuevoMonto) + "</b> en " + nuevosAportes + (nuevosAportes === 1 ? " aporte" : " aportes") + "<br>" +
    "Avisos de «Ya transferí»: " + avisosNuevos + (avisosNuevos === 1 ? " nuevo, " : " nuevos, ") + avisosTotal + " en total</p>" +
    "<p style=\"margin:22px 0 0;color:#777;font-size:13px\">La hoja completa: <a href=\"" + ss.getUrl() + "\">" + escaparHtml(ss.getName()) + "</a></p>" +
    "</div>";

  var destinos = {};
  try { destinos[Session.getEffectiveUser().getEmail()] = true; } catch (e) {}
  try { ss.getEditors().forEach(function (u) { if (u.getEmail()) destinos[u.getEmail()] = true; }); } catch (e) {}
  var para = Object.keys(destinos).filter(Boolean).join(",");
  if (!para) throw new Error("No encontré a quién mandar el resumen.");

  MailApp.sendEmail({
    to: para,
    subject: "Boda A&K · resumen del " + fechaLarga(ahora) + " · " + confirmados + " confirmados, " + pendientes + " pendientes",
    htmlBody: html,
    body: "Resumen de la boda (" + fechaLarga(ahora) + "). Confirmados: " + confirmados + " (" + personas +
      " personas). No asisten: " + noAsisten + ". Pendientes: " + pendientes + ". Regalos: " +
      soles(aportado) + " aportados.",
  });
  if (moverFecha) props.setProperty(PROP_ULTIMO_RESUMEN, String(ahora.getTime()));
}


// ═══════════════════════════════════════════════════════════════════════
// PANEL DE ADMINISTRACIÓN (admin.html)
// ═══════════════════════════════════════════════════════════════════════
//
// Todo pasa por POST con {tipo: "admin", clave, accion, ...}. Nunca por GET:
// así la clave no queda en la URL ni en el historial del navegador.
//
// Las claves viven en Propiedades del script (ADMIN_CLAVES = {clave:
// nombre}), nunca en el código ni en el repositorio público. Se crean con
// el menú Boda > "Crear claves del panel" y se pueden regenerar cuando
// quieran (las anteriores dejan de servir).
//
// Hojas y columnas que usa (las crea solas el menú Boda > "Preparar el
// panel"; si ya existen no se tocan):
//   Invitados:  grupo | prioridad | telefono | mesa   (por encabezado)
//   Mesas:      id | nombre | forma | capacidad | x | y
//   Historial:  fecha | quien | codigo | nombre | accion | antes | despues
//   Aportes:    estado  ("duplicado" deja de sumar al avance)

var SHEET_MESAS = "Mesas";
var SHEET_HISTORIAL = "Historial";
var MESAS_COLUMNAS = ["id", "nombre", "forma", "capacidad", "x", "y"];
var HISTORIAL_COLUMNAS = ["fecha", "quien", "codigo", "nombre", "accion", "antes", "despues"];
var PROP_ADMIN_CLAVES = "ADMIN_CLAVES";

function adminQuien(clave) {
  if (!clave) return null;
  try {
    var claves = JSON.parse(PropertiesService.getScriptProperties().getProperty(PROP_ADMIN_CLAVES) || "{}");
    return Object.prototype.hasOwnProperty.call(claves, clave) ? claves[clave] : null;
  } catch (err) {
    return null;
  }
}

function handleAdmin(data) {
  var quien = adminQuien(String(data.clave || ""));
  if (!quien) return jsonOut({ error: "clave incorrecta", noAutorizado: true });
  try {
    switch (data.accion) {
      case "datos": return jsonOut(adminDatos(quien));
      case "guardarRespuesta": return jsonOut(adminGuardarRespuesta(quien, data));
      case "asignarMesa": return jsonOut(adminAsignarMesa(quien, data));
      case "guardarMesas": return jsonOut(adminGuardarMesas(quien, data));
      case "marcarAporte": return jsonOut(adminMarcarAporte(quien, data));
      case "marcarDuda": return jsonOut(adminMarcarDuda(quien, data));
      case "marcarCancelable": return jsonOut(adminMarcarCancelable(quien, data));
      case "guardarInvitado": return jsonOut(adminGuardarInvitado(quien, data));
      default: return jsonOut({ error: "acción desconocida" });
    }
  } catch (err) {
    try { console.error(err && err.stack ? err.stack : err); } catch (e) {}
    return jsonOut({ error: "No se pudo completar: " + (err && err.message ? err.message : err) });
  }
}

// Lee una hoja entera como objetos usando la fila de encabezados.
function filasComoObjetos(sheet) {
  var ultimaFila = sheet.getLastRow(), ultimaCol = sheet.getLastColumn();
  if (ultimaFila < 2 || ultimaCol < 1) return [];
  var valores = sheet.getRange(1, 1, ultimaFila, ultimaCol).getValues();
  var enc = valores[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var out = [];
  for (var i = 1; i < valores.length; i++) {
    var o = { _fila: i + 1 };
    enc.forEach(function (h, j) { if (h) o[h] = valores[i][j]; });
    out.push(o);
  }
  return out;
}

function fechaIso(v) {
  return v instanceof Date && !isNaN(v.getTime()) ? v.toISOString() : (v ? String(v) : "");
}

// Agrega una columna con ese encabezado al final si no existe; devuelve
// su número. Nunca escribe sobre una columna ocupada.
function asegurarColumna(sheet, nombre) {
  var col = columnaPorEncabezado(sheet, nombre);
  if (col) return col;
  col = sheet.getLastColumn() + 1;
  if (sheet.getMaxColumns() < col) sheet.insertColumnsAfter(sheet.getMaxColumns(), 1);
  sheet.getRange(1, col).setValue(nombre).setFontWeight("bold");
  return col;
}

function asegurarHoja(nombre, columnas) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(nombre);
  if (!sheet) {
    sheet = ss.insertSheet(nombre);
    sheet.getRange(1, 1, 1, columnas.length).setValues([columnas]).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function adminDatos(quien) {
  var invitados = filasComoObjetos(requireSheet(SHEET_INVITADOS));
  var respuestas = {};
  filasComoObjetos(requireSheet(SHEET_RESPUESTAS)).forEach(function (r) {
    var c = String(r.codigo || "").trim();
    if (c) respuestas[c] = r;
  });
  var lista = [];
  invitados.forEach(function (g) {
    // La primera columna es el código aunque su encabezado tenga tilde.
    var codigo = String(g["código"] || g.codigo || "").trim();
    if (!codigo) return;
    var r = respuestas[codigo];
    lista.push({
      codigo: codigo,
      nombre: String(g.nombre || ""),
      pases: 1 + Number(g["acompañantes_permitidos"] || g.acompanantes_permitidos || 0),
      tipo: tipoValido(g.tipo_invitacion),
      grupo: String(g.grupo || "").trim(),
      prioridad: g.prioridad === "" || g.prioridad == null ? "" : String(g.prioridad),
      telefono: String(g.telefono || "").replace(/[^\d]/g, ""),
      mesa: String(g.mesa || "").trim(),
      duda: fechaIso(g.duda),
      cancelable: esVerdadero(g.cancelable),
      abierto_en: fechaIso(g.abierto_en),
      ultima_apertura: fechaIso(g.ultima_apertura),
      aperturas: Number(g.aperturas || 0),
      respuesta: r ? {
        asistencia: String(r.asistencia || ""),
        num_asistentes: Number(r.num_asistentes || 0),
        enviado_en: fechaIso(r.enviado_en),
        actualizado_en: fechaIso(r.actualizado_en),
      } : null,
    });
  });

  var mesasSheet = getSheet(SHEET_MESAS);
  var mesas = mesasSheet ? filasComoObjetos(mesasSheet).filter(function (m) { return String(m.id || "").trim(); }).map(function (m) {
    return {
      id: String(m.id).trim(), nombre: String(m.nombre || ""), forma: String(m.forma || "redonda"),
      capacidad: Number(m.capacidad || 0), x: Number(m.x || 0), y: Number(m.y || 0),
    };
  }) : [];

  var aportesSheet = getSheet(SHEET_APORTES);
  var aportes = aportesSheet ? filasComoObjetos(aportesSheet).filter(function (a) { return String(a.regalo_id || "").trim(); }).map(function (a) {
    return {
      fila: a._fila, regalo_id: String(a.regalo_id), nombre: String(a.nombre || ""), monto: Number(a.monto || 0),
      mensaje: String(a.mensaje || ""), comprobante_url: String(a.comprobante_url || ""),
      fecha: fechaIso(a.fecha), estado: String(a.estado || "").trim(),
    };
  }) : [];

  var histSheet = getSheet(SHEET_HISTORIAL);
  var historial = histSheet ? filasComoObjetos(histSheet).slice(-300).reverse().map(function (h) {
    return { fecha: fechaIso(h.fecha), quien: String(h.quien || ""), codigo: String(h.codigo || ""),
      nombre: String(h.nombre || ""), accion: String(h.accion || ""), antes: String(h.antes || ""), despues: String(h.despues || "") };
  }) : [];

  return {
    quien: quien,
    invitados: lista,
    mesas: mesas,
    regalos: listRegalos(),
    aportes: aportes,
    historial: historial,
    cierre: FECHA_CIERRE.toISOString(),
    urlInvitacion: URL_INVITACION,
    sufijosAplicados: !!PropertiesService.getScriptProperties().getProperty("sufijos_aplicados"),
  };
}

function registrarHistorial(quien, codigo, nombre, accion, antes, despues) {
  try {
    var sheet = asegurarHoja(SHEET_HISTORIAL, HISTORIAL_COLUMNAS);
    sheet.appendRow([new Date(), celda(quien), celda(codigo), celda(nombre), celda(accion), celda(String(antes || "")), celda(String(despues || ""))]);
  } catch (err) {
    // El historial nunca puede tumbar una respuesta o una acción.
  }
}

function textoRespuesta(r) {
  if (!r) return "sin respuesta";
  var a = String(r.asistencia || r.data && r.data.asistencia || "");
  var n = Number(r.num_asistentes || r.data && r.data.num_asistentes || 0);
  return a === "si" ? "sí (" + n + ")" : a === "no" ? "no" : "sin respuesta";
}

// Llamada desde doPost después de guardar la respuesta de un invitado.
function registrarCambioRespuesta(codigo, nombre, previa, nueva) {
  var antes = textoRespuesta(previa ? previa.data : null);
  var despues = textoRespuesta(nueva);
  if (antes === despues) return;
  registrarHistorial("invitado", codigo, nombre, previa ? "cambió su respuesta" : "respondió", antes, despues);
  // Aviso a los novios cuando alguien que venía pasa a "no".
  if (previa && previa.data && previa.data.asistencia === "si" && nueva.asistencia === "no") {
    try {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
        "Boda A&K · " + nombre + " cambió su respuesta a NO",
        nombre + " (" + codigo + ") había confirmado y ahora respondió que no asistirá.\n\n" +
        "Si no fue ella/él, revisa el Historial en el panel.");
    } catch (err) {}
  }
}

function adminGuardarRespuesta(quien, data) {
  var codigo = normalizarCodigo(data.codigo);
  var guest = findGuest(codigo);
  if (!guest) throw new Error("ese invitado no existe");
  var asistencia = String(data.asistencia || "");
  if (asistencia !== "si" && asistencia !== "no") throw new Error("respuesta no válida");
  var max = 1 + guest.acompanantes_permitidos;
  var num = asistencia === "no" ? 0 : Math.max(1, Math.min(max, parseInt(data.num_asistentes, 10) || max));
  var previa = findRespuesta(codigo);
  upsertRespuesta(codigo, { codigo: codigo, nombre: String(guest.nombre).trim(), num_asistentes: num, asistencia: asistencia });
  registrarHistorial(quien, codigo, guest.nombre, "cargó la respuesta a mano", textoRespuesta(previa ? previa.data : null), textoRespuesta({ asistencia: asistencia, num_asistentes: num }));
  return { ok: true };
}

// Marca (o desmarca) a un invitado como "en duda". Se guarda la fecha en
// la columna "duda" de Invitados: si el invitado responde después por su
// link, su respuesta es más nueva y el panel deja de mostrarlo en duda.
function adminMarcarDuda(quien, data) {
  var codigo = normalizarCodigo(data.codigo);
  var sheet = requireSheet(SHEET_INVITADOS);
  var fila = buscarFilaPorClave(sheet, codigo);
  if (!fila) throw new Error("ese invitado no existe");
  var col = asegurarColumna(sheet, "duda");
  var marcar = data.duda === true || data.duda === "true";
  var ahora = new Date();
  sheet.getRange(fila, col).setValue(marcar ? ahora : "");
  if (marcar) sheet.getRange(fila, col).setNumberFormat(FORMATO_FECHA);
  registrarHistorial(quien, codigo, sheet.getRange(fila, 2).getValue(), marcar ? "marcó en duda" : "quitó la duda", "", "");
  return { ok: true, duda: marcar ? ahora.toISOString() : "" };
}

// Marca (o desmarca) a un invitado como "cancelable": alguien que se puede
// sacar de la lista si el aforo se llena. Columna "cancelable" de Invitados.
function adminMarcarCancelable(quien, data) {
  var codigo = normalizarCodigo(data.codigo);
  var sheet = requireSheet(SHEET_INVITADOS);
  var fila = buscarFilaPorClave(sheet, codigo);
  if (!fila) throw new Error("ese invitado no existe");
  var col = asegurarColumna(sheet, "cancelable");
  var marcar = data.cancelable === true || data.cancelable === "true";
  sheet.getRange(fila, col).setValue(marcar ? "sí" : "");
  registrarHistorial(quien, codigo, sheet.getRange(fila, 2).getValue(), marcar ? "marcó como cancelable" : "quitó de cancelables", "", "");
  return { ok: true, cancelable: marcar };
}

function esVerdadero(v) {
  return v === true || /^(s[ií]|x|true|1)$/i.test(String(v == null ? "" : v).trim());
}

// tipo_invitacion válido: "completa" (ceremonia + recepción), "ceremonia"
// (solo ceremonia) o "significativa" (sabemos que no podrán venir: ven
// toda la invitación, sin regalos ni confirmación, y con galería de fotos).
function tipoValido(v) {
  v = String(v == null ? "" : v).trim().toLowerCase();
  return v === "ceremonia" || v === "significativa" ? v : "completa";
}

function adminAsignarMesa(quien, data) {
  var codigo = normalizarCodigo(data.codigo);
  var sheet = requireSheet(SHEET_INVITADOS);
  var fila = buscarFilaPorClave(sheet, codigo);
  if (!fila) throw new Error("ese invitado no existe");
  var col = asegurarColumna(sheet, "mesa");
  var antes = String(sheet.getRange(fila, col).getValue() || "");
  var mesa = String(data.mesa || "").trim();
  // Las invitaciones "solo ceremonia" no van a la recepción: sin mesa.
  var tipoG = tipoValido(findGuest(codigo).tipo_invitacion);
  if (mesa && tipoG === "ceremonia") throw new Error("invitación solo a la ceremonia: no lleva mesa");
  if (mesa && tipoG === "significativa") throw new Error("invitación significativa: no lleva mesa");
  sheet.getRange(fila, col).setValue(celda(mesa));
  registrarHistorial(quien, codigo, sheet.getRange(fila, 2).getValue(), "asignó mesa", antes || "sin mesa", mesa || "sin mesa");
  return { ok: true };
}

// Reemplaza el plano completo de mesas (lo manda el panel al mover,
// crear, editar o borrar una mesa). Una mesa borrada deja a sus
// invitados "sin mesa".
function adminGuardarMesas(quien, data) {
  var mesas = Array.isArray(data.mesas) ? data.mesas : [];
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_ESPERA_MS);
  try {
    var sheet = asegurarHoja(SHEET_MESAS, MESAS_COLUMNAS);
    var anteriores = filasComoObjetos(sheet).map(function (m) { return String(m.id || "").trim(); }).filter(String);
    if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, MESAS_COLUMNAS.length).clearContent();
    var filas = mesas.slice(0, 200).map(function (m) {
      return [celda(String(m.id || "").slice(0, 40)), celda(String(m.nombre || "").slice(0, 60)),
        m.forma === "rectangular" ? "rectangular" : "redonda",
        Math.max(1, Math.min(40, parseInt(m.capacidad, 10) || 10)),
        Math.round(Number(m.x) || 0), Math.round(Number(m.y) || 0)];
    }).filter(function (f) { return f[0]; });
    if (filas.length) sheet.getRange(2, 1, filas.length, MESAS_COLUMNAS.length).setValues(filas);

    // Invitados de mesas que ya no existen quedan sin mesa.
    var vigentes = {};
    filas.forEach(function (f) { vigentes[f[0]] = true; });
    var borradas = anteriores.filter(function (id) { return !vigentes[id]; });
    if (borradas.length) {
      var inv = requireSheet(SHEET_INVITADOS);
      var col = columnaPorEncabezado(inv, "mesa");
      if (col && inv.getLastRow() > 1) {
        var rango = inv.getRange(2, col, inv.getLastRow() - 1, 1);
        // "m1" o repartida "m1:2,m3:1": se quitan solo las mesas borradas.
        var v = rango.getValues().map(function (r) {
          var partes = String(r[0] || "").split(",").filter(function (p) {
            return p.trim() && borradas.indexOf(p.split(":")[0].trim()) === -1;
          });
          return [partes.join(",")];
        });
        rango.setValues(v);
      }
      registrarHistorial(quien, "", "", "borró mesas", borradas.join(", "), "");
    }
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

// — agregar o editar un invitado desde el panel —
// Sin data.codigo: invitado nuevo, al final de Invitados, con un código
// armado del nombre (y sufijo aleatorio si los códigos ya lo tienen). Con
// data.codigo: edita esa fila (el código no cambia: es su link).
// Las columnas se ubican por encabezado; las fijas son A código, B
// nombre, C acompañantes y D tipo, igual que en el resto del script.
function slugCodigo(nombre) {
  return String(nombre || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "invitado";
}

function adminGuardarInvitado(quien, data) {
  var nombre = String(data.nombre || "").trim().slice(0, MAX_NOMBRE);
  if (!nombre) throw new Error("falta el nombre");
  var pases = Math.max(1, Math.min(10, parseInt(data.pases, 10) || 1));
  var tipo = tipoValido(data.tipo_invitacion);
  var grupo = String(data.grupo || "").trim().slice(0, 60);
  var prioridad = String(data.prioridad == null ? "" : data.prioridad).trim().slice(0, 10);
  var telefono = String(data.telefono || "").replace(/[^\d]/g, "").slice(0, 15);

  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_ESPERA_MS);
  try {
    var sheet = requireSheet(SHEET_INVITADOS);
    var cols = {
      grupo: asegurarColumna(sheet, "grupo"),
      prioridad: asegurarColumna(sheet, "prioridad"),
      telefono: asegurarColumna(sheet, "telefono"),
    };
    var codigo = normalizarCodigo(data.codigo), fila, antes = "";
    if (codigo) {
      fila = buscarFilaPorClave(sheet, codigo);
      if (!fila) throw new Error("ese invitado no existe");
      var v = sheet.getRange(fila, 1, 1, 4).getValues()[0];
      antes = v[1] + " · " + (1 + Number(v[2] || 0)) + " pases · " + (v[3] || "completa");
    } else {
      // código nuevo y único
      var base = slugCodigo(nombre), usados = mapaInvitados();
      codigo = base;
      if (PropertiesService.getScriptProperties().getProperty("sufijos_aplicados")) {
        var abc = "abcdefghjkmnpqrstuvwxyz23456789";
        do {
          var suf = "";
          for (var i = 0; i < 4; i++) suf += abc.charAt(Math.floor(Math.random() * abc.length));
          codigo = base + "-" + suf;
        } while (usados[codigo] || buscarFilaPorClave(sheet, codigo));
      } else {
        for (var n = 2; usados[codigo] || buscarFilaPorClave(sheet, codigo); n++) codigo = base + "-" + n;
      }
      fila = sheet.getLastRow() + 1;
      if (sheet.getMaxRows() < fila) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
      // Columnas con fórmula fila por fila (p. ej. los links armados): la
      // fila nueva las copia de la de arriba. Las ARRAYFORMULA del
      // encabezado se extienden solas y no se tocan.
      if (fila > 2) {
        var ultimaCol = sheet.getLastColumn();
        var arriba = sheet.getRange(fila - 1, 1, 1, ultimaCol).getFormulasR1C1()[0];
        arriba.forEach(function (f, j) {
          if (f && j > 3) sheet.getRange(fila, j + 1).setFormulaR1C1(f);
        });
      }
      sheet.getRange(fila, 1).setValue(codigo);
    }
    sheet.getRange(fila, 2, 1, 3).setValues([[celda(nombre), pases - 1, tipo]]);
    sheet.getRange(fila, cols.grupo).setValue(celda(grupo));
    sheet.getRange(fila, cols.prioridad).setValue(prioridad === "" ? "" : (isNaN(Number(prioridad)) ? celda(prioridad) : Number(prioridad)));
    // como texto, para que la hoja no le quite ceros ni lo vuelva número
    sheet.getRange(fila, cols.telefono).setNumberFormat("@").setValue(telefono);
  } finally {
    lock.releaseLock();
  }
  try { CacheService.getScriptCache().remove("invitados"); } catch (err) {}
  registrarHistorial(quien, codigo, nombre, antes ? "editó los datos del invitado" : "agregó un invitado",
    antes, nombre + " · " + pases + " pases · " + tipo);
  return { ok: true, codigo: codigo };
}

function adminMarcarAporte(quien, data) {
  var sheet = requireSheet(SHEET_APORTES);
  var fila = parseInt(data.fila, 10);
  if (!fila || fila < 2 || fila > sheet.getLastRow()) throw new Error("ese aporte no existe");
  var col = asegurarColumna(sheet, "estado");
  var estado = data.estado === "duplicado" ? "duplicado" : "";
  var antes = String(sheet.getRange(fila, col).getValue() || "");
  sheet.getRange(fila, col).setValue(estado);
  invalidarCacheRegalos();
  var fila1 = sheet.getRange(fila, 1, 1, 3).getValues()[0];
  registrarHistorial(quien, "", fila1[1], "marcó aporte a " + fila1[0] + " (S/ " + fila1[2] + ")", antes || "válido", estado || "válido");
  return { ok: true };
}

// — menú "Boda" en la hoja —
// Acciones de una sola vez, cada una con confirmación.
//
// Desde el editor de Apps Script (botón Ejecutar) Google no deja mostrar
// mensajes: getUi() falla. Las acciones que no borran nada siguen y dejan
// su resultado en el registro de ejecución; las que cambian o borran datos
// exigen correrse desde el menú, donde se puede pedir confirmación.
function uiOpcional() {
  try { return SpreadsheetApp.getUi(); } catch (err) { return null; }
}
function avisar(texto) {
  var ui = uiOpcional();
  if (ui) ui.alert(texto); else console.log(texto);
}
function exigirMenu() {
  var ui = uiOpcional();
  if (!ui) throw new Error("Ejecuta esta acción desde la hoja: menú Boda (así puede pedirte confirmación).");
  return ui;
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu("Boda")
    .addItem("Preparar el panel (columnas y pestañas)", "prepararPanel")
    .addItem("Crear claves del panel", "crearClavesAdmin")
    .addItem("Actualizar la pestaña Resumen y el estado de Invitados", "prepararHoja")
    .addSeparator()
    .addItem("Agregar sufijo aleatorio a los códigos", "agregarSufijoACodigos")
    .addItem("Borrar datos de prueba (respuestas, aportes, aperturas)", "borrarDatosDePrueba")
    .addItem("Reemplazar invitados con la pestaña Importar", "reemplazarInvitados")
    .addToUi();
}

function prepararPanel() {
  var inv = requireSheet(SHEET_INVITADOS);
  ["grupo", "prioridad", "telefono", "mesa", "cancelable"].forEach(function (c) { asegurarColumna(inv, c); });
  var ap = getSheet(SHEET_APORTES);
  if (ap) asegurarColumna(ap, "estado");
  asegurarHoja(SHEET_MESAS, MESAS_COLUMNAS);
  asegurarHoja(SHEET_HISTORIAL, HISTORIAL_COLUMNAS);
  avisar("Listo. Se agregaron las columnas y pestañas que faltaban (las que ya existían no se tocaron).");
}

function claveAleatoria(largo) {
  var abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789", s = "";
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Date.now());
  for (var i = 0; i < largo; i++) s += abc.charAt(((bytes[i % bytes.length] + 256) % 256 + i * 31) % abc.length);
  return s;
}

function crearClavesAdmin() {
  var ui = exigirMenu();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(PROP_ADMIN_CLAVES)) {
    var r = ui.alert("Ya existen claves", "Si creas claves nuevas, las anteriores dejan de funcionar. ¿Continuar?", ui.ButtonSet.YES_NO);
    if (r !== ui.Button.YES) return;
  }
  var claves = {};
  var andre = claveAleatoria(24), krisli = claveAleatoria(24);
  claves[andre] = "André";
  claves[krisli] = "Krisli";
  props.setProperty(PROP_ADMIN_CLAVES, JSON.stringify(claves));
  ui.alert("Claves del panel",
    "André:  " + andre + "\nKrisli:  " + krisli +
    "\n\nCópienlas ahora y guárdenlas en un lugar seguro (no se vuelven a mostrar). Cada uno entra al panel con la suya.",
    ui.ButtonSet.OK);
}

// Convierte "andre-leon" en "andre-leon-k7q2" en toda la columna de
// códigos, para que nadie pueda adivinar el link de otro invitado. Solo
// corre una vez (queda anotado en Propiedades). Hacerlo ANTES de enviar
// las invitaciones: los links viejos dejan de funcionar.
function agregarSufijoACodigos() {
  var ui = exigirMenu();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("sufijos_aplicados")) { ui.alert("Los códigos ya tienen sufijo. No se hizo nada."); return; }
  var r = ui.alert("Agregar sufijo a los códigos",
    "Cada código pasará de \"andre-leon\" a \"andre-leon-k7q2\". Los links actuales dejarán de funcionar, así que hazlo antes de enviar las invitaciones. ¿Continuar?",
    ui.ButtonSet.YES_NO);
  if (r !== ui.Button.YES) return;
  var sheet = requireSheet(SHEET_INVITADOS);
  var n = sheet.getLastRow() - 1;
  if (n < 1) return;
  var rango = sheet.getRange(2, 1, n, 1);
  var abc = "abcdefghjkmnpqrstuvwxyz23456789", usados = {};
  var v = rango.getValues().map(function (fila) {
    var c = String(fila[0]).trim();
    if (!c) return [fila[0]];
    var nuevo;
    do {
      var suf = "";
      for (var i = 0; i < 4; i++) suf += abc.charAt(Math.floor(Math.random() * abc.length));
      nuevo = c + "-" + suf;
    } while (usados[nuevo]);
    usados[nuevo] = true;
    return [nuevo];
  });
  rango.setValues(v);
  props.setProperty("sufijos_aplicados", new Date().toISOString());
  try { CacheService.getScriptCache().remove("invitados"); } catch (err) {}
  ui.alert("Listo: " + n + " códigos actualizados. Los links de la hoja se actualizan solos.");
}

function borrarDatosDePrueba() {
  var ui = exigirMenu();
  var r = ui.alert("Borrar datos de prueba",
    "Se borran TODAS las filas de Respuestas, Aportes e Historial, y las aperturas de Invitados. Los invitados, regalos y mesas se conservan. ¿Continuar?",
    ui.ButtonSet.YES_NO);
  if (r !== ui.Button.YES) return;
  [SHEET_RESPUESTAS, SHEET_APORTES, SHEET_HISTORIAL].forEach(function (nombre) {
    var s = getSheet(nombre);
    if (s && s.getLastRow() > 1) s.deleteRows(2, s.getLastRow() - 1);
  });
  var inv = requireSheet(SHEET_INVITADOS);
  if (inv.getLastRow() > 1 && inv.getMaxColumns() >= APERTURA_COL + 2) {
    inv.getRange(2, APERTURA_COL, inv.getLastRow() - 1, 3).clearContent();
  }
  invalidarCacheRegalos();
  ui.alert("Listo. Datos de prueba borrados.");
}

// — Reemplazar la lista de invitados —
// Para cargar una lista nueva de una vez sin pegar columna por columna en
// Invitados (donde hay columnas que se llenan solas y fórmulas por fila).
// Se pega la lista en una pestaña "Importar" con los encabezados
// nombre | pases | tipo_invitacion | grupo | prioridad, y esto la pasa a
// Invitados con un código nuevo por invitado. Borra las respuestas, las
// aperturas y las mesas asignadas, porque eran de los códigos anteriores:
// solo sirve ANTES de enviar las invitaciones.
var SHEET_IMPORTAR = "Importar";

function reemplazarInvitados() {
  var ui = exigirMenu();
  var imp = getSheet(SHEET_IMPORTAR);
  if (!imp || imp.getLastRow() < 2) {
    ui.alert("Primero crea una pestaña llamada \"Importar\" y pega ahí la lista, con su fila de encabezados.");
    return;
  }
  var enc = imp.getRange(1, 1, 1, imp.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var c = { nombre: enc.indexOf("nombre"), pases: enc.indexOf("pases"), tipo: enc.indexOf("tipo_invitacion"),
    grupo: enc.indexOf("grupo"), prioridad: enc.indexOf("prioridad") };
  if (c.nombre < 0 || c.pases < 0) { ui.alert("La pestaña Importar necesita al menos las columnas \"nombre\" y \"pases\"."); return; }

  var errores = [];
  var lista = imp.getRange(2, 1, imp.getLastRow() - 1, enc.length).getValues().map(function (r, i) {
    var nombre = String(r[c.nombre] || "").trim().replace(/\s+/g, " ").slice(0, MAX_NOMBRE);
    if (!nombre) return null;
    var pases = parseInt(r[c.pases], 10);
    if (!(pases >= 1 && pases <= 10)) errores.push("fila " + (i + 2) + " (" + nombre + "): pases debe ser de 1 a 10");
    return {
      nombre: nombre, pases: pases,
      tipo: c.tipo >= 0 ? tipoValido(r[c.tipo]) : "completa",
      grupo: c.grupo >= 0 ? String(r[c.grupo] || "").trim() : "",
      prioridad: c.prioridad >= 0 ? r[c.prioridad] : "",
    };
  }).filter(Boolean);
  if (errores.length) { ui.alert("No se cargó nada. Corrige esto en Importar:\n\n" + errores.slice(0, 15).join("\n")); return; }
  if (!lista.length) { ui.alert("La pestaña Importar está vacía."); return; }

  var inv = requireSheet(SHEET_INVITADOS);
  var viejas = Math.max(inv.getLastRow() - 1, 0);
  var r = ui.alert("Reemplazar invitados",
    "Se reemplazan los " + viejas + " invitados actuales por los " + lista.length + " de la pestaña Importar. " +
    "Todos reciben un código (link) nuevo y se borran las respuestas, las aperturas y las mesas asignadas. " +
    "Hazlo solo si todavía no enviaste las invitaciones. ¿Continuar?", ui.ButtonSet.YES_NO);
  if (r !== ui.Button.YES) return;

  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_ESPERA_MS);
  try {
    var cols = {
      grupo: asegurarColumna(inv, "grupo"), prioridad: asegurarColumna(inv, "prioridad"),
      telefono: asegurarColumna(inv, "telefono"), mesa: asegurarColumna(inv, "mesa"),
    };
    var n = lista.length;
    if (viejas > n) {
      inv.deleteRows(n + 2, viejas - n);
    } else if (n > viejas) {
      var faltan = n + 1 - inv.getMaxRows();
      if (faltan > 0) inv.insertRowsAfter(inv.getMaxRows(), faltan);
      // Columnas con fórmula fila por fila (p. ej. links armados): las
      // filas nuevas copian la de la última fila que había.
      if (viejas > 0) {
        inv.getRange(viejas + 1, 1, 1, inv.getLastColumn()).getFormulasR1C1()[0].forEach(function (f, j) {
          if (f && j > 3) inv.getRange(viejas + 2, j + 1, n - viejas, 1).setFormulaR1C1(f);
        });
      }
    }

    var abc = "abcdefghjkmnpqrstuvwxyz23456789", usados = {};
    var datos = lista.map(function (g) {
      var base = slugCodigo(g.nombre), codigo;
      do {
        var suf = "";
        for (var i = 0; i < 4; i++) suf += abc.charAt(Math.floor(Math.random() * abc.length));
        codigo = base + "-" + suf;
      } while (usados[codigo]);
      usados[codigo] = true;
      return [codigo, celda(g.nombre), g.pases - 1, g.tipo];
    });
    inv.getRange(2, 1, n, 4).setValues(datos);
    if (inv.getMaxColumns() >= APERTURA_COL + 2) inv.getRange(2, APERTURA_COL, n, 3).clearContent();
    inv.getRange(2, cols.grupo, n, 1).setValues(lista.map(function (g) { return [celda(g.grupo)]; }));
    inv.getRange(2, cols.prioridad, n, 1).setValues(lista.map(function (g) {
      var p = String(g.prioridad).trim();
      return [p === "" ? "" : (isNaN(Number(p)) ? celda(p) : Number(p))];
    }));
    inv.getRange(2, cols.telefono, n, 1).clearContent();
    inv.getRange(2, cols.mesa, n, 1).clearContent();

    var resp = getSheet(SHEET_RESPUESTAS);
    if (resp && resp.getLastRow() > 1) resp.deleteRows(2, resp.getLastRow() - 1);
    PropertiesService.getScriptProperties().setProperty("sufijos_aplicados", new Date().toISOString());
  } finally {
    lock.releaseLock();
  }
  try { CacheService.getScriptCache().remove("invitados"); } catch (err) {}
  registrarHistorial("menú", "", "", "reemplazó la lista de invitados", viejas + " invitados", lista.length + " invitados");
  ui.alert("Listo: " + lista.length + " invitados cargados con su link nuevo. Ya puedes borrar la pestaña Importar.");
}

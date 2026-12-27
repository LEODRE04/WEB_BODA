// admin.js — panel de administración de la boda (admin.html).
//
// Lee y escribe la misma hoja de Google que la invitación, a través del
// Apps Script (ver "PANEL DE ADMINISTRACIÓN" en docs/apps-script/Code.gs).
// Todo va por POST con la clave de quien entra; sin clave válida el
// backend no devuelve nada. Para desarrollar: server/dev_api.py con las
// claves prueba-andre / prueba-krisli.
(function () {
  "use strict";

  var W = window.WEDDING || {};
  var API = (W.rsvp && W.rsvp.apiUrl) || "";
  var CLAVE_KEY = "boda_admin_clave";
  var VISTA_KEY = "boda_admin_vista";

  var estado = {
    clave: leer(CLAVE_KEY),
    datos: null,
    vista: leer(VISTA_KEY) || "resumen",
    filtros: { q: "", grupo: "", estado: "", tipo: "", mesa: "" },
    filtrosMesa: { grupo: "", estado: "" },
    mesaSel: null,       // id de la mesa abierta en el plano
    elegido: null,       // código del invitado "en la mano" para soltar en una mesa
    editando: null,      // código con el formulario de respuesta abierto
    editandoDatos: null, // código con el formulario de datos abierto, o "nuevo"
  };

  // ————— utilidades —————
  function leer(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function guardar(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} }
  function $(sel, raiz) { return (raiz || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function soles(n) { return "S/ " + Math.round(Number(n) || 0).toLocaleString("es-PE"); }
  function fechaCorta(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString("es-PE", { day: "numeric", month: "short", timeZone: "America/Lima" }) + " " +
      d.toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit", timeZone: "America/Lima" });
  }
  function diaLima(iso) { return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Lima" }); }
  function toast(msg, error) {
    var t = $("#adm-toast");
    t.textContent = msg;
    t.classList.toggle("is-error", !!error);
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, 3200);
  }
  function sync(txt) { $("#adm-sync").textContent = txt || ""; }

  function api(accion, extra) {
    var body = { tipo: "admin", clave: estado.clave, accion: accion };
    for (var k in extra || {}) body[k] = extra[k];
    return fetch(API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" }, // sin preflight CORS, igual que el RSVP
      body: JSON.stringify(body),
    }).catch(function () {
      var e = new Error("sin conexión");
      e.conexion = true;
      throw e;
    }).then(function (r) {
      // Si Apps Script devuelve una página de error (HTML) en vez de JSON,
      // se dice así y no "sin conexión": son problemas distintos.
      return r.json().catch(function () { throw new Error("el servidor respondió algo inesperado (HTTP " + r.status + ")"); });
    }).then(function (res) {
      if (res && res.noAutorizado) { salir("Tu clave ya no es válida. Vuelve a ingresarla."); throw new Error("no autorizado"); }
      if (res && res.error) throw new Error(res.error);
      return res;
    });
  }

  // Mensaje del ingreso según qué falló: sin internet, o el servidor dijo algo.
  function mensajeDeError(err) {
    return err && err.conexion
      ? "No pudimos conectar. Revisa tu internet e intenta de nuevo."
      : "No se pudo cargar el panel: " + (err && err.message ? err.message : "error desconocido");
  }

  // ————— datos derivados —————
  // estado de cada invitado: confirmado / rechazado / leido / sin_abrir
  function estadoDe(g) {
    if (enDuda(g)) return "duda";
    if (g.respuesta && g.respuesta.asistencia === "si") return "confirmado";
    if (g.respuesta && g.respuesta.asistencia === "no") return "rechazado";
    return g.aperturas > 0 ? "leido" : "sin_abrir";
  }
  // "En duda" lo marcan ustedes desde el panel. Si el invitado responde
  // después por su link, su respuesta es más nueva y deja de estar en duda.
  function enDuda(g) {
    if (!g.duda) return false;
    var r = g.respuesta;
    var ultima = r ? Math.max(Date.parse(r.actualizado_en) || 0, Date.parse(r.enviado_en) || 0) : 0;
    return (Date.parse(g.duda) || 0) > ultima;
  }
  var ESTADOS = {
    confirmado: { txt: "Confirmó", cls: "ok" },
    duda: { txt: "En duda", cls: "duda" },
    rechazado: { txt: "No asiste", cls: "no" },
    leido: { txt: "Leyó, sin responder", cls: "leido" },
    sin_abrir: { txt: "Sin abrir", cls: "nada" },
  };
  // Lugares que ocupa en una mesa: lo confirmado si respondió que sí;
  // todos sus pases si aún no responde (reserva provisional); 0 si no viene.
  function asientosDe(g) {
    var e = estadoDe(g);
    if (g.tipo === "significativa") return 0;
    if (e === "confirmado") return g.respuesta.num_asistentes || 1;
    if (e === "rechazado") return 0;
    return g.pases;
  }
  // Solo quien va a la recepción se sienta en una mesa: las invitaciones
  // "solo ceremonia" no aparecen para sentar ni ocupan lugares.
  function vaARecepcion(g) { return g.tipo !== "ceremonia" && g.tipo !== "significativa"; }
  // "Significativa": sabemos que no podrán venir, pero les llega la
  // invitación (sin regalos ni confirmación). No cuentan en los totales.
  function esSignificativa(g) { return g.tipo === "significativa"; }
  function vaACeremonia(g) { return !esSignificativa(g); }
  var TIPOS = { completa: "Ceremonia y recepción", ceremonia: "Solo ceremonia", significativa: "Significativa" };
  function tipoTxt(g) { return TIPOS[g.tipo] || TIPOS.completa; }
  function mesaPorId(id) { return (estado.datos.mesas || []).filter(function (m) { return m.id === id; })[0] || null; }
  function nombreMesa(id) { var m = mesaPorId(id); return m ? m.nombre : ""; }
  // Una invitación puede sentarse entera en una mesa ("m1") o repartida
  // entre varias ("m1:2,m3:1" = 2 lugares en una y 1 en otra). Si después
  // confirma menos personas, el reparto se recorta desde la última mesa.
  function partesDe(g) {
    var v = String(g.mesa || "").trim();
    if (!v) return [];
    var total = asientosDe(g);
    if (v.indexOf(":") === -1) return [{ id: v, n: total }];
    var resto = total;
    return v.split(",").map(function (p) {
      var i = p.lastIndexOf(":");
      return { id: p.slice(0, i).trim(), n: Math.max(0, parseInt(p.slice(i + 1), 10) || 0) };
    }).filter(function (p) { return p.id; }).map(function (p) {
      var n = Math.min(p.n, resto);
      resto -= n;
      return { id: p.id, n: n };
    });
  }
  // Arma el valor guardado: sin dividir, la forma corta de siempre.
  function valorMesa(partes, total) {
    var juntas = [];
    partes.forEach(function (p) {
      if (!p.id || p.n <= 0) return;
      var ya = juntas.filter(function (x) { return x.id === p.id; })[0];
      if (ya) ya.n += p.n; else juntas.push({ id: p.id, n: p.n });
    });
    if (!juntas.length) return "";
    if (juntas.length === 1 && juntas[0].n >= total) return juntas[0].id;
    return juntas.map(function (p) { return p.id + ":" + p.n; }).join(",");
  }
  function asientosEn(g, idMesa) {
    return partesDe(g).filter(function (p) { return p.id === idMesa; }).reduce(function (s, p) { return s + p.n; }, 0);
  }
  function enMesa(g, idMesa) { return partesDe(g).some(function (p) { return p.id === idMesa; }); }
  function sentadosDe(g) { return partesDe(g).reduce(function (s, p) { return s + p.n; }, 0); }
  function porSentar(g) { return Math.max(0, asientosDe(g) - sentadosDe(g)); }
  function esDividida(g) { return partesDe(g).length > 1; }
  function textoMesas(g) {
    var partes = partesDe(g);
    if (partes.length === 1) return nombreMesa(partes[0].id);
    return partes.map(function (p) { return nombreMesa(p.id) + " (" + p.n + ")"; }).join(", ");
  }
  function ocupadosEn(idMesa) {
    return estado.datos.invitados.reduce(function (s, g) { return s + asientosEn(g, idMesa); }, 0);
  }
  function linkDe(g) {
    var base = estado.datos.urlInvitacion || (location.origin + location.pathname.replace(/[^/]*$/, ""));
    return base.replace(/\/?$/, "/") + "?codigo=" + encodeURIComponent(g.codigo);
  }
  // Recordatorio (enero 2027): link a recordatorio.html y el mensaje para
  // pegar en WhatsApp, distinto para quien va solo a la ceremonia.
  function linkRecordatorioDe(g) {
    var base = estado.datos.urlInvitacion || (location.origin + location.pathname.replace(/[^/]*$/, ""));
    return base.replace(/\/?(index\.html)?$/, "/") + "recordatorio.html?codigo=" + encodeURIComponent(g.codigo);
  }
  function mensajeRecordatorioDe(g) {
    var link = linkRecordatorioDe(g);
    if (g.tipo === "ceremonia") {
      return [
        "¡Hola! 😊",
        "¡Ya falta muy poquito para nuestra boda! ❤️ Estamos muy felices de poder compartir este día tan especial con ustedes.",
        "Queríamos pedirles que nos confirmen por aquí su asistencia a la ceremonia del *9 de enero*.",
        "También queremos recordarles que será una celebración exclusivamente para adultos, por lo que en esta ocasión no contaremos con niños. ¡Muchas gracias por comprenderlo!",
        "Les dejamos nuevamente el enlace de nuestra boda, donde encontrarán la hora, la ubicación y todos los detalles:",
        "🔗 " + link,
        "¡Será una alegría contar con ustedes en este día tan especial!",
        "*André y Krisli*",
      ].join("\n\n");
    }
    return [
      "¡Hola! 😊",
      "¡Ya falta muy poquito para nuestra boda! ❤️ Estamos muy felices de poder compartir este día tan especial con ustedes.",
      "Queríamos pedirles que nos confirmen por aquí su asistencia para el *9 de enero*.",
      "Aprovechamos para recordarles que será una celebración exclusivamente para adultos, por lo que en esta ocasión no contaremos con niños. ¡Gracias por comprenderlo!",
      "Después de la ceremonia tendremos una recepción. Recuerden que, por temas de aforo, esta es solo para un grupo de invitados. En su invitación personalizada podrán consultar la cantidad de pases que tienen asignados.",
      "Les dejamos nuevamente el enlace con todos los detalles, su pase y las ubicaciones:",
      "🔗 " + link,
      "¡Muchas gracias por acompañarnos! Estamos muy emocionados de celebrar con ustedes. ❤️",
      "*André y Krisli*",
    ].join("\n\n");
  }
  function whatsappDe(g) {
    var texto = "Hola " + g.nombre + ", te recordamos confirmar tu asistencia a nuestra boda. Aquí está tu invitación: " +
      linkDe(g) + " — André y Krisli";
    var tel = (g.telefono || "").replace(/\D/g, "");
    if (tel && tel.length === 9) tel = "51" + tel; // celular peruano sin código de país
    return "https://wa.me/" + (tel || "") + "?text=" + encodeURIComponent(texto);
  }
  function grupos() {
    var vistos = {};
    estado.datos.invitados.forEach(function (g) { if (g.grupo) vistos[g.grupo] = true; });
    return Object.keys(vistos).sort();
  }

  // ————— ingreso —————
  function mostrarLogin(msg) {
    $("#adm-app").hidden = true;
    $("#adm-login").hidden = false;
    var err = $("#adm-login-error");
    err.textContent = msg || "";
    err.hidden = !msg;
    setTimeout(function () { $("#adm-clave").focus(); }, 50);
  }
  function salir(msg) {
    estado.clave = "";
    estado.datos = null;
    guardar(CLAVE_KEY, "");
    mostrarLogin(msg);
  }
  $("#adm-login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var btn = $("#adm-login-btn");
    estado.clave = $("#adm-clave").value.trim();
    btn.disabled = true;
    btn.textContent = "Entrando…";
    cargar().then(function () {
      guardar(CLAVE_KEY, estado.clave);
      $("#adm-clave").value = "";
    }).catch(function (err) {
      if (err.message !== "no autorizado") mostrarLogin(mensajeDeError(err));
    }).finally(function () {
      btn.disabled = false;
      btn.textContent = "Entrar";
    });
  });
  $("#adm-salir").addEventListener("click", function () { salir(); });
  $("#adm-refrescar").addEventListener("click", function () { cargar(); });

  function cargar() {
    sync("Cargando…");
    return api("datos").then(function (d) {
      estado.datos = d;
      $("#adm-login").hidden = true;
      $("#adm-app").hidden = false;
      $("#adm-quien").textContent = "Hola, " + d.quien;
      medirHeader();
      sync("Actualizado " + new Date().toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit" }));
      render();
    }).catch(function (err) {
      sync("");
      if (err.message !== "no autorizado" && estado.datos) toast("No se pudo actualizar: " + err.message, true);
      throw err;
    });
  }

  // ————— navegación —————
  $("#adm-tabs").addEventListener("click", function (e) {
    var b = e.target.closest("[data-vista]");
    if (!b) return;
    estado.vista = b.getAttribute("data-vista");
    guardar(VISTA_KEY, estado.vista);
    render();
    $("#adm-vista").focus({ preventScroll: true });
  });

  function render() {
    if (!estado.datos) return;
    [].forEach.call(document.querySelectorAll("#adm-tabs [data-vista]"), function (b) {
      var activo = b.getAttribute("data-vista") === estado.vista;
      b.setAttribute("aria-selected", activo ? "true" : "false");
      b.classList.toggle("is-activo", activo);
    });
    // Aviso mientras los códigos no tengan el sufijo aleatorio. Solo cuando
    // el backend lo informa explícitamente (false); uno viejo no lo manda.
    var aviso = estado.datos.sufijosAplicados === false && (estado.vista === "resumen" || estado.vista === "invitados")
      ? '<p class="adm-aviso adm-aviso-alerta"><b>Los links todavía no tienen el sufijo de seguridad.</b> Antes de enviar las invitaciones, en la hoja: menú <b>Boda › Agregar sufijo aleatorio a los códigos</b>. Luego toca "Actualizar" aquí.</p>'
      : "";
    var vistas = { resumen: vistaResumen, invitados: vistaInvitados, mesas: vistaMesas, entrada: vistaEntrada, regalos: vistaRegalos, historial: vistaHistorial };
    (vistas[estado.vista] || vistaResumen)($("#adm-vista"));
    if (aviso) $("#adm-vista").insertAdjacentHTML("afterbegin", aviso);
  }

  // ————— RESUMEN —————
  function vistaResumen(el) {
    var inv = estado.datos.invitados.filter(vaACeremonia);
    var sig = estado.datos.invitados.filter(esSignificativa);
    var sigPersonas = sig.reduce(function (s, g) { return s + g.pases; }, 0);
    var sigAbrieron = sig.filter(function (g) { return g.aperturas > 0; }).length;
    var c = { confirmado: 0, duda: 0, rechazado: 0, leido: 0, sin_abrir: 0 };
    inv.forEach(function (g) { c[estadoDe(g)]++; });
    var total = inv.length || 1;
    var respondieron = c.confirmado + c.rechazado;
    var dias = Math.max(0, Math.ceil((new Date(estado.datos.cierre).getTime() - Date.now()) / 86400000));
    var recepcion = inv.filter(vaARecepcion);
    var cer = personasDe(inv), rec = personasDe(recepcion);
    var asignados = recepcion.filter(function (g) { return estadoDe(g) === "confirmado"; })
      .reduce(function (s, g) { return s + sentadosDe(g); }, 0);
    var aportes = estado.datos.aportes.filter(function (a) { return a.estado !== "duplicado"; });
    var aportado = aportes.reduce(function (s, a) { return s + a.monto; }, 0);

    // De cada pase de las invitaciones que ya respondieron, ¿qué parte
    // confirmó? Con eso se estima cuántos de los pendientes vendrán.
    var resp = inv.filter(function (g) { var e = estadoDe(g); return e === "confirmado" || e === "rechazado"; });
    var pasesResp = resp.reduce(function (s, g) { return s + g.pases; }, 0);
    var tasa = resp.length >= 5 && pasesResp ? personasDe(resp).confirmados / pasesResp : null;

    var kpis = [
      ["Respondieron", Math.round(respondieron / total * 100) + "%", respondieron + " de " + inv.length + " invitaciones"],
      ["Sin responder", c.leido + c.sin_abrir + c.duda, (c.duda ? c.duda + " en duda · " : "") + c.sin_abrir + " ni abrieron el link", { estado: c.duda ? "duda" : c.leido ? "leido" : "sin_abrir" }],
      ["Cierre RSVP", dias + (dias === 1 ? " día" : " días"), "26 de diciembre"],
      ["Sentados", asignados + "/" + rec.confirmados, "confirmados de la recepción con mesa"],
      ["Regalos", soles(aportado), aportes.length + " aportes"],
    ];

    var porGrupo = grupos().map(function (gr) {
      var del = inv.filter(function (g) { return g.grupo === gr; });
      var k = { confirmado: 0, duda: 0, rechazado: 0, leido: 0, sin_abrir: 0 };
      del.forEach(function (g) { k[estadoDe(g)]++; });
      return { grupo: gr, total: del.length, k: k, p: personasDe(del) };
    });

    var prioridades = {};
    inv.forEach(function (g) { var p = String(g.prioridad || "").trim() || "Sin prioridad"; (prioridades[p] = prioridades[p] || []).push(g); });
    var filasPrio = Object.keys(prioridades).sort(function (a, b) { return a === "Sin prioridad" ? 1 : b === "Sin prioridad" ? -1 : a.localeCompare(b, "es", { numeric: true }); })
      .map(function (p) {
        var lista = prioridades[p], r = personasDe(lista.filter(vaARecepcion));
        return { p: p, inv: lista.length, todos: personasDe(lista), rec: r };
      });

    // respuestas por día, últimos 21 días
    var conteo = {};
    inv.forEach(function (g) { if (g.respuesta && g.respuesta.enviado_en) { var d = diaLima(g.respuesta.enviado_en); conteo[d] = (conteo[d] || 0) + 1; } });
    var dias21 = [];
    for (var i = 20; i >= 0; i--) {
      var d = new Date(Date.now() - i * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Lima" });
      dias21.push({ d: d, n: conteo[d] || 0 });
    }
    var maxN = Math.max(1, Math.max.apply(null, dias21.map(function (x) { return x.n; })));

    function barra(k) {
      return '<div class="adm-barra" role="img" aria-label="' + k.confirmado + ' confirmaron, ' + k.duda + ' en duda, ' + k.rechazado + ' no asisten, ' + k.leido + ' leyeron, ' + k.sin_abrir + ' sin abrir">' +
        ["confirmado", "duda", "leido", "sin_abrir", "rechazado"].map(function (e) {
          return k[e] ? '<span class="is-' + ESTADOS[e].cls + '" style="flex:' + k[e] + '"></span>' : "";
        }).join("") + '</div>';
    }
    // Barra en personas: confirmadas, pendientes, no vienen, lugares sin usar.
    function barraPersonas(r) {
      var partes = [["ok", r.confirmados], ["duda", r.duda], ["leido", r.leido], ["nada", r.sin_abrir], ["no", r.no], ["menos", r.menos]];
      return '<div class="adm-barra adm-barra-alta" role="img" aria-label="' + r.confirmados + ' confirmadas, ' + r.pendientes + ' por confirmar, ' + (r.no + r.menos) + ' no vienen">' +
        partes.map(function (x) { return x[1] ? '<span class="is-' + x[0] + '" style="flex:' + x[1] + '"></span>' : ""; }).join("") + '</div>';
    }
    function fila(cls, txt, n, signo, filtro, extra) {
      var dato = filtro ? ' data-filtro="' + esc(JSON.stringify(filtro)) + '"' : "";
      return '<li class="adm-libro-fila' + (filtro ? " is-link" : "") + '"' + dato + '>' +
        '<span>' + (cls ? '<i class="is-' + cls + '"></i>' : "") + esc(txt) + (extra ? ' <small>' + esc(extra) + '</small>' : "") + '</span>' +
        '<b>' + (signo || "") + n + '</b></li>';
    }
    function evento(titulo, r, tipo, invs, etiquetaTotal) {
      var estimado = tasa === null ? null : r.confirmados + Math.round(r.pendientes * tasa);
      return '<section class="adm-card adm-evento">' +
        '<div class="adm-evento-cab"><h2>' + titulo + '</h2><small>' + invs + (invs === 1 ? " invitación" : " invitaciones") + '</small></div>' +
        '<div class="adm-evento-total"><strong>' + r.maximo + '</strong><span>' + etiquetaTotal + '<br><small>' + r.confirmados + ' confirmadas · ' + r.pendientes + ' por confirmar</small></span></div>' +
        (r.cancelables
          ? '<p class="adm-cancelables is-link" data-filtro="' + esc(JSON.stringify({ estado: "cancelable", tipo: tipo })) + '">De ' + r.maximo + ', <b>' + r.cancelables + '</b> ' + (r.cancelables === 1 ? "es cancelable" : "son cancelables") + ' · <b>' + (r.maximo - r.cancelables) + '</b> sin ellas</p>'
          : "") +
        barraPersonas(r) +
        '<ul class="adm-libro">' +
          fila("", "Invitados en teoría", r.teoria, "", tipo ? { tipo: tipo } : {}, "todos los pases") +
          fila("no", "No asisten", r.no, "−", { estado: "rechazado", tipo: tipo }) +
          (r.menos ? fila("menos", "Confirmaron con menos pases", r.menos, "−", { estado: "menos", tipo: tipo }) : "") +
          (r.extra ? fila("", "Confirmaron más personas que pases", r.extra, "+", { estado: "mas", tipo: tipo }) : "") +
          '<li class="adm-libro-fila is-total"><span>' + esc(etiquetaTotal) + '</span><b>' + r.maximo + '</b></li>' +
          fila("ok", "Confirmadas", r.confirmados, "", { estado: "confirmado", tipo: tipo }) +
          fila("duda", "En duda", r.duda, "", { estado: "duda", tipo: tipo }) +
          fila("leido", "Leyeron, sin responder", r.leido, "", { estado: "leido", tipo: tipo }) +
          fila("nada", "Sin abrir", r.sin_abrir, "", { estado: "sin_abrir", tipo: tipo }) +
          (r.cancelables ? fila("cancel", "Cancelables si se llena el aforo", r.cancelables, "", { estado: "cancelable", tipo: tipo }, "incluidas arriba") : "") +
        '</ul>' +
        (estimado !== null && r.pendientes
          ? '<p class="adm-estimado">Estimado: <b>≈ ' + estimado + '</b> personas si los pendientes responden como hasta ahora (' + Math.round(tasa * 100) + '% de los pases confirmados).</p>'
          : "") +
      '</section>';
    }

    el.innerHTML =
      '<div class="adm-eventos">' +
        evento("Recepción", rec, "completa", recepcion.length, "Platos a contar") +
        evento("Ceremonia", cer, "presencial", inv.length, "Personas como máximo") +
      '</div>' +
      (sig.length
        ? '<section class="adm-card adm-significativas is-link" data-filtro="' + esc(JSON.stringify({ tipo: "significativa" })) + '">' +
            '<div class="adm-evento-cab"><h2>Invitaciones significativas</h2><small>no vendrán · no cuentan en los totales</small></div>' +
            '<p><b>' + sig.length + '</b> ' + (sig.length === 1 ? "invitación" : "invitaciones") + ' · ' + sigPersonas + (sigPersonas === 1 ? " persona" : " personas") + ' · <b>' + sigAbrieron + '</b> ya ' + (sigAbrieron === 1 ? "la abrió" : "la abrieron") + '</p>' +
          '</section>'
        : "") +
      '<section class="adm-kpis">' + kpis.map(function (k) {
        var dato = k[3] ? ' data-filtro="' + esc(JSON.stringify(k[3])) + '"' : "";
        return '<div class="adm-kpi' + (k[3] ? " is-link" : "") + '"' + dato + '><span>' + esc(k[0]) + '</span><strong>' + esc(k[1]) + '</strong><small>' + esc(k[2]) + '</small></div>';
      }).join("") + '</section>' +
      '<section class="adm-card"><h2>Avance de invitaciones</h2>' + barra(c) +
        '<ul class="adm-leyenda">' + ["confirmado", "duda", "leido", "sin_abrir", "rechazado"].map(function (e) {
          return '<li><i class="is-' + ESTADOS[e].cls + '"></i>' + ESTADOS[e].txt + ' <b>' + c[e] + '</b></li>';
        }).join("") + '</ul></section>' +
      '<section class="adm-card"><h2>Por grupo <small>personas</small></h2>' + (porGrupo.length ? '<div class="adm-grupos">' + porGrupo.map(function (p) {
        var resp = p.k.confirmado + p.k.rechazado;
        return '<button type="button" class="adm-grupo" data-grupo="' + esc(p.grupo) + '"><span class="adm-grupo-nombre">' + esc(p.grupo) + '</span>' +
          '<span class="adm-grupo-num">' + resp + '/' + p.total + ' respondieron</span>' + barraPersonas(p.p) +
          '<span class="adm-grupo-det">' + p.p.confirmados + ' vienen · ' + p.p.pendientes + ' por confirmar' + (p.p.duda ? ' (' + p.p.duda + ' en duda)' : '') + ' · ' + p.p.no + ' no</span></button>';
      }).join("") + '</div>' : '<p class="adm-vacio">Agrega la columna "grupo" en la hoja de Invitados para ver el avance por grupo.</p>') + '</section>' +
      (filasPrio.length > 1 || (filasPrio[0] && filasPrio[0].p !== "Sin prioridad")
        ? '<section class="adm-card"><h2>Por prioridad <small>útil si hay que ajustar la lista</small></h2><div class="adm-tabla-scroll"><table class="adm-tabla">' +
            '<thead><tr><th>Prioridad</th><th>Invitaciones</th><th>Personas en teoría</th><th>Confirmadas</th><th>Por confirmar</th><th>No asisten</th><th>Platos (máx.)</th></tr></thead><tbody>' +
            filasPrio.map(function (f) {
              return '<tr><td>' + esc(f.p) + '</td><td>' + f.inv + '</td><td>' + f.todos.teoria + '</td><td>' + f.todos.confirmados + '</td><td>' + f.todos.pendientes + '</td><td>' + f.todos.no + '</td><td>' + f.rec.maximo + '</td></tr>';
            }).join("") + '</tbody></table></div></section>'
        : "") +
      '<section class="adm-card"><h2>Respuestas por día <small>últimos 21 días</small></h2><div class="adm-dias">' +
        dias21.map(function (x) {
          return '<div class="adm-dia" title="' + x.d + ': ' + x.n + '"><em>' + (x.n || "") + '</em><span style="height:' + (x.n / maxN * 100) + '%"></span><small>' + x.d.slice(8) + '</small></div>';
        }).join("") + '</div></section>';

    function irAInvitados(filtros) {
      estado.filtros = Object.assign({ q: "", grupo: "", estado: "", tipo: "", mesa: "" }, filtros);
      estado.vista = "invitados";
      guardar(VISTA_KEY, "invitados");
      render();
    }
    [].forEach.call(el.querySelectorAll("[data-grupo]"), function (b) {
      b.addEventListener("click", function () { irAInvitados({ grupo: b.getAttribute("data-grupo") }); });
    });
    [].forEach.call(el.querySelectorAll("[data-filtro]"), function (b) {
      b.setAttribute("role", "button");
      b.setAttribute("tabindex", "0");
      function ir() { irAInvitados(JSON.parse(b.getAttribute("data-filtro"))); }
      b.addEventListener("click", ir);
      b.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ir(); } });
    });
  }

  // Personas de un conjunto de invitaciones, por estado. "teoria" son todos
  // los pases; "maximo" descuenta a quienes no vienen y los pases que no se
  // usaron al confirmar con menos personas.
  function personasDe(lista) {
    var r = { teoria: 0, confirmados: 0, duda: 0, leido: 0, sin_abrir: 0, no: 0, menos: 0, extra: 0, cancelables: 0 };
    lista.forEach(function (g) {
      var e = estadoDe(g);
      r.teoria += g.pases;
      // Cancelables: personas que todavía cuentan en el máximo (confirmadas
      // o por confirmar) y que se pueden sacar si se llena el aforo.
      if (g.cancelable && e !== "rechazado") r.cancelables += e === "confirmado" ? (g.respuesta.num_asistentes || 1) : g.pases;
      if (e === "confirmado") {
        var n = g.respuesta.num_asistentes || 1;
        r.confirmados += n;
        if (n < g.pases) r.menos += g.pases - n; else r.extra += n - g.pases;
      } else if (e === "rechazado") r.no += g.pases;
      else r[e] += g.pases;
    });
    r.pendientes = r.duda + r.leido + r.sin_abrir;
    r.maximo = r.confirmados + r.pendientes;
    return r;
  }

  // ————— INVITADOS —————
  function filtrados() {
    var f = estado.filtros, q = f.q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    return estado.datos.invitados.filter(function (g) {
      if (q && (g.nombre + " " + g.codigo).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").indexOf(q) === -1) return false;
      if (f.grupo && g.grupo !== f.grupo) return false;
      if (f.estado === "cancelable") {
        if (!g.cancelable || estadoDe(g) === "rechazado") return false;
      } else if (f.estado === "menos" || f.estado === "mas") {
        if (estadoDe(g) !== "confirmado") return false;
        var n = g.respuesta.num_asistentes || 1;
        if (f.estado === "menos" ? n >= g.pases : n <= g.pases) return false;
      } else if (f.estado && estadoDe(g) !== f.estado) return false;
      if (f.tipo === "presencial") { if (!vaACeremonia(g)) return false; }
      else if (f.tipo && g.tipo !== f.tipo) return false;
      if (f.mesa === "sin" && !(vaARecepcion(g) && porSentar(g) > 0)) return false;
      if (f.mesa === "con" && !g.mesa) return false;
      return true;
    }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, "es"); });
  }

  function opciones(lista, actual, todos) {
    return '<option value="">' + esc(todos) + '</option>' + lista.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o;
      return '<option value="' + esc(v) + '"' + (v === actual ? " selected" : "") + '>' + esc(t) + '</option>';
    }).join("");
  }

  function vistaInvitados(el) {
    var f = estado.filtros;
    el.innerHTML =
      '<div class="adm-mesas-barra">' +
        '<p class="adm-nota">Los cambios se guardan en la pestaña Invitados de la hoja.</p>' +
        '<div class="adm-fila">' +
          '<button type="button" class="adm-btn" id="inv-excel">Descargar Excel</button>' +
          '<button type="button" class="adm-btn adm-btn-primary" id="inv-agregar">+ Agregar invitado</button>' +
        '</div>' +
      '</div>' +
      '<div id="inv-nuevo">' + (estado.editandoDatos === "nuevo" ? formDatos(null) : "") + '</div>' +
      '<datalist id="dl-grupos">' + grupos().map(function (g) { return '<option value="' + esc(g) + '">'; }).join("") + '</datalist>' +
      '<div class="adm-filtros">' +
        '<input type="search" id="f-q" placeholder="Buscar por nombre" value="' + esc(f.q) + '" aria-label="Buscar invitado">' +
        '<select id="f-grupo" aria-label="Grupo">' + opciones(grupos(), f.grupo, "Todos los grupos") + '</select>' +
        '<select id="f-estado" aria-label="Estado">' + opciones(Object.keys(ESTADOS).map(function (k) { return [k, ESTADOS[k].txt]; }).concat([["menos", "Confirmó con menos pases"], ["mas", "Confirmó con más pases"], ["cancelable", "Cancelables"]]), f.estado, "Todos los estados") + '</select>' +
        '<select id="f-tipo" aria-label="Tipo de invitación">' + opciones([["presencial", "Van a la ceremonia (sin significativas)"], ["completa", "Ceremonia y recepción"], ["ceremonia", "Solo ceremonia"], ["significativa", "Significativas"]], f.tipo, "Todo tipo") + '</select>' +
        '<select id="f-mesa" aria-label="Mesa">' + opciones([["sin", "Sin mesa"], ["con", "Con mesa"]], f.mesa, "Con y sin mesa") + '</select>' +
      '</div>' +
      '<p class="adm-cuenta" id="inv-cuenta"></p>' +
      '<div class="adm-lista" id="inv-lista"></div>';

    ["q", "grupo", "estado", "tipo", "mesa"].forEach(function (k) {
      var input = $("#f-" + k, el);
      input.addEventListener(k === "q" ? "input" : "change", function () { f[k] = input.value; pintarLista(); });
    });
    pintarLista();

    function pintarLista() {
      var lista = filtrados();
      var personas = lista.reduce(function (s, g) { return s + asientosDe(g); }, 0);
      $("#inv-cuenta", el).textContent = lista.length + (lista.length === 1 ? " invitación" : " invitaciones") + " · " + personas + " lugares";
      var mesas = estado.datos.mesas.map(function (m) { return [m.id, m.nombre]; });
      $("#inv-lista", el).innerHTML = lista.length ? lista.map(function (g) {
        var e = estadoDe(g), r = g.respuesta;
        var editando = estado.editando === g.codigo;
        return '<article class="adm-inv" data-codigo="' + esc(g.codigo) + '">' +
          '<div class="adm-inv-main">' +
            '<div class="adm-inv-nombre">' + esc(g.nombre) + '</div>' +
            '<div class="adm-inv-meta">' + esc([g.grupo, tipoTxt(g), g.pases + (g.pases === 1 ? " pase" : " pases")].filter(String).join(" · ")) + '</div>' +
            '<div class="adm-inv-meta">' + (g.aperturas ? "Abrió " + g.aperturas + (g.aperturas === 1 ? " vez" : " veces") + " · última " + esc(fechaCorta(g.ultima_apertura)) : "No abrió el link") +
              (r && r.enviado_en ? " · respondió " + esc(fechaCorta(r.actualizado_en || r.enviado_en)) : "") + '</div>' +
          '</div>' +
          '<span class="adm-chips"><span class="adm-chip is-' + ESTADOS[e].cls + '">' + ESTADOS[e].txt + (e === "confirmado" ? " · " + r.num_asistentes + (r.num_asistentes < g.pases ? " de " + g.pases : "") : "") + '</span>' +
            (g.cancelable && vaACeremonia(g) ? '<span class="adm-chip is-cancel">Cancelable</span>' : "") + '</span>' +
          (vaARecepcion(g)
            ? '<label class="adm-inv-mesa"><span>Mesa</span><select data-accion="mesa"' + (e === "rechazado" ? " disabled" : "") + '>' +
                opciones((esDividida(g) || porSentar(g) && g.mesa ? [[g.mesa, "Repartida: " + textoMesas(g) + (porSentar(g) ? " · faltan " + porSentar(g) : "")]] : []).concat(mesas), g.mesa, "Sin mesa") + '</select></label>'
            : '<span class="adm-inv-mesa">' + (esSignificativa(g) ? "Sin mesa · no vendrá" : "Sin mesa · solo ceremonia") + '</span>') +
          '<div class="adm-inv-acciones">' +
            '<button type="button" class="adm-btn adm-btn-mini" data-accion="copiar">Copiar link</button>' +
            (vaACeremonia(g) && e !== "rechazado"
              ? '<button type="button" class="adm-btn adm-btn-mini" data-accion="copiar-recordatorio">Copiar recordatorio</button>' +
                '<button type="button" class="adm-btn adm-btn-mini" data-accion="copiar-link-recordatorio">Link del recordatorio</button>'
              : "") +
            (e !== "confirmado" && e !== "rechazado" && vaACeremonia(g) ? '<a class="adm-btn adm-btn-mini" target="_blank" rel="noopener" href="' + esc(whatsappDe(g)) + '">Recordar por WhatsApp</a>' : "") +
            (vaACeremonia(g) || r ? '<button type="button" class="adm-btn adm-btn-mini" data-accion="editar" aria-expanded="' + editando + '">' + (r ? "Editar respuesta" : "Cargar respuesta") + '</button>' : "") +
            (vaACeremonia(g)
              ? '<button type="button" class="adm-btn adm-btn-mini" data-accion="duda" aria-pressed="' + (e === "duda") + '">' + (e === "duda" ? "Quitar duda" : "Marcar en duda") + '</button>' +
                '<button type="button" class="adm-btn adm-btn-mini" data-accion="cancelable" aria-pressed="' + !!g.cancelable + '">' + (g.cancelable ? "Quitar cancelable" : "Marcar cancelable") + '</button>'
              : "") +
            '<button type="button" class="adm-btn adm-btn-mini" data-accion="datos" aria-expanded="' + (estado.editandoDatos === g.codigo) + '">Editar datos</button>' +
          '</div>' +
          (editando ? formRespuesta(g) : "") +
          (estado.editandoDatos === g.codigo ? formDatos(g) : "") +
        '</article>';
      }).join("") : '<p class="adm-vacio">No hay invitados con esos filtros.</p>';
    }

    function formRespuesta(g) {
      var r = g.respuesta || {};
      var nums = [];
      for (var i = 1; i <= g.pases; i++) nums.push([String(i), String(i)]);
      return '<form class="adm-form-resp" data-accion="guardar-resp">' +
        '<label><input type="radio" name="asis" value="si"' + (r.asistencia === "si" ? " checked" : "") + '> Sí asiste</label>' +
        '<label><input type="radio" name="asis" value="no"' + (r.asistencia === "no" ? " checked" : "") + '> No asiste</label>' +
        '<label>Personas <select name="num">' + nums.map(function (n) { return '<option' + (String(r.num_asistentes || g.pases) === n[0] ? " selected" : "") + '>' + n[0] + '</option>'; }).join("") + '</select></label>' +
        '<button type="submit" class="adm-btn adm-btn-primary adm-btn-mini">Guardar</button>' +
        '<button type="button" class="adm-btn adm-btn-mini" data-accion="cancelar">Cancelar</button>' +
        '<p class="adm-nota adm-form-resp-nota">Hasta ' + g.pases + (g.pases === 1 ? " pase" : " pases") + '. Para permitir más personas, cambia los pases en "Editar datos".</p>' +
      '</form>';
    }

    // Formulario de datos del invitado (nuevo o existente). El código del
    // link no se edita: lo genera el backend y es el que ya recibió.
    function formDatos(g) {
      var d = g || { nombre: "", pases: 1, tipo: "completa", grupo: estado.filtros.grupo || "", prioridad: "", telefono: "" };
      return '<form class="adm-form-datos" data-accion="guardar-datos"' + (g ? ' data-cod="' + esc(g.codigo) + '"' : "") + '>' +
        (g ? "" : '<h2>Nuevo invitado</h2>') +
        '<label class="adm-campo-ancho">Nombre como aparecerá en la invitación <input name="nombre" required maxlength="120" value="' + esc(d.nombre) + '" placeholder="Ej.: Familia Rodríguez"></label>' +
        '<label>Pases <input name="pases" type="number" min="1" max="10" value="' + esc(d.pases) + '"></label>' +
        '<label>Invitación <select name="tipo">' + Object.keys(TIPOS).map(function (t) {
          return '<option value="' + t + '"' + ((TIPOS[d.tipo] ? d.tipo : "completa") === t ? " selected" : "") + '>' + TIPOS[t] + (t === "significativa" ? " (no vendrá)" : "") + '</option>';
        }).join("") + '</select></label>' +
        '<label>Grupo <input name="grupo" list="dl-grupos" maxlength="60" value="' + esc(d.grupo) + '" placeholder="Ej.: Familia Novia"></label>' +
        '<label>Prioridad <input name="prioridad" maxlength="10" value="' + esc(d.prioridad) + '" placeholder="0, 1, 2…"></label>' +
        '<label>Teléfono <input name="telefono" inputmode="tel" maxlength="20" value="' + esc(d.telefono) + '" placeholder="987654321"></label>' +
        '<div class="adm-fila adm-campo-ancho"><button type="submit" class="adm-btn adm-btn-primary adm-btn-mini">' + (g ? "Guardar cambios" : "Agregar") + '</button>' +
        '<button type="button" class="adm-btn adm-btn-mini" data-accion="cerrar-datos">Cancelar</button></div>' +
      '</form>';
    }

    function guardarDatos(form) {
      var codigo = form.getAttribute("data-cod") || "";
      var val = function (n) { return form.querySelector('[name="' + n + '"]').value; };
      // "tipo_invitacion" y no "tipo": "tipo" ya es el campo que le dice al
      // backend que la consulta es del panel ("admin").
      var datos = { codigo: codigo, nombre: val("nombre").trim(), pases: Number(val("pases")) || 1, tipo_invitacion: val("tipo"),
        grupo: val("grupo").trim(), prioridad: val("prioridad").trim(), telefono: val("telefono") };
      if (!datos.nombre) { toast("Escribe el nombre.", true); return; }
      if (codigo) {
        var g = invitado(codigo);
        if (g && g.mesa && datos.tipo_invitacion !== "completa") datos.quitarMesa = true;
      }
      var btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      sync("Guardando…");
      api("guardarInvitado", datos).then(function (res) {
        estado.editandoDatos = null;
        if (datos.quitarMesa) return api("asignarMesa", { codigo: codigo, mesa: "" }).then(function () { return res; });
        return res;
      }).then(function (res) {
        toast(codigo ? "Datos de " + datos.nombre + " guardados." : datos.nombre + " agregado. Su link ya está listo.");
        if (!codigo) estado.filtros = { q: datos.nombre, grupo: "", estado: "", tipo: "", mesa: "" };
        return cargar();
      }).catch(function (err) {
        btn.disabled = false;
        sync("");
        toast("No se pudo guardar: " + err.message, true);
      });
    }

    $("#inv-excel", el).addEventListener("click", descargarExcelInvitados);
    $("#inv-agregar", el).addEventListener("click", function () {
      estado.editandoDatos = estado.editandoDatos === "nuevo" ? null : "nuevo";
      render();
      var primero = $("#inv-nuevo input", el);
      if (primero) primero.focus();
    });
    $("#inv-nuevo", el).addEventListener("submit", function (e) { e.preventDefault(); guardarDatos(e.target); });
    $("#inv-nuevo", el).addEventListener("click", function (e) {
      if (e.target.closest('[data-accion="cerrar-datos"]')) { estado.editandoDatos = null; render(); }
    });

    var lista = $("#inv-lista", el);
    lista.addEventListener("click", function (e) {
      var art = e.target.closest("[data-codigo]");
      var b = e.target.closest("[data-accion]");
      if (!art || !b) return;
      var g = invitado(art.getAttribute("data-codigo"));
      var accion = b.getAttribute("data-accion");
      if (accion === "copiar") {
        copiar(linkDe(g));
      } else if (accion === "copiar-recordatorio") {
        copiar(mensajeRecordatorioDe(g), "Recordatorio copiado" + (g.tipo === "ceremonia" ? " (solo ceremonia)." : " (ceremonia y recepción)."));
      } else if (accion === "copiar-link-recordatorio") {
        copiar(linkRecordatorioDe(g), "Link del recordatorio copiado.");
      } else if (accion === "duda") {
        var marcar = estadoDe(g) !== "duda";
        b.disabled = true;
        sync("Guardando…");
        api("marcarDuda", { codigo: g.codigo, duda: marcar }).then(function (res) {
          g.duda = marcar ? (res.duda || new Date().toISOString()) : "";
          toast(g.nombre + (marcar ? " quedó en duda." : " ya no está en duda."));
          sync("Guardado");
          pintarLista();
        }).catch(function (err) {
          b.disabled = false;
          sync("");
          toast("No se pudo guardar: " + (/acci[oó]n/i.test(err.message) ? "falta actualizar el Apps Script (nueva versión)." : err.message), true);
        });
      } else if (accion === "cancelable") {
        var marcarC = !g.cancelable;
        b.disabled = true;
        sync("Guardando…");
        api("marcarCancelable", { codigo: g.codigo, cancelable: marcarC }).then(function () {
          g.cancelable = marcarC;
          toast(g.nombre + (marcarC ? " quedó como cancelable." : " ya no es cancelable."));
          sync("Guardado");
          pintarLista();
        }).catch(function (err) {
          b.disabled = false;
          sync("");
          toast("No se pudo guardar: " + (/acci[oó]n/i.test(err.message) ? "falta actualizar el Apps Script (nueva versión)." : err.message), true);
        });
      } else if (accion === "editar") {
        estado.editando = estado.editando === g.codigo ? null : g.codigo;
        pintarLista();
      } else if (accion === "cancelar") {
        estado.editando = null;
        pintarLista();
      } else if (accion === "datos") {
        estado.editandoDatos = estado.editandoDatos === g.codigo ? null : g.codigo;
        pintarLista();
      } else if (accion === "cerrar-datos") {
        estado.editandoDatos = null;
        pintarLista();
      }
    });
    lista.addEventListener("change", function (e) {
      var sel = e.target.closest('select[data-accion="mesa"]');
      if (!sel) return;
      var g = invitado(sel.closest("[data-codigo]").getAttribute("data-codigo"));
      asignarMesa(g, sel.value);
    });
    lista.addEventListener("submit", function (e) {
      var formDatosEl = e.target.closest('[data-accion="guardar-datos"]');
      if (formDatosEl) { e.preventDefault(); guardarDatos(formDatosEl); return; }
      var form = e.target.closest('[data-accion="guardar-resp"]');
      if (!form) return;
      e.preventDefault();
      var g = invitado(form.closest("[data-codigo]").getAttribute("data-codigo"));
      var asis = form.querySelector('input[name="asis"]:checked');
      if (!asis) { toast("Elige si asiste o no.", true); return; }
      var num = asis.value === "no" ? 0 : Number(form.querySelector('select[name="num"]').value);
      sync("Guardando…");
      api("guardarRespuesta", { codigo: g.codigo, asistencia: asis.value, num_asistentes: num }).then(function () {
        g.respuesta = { asistencia: asis.value, num_asistentes: num, enviado_en: (g.respuesta && g.respuesta.enviado_en) || new Date().toISOString(), actualizado_en: new Date().toISOString() };
        estado.editando = null;
        toast("Respuesta de " + g.nombre + " guardada.");
        sync("Guardado");
        pintarLista();
      }).catch(function (err) { sync(""); toast("No se pudo guardar: " + err.message, true); });
    });
  }

  function invitado(codigo) { return estado.datos.invitados.filter(function (g) { return g.codigo === codigo; })[0]; }

  function copiar(texto, aviso) {
    (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject()).then(function () {
      toast(aviso || "Link copiado.");
    }).catch(function () { window.prompt("Copia el texto:", texto); });
  }

  function asignarMesa(g, idMesa) {
    if (idMesa && !vaARecepcion(g)) {
      toast(g.nombre + " tiene invitación solo a la ceremonia: no se le asigna mesa.", true);
      return Promise.resolve();
    }
    var antes = g.mesa;
    g.mesa = idMesa;
    sync("Guardando…");
    if (estado.vista === "mesas") render();
    return api("asignarMesa", { codigo: g.codigo, mesa: idMesa }).then(function () {
      sync("Guardado");
    }).catch(function (err) {
      g.mesa = antes;
      sync("");
      toast("No se pudo asignar la mesa: " + err.message, true);
      render();
    });
  }

  // Sienta en esa mesa a los que de la invitación aún no tienen lugar
  // (todos, si no estaba en ninguna).
  function sentarEn(g, idMesa) {
    var faltan = porSentar(g) || (g.mesa ? 0 : asientosDe(g));
    if (!faltan) { toast(g.nombre + " ya tiene a todos sentados.", true); return Promise.resolve(); }
    return asignarMesa(g, valorMesa(partesDe(g).concat([{ id: idMesa, n: faltan }]), asientosDe(g)));
  }
  // Cambia cuántos de la invitación se sientan en esa mesa; los que salen
  // quedan "por sentar" para llevarlos a otra.
  function cambiarEnMesa(g, idMesa, n) {
    var partes = partesDe(g).map(function (p) { return { id: p.id, n: p.id === idMesa ? 0 : p.n }; });
    partes.push({ id: idMesa, n: n });
    // conserva el orden: la mesa editada en su lugar
    var orden = partesDe(g).map(function (p) { return p.id; });
    partes = partes.filter(function (p) { return p.n > 0; }).sort(function (a, b) { return orden.indexOf(a.id) - orden.indexOf(b.id); });
    return asignarMesa(g, valorMesa(partes, asientosDe(g)));
  }
  function quitarDeMesa(g, idMesa) {
    return asignarMesa(g, valorMesa(partesDe(g).filter(function (p) { return p.id !== idMesa; }), asientosDe(g)));
  }

  // ————— MESAS —————
  // Plano de 1000 × 650 (coordenadas guardadas en la hoja). En pantallas
  // angostas se desplaza horizontalmente.
  var PLANO_W = 1000, PLANO_H = 650;
  function tamMesa(m) {
    if (m.forma === "rectangular") return { w: Math.max(110, 50 + m.capacidad * 11), h: 70 };
    var d = Math.max(80, 50 + m.capacidad * 5);
    return { w: d, h: d };
  }

  var guardarMesasTimer = null;
  function guardarMesas() {
    sync("Guardando…");
    clearTimeout(guardarMesasTimer);
    guardarMesasTimer = setTimeout(function () {
      api("guardarMesas", { mesas: estado.datos.mesas }).then(function () { sync("Guardado"); })
        .catch(function (err) { sync(""); toast("No se pudo guardar el plano: " + err.message, true); });
    }, 600);
  }

  // Filtros del plano: por grupo y por respuesta. Acotan la lista "Sin
  // mesa" y atenúan en el plano las mesas sin nadie que cumpla el filtro.
  function cumpleFiltroMesa(g) {
    var f = estado.filtrosMesa, e = estadoDe(g);
    if (f.grupo && g.grupo !== f.grupo) return false;
    if (f.estado === "confirmado" && e !== "confirmado") return false;
    if (f.estado === "pendiente" && (e === "confirmado" || e === "rechazado")) return false;
    return true;
  }
  function hayFiltroMesa() { return !!(estado.filtrosMesa.grupo || estado.filtrosMesa.estado); }

  function vistaMesas(el) {
    var mesas = estado.datos.mesas;
    var fm = estado.filtrosMesa;
    var sinMesa = estado.datos.invitados.filter(function (g) { return porSentar(g) > 0 && vaARecepcion(g) && estadoDe(g) !== "rechazado" && cumpleFiltroMesa(g); })
      .sort(function (a, b) {
        var ea = estadoDe(a) === "confirmado" ? 0 : 1, eb = estadoDe(b) === "confirmado" ? 0 : 1;
        return ea - eb || a.nombre.localeCompare(b.nombre, "es");
      });
    var capacidad = mesas.reduce(function (s, m) { return s + m.capacidad; }, 0);
    var sentados = estado.datos.invitados.reduce(function (s, g) { return s + sentadosDe(g); }, 0);
    var sel = estado.mesaSel ? mesaPorId(estado.mesaSel) : null;

    el.innerHTML =
      '<div class="adm-mesas-barra">' +
        '<p><b>' + mesas.length + '</b> mesas · <b>' + sentados + '</b>/' + capacidad + ' lugares ocupados · <b>' + sinMesa.length + '</b> invitaciones sin mesa' + (hayFiltroMesa() ? " con este filtro" : "") + '</p>' +
        '<p class="adm-leyenda"><i class="adm-asiento is-ocupado"></i> Confirmado <i class="adm-asiento is-ocupado is-pendiente"></i> Sin confirmar <i class="adm-asiento"></i> Libre</p>' +
        '<button type="button" class="adm-btn adm-btn-primary" id="mesa-nueva">+ Agregar mesa</button>' +
      '</div>' +
      '<div class="adm-filtros adm-filtros-mesas">' +
        '<select id="fm-grupo" aria-label="Filtrar por grupo">' + opciones(grupos(), fm.grupo, "Todos los grupos") + '</select>' +
        '<select id="fm-estado" aria-label="Filtrar por respuesta">' + opciones([["confirmado", "Confirmaron"], ["pendiente", "Sin responder"]], fm.estado, "Confirmados y sin responder") + '</select>' +
        (hayFiltroMesa() ? '<button type="button" class="adm-link" id="fm-limpiar">Quitar filtros</button>' : "") +
      '</div>' +
      (estado.elegido ? '<p class="adm-aviso">Toca una mesa para sentar a <b>' + esc(invitado(estado.elegido).nombre) + '</b>. <button type="button" class="adm-link" id="soltar">Cancelar</button></p>' : "") +
      '<div class="adm-mesas-layout">' +
        '<div class="adm-plano-wrap"><div class="adm-plano" id="plano" style="width:' + PLANO_W + 'px;height:' + PLANO_H + 'px">' +
          (mesas.length ? mesas.map(dibujoMesa).join("") : '<p class="adm-plano-vacio">Agrega la primera mesa y arrástrala a su lugar.</p>') +
        '</div></div>' +
        '<aside class="adm-mesas-lado">' + (sel ? panelMesa(sel) : panelSinMesa(sinMesa)) + '</aside>' +
      '</div>';

    $("#mesa-nueva", el).addEventListener("click", function () {
      var n = mesas.length + 1;
      var m = { id: "m" + Date.now().toString(36), nombre: "Mesa " + n, forma: "redonda", capacidad: 10,
        x: 120 + ((n - 1) % 6) * 150, y: 110 + Math.floor((n - 1) / 6) * 170 % (PLANO_H - 150) };
      mesas.push(m);
      estado.mesaSel = m.id;
      guardarMesas();
      render();
    });
    var soltar = $("#soltar", el);
    if (soltar) soltar.addEventListener("click", function () { estado.elegido = null; render(); });
    ["grupo", "estado"].forEach(function (k) {
      $("#fm-" + k, el).addEventListener("change", function (e) { fm[k] = e.target.value; render(); });
    });
    var limpiar = $("#fm-limpiar", el);
    if (limpiar) limpiar.addEventListener("click", function () { estado.filtrosMesa = { grupo: "", estado: "" }; render(); });

    ajustarEscala(el);
    activarPlano($("#plano", el));
    activarLado($(".adm-mesas-lado", el));
  }

  // El plano mide 1000 × 650 y se achica para entrar entero en su espacio
  // (nunca se agranda). En celular se queda en un mínimo legible y se
  // desplaza de lado.
  var escala = 1;
  function ajustarEscala(el) {
    var wrap = $(".adm-plano-wrap", el), plano = $("#plano", el);
    if (!wrap || !plano) return;
    escala = Math.max(0.55, Math.min(1, wrap.clientWidth / PLANO_W));
    // zoom (no transform): achica también el espacio que ocupa, así no
    // queda una barra de desplazamiento hacia un hueco vacío.
    plano.style.zoom = escala;
  }
  // Las pestañas se pegan justo debajo del encabezado, que en celular
  // puede ocupar una o dos líneas.
  function medirHeader() {
    var h = $(".adm-header");
    if (h && h.offsetHeight) document.documentElement.style.setProperty("--alto-header", h.offsetHeight + "px");
  }
  window.addEventListener("resize", function () {
    medirHeader();
    if (estado.vista === "mesas") ajustarEscala($("#adm-vista"));
  });

  function dibujoMesa(m) {
    var t = tamMesa(m), ocup = ocupadosEn(m.id);
    var invs = estado.datos.invitados.filter(function (g) { return enMesa(g, m.id); });
    // Puntos llenos: primero los confirmados; los que aún no confirman, en amarillo.
    var conf = invs.filter(function (g) { return estadoDe(g) === "confirmado"; })
      .reduce(function (s, g) { return s + asientosEn(g, m.id); }, 0);
    var estadoMesa = ocup > m.capacidad ? "is-excedida" : ocup === m.capacidad ? "is-llena" : "";
    // puntos de los asientos alrededor (llenos = ocupados)
    var puntos = "";
    for (var i = 0; i < m.capacidad; i++) {
      var px, py;
      if (m.forma === "rectangular") {
        var porLado = Math.ceil(m.capacidad / 2), lado = i < porLado ? 0 : 1, j = lado ? i - porLado : i;
        var cuantos = lado ? m.capacidad - porLado : porLado;
        px = (j + 1) / (cuantos + 1) * 100;
        py = lado ? 100 + 16 / t.h * 100 : -16 / t.h * 100;
      } else {
        var ang = (i / m.capacidad) * Math.PI * 2 - Math.PI / 2;
        px = 50 + Math.cos(ang) * (50 + 12 / t.w * 100);
        py = 50 + Math.sin(ang) * (50 + 12 / t.h * 100);
      }
      puntos += '<i class="adm-asiento' + (i < conf ? " is-ocupado" : i < ocup ? " is-ocupado is-pendiente" : "") + '" style="left:' + px.toFixed(1) + '%;top:' + py.toFixed(1) + '%"></i>';
    }
    // Con un filtro activo, los que lo cumplen van primero y en negrita, y
    // la mesa sin ninguno se atenúa.
    var filtro = hayFiltroMesa();
    var cumplen = filtro ? invs.filter(cumpleFiltroMesa) : invs;
    if (filtro) invs = cumplen.concat(invs.filter(function (g) { return !cumpleFiltroMesa(g); }));
    var nombres = invs.slice(0, 6).map(function (g) {
      var n = asientosEn(g, m.id);
      var txt = esc(g.nombre.split(" ").slice(0, 2).join(" ")) + (n > 1 ? " ×" + n : "");
      return filtro && cumpleFiltroMesa(g) ? "<b>" + txt + "</b>" : txt;
    });
    if (invs.length > 6) nombres.push("+" + (invs.length - 6) + " más");
    if (filtro && !cumplen.length) estadoMesa += " is-atenuada";
    return '<div class="adm-mesa ' + (m.forma === "rectangular" ? "is-rect " : "") + estadoMesa + (estado.mesaSel === m.id ? " is-sel" : "") + '" data-mesa="' + esc(m.id) + '" ' +
      'style="left:' + m.x + 'px;top:' + m.y + 'px;width:' + t.w + 'px;height:' + t.h + 'px" tabindex="0" role="button" aria-label="' + esc(m.nombre) + ', ' + ocup + ' de ' + m.capacidad + ' lugares">' +
      puntos +
      '<span class="adm-mesa-nombre">' + esc(m.nombre) + '</span><span class="adm-mesa-cap">' + ocup + '/' + m.capacidad + '</span>' +
      (nombres.length ? '<span class="adm-mesa-gente">' + nombres.join("<br>") + '</span>' : "") +
    '</div>';
  }

  function activarPlano(plano) {
    if (!plano) return;
    var arr = null;
    plano.addEventListener("pointerdown", function (e) {
      var nodo = e.target.closest("[data-mesa]");
      if (!nodo) return;
      var m = mesaPorId(nodo.getAttribute("data-mesa"));
      arr = { nodo: nodo, m: m, x0: e.clientX, y0: e.clientY, mx: m.x, my: m.y, movio: false };
      nodo.setPointerCapture(e.pointerId);
    });
    plano.addEventListener("pointermove", function (e) {
      if (!arr) return;
      var dx = (e.clientX - arr.x0) / escala, dy = (e.clientY - arr.y0) / escala;
      if (!arr.movio && Math.abs(dx) + Math.abs(dy) < 5) return;
      arr.movio = true;
      var t = tamMesa(arr.m);
      arr.m.x = Math.max(t.w / 2 + 14, Math.min(PLANO_W - t.w / 2 - 14, arr.mx + dx));
      arr.m.y = Math.max(t.h / 2 + 18, Math.min(PLANO_H - t.h / 2 - 18, arr.my + dy));
      arr.nodo.style.left = arr.m.x + "px";
      arr.nodo.style.top = arr.m.y + "px";
    });
    function soltar() {
      if (!arr) return;
      var a = arr;
      arr = null;
      if (a.movio) { guardarMesas(); return; }
      // un toque (sin arrastrar): sentar al elegido o abrir la mesa
      if (estado.elegido) {
        var g = invitado(estado.elegido);
        estado.elegido = null;
        estado.mesaSel = a.m.id;
        sentarEn(g, a.m.id).then(render);
        render();
      } else {
        estado.mesaSel = estado.mesaSel === a.m.id ? null : a.m.id;
        render();
      }
    }
    plano.addEventListener("pointerup", soltar);
    plano.addEventListener("pointercancel", function () { arr = null; });
    plano.addEventListener("keydown", function (e) {
      var nodo = e.target.closest("[data-mesa]");
      if (nodo && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        estado.mesaSel = nodo.getAttribute("data-mesa");
        render();
      }
    });
    // arrastrar un invitado desde la lista (computadora)
    plano.addEventListener("dragover", function (e) { if (e.target.closest("[data-mesa]")) e.preventDefault(); });
    plano.addEventListener("drop", function (e) {
      var nodo = e.target.closest("[data-mesa]");
      var codigo = e.dataTransfer.getData("text/plain");
      if (!nodo || !codigo) return;
      e.preventDefault();
      estado.elegido = null;
      sentarEn(invitado(codigo), nodo.getAttribute("data-mesa")).then(render);
    });
  }

  // En la lista "Sin mesa" (m vacío) o dentro de la mesa m. En la mesa,
  // una invitación de 2 o más trae un selector para dejar ahí solo a
  // algunos y llevar al resto a otra mesa.
  function chipInvitado(g, m) {
    var e = estadoDe(g), total = asientosDe(g), faltan = porSentar(g);
    var lugares;
    if (m) {
      var aqui = asientosEn(g, m.id), otras = partesDe(g).filter(function (p) { return p.id !== m.id; });
      lugares = total > 1 ? aqui + " de " + total + " aquí" : total + (total === 1 ? " lugar" : " lugares");
      if (otras.length) lugares += " · " + otras.map(function (p) { return p.n + " en " + nombreMesa(p.id); }).join(", ");
      if (faltan) lugares += " · " + faltan + " sin mesa";
    } else {
      lugares = sentadosDe(g) ? faltan + " de " + total + " sin mesa · " + textoMesas(g)
                              : total + (total === 1 ? " lugar" : " lugares");
    }
    var selector = "";
    if (m && total > 1) {
      var max = asientosEn(g, m.id) + faltan, ops = "";
      for (var i = 1; i <= max; i++) ops += '<option value="' + i + '"' + (i === asientosEn(g, m.id) ? " selected" : "") + '>' + i + '</option>';
      selector = '<label class="adm-persona-cuantos" title="Cuántos se sientan en esta mesa"><select data-accion="cuantos" aria-label="Personas de ' + esc(g.nombre) + ' en esta mesa">' + ops + '</select></label>';
    }
    return '<li class="adm-persona" draggable="' + (!m) + '" data-codigo="' + esc(g.codigo) + '">' +
      '<span><b>' + esc(g.nombre) + '</b><small>' + esc([g.grupo, lugares, e === "confirmado" ? "" : "sin confirmar"].filter(String).join(" · ")) + '</small></span>' +
      selector +
      (m ? '<button type="button" class="adm-link" data-accion="quitar">Quitar</button>'
         : '<button type="button" class="adm-link" data-accion="elegir">' + (estado.elegido === g.codigo ? "Elegido" : "Sentar") + '</button>') +
    '</li>';
  }

  function panelSinMesa(lista) {
    return '<h2>Sin mesa</h2><p class="adm-nota">Arrastra un nombre a una mesa, o toca "Sentar" y luego la mesa. Para repartir una invitación entre mesas, ábrela en su mesa y elige cuántos se quedan ahí; el resto vuelve aquí.</p>' +
      (lista.length ? '<ul class="adm-personas">' + lista.map(function (g) { return chipInvitado(g, null); }).join("") + '</ul>'
                    : '<p class="adm-vacio">Todos tienen mesa.</p>');
  }

  function panelMesa(m) {
    var invs = estado.datos.invitados.filter(function (g) { return enMesa(g, m.id); });
    var ocup = ocupadosEn(m.id);
    return '<div class="adm-mesa-edicion">' +
      '<button type="button" class="adm-link" data-accion="cerrar-mesa">← Ver invitados sin mesa</button>' +
      '<label>Nombre <input data-campo="nombre" value="' + esc(m.nombre) + '" maxlength="60"></label>' +
      '<div class="adm-fila">' +
        '<label>Forma <select data-campo="forma"><option value="redonda"' + (m.forma !== "rectangular" ? " selected" : "") + '>Redonda</option><option value="rectangular"' + (m.forma === "rectangular" ? " selected" : "") + '>Rectangular</option></select></label>' +
        '<label>Lugares <input data-campo="capacidad" type="number" min="1" max="40" value="' + m.capacidad + '"></label>' +
      '</div>' +
      '<p class="' + (ocup > m.capacidad ? "adm-error" : "adm-nota") + '">' + ocup + ' de ' + m.capacidad + ' lugares ocupados' + (ocup > m.capacidad ? " — se pasa de su capacidad" : "") + '</p>' +
      (invs.length ? '<ul class="adm-personas">' + invs.map(function (g) { return chipInvitado(g, m); }).join("") + '</ul>' : '<p class="adm-vacio">Mesa vacía.</p>') +
      '<button type="button" class="adm-btn adm-btn-peligro adm-btn-mini" data-accion="borrar-mesa">Borrar mesa</button>' +
    '</div>';
  }

  function activarLado(lado) {
    lado.addEventListener("dragstart", function (e) {
      var li = e.target.closest("[data-codigo]");
      if (li) e.dataTransfer.setData("text/plain", li.getAttribute("data-codigo"));
    });
    lado.addEventListener("click", function (e) {
      var b = e.target.closest("[data-accion]");
      if (!b) return;
      var accion = b.getAttribute("data-accion");
      var li = b.closest("[data-codigo]");
      var m = estado.mesaSel ? mesaPorId(estado.mesaSel) : null;
      if (accion === "elegir") {
        var c = li.getAttribute("data-codigo");
        estado.elegido = estado.elegido === c ? null : c;
        render();
      } else if (accion === "quitar" && m) {
        quitarDeMesa(invitado(li.getAttribute("data-codigo")), m.id).then(render);
        render();
      } else if (accion === "cerrar-mesa") {
        estado.mesaSel = null;
        render();
      } else if (accion === "borrar-mesa" && m) {
        var gente = estado.datos.invitados.filter(function (g) { return enMesa(g, m.id); });
        if (!window.confirm("¿Borrar " + m.nombre + "?" + (gente.length ? " " + gente.length + " invitaciones quedarán sin mesa." : ""))) return;
        // Las repartidas conservan sus otras mesas.
        gente.forEach(function (g) { if (esDividida(g)) quitarDeMesa(g, m.id); else g.mesa = ""; });
        estado.datos.mesas = estado.datos.mesas.filter(function (x) { return x.id !== m.id; });
        estado.mesaSel = null;
        guardarMesas();
        render();
      }
    });
    lado.addEventListener("change", function (e) {
      if (e.target.getAttribute("data-accion") === "cuantos") {
        var mm = estado.mesaSel ? mesaPorId(estado.mesaSel) : null;
        var gg = invitado(e.target.closest("[data-codigo]").getAttribute("data-codigo"));
        if (mm && gg) cambiarEnMesa(gg, mm.id, parseInt(e.target.value, 10)).then(render);
        return;
      }
      var campo = e.target.getAttribute("data-campo");
      var m = estado.mesaSel ? mesaPorId(estado.mesaSel) : null;
      if (!campo || !m) return;
      var v = e.target.value;
      if (campo === "capacidad") v = Math.max(1, Math.min(40, parseInt(v, 10) || m.capacidad));
      m[campo] = v;
      guardarMesas();
      render();
    });
  }

  // ————— ENTRADA —————
  function vistaEntrada(el) {
    var conf = estado.datos.invitados.filter(function (g) { return estadoDe(g) === "confirmado"; })
      .sort(function (a, b) { return a.nombre.localeCompare(b.nombre, "es"); });
    var personas = conf.reduce(function (s, g) { return s + g.respuesta.num_asistentes; }, 0);
    el.innerHTML =
      '<div class="adm-mesas-barra no-imprimir">' +
        '<p><b>' + conf.length + '</b> invitaciones confirmadas · <b>' + personas + '</b> personas</p>' +
        '<div class="adm-fila">' +
          '<button type="button" class="adm-btn adm-btn-primary" id="ent-csv">Descargar lista de entrada</button>' +
          '<button type="button" class="adm-btn" id="ent-imprimir">Imprimir</button>' +
          '<button type="button" class="adm-btn adm-btn-ghost" id="ent-todos">Descargar Excel de invitados</button>' +
        '</div>' +
      '</div>' +
      '<section class="adm-entrada" id="entrada-lista">' +
        '<h2 class="solo-imprimir">Lista de entrada · Boda de André &amp; Krisli · ' + personas + ' personas</h2>' +
        (conf.length ? '<table><thead><tr><th class="adm-check"></th><th>Nombre</th><th>Personas</th><th>Mesa</th><th>Grupo</th><th>Invitación</th></tr></thead><tbody>' +
          conf.map(function (g) {
            return '<tr><td class="adm-check">☐</td><td>' + esc(g.nombre) + '</td><td>' + g.respuesta.num_asistentes + '</td><td>' + esc(textoMesas(g) || "—") + '</td><td>' + esc(g.grupo) + '</td><td>' + esc(tipoTxt(g)) + '</td></tr>';
          }).join("") + '</tbody></table>' : '<p class="adm-vacio">Todavía nadie confirmó.</p>') +
      '</section>';

    $("#ent-csv", el).addEventListener("click", function () {
      descargarCsv("Lista-de-entrada.csv", ["Nombre", "Personas", "Mesa", "Grupo", "Invitación", "Llegó"], conf.map(function (g) {
        return [g.nombre, g.respuesta.num_asistentes, textoMesas(g), g.grupo, tipoTxt(g), ""];
      }));
    });
    $("#ent-todos", el).addEventListener("click", descargarExcelInvitados);
    $("#ent-imprimir", el).addEventListener("click", function () { window.print(); });
  }

  // CSV con ";" y BOM: así Excel en español lo abre en columnas y con tildes.
  function descargarCsv(nombre, encabezado, filas) {
    var celda = function (v) { v = String(v == null ? "" : v); return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var texto = "﻿" + [encabezado].concat(filas).map(function (f) { return f.map(celda).join(";"); }).join("\r\n");
    guardarArchivo(nombre, texto, "text/csv;charset=utf-8");
  }

  function guardarArchivo(nombre, contenido, tipo) {
    var url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    var a = document.createElement("a");
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ————— EXCEL DE INVITADOS —————
  // Trae los datos de la hoja justo antes de armar el archivo: si no se
  // pueden actualizar, no descarga (sería una lista vieja sin avisar).
  var descargandoExcel = false;
  function descargarExcelInvitados() {
    if (descargandoExcel) return;
    descargandoExcel = true;
    cargar().then(function () {
      var hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });
      guardarArchivo("Invitados-boda-" + hoy + ".xlsx", xlsxInvitados(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      toast("Excel descargado con los datos de este momento.");
    }).catch(function (err) {
      if (err.message !== "no autorizado") toast("No se descargó el Excel: no se pudieron actualizar los datos.", true);
    }).finally(function () { descargandoExcel = false; });
  }

  function xlsxInvitados() {
    var columnas = [["Nombre", 34], ["Grupo", 20], ["Prioridad", 10], ["Invitación", 23], ["Pases", 7], ["Estado", 20], ["Cancelable", 11],
      ["Personas confirmadas", 12], ["Respondió el", 17], ["Última actualización", 17], ["Mesa", 16], ["Teléfono", 14],
      ["Veces que abrió", 10], ["Última apertura", 17], ["Código", 26], ["Link", 60]];
    var filas = estado.datos.invitados.slice().sort(function (a, b) {
      return a.nombre.localeCompare(b.nombre, "es");
    }).map(function (g) {
      var e = estadoDe(g), r = g.respuesta || {};
      return [g.nombre, g.grupo, /^\d+$/.test(g.prioridad) ? Number(g.prioridad) : g.prioridad,
        tipoTxt(g), g.pases, ESTADOS[e].txt, g.cancelable ? "Sí" : "",
        e === "confirmado" ? r.num_asistentes : e === "rechazado" ? 0 : "",
        fechaExcel(r.enviado_en), fechaExcel(r.actualizado_en), textoMesas(g), g.telefono,
        g.aperturas, fechaExcel(g.ultima_apertura), g.codigo, linkDe(g)];
    });
    return armarXlsx("Invitados", columnas, filas);
  }

  // Número de serie de Excel en hora de Lima (UTC-5 todo el año), para que
  // la columna ordene y filtre como fecha.
  function fechaExcel(iso) {
    var ms = iso ? new Date(iso).getTime() : NaN;
    return isNaN(ms) ? String(iso || "") : { serie: (ms - 5 * 3600000) / 86400000 + 25569 };
  }

  // .xlsx de una sola hoja: encabezado fijo y con filtros. Los textos van
  // como texto, nunca como fórmula, aunque un nombre empiece con "=".
  function armarXlsx(hoja, columnas, filas) {
    var xml = function (s) {
      return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
      });
    };
    var letra = function (i) { return String.fromCharCode(65 + i); };
    var celda = function (v, col, fila, estilo) {
      var ref = letra(col) + fila;
      if (v === "" || v == null) return "";
      if (typeof v === "number") return '<c r="' + ref + '"><v>' + v + '</v></c>';
      if (v.serie) return '<c r="' + ref + '" s="2"><v>' + v.serie + '</v></c>';
      return '<c r="' + ref + '" t="inlineStr"' + (estilo ? ' s="' + estilo + '"' : "") + '><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
    };
    var fin = letra(columnas.length - 1) + (filas.length + 1);
    var cabecera = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    var ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    var rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    return zipSinComprimir([
      ["[Content_Types].xml", cabecera + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
      ["_rels/.rels", cabecera + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + rels + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ["xl/workbook.xml", cabecera + '<workbook ' + ns + ' xmlns:r="' + rels + '"><sheets><sheet name="' + xml(hoja) + '" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">' + xml(hoja) + '!$A$1:$' + fin.replace(/(\d+)$/, "$$$1") + '</definedName></definedNames></workbook>'],
      ["xl/_rels/workbook.xml.rels", cabecera + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + rels + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + rels + '/styles" Target="styles.xml"/></Relationships>'],
      // Estilos: 0 normal, 1 encabezado, 2 fecha y hora.
      ["xl/styles.xml", cabecera + '<styleSheet ' + ns + '><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFE7DA"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
      ["xl/worksheets/sheet1.xml", cabecera + '<worksheet ' + ns + '><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
        columnas.map(function (c, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + c[1] + '" customWidth="1"/>'; }).join("") +
        '</cols><sheetData><row r="1">' + columnas.map(function (c, i) { return celda(c[0], i, 1, 1); }).join("") + '</row>' +
        filas.map(function (f, n) { return '<row r="' + (n + 2) + '">' + f.map(function (v, i) { return celda(v, i, n + 2); }).join("") + '</row>'; }).join("") +
        '</sheetData><autoFilter ref="A1:' + fin + '"/></worksheet>'],
    ]);
  }

  // Un .xlsx es un ZIP. Sin comprimir alcanza para una lista de invitados.
  function zipSinComprimir(archivos) {
    var tabla = [];
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      tabla[n] = c >>> 0;
    }
    var crc32 = function (b) {
      var c = 0xffffffff;
      for (var i = 0; i < b.length; i++) c = tabla[(c ^ b[i]) & 255] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    var bytes = function (campos) { // [valor, tamaño en bytes], little-endian
      var out = [];
      campos.forEach(function (x) { for (var i = 0; i < x[1]; i++) out.push(Math.floor(x[0] / Math.pow(256, i)) & 255); });
      return new Uint8Array(out);
    };
    var enc = new TextEncoder(), partes = [], centro = [], pos = 0, tamCentro = 0;
    archivos.forEach(function (a) {
      var nombre = enc.encode(a[0]), datos = enc.encode(a[1]), crc = crc32(datos);
      // versión 20, UTF-8, sin compresión, fecha fija (1/1/2026)
      var comun = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [0x5c21, 2], [crc, 4], [datos.length, 4], [datos.length, 4], [nombre.length, 2], [0, 2]];
      var local = bytes([[0x04034b50, 4]].concat(comun));
      var central = bytes([[0x02014b50, 4], [20, 2]].concat(comun, [[0, 2], [0, 2], [0, 2], [0, 4], [pos, 4]]));
      partes.push(local, nombre, datos);
      centro.push(central, nombre);
      pos += local.length + nombre.length + datos.length;
      tamCentro += central.length + nombre.length;
    });
    return new Blob(partes.concat(centro, [bytes([[0x06054b50, 4], [0, 2], [0, 2], [archivos.length, 2], [archivos.length, 2], [tamCentro, 4], [pos, 4], [0, 2]])]));
  }

  // ————— REGALOS —————
  function vistaRegalos(el) {
    var d = estado.datos;
    var nombreRegalo = {};
    d.regalos.forEach(function (r) { nombreRegalo[r.id] = r.nombre; });
    var aportes = d.aportes.slice().sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });
    var total = aportes.filter(function (a) { return a.estado !== "duplicado"; }).reduce(function (s, a) { return s + a.monto; }, 0);
    el.innerHTML =
      '<section class="adm-kpis"><div class="adm-kpi"><span>Aportado</span><strong>' + soles(total) + '</strong><small>sin contar duplicados</small></div>' +
      '<div class="adm-kpi"><span>Aportes</span><strong>' + aportes.length + '</strong><small>' + aportes.filter(function (a) { return a.estado === "duplicado"; }).length + ' marcados duplicados</small></div></section>' +
      '<section class="adm-card"><h2>Avance por regalo</h2><ul class="adm-regalos">' + d.regalos.map(function (r) {
        var pct = r.precio ? Math.min(100, r.recaudado / r.precio * 100) : 0;
        return '<li><span>' + esc(r.nombre) + '</span><span class="adm-regalo-num">' + soles(r.recaudado) + ' / ' + soles(r.precio) + '</span>' +
          '<div class="adm-progreso"><span style="width:' + pct + '%"></span></div></li>';
      }).join("") + '</ul></section>' +
      '<section class="adm-card"><h2>Aportes</h2>' + (aportes.length ? '<ul class="adm-aportes">' + aportes.map(function (a) {
        var dup = a.estado === "duplicado";
        return '<li class="' + (dup ? "is-duplicado" : "") + '" data-fila="' + a.fila + '">' +
          '<div><b>' + esc(a.nombre || "Sin nombre") + '</b> · ' + esc(nombreRegalo[a.regalo_id] || a.regalo_id) + ' · <b>' + soles(a.monto) + '</b>' +
          '<small>' + esc(fechaCorta(a.fecha)) + (dup ? " · marcado duplicado" : "") + '</small>' +
          (a.mensaje ? '<p>"' + esc(a.mensaje) + '"</p>' : "") + '</div>' +
          '<div class="adm-fila">' + (a.comprobante_url ? '<a class="adm-btn adm-btn-mini" target="_blank" rel="noopener" href="' + esc(a.comprobante_url) + '">Ver constancia</a>' : "") +
          '<button type="button" class="adm-btn adm-btn-mini" data-dup="' + (dup ? "" : "duplicado") + '">' + (dup ? "Volver a contar" : "Marcar duplicado") + '</button></div>' +
        '</li>';
      }).join("") + '</ul>' : '<p class="adm-vacio">Todavía no hay aportes.</p>') + '</section>';

    // onclick (no addEventListener): el contenedor se reutiliza entre vistas
    // y así cada render reemplaza el anterior en vez de acumularlos.
    el.onclick = function (e) {
      var b = e.target.closest("[data-dup]");
      if (!b) return;
      var li = b.closest("[data-fila]");
      var fila = Number(li.getAttribute("data-fila"));
      var nuevo = b.getAttribute("data-dup");
      sync("Guardando…");
      api("marcarAporte", { fila: fila, estado: nuevo }).then(function () {
        sync("Guardado");
        return cargar(); // el avance de cada regalo cambia
      }).catch(function (err) { sync(""); toast("No se pudo guardar: " + err.message, true); });
    };
  }

  // ————— HISTORIAL —————
  function vistaHistorial(el) {
    var h = estado.datos.historial;
    el.innerHTML = '<section class="adm-card"><h2>Historial de cambios <small>los últimos 300</small></h2>' +
      (h.length ? '<ul class="adm-historial">' + h.map(function (x) {
        var alerta = x.antes.indexOf("sí") === 0 && x.despues === "no";
        return '<li class="' + (alerta ? "is-alerta" : "") + '"><small>' + esc(fechaCorta(x.fecha)) + ' · ' + esc(x.quien) + '</small>' +
          '<span><b>' + esc(x.nombre || x.codigo) + '</b> ' + esc(x.accion) + (x.antes || x.despues ? ': ' + esc(x.antes) + ' → ' + esc(x.despues) : "") + '</span></li>';
      }).join("") + '</ul>' : '<p class="adm-vacio">Todavía no hay cambios registrados.</p>') + '</section>';
  }

  // ————— arranque —————
  if (!API) {
    mostrarLogin("Falta la dirección del backend (rsvp.apiUrl en js/config.js).");
  } else if (estado.clave) {
    cargar().catch(function (err) {
      if (err.message !== "no autorizado") mostrarLogin(mensajeDeError(err));
    });
  } else {
    mostrarLogin();
  }
  // Al volver a la pestaña, se refresca (otra persona pudo haber cambiado algo).
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && estado.datos && estado.vista !== "mesas") cargar().catch(function () {});
  });
})();

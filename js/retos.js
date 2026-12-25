/* retos.js — los retos de la fiesta (retos.html).

   Flujo (propuesta "Retos de la fiesta — nueva propuesta" en Claude
   Design): bienvenida con el video → un toque a la ruleta reparte los 2
   retos → lista de tarjetas (reto 1, reto 2 y "¿Viste otro momento
   lindo?"); al tocar una salen las formas de compartir → la primera vez
   se pide el nombre → pantalla "¡Hecho!" con la polaroid y cómo va la
   subida. Límites por celular: 5 videos (se ve cuántos quedan) y 20 fotos
   (no se menciona hasta llegar; ahí recién sale el link al Drive). Las
   fotos de todos se ven en fotos.html. Backend: el Worker de worker/.

   - Quién es: un uuid que se guarda en este celular (localStorage
     fiesta_id).
   - Fotos: se achican en el celular a 2048 px (JPEG) antes de subir, y
     se sube aparte una miniatura de 480 px para la galería de todos.
   - Videos: se graban acá mismo (MediaRecorder) a ~2,5 Mbps y se cortan
     solos a los 15 s → ~5 MB. También se puede elegir uno de la galería
     si dura ≤ 15 s y pesa ≤ 60 MB.
   - Señal mala: cada archivo entra a una cola en IndexedDB y se reintenta
     solo (también al volver a abrir la página) hasta que sube.
   - Idioma: los textos se arman acá con t(es, en) según I18N.lang. */
(function () {
  "use strict";

  var W = window.WEDDING || {};
  var CONF = W.fiesta || {};
  var EN = window.I18N && window.I18N.lang === "en";
  function t(es, en) { return EN && en ? en : es; }

  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // ?prueba=1: todo el flujo funciona sin servidor (para probar en el
  // celular antes de activar R2). Nada sale del teléfono; se guarda en
  // localStorage "fiesta_prueba" y fotos.html?prueba=1 lo muestra.
  var PRUEBA = new URLSearchParams(location.search).get("prueba") === "1";
  // ?prueba=1&reiniciar=1: borra la partida de prueba y vuelve a la ruleta.
  if (PRUEBA && new URLSearchParams(location.search).get("reiniciar") === "1") {
    try { localStorage.removeItem("fiesta_prueba"); } catch (e) {}
    history.replaceState(null, "", location.pathname + "?prueba=1");
  }
  var API = PRUEBA ? "prueba" : (new URLSearchParams(location.search).get("api") || (LOCAL ? "http://localhost:8787" : CONF.apiUrl) || "").replace(/\/+$/, "");

  var raiz = document.getElementById("retos");
  document.title = t("Retos de la fiesta — André & Krisli", "Party challenges — André & Krisli");

  // — identidad del celular —
  function leer(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function guardar(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var miId = leer("fiesta_id");
  if (!miId) {
    miId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : "x" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    guardar("fiesta_id", miId);
  }

  var cfg = null;      // /api/config: categorías, límites
  var est = null;      // /api/estado: nombre, retos, archivos, quedan
  var cola = [];       // archivos esperando subir (espejo de IndexedDB)
  var DRIVE = CONF.driveUrl || "";
  var giro = 0;        // rotación acumulada de la ruleta (grados)

  // — utilidades —
  function el(tag, attrs, hijos) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (attrs[k] == null || attrs[k] === false) continue;
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    }
    (hijos || []).forEach(function (h) { if (h != null) n.appendChild(typeof h === "string" ? document.createTextNode(h) : h); });
    return n;
  }
  function api(ruta, opciones) {
    opciones = opciones || {};
    if (PRUEBA) return prueba.api(ruta, opciones);
    if (opciones.body && typeof opciones.body !== "string") {
      opciones.body = JSON.stringify(opciones.body);
      // text/plain evita el preflight CORS en los pedidos JSON.
      opciones.headers = { "Content-Type": "text/plain" };
    }
    return fetch(API + ruta, opciones).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status }; }).then(function (d) {
        if (!r.ok || d.ok === false) { var e = new Error(d.error || ("HTTP " + r.status)); e.status = r.status; throw e; }
        return d;
      });
    });
  }
  function textoReto(r) { return r ? t(r.es, r.en) : ""; }
  function categoria(id) {
    var c = (cfg && cfg.categorias || []).filter(function (x) { return x.id === id; })[0];
    return c || { icono: "✨", es: "", en: "" };
  }
  function etiquetaTipo(tipo) {
    var s = cfg ? cfg.maxVideoSeg : 15;
    if (tipo === "video") return t("Video de " + s + " s", s + "-second video");
    if (tipo === "foto") return t("Foto", "Photo");
    return t("Foto o video", "Photo or video");
  }
  var toastTimer;
  function aviso(msg, tipo) {
    var n = document.getElementById("retos-toast");
    if (!n) { n = el("div", { id: "retos-toast", class: "retos-toast", role: "status" }); document.body.appendChild(n); }
    n.textContent = msg;
    n.className = "retos-toast is-visible" + (tipo ? " is-" + tipo : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { n.className = "retos-toast"; }, 4200);
  }
  function enCola(tipo) { return cola.filter(function (c) { return !c.error && c.tipo === tipo; }).length; }
  function cupoDe(tipo) {
    if (!est) return 0;
    return Math.max(0, (tipo === "video" ? est.quedanVideos : est.quedanFotos) - enCola(tipo));
  }
  // Al llegar al tope: hoja con el link al Drive (si hay).
  function avisoLimite(tipo) {
    if (document.querySelector(".rk-hoja, .rk-lim-p")) return;
    limiteVisto[tipo === "video" ? "video" : "foto"] = true;
    hojaLimite(tipo === "video" ? "video" : "foto");
  }

  // ——— video de bienvenida ———
  // Sale apenas escanean, una sola vez por celular (localStorage
  // fiesta_intro). Primero la portada (foto de los novios, "Ver el video"
  // · "Saltar al juego"); al tocar se reproduce CON sonido (el toque lo
  // permite en los celulares) y con los subtítulos dentro, por si en la
  // fiesta no se escucha. Arriba, la barra con el tiempo y pausa.
  function mostrarIntro(forzar) {
    // Antes de activar los retos no se gasta: si no, el día de la boda ya
    // no saldría para quien abrió el link antes.
    if (!API || (!forzar && leer("fiesta_intro"))) return;
    guardar("fiesta_intro", "1");
    var v = el("video", { class: "iv-video", src: "video/intro-retos.mp4?v=202612250156", poster: "video/intro-retos.jpg?v=202612250156", playsinline: true, preload: "none" });
    var barra = el("span", { class: "iv-barra-llena" });
    var tiempo = el("span", { class: "iv-tiempo", text: "0:00 / 0:20" });
    var pausa = el("button", { type: "button", class: "iv-pausa", "aria-label": t("Pausar", "Pause") });
    function icoPausa(enPausa) {
      pausa.innerHTML = enPausa
        ? '<svg width="16" height="16" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 1l6.5 4-6.5 4z" fill="currentColor"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="3.5" height="12" rx="1" fill="currentColor"/><rect x="9.5" y="2" width="3.5" height="12" rx="1" fill="currentColor"/></svg>';
      pausa.setAttribute("aria-label", enPausa ? t("Seguir", "Play") : t("Pausar", "Pause"));
    }
    icoPausa(false);
    var saltar = function (cls) { return el("button", { type: "button", class: cls, text: t("Saltar al juego", "Skip to the game") }); };
    var ver = el("button", { type: "button", class: "rk-btn iv-ver" }, [
      el("span", { "aria-hidden": "true" }), t("Ver el video", "Watch the video")]);
    ver.firstChild.innerHTML = '<svg width="16" height="16" viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z" fill="currentColor"/></svg>';
    var portada = el("div", { class: "iv-portada" }, [
      el("img", { class: "iv-foto", src: "img/retos-bienvenida.jpg", alt: t("André y Krisli abrazados en un parque", "André and Krisli hugging in a park") }),
      el("div", { class: "iv-degradado", "aria-hidden": "true" }),
      el("div", { class: "iv-abajo" }, [
        el("p", { class: "rk-kicker", text: t("Un mensajito de", "A little message from") }),
        el("h1", { class: "iv-nombres", text: "André & Krisli" }),
        el("p", { class: "iv-fecha", text: t("Sábado 9 de enero · Lima", "Saturday, January 9 · Lima") }),
        ver,
        el("p", { class: "iv-nota", text: t("20 segundos · con sonido y subtítulos", "20 seconds · with sound and subtitles") }),
        saltar("rk-link iv-saltar"),
      ]),
    ]);
    var reproductor = el("div", { class: "iv-reproductor", hidden: true }, [
      v,
      el("div", { class: "iv-fade", "aria-hidden": "true" }),
      el("div", { class: "iv-arriba" }, [el("span", { class: "iv-barra" }, [barra]), tiempo]),
      pausa,
      el("div", { class: "iv-pie" }, [
        el("span", { class: "iv-sonido", text: t("Con sonido · subtítulos incluidos", "With sound · subtitles included") }),
        saltar("rk-link iv-saltar2"),
      ]),
    ]);
    var caja = el("div", { class: "iv", role: "dialog", "aria-modal": "true", "aria-label": t("Video de bienvenida", "Welcome video") }, [portada, reproductor]);
    function mmss(x) { x = Math.max(0, Math.floor(x || 0)); return Math.floor(x / 60) + ":" + String(x % 60).padStart(2, "0"); }
    v.addEventListener("timeupdate", function () {
      var d = v.duration || 20;
      barra.style.width = Math.min(100, v.currentTime / d * 100) + "%";
      tiempo.textContent = mmss(v.currentTime) + " / " + mmss(d);
    });
    function cerrar() {
      v.pause();
      caja.classList.add("is-saliendo");
      setTimeout(function () { caja.remove(); document.body.classList.remove("intro-abierta"); }, 400);
    }
    function play() {
      portada.hidden = true; reproductor.hidden = false;
      v.muted = false;
      if (v.ended) v.currentTime = 0;
      v.play().then(function () { icoPausa(false); }, function () { icoPausa(true); });
    }
    function alternar() { if (v.paused) play(); else { v.pause(); icoPausa(true); } }
    ver.addEventListener("click", play);
    pausa.addEventListener("click", alternar);
    v.addEventListener("click", alternar);
    caja.querySelectorAll(".iv-saltar, .iv-saltar2").forEach(function (b) { b.addEventListener("click", cerrar); });
    v.addEventListener("ended", cerrar);
    v.addEventListener("error", function () { if (!reproductor.hidden) cerrar(); });
    document.body.classList.add("intro-abierta");
    document.body.appendChild(caja);
  }

  // ——— íconos (trazo fino, como la invitación) ———
  var IC = {
    novios: "M6 15a6 6 0 1 0 12 0a6 6 0 1 0-12 0M9 6l3-3 3 3-3 3z",
    selfie: "M5 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2.5 20c.5-3.5 3-5.5 5.5-5.5s5 2 5.5 5.5M17 8v6M14 11h6",
    grupo: "M5 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0M13 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2.5 20c.5-3.5 3-5.5 5.5-5.5s5 2 5.5 5.5M13.5 15.2c.8-.5 1.6-.7 2.5-.7 2.5 0 5 2 5.5 5.5",
    baile: "M9 18V5l11-2v13M4 18a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M15 16a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0",
    mensaje: "M5 6h8a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 13 18H5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 5 6zM15.5 10.5l6-3.5v10l-6-3.5",
    detalle: "M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z",
    brindis: "M6 3h5l-.4 5a2.1 2.1 0 0 1-4.2 0zM8.5 10v9M6 19h5M13.4 3h5l-.4 5a2.1 2.1 0 0 1-4.2 0zM15.9 10v9M13.4 19h5",
    familia: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
    pose: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z",
    libre: "M5 19C5 10 10 5 19 5c0 9-5 14-14 14zM5 19l8-8",
    camara: "M5.5 7h13a2.5 2.5 0 0 1 2.5 2.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-8A2.5 2.5 0 0 1 5.5 7zM9 7l1.5-2.5h3L15 7M8.5 13.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0",
    video: "M5 6h8a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 13 18H5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 5 6zM15.5 10.5l6-3.5v10l-6-3.5",
    check: "M5 12.5l4.5 4.5L19 7.5",
    grilla: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  };
  var SVGNS = "http://www.w3.org/2000/svg";
  function ico(d, tam, grosor, cls) {
    var s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("width", tam); s.setAttribute("height", tam); s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", grosor || 1.6);
    s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round"); s.setAttribute("aria-hidden", "true");
    if (cls) s.setAttribute("class", cls);
    var p = document.createElementNS(SVGNS, "path"); p.setAttribute("d", d); s.appendChild(p);
    return s;
  }
  function vibrar(p) { if (navigator.vibrate) try { navigator.vibrate(p); } catch (e) {} }
  function sinMovimiento() { return window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches; }
  function primerNombre() { return est && est.nombre ? est.nombre.trim().split(" ")[0] : ""; }
  var LIBRE = { id: "libre", cat: "libre", tipo: "cualquiera", es: "Sube cualquier otro momento lindo que hayas visto", en: "Share any other lovely moment you saw" };

  // ——— arranque ———
  function iniciar() {
    if (!API) {
      raiz.appendChild(el("p", { class: "retos-aviso", text: t("Los retos se activan el día de la boda. ¡Vuelve a escanear el código en la fiesta!", "The challenges go live on the wedding day. Scan the code again at the party!") }));
      return;
    }
    pintarCargando();
    abrirDB().then(cargarCola).catch(function () {});
    api("/api/config").then(function (c) {
      cfg = c;
      return api("/api/estado?id=" + encodeURIComponent(miId)).then(function (e) { est = e; }, function (e) {
        if (e.status !== 404) throw e;
      });
    }).then(function () {
      pintar();
      // Lo que quedó pendiente de la última vez se sube apenas carga.
      procesarCola();
    }, function () {
      raiz.innerHTML = "";
      raiz.appendChild(el("div", { class: "retos-card retos-centro" }, [
        el("p", { text: t("No pudimos conectarnos. Revisa tu señal o el wifi y vuelve a intentar.", "We couldn't connect. Check your signal or wifi and try again.") }),
        el("button", { type: "button", class: "btn btn-primary", text: t("Reintentar", "Try again"), onclick: iniciar }),
      ]));
    });
  }

  function pintarCargando() {
    raiz.innerHTML = "";
    raiz.appendChild(el("p", { class: "retos-cargando", text: t("Cargando…", "Loading…") }));
  }

  var repartir = false;   // las tarjetas entran "repartidas" solo justo después de girar
  function pintar() {
    var y = window.scrollY;
    raiz.innerHTML = "";
    if (!est || !est.retos.length) { raiz.className = "retos rk-inicio"; raiz.appendChild(pantallaRuleta()); return; }
    raiz.className = "retos rk-app";
    raiz.appendChild(pantallaRetos());
    if (!repartir) window.scrollTo(0, y);
    repartir = false;
  }

  // ——— 1 · ruleta: un toque, salen los dos retos ———
  // Rueda de feria con focos que parpadean, guirnalda de hojas y flores y
  // dos flechas: la de arriba marca el reto 1 y la verde, que gira al
  // revés y para un poco después, el reto 2. Al terminar, un sobre se abre
  // y saca las dos tarjetas con lluvia de pétalos.
  var flecha2 = 215;   // ángulo de la segunda flecha (grados)
  var COLORES = [["#ffffff", "#364c2f"], ["#f0fae1", "#364c2f"]];
  function esc(x) { return String(x).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }
  function pol(r, d) { var a = (d - 90) * Math.PI / 180; return (r * Math.cos(a)).toFixed(2) + " " + (r * Math.sin(a)).toFixed(2); }
  var sonar = (function () {
    var ac = null;
    return function (f, d, v, tipo, en) {
      try {
        ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume();
        var o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + (en || 0);
        o.type = tipo || "triangle"; o.frequency.value = f;
        g.gain.setValueAtTime(v, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + d);
        o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + d);
      } catch (e) {}
    };
  })();

  // Nombres largos ("Familia y amigos") van en dos líneas para que entren en su gajo.
  function etiqueta(x) {
    if (x.length <= 12 || x.indexOf(" ") < 0) return esc(x);
    var p = x.split(" "), mitad = Math.ceil(p.length / 2);
    return '<tspan x="186" dy="-0.55em">' + esc(p.slice(0, mitad).join(" ")) + '</tspan><tspan x="186" dy="1.1em">' + esc(p.slice(mitad).join(" ")) + "</tspan>";
  }
  function svgRuleta(cats) {
    var n = cats.length, a = 360 / n;
    var segs = cats.map(function (c, j) {
      var k = COLORES[j % COLORES.length], m = j * a + a / 2;
      return '<g class="rk-seg"><path d="M0 0L' + pol(200, j * a) + "A200 200 0 0 1 " + pol(200, j * a + a) + 'Z" fill="' + k[0] + '" stroke="#e3d6b4" stroke-width="1.5"/>' +
        '<text transform="rotate(' + (m - 90) + ')" x="186" text-anchor="end" dominant-baseline="central" fill="' + k[1] + '">' + etiqueta(t(c.es, c.en)) + "</text></g>";
    }).join("");
    var focos = ""; for (var b = 0; b < 24; b++) focos += '<circle class="rk-foco" r="6" transform="translate(' + pol(216, b * 15 + 7.5) + ')"/>';
    // Guirnalda: hojas en dos arcos del borde y cinco flores en cada uno.
    var gar = "", H = ["#aebf92", "#c5d3ad", "#8fa073"], F = ["#ffffff", "#f6e3e6", "#ffffff", "#f6e3e6"];
    function pon(d, ro, z, id, col, w, h) {
      return '<g transform="translate(' + pol(ro, d) + ") rotate(" + z + ')"><use href="#rk-' + id + '" x="' + (-w / 2) + '" y="' + (id === "hj" ? -h : -h / 2) + '" width="' + w + '" height="' + h + '" color="' + col + '"/></g>';
    }
    [[272, 342], [98, 168]].forEach(function (ab) {
      for (var d = ab[0] + 8, q = 0; d <= ab[1] - 8; d += 11, q++) gar += pon(d, 218, d + (q % 2 ? 62 : -50), "hj", H[q % 3], 14, 26);
      [.3, .7].forEach(function (pp, q) {
        var z = [30, 38][q];
        gar += pon(ab[0] + (ab[1] - ab[0]) * pp, 222, q * 23, "fl", F[(q + (ab[0] > 200 ? 0 : 2)) % 4], z, z);
      });
    });
    var flecha = '<path d="M-22-250a22 22 0 0 1 44 0c0 16-14 34-22 62-8-28-22-46-22-62Z" stroke-width="4"/><path transform="translate(0 -250) scale(.9)" d="M0 10C-18-2-9-14 0-6 9-14 18-2 0 10Z"/>';
    return '<svg class="rk-svg" viewBox="-238 -276 476 510" role="img" aria-label="' + esc(t("Ruleta con las categorías de retos", "Wheel with the challenge categories")) + '">' +
      '<defs><g id="rk-petalo"><path d="M0 0C-17-8-17-30 0-31 17-30 17-8 0 0Z"/></g>' +
      '<symbol id="rk-fl" viewBox="-34 -34 68 68"><g fill="currentColor"><use href="#rk-petalo"/><use href="#rk-petalo" transform="rotate(60)"/><use href="#rk-petalo" transform="rotate(120)"/><use href="#rk-petalo" transform="rotate(180)"/><use href="#rk-petalo" transform="rotate(240)"/><use href="#rk-petalo" transform="rotate(300)"/></g>' +
      '<circle r="9" fill="#364c2f" fill-opacity=".14"/><circle r="6.5" fill="#c9b894"/><circle r="2.5" cx="-1.5" cy="-1.5" fill="#fff8e6"/></symbol>' +
      '<symbol id="rk-hj" viewBox="-14 -46 28 48"><path d="M0 0C-16-14-14-34 0-46 14-34 16-14 0 0Z" fill="currentColor"/><path d="M0 0V-46C14-34 16-14 0 0Z" fill="#0002"/><path d="M0 2V-38" stroke="#fff6" fill="none"/></symbol></defs>' +
      '<circle r="230" cy="10" fill="#364c2f12"/>' +
      '<circle r="228" fill="#e9dfc4"/><circle r="227" fill="none" stroke="#fff" stroke-width="2"/><circle r="204" fill="#fffdf6"/>' +
      '<g class="rk-focos">' + focos + '</g><g class="rk-rot" transform="rotate(' + giro + ')">' + segs + '</g><g>' + gar + '</g>' +
      '<g class="rk-hub"><circle r="52" cy="4" fill="#0002"/><circle r="50" fill="#fff"/><circle r="45" fill="none" stroke="#c9b894" stroke-width="2"/><circle r="41" fill="#56633f"/>' +
      '<text text-anchor="middle" y="9" fill="#fff">' + esc(t("Girar", "Spin")) + '</text></g>' +
      // La segunda flecha va sobre el borde (no sale de la pantalla a los lados).
      '<g class="rk-flecha2" transform="rotate(' + flecha2 + ')" fill="#aebf92" stroke="#fff"><g transform="translate(0 42) scale(.86)">' + flecha.replace('<path transform', '<path fill="#fff" stroke="none" transform') + '</g></g>' +
      '<g class="rk-flecha1" fill="#56633f" stroke="#fff">' + flecha.replace('<path transform', '<path fill="#fff" stroke="none" transform') + '</g>' +
      '</svg>';
  }

  function pantallaRuleta() {
    var cats = cfg.categorias, n = cats.length, a = 360 / n;
    var caja = el("div", { class: "rk-ruleta" });
    caja.innerHTML = svgRuleta(cats);
    var svg = caja.firstChild, rot = svg.querySelector(".rk-rot"), f1 = svg.querySelector(".rk-flecha1"), f2 = svg.querySelector(".rk-flecha2");
    var titulo = el("h1", { class: "rk-h1", text: t("Gira la ruleta", "Spin the wheel") });
    function invita() { return t("Deslízala con el dedo para hacerla girar. Te tocan " + cfg.retosPorPersona + " retos.", "Swipe it with your finger to spin. You'll get " + cfg.retosPorPersona + " challenges."); }
    var texto = el("p", { class: "rk-gira", text: invita() });
    var boton = el("button", { type: "button", class: "rk-btn", text: t("Girar la ruleta", "Spin the wheel") });
    var abajo = el("div", { class: "rk-abajo" }, [el("p", { class: "rk-kicker", text: t("Retos de la fiesta", "Party challenges") }), titulo, texto, boton]);
    var petalos = el("div", { class: "rk-petalos", "aria-hidden": "true" });
    for (var q = 0; q < 12; q++) petalos.appendChild(el("i", { style: "left:" + ((q * 37) % 100) + "%;animation-duration:" + (11 + (q * 5) % 9) + "s;animation-delay:" + (-q * 1.7) + "s" }));
    var ocupado = false;

    function poner() { rot.setAttribute("transform", "rotate(" + giro + ")"); f2.setAttribute("transform", "rotate(" + flecha2 + ")"); }
    // vel0: grados por ms con que la soltó el dedo (con signo); sin dedo, gira a la derecha.
    function girarYa(vel0) {
      if (ocupado) return;
      var dir = typeof vel0 === "number" && vel0 < 0 ? -1 : 1;
      var vel = typeof vel0 === "number" ? Math.max(0.6, Math.min(2.2, Math.abs(vel0))) : 0.9;
      ocupado = true; boton.disabled = true;
      svg.classList.add("rapido"); svg.classList.remove("gano");
      vibrar(20);
      titulo.textContent = t("Girando…", "Spinning…");
      texto.textContent = t("Mira dónde paran las flechas…", "See where the pointers stop…");
      var quieto = sinMovimiento(), resp = null, err = null, ult = null, seg = Math.floor(giro / a), golpe = 0;
      api("/api/girar", { method: "POST", body: { id: miId } }).then(function (e) { resp = e; }, function (e) { err = e; });
      var inicio = performance.now();
      // Mientras responde el servidor la rueda ya gira a velocidad pareja.
      function libre(ts) {
        var dt = ult == null ? 0 : ts - ult; ult = ts;
        vel += (0.9 - vel) * Math.min(1, dt / 600);
        giro += dir * dt * vel; flecha2 -= dir * dt * 0.5; tic(); poner();
        if (err) return fallo(err);
        if (resp && ts - inicio > 500) return frenar(resp);
        requestAnimationFrame(libre);
      }
      function tic() {
        var k = Math.floor(giro / a);
        if (k !== seg) { seg = k; golpe = 1; sonar(900, 0.04, 0.05, "square"); }
        golpe *= 0.86;
        f1.setAttribute("transform", golpe > 0.02 ? "rotate(" + (-20 * golpe * dir) + " 0 -250)" : "");
      }
      function frenar(e) {
        var ids = cats.map(function (c) { return c.id; });
        var j1 = ids.indexOf(e.retos[0].cat), j2 = ids.indexOf((e.retos[1] || e.retos[0]).cat);
        function off() { return 0.3 + Math.random() * 0.4; }
        var desde = giro, tgt = 360 - (j1 + off()) * a, hasta = dir > 0
          ? desde + 1440 + ((tgt - desde) % 360 + 360) % 360
          : desde - 1440 - ((desde - tgt) % 360 + 360) % 360;
        var d2 = flecha2, meta = hasta + (j2 + off()) * a, h2 = dir > 0
          ? d2 - 1080 - ((d2 - meta) % 360 + 360) % 360
          : d2 + 1080 + ((meta - d2) % 360 + 360) % 360;
        var T = quieto ? 1 : 4200, U = quieto ? 1 : 5600, t0 = null, marcado = false;
        function suave(p) { return 1 - Math.pow(1 - p, 3.4); }
        function ganar(j) {
          var g = rot.children[j]; if (g) g.classList.add("gana");
          sonar(784, 0.4, 0.1, "sine"); vibrar(30);
        }
        (function paso(ts) {
          if (t0 == null) t0 = ts;
          var p = Math.min(1, (ts - t0) / T), u = Math.min(1, (ts - t0) / U);
          giro = desde + (hasta - desde) * suave(p);
          flecha2 = d2 + (h2 - d2) * suave(u);
          tic(); poner();
          if (p === 1 && !marcado) { marcado = true; ganar(j1); titulo.textContent = t("¡Uno!", "One!"); texto.textContent = t(t(cats[j1].es, cats[j1].en) + "… y falta la otra flecha", t(cats[j1].es, cats[j1].en) + "… now the other pointer"); }
          if (u < 1) return requestAnimationFrame(paso);
          f1.removeAttribute("transform");
          flecha2 = ((flecha2 % 360) + 360) % 360; poner();
          ganar(j2); svg.classList.remove("rapido"); svg.classList.add("gano");
          titulo.textContent = t("¡Listo!", "Done!"); texto.textContent = t("Abre tus retos…", "Open your challenges…");
          vibrar([30, 50, 30]);
          setTimeout(function () { revelar(e); }, quieto ? 200 : 1100);
        })(performance.now());
      }
      function fallo(e) {
        ocupado = false; boton.disabled = false; svg.classList.remove("rapido");
        titulo.textContent = t("Gira la ruleta", "Spin the wheel");
        texto.textContent = invita();
        aviso(e.message || t("No se pudo girar. Revisa tu señal.", "Couldn't spin. Check your signal."), "error");
      }
      requestAnimationFrame(libre);
    }
    // Con el dedo: la rueda sigue al dedo y, si la suelta con impulso, gira.
    var arrastre = null, recienArrastro = false;
    function angulo(ev) {
      var m = svg.getScreenCTM(), cx = m.e, cy = m.f; // el centro de la rueda es (0,0)
      return Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180 / Math.PI;
    }
    svg.addEventListener("pointerdown", function (ev) {
      if (ocupado) return;
      arrastre = { ang: angulo(ev), muestras: [{ t: performance.now(), g: giro }], movio: 0, seg: Math.floor(giro / a) };
      arrastre.id = ev.pointerId;
    });
    svg.addEventListener("pointermove", function (ev) {
      if (!arrastre || ocupado) return;
      var x = angulo(ev), d = x - arrastre.ang;
      if (d > 180) d -= 360; if (d < -180) d += 360;
      arrastre.ang = x; arrastre.movio += Math.abs(d);
      // Se "agarra" la rueda recién cuando el dedo se mueve: un toque simple sigue siendo un clic.
      if (arrastre.movio > 4 && !svg.classList.contains("arrastrando")) {
        try { svg.setPointerCapture(arrastre.id); } catch (_) {}
        svg.classList.add("arrastrando");
      }
      giro += d; flecha2 -= d * 0.5; poner();
      var k = Math.floor(giro / a);
      if (k !== arrastre.seg) { arrastre.seg = k; sonar(900, 0.03, 0.04, "square"); }
      var ahora = performance.now();
      arrastre.muestras.push({ t: ahora, g: giro });
      while (arrastre.muestras.length > 2 && ahora - arrastre.muestras[0].t > 120) arrastre.muestras.shift();
      ev.preventDefault();
    });
    function soltar() {
      if (!arrastre) return;
      var m = arrastre.muestras, ahora = performance.now(), v = 0, viejo = m[0];
      var ultimo = m[m.length - 1];
      if (ahora - ultimo.t < 90 && ultimo.t > viejo.t) v = (ultimo.g - viejo.g) / (ultimo.t - viejo.t);
      recienArrastro = arrastre.movio > 6;
      arrastre = null; svg.classList.remove("arrastrando");
      setTimeout(function () { recienArrastro = false; }, 50);
      if (Math.abs(v) > 0.25) girarYa(v);
      else if (recienArrastro) texto.textContent = t("¡Más fuerte! Deslízala rápido y suéltala.", "Harder! Swipe fast and let go.");
    }
    svg.addEventListener("pointerup", soltar);
    svg.addEventListener("pointercancel", soltar);
    svg.querySelector(".rk-hub").addEventListener("click", function () { if (!recienArrastro) girarYa(); });
    boton.addEventListener("click", function () { girarYa(); });

    return el("div", { class: "rk-pantalla rk-inicio-p" }, [
      petalos,
      el("img", { class: "rk-flor rk-flor-1", src: "img/floral-corner.webp", alt: "", "aria-hidden": "true" }),
      caja, abajo,
    ]);
  }

  // El sobre que se abre y saca las dos tarjetas (con pétalos).
  function revelar(e) {
    var quieto = sinMovimiento();
    var tarjetas = e.retos.map(function (r, k) {
      var c = categoria(r.cat);
      return el("div", { class: "rv-card" }, [
        el("p", { class: "rk-kicker", text: t("Reto 0" + (k + 1), "Challenge 0" + (k + 1)) }),
        el("h2", { class: "rv-cat", text: t(c.es, c.en) }),
        el("p", { class: "rv-txt", text: textoReto(r) }),
      ]);
    });
    var listo = el("button", { type: "button", class: "rk-btn rv-btn", text: t("¡A cumplirlos!", "Let's do them!") });
    var lienzo = el("canvas", { class: "rv-petalos", "aria-hidden": "true" });
    var capa = el("div", { class: "rv" + (quieto ? " quieto" : ""), role: "dialog", "aria-modal": "true", "aria-label": t("Tus retos", "Your challenges") }, [
      el("div", { class: "rv-fondo" }),
      el("div", { class: "rv-sobre rv-atras", "aria-hidden": "true" }, [el("i"), el("i", { class: "rv-solapa" })]),
      el("div", { class: "rv-sobre rv-frente", "aria-hidden": "true" }, [el("i"), el("i")]),
      el("div", { class: "rv-sobre rv-arriba", "aria-hidden": "true" }, [el("i"), el("span", { class: "rv-lacre", text: "A&K" })]),
      el("div", { class: "rv-medio" }, [el("div", { class: "rv-cartas" + (tarjetas.length > 1 ? " duo" : "") }, tarjetas), listo]),
      lienzo,
    ]);
    document.body.classList.add("rk-bloqueo");
    document.body.appendChild(capa);
    [523, 659, 784, 1047].forEach(function (f, x) { sonar(f, 0.35, 0.08, "sine", 1.1 + x * 0.16); });
    if (!quieto) setTimeout(function () { lluvia(lienzo, capa); }, 1400);
    listo.addEventListener("click", function () {
      capa.remove(); document.body.classList.remove("rk-bloqueo");
      est = e; repartir = true; pintar(); window.scrollTo(0, 0);
    });
  }
  function lluvia(c, capa) {
    var x = c.getContext("2d"), d = Math.min(2, window.devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
    c.width = W * d; c.height = H * d; x.scale(d, d);
    var colores = ["#f3d4da", "#ffffff", "#b5838d", "#c9b894", "#aebf92"];
    var P = []; for (var i = 0; i < 120; i++) { var L = i % 2; P.push({ x: L ? -10 : W + 10, y: H * 0.75, vx: (L ? 1 : -1) * (3 + Math.random() * W / 70), vy: -(8 + Math.random() * H / 48), a: Math.random() * 6, s: 8 + Math.random() * 8, c: colores[i % 5] }); }
    var ult = performance.now();
    (function f(ts) {
      var k = Math.min(3, (ts - ult) / 16.7), hay = false; ult = ts; x.clearRect(0, 0, W, H);
      P.forEach(function (p) {
        p.vy = Math.min(2.6, p.vy + 0.22 * k); p.vx *= Math.pow(0.985, k); p.vx += Math.sin(p.a) * 0.08 * k; p.x += p.vx * k; p.y += p.vy * k; p.a += 0.06 * k;
        if (p.y > H + 20) return; hay = true;
        x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.scale(1, Math.cos(p.a * 2)); x.fillStyle = p.c; x.beginPath();
        x.moveTo(0, p.s); x.bezierCurveTo(-p.s, 0, -p.s * .6, -p.s, 0, -p.s * .7); x.bezierCurveTo(p.s * .6, -p.s, p.s, 0, 0, p.s); x.fill(); x.restore();
      });
      if (hay && capa.isConnected) requestAnimationFrame(f); else x.clearRect(0, 0, W, H);
    })(ult);
  }

  // ——— 2 · tus retos: tarjetas para deslizar ———
  function srcMio(a) {
    if (PRUEBA) return a.url || prueba.videos[a.id] || "";
    return API + "/api/mio/" + a.id + "?id=" + encodeURIComponent(miId) + (a.mini ? "&mini=1" : "");
  }
  function archivosDe(retoId) {
    var listos = est.archivos.filter(function (a) { return a.reto === retoId; }).map(function (a) {
      return { tipo: a.tipo, src: srcMio(a) };
    });
    var enCamino = cola.filter(function (c) { return c.reto === retoId && !c.error; }).map(function (c) { return { tipo: c.tipo, src: c.url }; });
    return enCamino.concat(listos);
  }
  function miniatura(a, cls) {
    return a.tipo === "video"
      ? el("video", { class: cls, src: a.src + (/^(blob|data):/.test(a.src) ? "" : "#t=0.1"), muted: true, playsinline: true, preload: "metadata" })
      : el("img", { class: cls, src: a.src, alt: "", loading: "lazy" });
  }

  var FOTOS_URL = PRUEBA ? "fotos.html?prueba=1" : "fotos.html";
  function retosPendientes() { return est.retos.filter(function (r) { return !archivosDe(r.id).length; }); }

  function pantallaRetos() {
    var nombre = primerNombre();
    var lista = el("div", { class: "rk-lista" });
    est.retos.forEach(function (r, i) { lista.appendChild(tarjeta(r, i)); });
    var quedanV = cupoDe("video");
    return el("div", { class: "rk-pantalla rk-retos" }, [
      el("div", { class: "rk-cab" + (repartir ? " entra" : "") }, [
        el("p", { class: "rk-kicker", text: nombre ? t("Hola, " + nombre, "Hi, " + nombre) : t("Retos de la fiesta", "Party challenges") }),
        el("a", { class: "rk-fotos-btn", href: FOTOS_URL }, [ico(IC.grilla, 18, 1.7), t("Fotos de todos", "Everyone's photos")]),
      ]),
      el("h1", { class: "rk-h1 rk-h1-izq" + (repartir ? " entra" : "") }, [t("Tus retos de ", "Your challenges for "), el("em", { text: t("esta noche", "tonight") })]),
      lista,
      tarjetaLibre(),
      compartido(),
      el("p", { class: "rk-cupo", text: quedanV
        ? t("Te quedan " + quedanV + (quedanV === 1 ? " video" : " videos") + " · hasta " + cfg.maxVideoSeg + " s cada uno", quedanV + (quedanV === 1 ? " video" : " videos") + " left · up to " + cfg.maxVideoSeg + " s each")
        : t("Ya usaste tus " + est.maxVideos + " videos · las fotos siguen sumando", "You've used your " + est.maxVideos + " videos · photos still count") }),
      PRUEBA ? el("p", { class: "retos-pie" }, [el("a", { class: "retos-link", href: "retos.html?prueba=1&reiniciar=1", text: t("Modo prueba: volver a girar la ruleta", "Test mode: spin the wheel again") })]) : null,
      el("p", { class: "retos-pie" }, [
        el("button", { type: "button", class: "retos-link", text: t("Ver el video otra vez", "Watch the video again"), onclick: function () { mostrarIntro(true); } }),
        nombre ? " · " : null,
        nombre ? el("button", { type: "button", class: "retos-link", text: t("¿No eres " + nombre + "?", "Not " + nombre + "?"), onclick: function () {
          var nuevo = prompt(t("¿Cómo te llamas?", "What's your name?"), est.nombre);
          if (nuevo && nuevo.trim().length >= 2) api("/api/inicio", { method: "POST", body: { id: miId, nombre: nuevo } }).then(function (e) { est = e; pintar(); });
        } }) : null,
      ]),
    ]);
  }

  // Tarjeta de un reto: se toca entera y abre las opciones (foto, video,
  // galería). Cumplida: sello rosa y las miniaturas de lo que subió.
  function tarjeta(reto, i) {
    var hechos = archivosDe(reto.id), hecho = hechos.length > 0;
    var pie = hecho
      ? el("span", { class: "rk-card-mios" }, hechos.slice(0, 3).map(function (a) { return miniatura(a, "rk-card-mini"); }).concat([
          el("span", { text: t("Subir otra", "Add another") })]))
      : el("span", { class: "rk-card-tipo", text: etiquetaTipo(reto.tipo) });
    return el("button", { type: "button", class: "rk-card" + (hecho ? " is-hecho" : "") + (repartir ? " reparte" : ""),
      style: repartir ? "animation-delay:" + i * 110 + "ms" : null, onclick: function () { hojaCaptura(reto, t("Reto 0" + (i + 1), "Challenge 0" + (i + 1))); } }, [
      el("span", { class: "rk-card-top" }, [
        el("span", { class: "rk-card-num" }, [ico(IC[reto.cat] || IC.detalle, 16, 1.7), t("Reto 0" + (i + 1), "Challenge 0" + (i + 1))]),
        hecho ? el("span", { class: "rk-chip-hecho sello", text: t("Cumplido", "Done") }) : null,
      ]),
      el("span", { class: "rk-card-txt", text: textoReto(reto) }),
      el("span", { class: "rk-card-pie" }, [pie, el("span", { class: "rk-card-cam", "aria-hidden": "true" }, [ico(hecho ? "M12 5v14M5 12h14" : reto.tipo === "video" ? IC.video : IC.camara, 20, 2)])]),
    ]);
  }

  function tarjetaLibre() {
    var hechos = archivosDe("libre");
    var polas = hechos.length
      ? hechos.slice(0, 2).map(function (a, k) { return el("span", { class: "rk-pola rk-pola-" + (k + 1) }, [miniatura(a, "rk-pola-img")]); })
      : [el("span", { class: "rk-pola rk-pola-1" }, [ico(IC.familia, 20, 1.5)]), el("span", { class: "rk-pola rk-pola-2" }, [ico(IC.libre, 20, 1.5)])];
    return el("button", { type: "button", class: "rk-libre" + (repartir ? " reparte" : ""), style: repartir ? "animation-delay:220ms" : null,
      onclick: function () { hojaCaptura(LIBRE, t("Algo más", "Something else")); } }, [
      el("span", { class: "rk-polas", "aria-hidden": "true" }, polas),
      el("span", { class: "rk-libre-txt" }, [
        el("span", { class: "rk-libre-tit", text: t("¿Viste otro momento lindo?", "Saw another lovely moment?") }),
        el("span", { class: "rk-libre-sub", text: hechos.length ? t("Gracias · puedes subir más", "Thanks · you can add more") : t("Súbelo aunque no sea un reto", "Share it even if it's not a challenge") }),
      ]),
      el("span", { class: "rk-card-cam", "aria-hidden": "true" }, [ico("M12 5v14M5 12h14", 18, 2.2)]),
    ]);
  }

  // Hoja con las formas de compartir para un reto.
  function hojaCaptura(reto, etiqueta) {
    var tipo = reto.tipo, h;
    function op(cls, icono, texto, fn) {
      return el("button", { type: "button", class: cls, onclick: function () { h.cerrar(); fn(); } }, [ico(icono, 22, 1.8), texto]);
    }
    var hijos = [
      el("p", { class: "rk-kicker", text: etiqueta }),
      el("p", { class: "rk-hoja-tit", text: reto.id === "libre" ? t("¿Viste otro momento lindo?", "Saw another lovely moment?") : textoReto(reto) }),
    ];
    if (tipo !== "video") hijos.push(op("rk-btn", IC.camara, t("Tomar foto", "Take a photo"), function () { elegirArchivo(reto, "image/*", true); }));
    if (tipo !== "foto") hijos.push(op(tipo === "video" ? "rk-btn" : "rk-btn rk-btn-2", IC.video, t("Grabar video · hasta " + cfg.maxVideoSeg + " s", "Record video · up to " + cfg.maxVideoSeg + " s"), function () { abrirGrabadora(reto); }));
    hijos.push(op("rk-link rk-link-ico", IC.grilla, tipo === "video" ? t("Elegir de tu galería", "Pick from your gallery") : t("Elegir de tu galería (varias)", "Pick from your gallery (several)"),
      function () { elegirArchivo(reto, tipo === "foto" ? "image/*" : tipo === "video" ? "video/*" : "image/*,video/*", false); }));
    h = hoja(hijos);
  }

  // ——— lo que compartiste (solo si hay algo) ———
  function estadoSubida() {
    var pendientes = cola.filter(function (c) { return !c.error; });
    if (!pendientes.length) return { tipo: "listo" };
    if (espera > 0 || navigator.onLine === false) return { tipo: "sin", n: pendientes.length };
    var total = 0; pendientes.forEach(function (c) { total += c.progreso || 0; });
    return { tipo: "sube", n: pendientes.length, pct: Math.round(total / pendientes.length * 100) };
  }
  function compartido() {
    if (!cola.length && !est.archivos.length) return null;
    var e = estadoSubida();
    var titulo = e.tipo === "sin" ? t("Sin señal · se sube solito", "No signal · it'll upload on its own")
      : e.tipo === "sube" ? t("Subiendo… " + e.pct + "%", "Uploading… " + e.pct + "%") : t("Lo que compartiste", "What you've shared");
    var tira = el("div", { class: "rk-tira" });
    cola.slice().reverse().forEach(function (c) {
      var p = c.progreso != null ? Math.round(c.progreso * 100) : 0;
      tira.appendChild(el("div", { class: "rk-foto" + (c.error ? " is-error" : "") }, [
        c.tipo === "video" ? el("video", { src: c.url, muted: true, playsinline: true }) : el("img", { src: c.url, alt: "" }),
        el("span", { class: "rk-anillo", style: "background: conic-gradient(rgba(255,255,255,0) " + p * 3.6 + "deg, rgba(250,248,241,.78) 0)" }),
        c.error ? el("button", { type: "button", class: "rk-foto-x", "aria-label": t("Quitar", "Remove") + ": " + c.error, text: "!", onclick: function () { aviso(c.error, "error"); sacarDeCola(c.id); pintar(); } })
          : c.progreso == null ? el("span", { class: "rk-espera gira" }) : null,
      ]));
    });
    est.archivos.slice().reverse().forEach(function (a) {
      var src = srcMio(a);
      tira.appendChild(el("button", { type: "button", class: "rk-foto", "aria-label": t("Quitar este archivo", "Remove this file"), onclick: function () { quitar(a); } }, [
        a.tipo === "video" ? el("video", { src: src + (/^(blob|data):/.test(src) ? "" : "#t=0.1"), muted: true, playsinline: true, preload: "metadata" }) : el("img", { src: src, alt: "", loading: "lazy" }),
        a.tipo === "video" ? el("span", { class: "rk-play", text: "▶" }) : null,
        el("span", { class: "rk-ok" }, [ico(IC.check, 11, 3)]),
      ]));
    });
    var tope = cupoDe("foto") <= 0 || cupoDe("video") <= 0;
    return el("section", { class: "rk-mios mios" }, [
      el("p", { class: "rk-mios-tit" + (e.tipo === "sin" ? " is-alerta" : ""), text: titulo }),
      tira,
      tope && DRIVE ? el("a", { class: "rk-drive", href: DRIVE, target: "_blank", rel: "noopener", text: t("¿Tienes más? Súbelas a nuestro Drive →", "Got more? Upload them to our Drive →") }) : null,
    ]);
  }

  function quitar(a) {
    if (!confirm(t("¿Quitar este archivo? Se borra para todos.", "Remove this file? It will be deleted."))) return;
    api("/api/mio/" + a.id + "?id=" + encodeURIComponent(miId), { method: "DELETE" }).then(function (e) { est = e; pintar(); },
      function () { aviso(t("No se pudo quitar. Revisa tu señal.", "Couldn't remove it. Check your signal."), "error"); });
  }

  // ——— hojas (abajo) y pantallas encima ———
  function hoja(hijos, alCerrar) {
    var velo = el("div", { class: "rk-velo velo" });
    var caja = el("div", { class: "rk-hoja sube", role: "dialog", "aria-modal": "true" }, [el("span", { class: "rk-asa", "aria-hidden": "true" })].concat(hijos));
    var fondo = el("div", { class: "rk-capa" }, [velo, caja]);
    function cerrar() { fondo.remove(); document.body.classList.remove("rk-bloqueo"); if (alCerrar) alCerrar(); }
    velo.addEventListener("click", cerrar);
    document.body.classList.add("rk-bloqueo");
    document.body.appendChild(fondo);
    return { cerrar: cerrar, caja: caja };
  }
  function pantallaEncima(cls, hijos) {
    var n = el("div", { class: "rk-encima " + cls, role: "dialog", "aria-modal": "true" }, hijos);
    document.body.classList.add("rk-bloqueo");
    document.body.appendChild(n);
    return { nodo: n, cerrar: function () { n.remove(); if (!document.querySelector(".rk-encima, .rk-capa")) document.body.classList.remove("rk-bloqueo"); } };
  }
  function vistaDe(item, cls, alt) {
    var url = item.url || URL.createObjectURL(item.blob);
    return item.tipo === "video" ? el("video", { class: cls, src: url, muted: true, playsinline: true, autoplay: true, loop: true })
      : el("img", { class: cls, src: url, alt: alt || "" });
  }

  // El nombre se pide recién al compartir la primera foto o video: arriba
  // lo que capturó, abajo "¿Cómo te llamas?".
  var porNombrar = [], hojaNombre = null;
  function pedirNombre(item) {
    porNombrar.push(item);
    if (hojaNombre) return;
    var input = el("input", { id: "rk-nombre", class: "rk-input", autocomplete: "name", maxlength: "60", placeholder: t("Ej. Mariana", "e.g. Mariana") });
    var boton = el("button", { type: "submit", class: "rk-btn", text: t("Compartir", "Share") });
    var prim = porNombrar[0];
    var form = el("form", { class: "rk-form", novalidate: true }, [
      el("span", { class: "rk-asa", "aria-hidden": "true" }),
      el("h2", { class: "rk-h2", text: t("¿Cómo te llamas?", "What's your name?") }),
      el("p", { class: "rk-form-sub", text: t("Así todos sabrán quién lo subió. Te lo preguntamos solo esta vez.", "So everyone knows who shared it. We'll only ask this once.") }),
      el("label", { for: "rk-nombre", class: "rk-label", text: t("Tu nombre", "Your name") }),
      input,
      boton,
    ]);
    var etiqueta = prim.reto.id === "libre" ? t("Un momento lindo", "A lovely moment")
      : t("Reto 0" + (est.retos.map(function (r) { return r.id; }).indexOf(prim.reto.id) + 1), "Challenge 0" + (est.retos.map(function (r) { return r.id; }).indexOf(prim.reto.id) + 1));
    var cerrarBtn = el("button", { type: "button", class: "rk-x", "aria-label": t("Cancelar", "Cancel"), text: "✕" });
    hojaNombre = pantallaEncima("rk-nombre-p", [
      vistaDe(prim, "rk-nombre-img", t("Lo que capturaste", "What you captured")),
      el("span", { class: "rk-pill", text: etiqueta }),
      cerrarBtn,
      form,
    ]);
    cerrarBtn.addEventListener("click", function () { hojaNombre.cerrar(); hojaNombre = null; porNombrar = []; });
    setTimeout(function () { input.focus(); }, 350);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var nombre = input.value.trim();
      if (nombre.length < 2) { input.classList.remove("tiembla"); void input.offsetWidth; input.classList.add("tiembla"); input.focus(); return; }
      boton.disabled = true;
      api("/api/inicio", { method: "POST", body: { id: miId, nombre: nombre } }).then(function (e) {
        est = e;
        var items = porNombrar; porNombrar = [];
        hojaNombre.cerrar(); hojaNombre = null;
        items.forEach(function (it) { encolar(it.blob, it.reto, it.tipo, it.mini); });
      }, function () {
        boton.disabled = false; aviso(t("No se pudo guardar. Revisa tu señal.", "Couldn't save. Check your signal."), "error");
      });
    });
  }

  // ——— ¡Hecho! ———
  // Después de compartir: la polaroid con lo suyo, cuántos retos le quedan
  // y cómo va la subida (se actualiza sola). "Siguiente reto" vuelve.
  var celebrarTimer = null, celebrarN = 0, celebrarItem = null, limiteVisto = {}, hechoVivo = null;
  function celebrar(item) {
    celebrarN++; if (!celebrarItem) celebrarItem = item;
    clearTimeout(celebrarTimer);
    celebrarTimer = setTimeout(mostrarCelebracion, 250);
  }
  function mostrarCelebracion() {
    var n = celebrarN, item = celebrarItem; celebrarN = 0; celebrarItem = null;
    if (document.querySelector(".rk-hecho-p")) return;
    var libre = item.reto === "libre", quedan = retosPendientes().length;
    var estado = el("div", { class: "rk-estado" });
    function pintarEstado() {
      var e = estadoSubida();
      estado.className = "rk-estado" + (e.tipo === "sin" ? " is-sin" : "");
      estado.replaceChildren(
        e.tipo === "sube" ? el("span", { class: "rk-estado-anillo", style: "background: conic-gradient(#56633f " + e.pct * 3.6 + "deg, #e8e4d8 0)" }, [el("span")])
          : el("span", { class: "rk-estado-ico" }, [ico(e.tipo === "sin" ? "M2 8.8a15 15 0 0 1 4.2-2.6M10.7 5.1A15 15 0 0 1 22 8.8M5 12.9a10 10 0 0 1 5.2-2.7M8.5 16.4a5 5 0 0 1 7 0M12 20h.01M3 3l18 18" : IC.check, 20, 2)]),
        el("span", {}, [
          el("b", { text: e.tipo === "sube" ? t("Subiendo… " + e.pct + "%", "Uploading… " + e.pct + "%") : e.tipo === "sin" ? t("En espera de señal", "Waiting for signal") : t("¡Ya se subió!", "Uploaded!") }),
          el("small", { text: e.tipo === "sube" ? t("Sigue en la fiesta, se sube solita.", "Keep partying, it uploads on its own.")
            : e.tipo === "sin" ? t("Está guardado. Se sube apenas vuelva la señal; deja esta página abierta.", "It's saved. It'll upload when the signal is back; keep this page open.")
            : t("Ya lo pueden ver los novios.", "The couple can see it now.") }),
        ]));
    }
    pintarEstado();
    var nombre = primerNombre();
    var siguiente = el("button", { type: "button", class: "rk-btn", text: quedan ? t("Siguiente reto", "Next challenge") : t("Volver a mis retos", "Back to my challenges") });
    var p = pantallaEncima("rk-hecho-p", [
      el("img", { class: "rk-flor rk-flor-1", src: "img/floral-corner.webp", alt: "", "aria-hidden": "true" }),
      el("img", { class: "rk-flor rk-flor-2", src: "img/floral-corner.webp", alt: "", "aria-hidden": "true" }),
      el("div", { class: "rk-polaroid pop" }, [
        vistaDe(item, "rk-polaroid-img", t("Lo que compartiste", "What you shared")),
        el("p", { class: "rk-polaroid-pie", text: t("Subida por ", "Shared by ") + (nombre || t("ti", "you")) }),
        el("span", { class: "rk-sello sello", text: t("¡Hecho!", "Done!") }),
      ]),
      el("h2", { class: "rk-h2 entra", text: libre ? t("¡Gracias por compartir!", "Thanks for sharing!") : t("¡Reto cumplido!", "Challenge done!") }),
      el("p", { class: "rk-hecho-sub entra", text: (n > 1 ? t("Compartiste " + n + " archivos. ", "You shared " + n + " files. ") : "") +
        (quedan === 1 ? t("Te queda 1 reto para esta noche.", "You have 1 challenge left tonight.")
          : quedan ? t("Te quedan " + quedan + " retos para esta noche.", "You have " + quedan + " challenges left tonight.")
          : t("¡Cumpliste todos tus retos! Igual puedes subir más.", "You've done all your challenges! You can still share more.")) }),
      estado,
      el("span", { class: "rk-espacio" }),
      siguiente,
      el("a", { class: "rk-link", href: FOTOS_URL, text: t("Ver la galería", "See the gallery") }),
    ]);
    hechoVivo = pintarEstado;
    vibrar([40, 60, 40]);
    siguiente.addEventListener("click", function () {
      hechoVivo = null; p.cerrar(); pintar();
      // A la siguiente tarjeta que falta.
      var pend = raiz.querySelector(".rk-card:not(.is-hecho)");
      if (pend) pend.scrollIntoView({ block: "center", behavior: sinMovimiento() ? "auto" : "smooth" });
      if (cupoDe("foto") <= 0 && !limiteVisto.foto) { limiteVisto.foto = true; hojaLimite("foto"); }
    });
  }

  // ——— tope de fotos o videos ———
  function hojaLimite(tipo) {
    var v = tipo === "video", n = v ? est.maxVideos : est.maxFotos;
    var ilus = '<svg width="150" height="150" viewBox="0 0 150 150" aria-hidden="true"><rect x="30" y="34" width="78" height="92" rx="6" fill="#ffffff" stroke="#c9b894" stroke-width="1.5" transform="rotate(-10 69 80)"/><rect x="44" y="28" width="78" height="92" rx="6" fill="#f0fae1" stroke="#e1eecc" transform="rotate(8 83 74)"/><circle cx="112" cy="30" r="20" fill="#56633f"/><path d="M104 30l6 6 10-12" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var dibujo = el("div", { class: "rk-lim-ilus" }); dibujo.innerHTML = ilus;
    var volver = el("button", { type: "button", class: DRIVE ? "rk-link" : "rk-btn", text: t("Volver a mis retos", "Back to my challenges") });
    var p = pantallaEncima("rk-lim-p", [
      el("img", { class: "rk-flor rk-flor-1", src: "img/floral-corner.webp", alt: "", "aria-hidden": "true" }),
      dibujo,
      el("h2", { class: "rk-h2", id: "rk-lim-t" }, v ? [t("Ya usaste tus ", "You've used your "), el("em", { text: n + t(" videos", " videos") })] : [t("¡Qué fiesta ", "What a party "), el("em", { text: t("la tuya!", "you're having!") })]),
      el("p", { class: "rk-hecho-sub", text: v
        ? t("Es el máximo por celular. Tus fotos siguen sumando aquí." + (DRIVE ? " Los videos que te falten, déjalos en nuestro Drive." : " Para cambiar un video, quítalo tocándolo en \"Lo que compartiste\"."),
            "That's the limit per phone. Your photos still count here." + (DRIVE ? " Leave any other videos in our Drive." : " To swap a video, tap it under \"What you've shared\" to remove it."))
        : t("Ya subiste " + n + " fotos, el máximo por celular." + (DRIVE ? " Lo que te falte, déjalo en nuestro Drive: ahí también lo vemos todo." : " ¡Gracias por compartir tantos momentos!"),
            "You've shared " + n + " photos, the limit per phone." + (DRIVE ? " Leave the rest in our Drive: we see everything there too." : " Thanks for sharing so many moments!")) }),
      el("span", { class: "rk-espacio" }),
      DRIVE ? el("a", { class: "rk-btn", href: DRIVE, target: "_blank", rel: "noopener", text: t("Abrir el Drive", "Open the Drive") }) : null,
      DRIVE ? el("p", { class: "rk-nota", text: t("Te pedirá entrar con tu cuenta de Google", "It will ask you to sign in with Google") }) : null,
      volver,
    ]);
    p.nodo.setAttribute("aria-labelledby", "rk-lim-t");
    volver.addEventListener("click", p.cerrar);
  }

  // ——— elegir archivo (cámara nativa o galería) ———
  function elegirArchivo(reto, accept, camara) {
    var soloVideo = accept === "video/*", soloFoto = accept === "image/*";
    if (soloVideo && cupoDe("video") <= 0) return avisoLimite("video");
    if (soloFoto && cupoDe("foto") <= 0) return avisoLimite("foto");
    if (!soloVideo && !soloFoto && cupoDe("foto") <= 0 && cupoDe("video") <= 0) return avisoLimite("foto");
    // Desde la galería se pueden elegir varias a la vez.
    var input = el("input", { type: "file", accept: accept, capture: camara ? "environment" : null, multiple: !camara || null, style: "display:none" });
    document.body.appendChild(input);
    input.addEventListener("change", function () {
      var fs = Array.prototype.slice.call(input.files || []);
      input.remove();
      // Una tras otra, para no achicar 20 fotos a la vez en el celular.
      fs.reduce(function (p, f) { return p.then(function () { return prepararArchivo(f, reto); }); }, Promise.resolve());
    });
    input.click();
  }

  function mimeDe(f) {
    var m = (f.type || "").toLowerCase();
    if (m) return m;
    var ext = (f.name || "").split(".").pop().toLowerCase();
    return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", heif: "image/heif", webp: "image/webp",
      mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", "3gp": "video/3gpp" }[ext] || "";
  }

  function prepararArchivo(f, reto) {
    var mime = mimeDe(f);
    if (mime.indexOf("image/") === 0) {
      if (cupoDe("foto") <= 0) { avisoLimite("foto"); return Promise.resolve(); }
      return achicarFoto(f, 2048, 0.85).then(function (blob) {
        return achicarFoto(blob, 480, 0.72).catch(function () { return null; }).then(function (mini) { encolar(blob, reto, "foto", mini); });
      }, function () {
        if (f.size > cfg.maxFotoMB * 1048576) return aviso(t("Esa foto pesa demasiado.", "That photo is too large."), "error");
        encolar(f.slice(0, f.size, mime), reto, "foto", null);
      });
    } else if (mime.indexOf("video/") === 0) {
      if (cupoDe("video") <= 0) { avisoLimite("video"); return Promise.resolve(); }
      var limiteS = cfg.maxVideoSeg;
      return duracionVideo(f).then(function (seg) {
        if (seg > limiteS + 0.6) return aviso(t("Ese video dura " + Math.round(seg) + " s. El máximo es " + limiteS + " s: grábalo desde aquí o recórtalo.",
          "That video is " + Math.round(seg) + " s long. The limit is " + limiteS + " s: record it here or trim it."), "error");
        if (f.size > cfg.maxVideoMB * 1048576) return aviso(t("Ese video pesa más de " + cfg.maxVideoMB + " MB. Grábalo desde aquí y saldrá más liviano.",
          "That video is over " + cfg.maxVideoMB + " MB. Record it here and it'll be lighter."), "error");
        encolar(f.slice(0, f.size, mime), reto, "video");
      });
    } else {
      aviso(t("Solo se pueden subir fotos o videos.", "Only photos or videos can be uploaded."), "error");
    }
    return Promise.resolve();
  }

  function achicarFoto(f, MAX, calidad) {
    var cargar = window.createImageBitmap
      ? createImageBitmap(f, { imageOrientation: "from-image" }).catch(function () { return createImageBitmap(f); })
      : new Promise(function (ok, mal) { var i = new Image(); i.onload = function () { ok(i); }; i.onerror = mal; i.src = URL.createObjectURL(f); });
    return cargar.then(function (img) {
      var w = img.width, h = img.height, k = Math.min(1, MAX / Math.max(w, h));
      var c = document.createElement("canvas");
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return new Promise(function (ok, mal) { c.toBlob(function (b) { b ? ok(b) : mal(); }, "image/jpeg", calidad); });
    });
  }

  function duracionVideo(f) {
    return new Promise(function (ok) {
      var v = document.createElement("video");
      var url = URL.createObjectURL(f);
      var listo = function (d) { URL.revokeObjectURL(url); ok(d); };
      v.preload = "metadata";
      v.onloadedmetadata = function () { listo(isFinite(v.duration) ? v.duration : 0); };
      v.onerror = function () { listo(0); }; // no se pudo leer: que decida el tope de peso
      setTimeout(function () { listo(0); }, 8000);
      v.src = url;
    });
  }

  // ——— grabadora ———
  var G = {
    caja: document.getElementById("grab"),
    vivo: document.getElementById("grab-vivo"),
    revision: document.getElementById("grab-revision"),
    tiempo: document.getElementById("grab-tiempo"),
    rec: document.getElementById("grab-rec"),
    abajo: document.getElementById("grab-abajo"),
    decidir: document.getElementById("grab-decidir"),
    stream: null, rec_: null, trozos: [], blob: null, frontal: false, reloj: null, reto: null,
  };
  document.getElementById("grab-repetir").textContent = t("Repetir", "Retake");
  document.getElementById("grab-usar").textContent = t("Usar este video", "Use this video");
  document.getElementById("grab-cerrar").setAttribute("aria-label", t("Cerrar", "Close"));
  document.getElementById("grab-voltear").setAttribute("aria-label", t("Cambiar cámara", "Switch camera"));

  function mimeGrabacion() {
    var op = ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
    for (var i = 0; i < op.length; i++) if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(op[i])) return op[i];
    return "";
  }

  function abrirGrabadora(reto) {
    if (cupoDe("video") <= 0) return avisoLimite("video");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      // Sin grabadora en la página: la cámara del celular, y se revisa la
      // duración después.
      return elegirArchivo(reto, "video/*", true);
    }
    G.reto = reto;
    G.caja.hidden = false;
    document.body.classList.add("grab-abierta");
    mostrarVivo();
    encenderCamara();
  }

  function encenderCamara() {
    apagarCamara();
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: G.frontal ? "user" : { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: true,
    }).then(function (s) {
      G.stream = s;
      G.vivo.srcObject = s;
      G.vivo.classList.toggle("is-espejo", G.frontal);
      G.vivo.play().catch(function () {});
    }, function () {
      cerrarGrabadora();
      aviso(t("No tenemos permiso para la cámara. Te abrimos la cámara del celular.", "No camera permission. Opening your phone's camera instead."));
      elegirArchivo(G.reto, "video/*", true);
    });
  }
  function apagarCamara() {
    if (G.stream) G.stream.getTracks().forEach(function (tr) { tr.stop(); });
    G.stream = null;
  }
  function mostrarVivo() {
    G.blob = null;
    G.revision.hidden = true; G.revision.removeAttribute("src");
    G.vivo.hidden = false;
    G.abajo.hidden = false; G.decidir.hidden = true;
    G.rec.classList.remove("is-grabando");
    G.tiempo.textContent = "0:" + String(cfg.maxVideoSeg).padStart(2, "0");
    document.getElementById("grab-voltear").hidden = false;
  }
  function empezarGrabar() {
    if (!G.stream) return;
    var mime = mimeGrabacion();
    G.trozos = [];
    try {
      G.rec_ = new MediaRecorder(G.stream, { mimeType: mime || undefined, videoBitsPerSecond: 2500000, audioBitsPerSecond: 128000 });
    } catch (e) {
      G.rec_ = new MediaRecorder(G.stream);
    }
    G.rec_.ondataavailable = function (ev) { if (ev.data && ev.data.size) G.trozos.push(ev.data); };
    G.rec_.onstop = function () {
      var tipo = (G.rec_.mimeType || mime || "video/webm").split(";")[0];
      G.blob = new Blob(G.trozos, { type: tipo });
      apagarCamara();
      G.vivo.hidden = true;
      G.revision.src = URL.createObjectURL(G.blob);
      G.revision.hidden = false;
      G.revision.play().catch(function () {});
      G.abajo.hidden = true; G.decidir.hidden = false;
    };
    G.rec_.start(1000);
    G.rec.classList.add("is-grabando");
    document.getElementById("grab-voltear").hidden = true;
    var inicio = Date.now(), max = cfg.maxVideoSeg * 1000;
    G.reloj = setInterval(function () {
      var resta = Math.max(0, max - (Date.now() - inicio));
      G.tiempo.textContent = "0:" + String(Math.ceil(resta / 1000)).padStart(2, "0");
      if (resta <= 0) pararGrabar();
    }, 200);
  }
  function pararGrabar() {
    clearInterval(G.reloj);
    if (G.rec_ && G.rec_.state !== "inactive") G.rec_.stop();
  }
  function cerrarGrabadora() {
    clearInterval(G.reloj);
    if (G.rec_ && G.rec_.state !== "inactive") { G.rec_.onstop = null; G.rec_.stop(); }
    apagarCamara();
    G.caja.hidden = true;
    document.body.classList.remove("grab-abierta");
    if (G.revision.src) { G.revision.pause(); G.revision.removeAttribute("src"); }
  }
  G.rec.addEventListener("click", function () {
    if (G.rec_ && G.rec_.state === "recording") pararGrabar(); else empezarGrabar();
  });
  document.getElementById("grab-cerrar").addEventListener("click", cerrarGrabadora);
  document.getElementById("grab-voltear").addEventListener("click", function () { G.frontal = !G.frontal; encenderCamara(); });
  document.getElementById("grab-repetir").addEventListener("click", function () { mostrarVivo(); encenderCamara(); });
  document.getElementById("grab-usar").addEventListener("click", function () {
    var b = G.blob, r = G.reto;
    cerrarGrabadora();
    if (b) encolar(b, r, "video");
  });

  // ——— cola de subida (IndexedDB) ———
  var db = null;
  function abrirDB() {
    return new Promise(function (ok, mal) {
      if (!window.indexedDB) return mal();
      var pedido = indexedDB.open("fiesta-retos", 1);
      pedido.onupgradeneeded = function () { pedido.result.createObjectStore("cola", { keyPath: "id" }); };
      pedido.onsuccess = function () { db = pedido.result; ok(); };
      pedido.onerror = mal;
    });
  }
  function tx(modo) { return db.transaction("cola", modo).objectStore("cola"); }
  function cargarCola() {
    return new Promise(function (ok) {
      var r = tx("readonly").getAll();
      r.onsuccess = function () {
        cola = (r.result || []).map(function (c) { c.url = URL.createObjectURL(c.blob); return c; });
        ok(); if (est) pintar(); procesarCola();
      };
      r.onerror = function () { ok(); };
    });
  }
  function guardarEnDB(c) {
    if (!db) return;
    try { tx("readwrite").put({ id: c.id, blob: c.blob, mini: c.mini || null, reto: c.reto, tipo: c.tipo, creado: c.creado }); } catch (e) {}
  }
  function sacarDeCola(id) {
    cola = cola.filter(function (c) { if (c.id === id && c.url) URL.revokeObjectURL(c.url); return c.id !== id; });
    if (db) try { tx("readwrite").delete(id); } catch (e) {}
  }

  function encolar(blob, reto, tipo, mini) {
    if (cupoDe(tipo) <= 0) return avisoLimite(tipo);
    if (!est.nombre) return pedirNombre({ blob: blob, reto: reto, tipo: tipo, mini: mini });
    var c = { id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), blob: blob, mini: mini || null, reto: reto.id, tipo: tipo,
      creado: Date.now(), url: URL.createObjectURL(blob), progreso: null };
    cola.push(c);
    guardarEnDB(c);
    celebrar(c);
    procesarCola();
  }

  var subiendo = false, espera = 0, temporizador = null;
  function procesarCola() {
    if (subiendo || !est) return;
    var c = cola.filter(function (x) { return !x.error; })[0];
    if (!c) return;
    subiendo = true;
    clearTimeout(temporizador);
    subirUno(c).then(function (e) {
      subiendo = false; espera = 0;
      if (c.mini && e.subido) subirMini(e.subido, c.mini);
      sacarDeCola(c.id);
      est = e;
      pintar();
      procesarCola();
    }, function (err) {
      subiendo = false;
      c.progreso = null;
      // 4xx (salvo 408): no tiene arreglo reintentando.
      if (err.status && err.status >= 400 && err.status < 500 && err.status !== 408) {
        c.error = err.message;
        if (db) try { tx("readwrite").delete(c.id); } catch (e) {}
        pintar();
        aviso(err.message, "error");
        if (err.status === 429) api("/api/estado?id=" + encodeURIComponent(miId)).then(function (e) { est = e; pintar(); });
        procesarCola();
        return;
      }
      pintar();
      espera = Math.min(60000, espera ? espera * 2 : 4000);
      temporizador = setTimeout(procesarCola, espera);
    });
  }
  window.addEventListener("online", function () { espera = 0; procesarCola(); });

  // La miniatura es un extra: si falla, la galería usa la foto completa.
  function subirMini(archivoId, mini, intento) {
    if (PRUEBA) return;
    fetch(API + "/api/mini/" + archivoId + "?id=" + encodeURIComponent(miId), { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: mini })
      .then(function (r) { if (!r.ok && r.status >= 500) throw 0; }).catch(function () {
        if ((intento || 0) < 3) setTimeout(function () { subirMini(archivoId, mini, (intento || 0) + 1); }, 5000);
      });
  }

  function subirUno(c) {
    if (PRUEBA) return prueba.subir(c);
    return new Promise(function (ok, mal) {
      var x = new XMLHttpRequest();
      x.open("PUT", API + "/api/subir?id=" + encodeURIComponent(miId) + "&reto=" + encodeURIComponent(c.reto) + "&cid=" + encodeURIComponent(c.id));
      x.setRequestHeader("Content-Type", (c.blob.type || (c.tipo === "video" ? "video/mp4" : "image/jpeg")).split(";")[0]);
      var ultimo = 0;
      x.upload.onprogress = function (ev) {
        if (!ev.lengthComputable) return;
        c.progreso = ev.loaded / ev.total;
        if (Date.now() - ultimo > 400) { ultimo = Date.now(); pintar(); }
      };
      x.onload = function () {
        var d = {};
        try { d = JSON.parse(x.responseText); } catch (e) {}
        if (x.status >= 200 && x.status < 300 && d.ok !== false) ok(d);
        else { var e = new Error(d.error || ("HTTP " + x.status)); e.status = x.status; mal(e); }
      };
      x.onerror = x.ontimeout = function () { mal(new Error("red")); };
      x.timeout = 5 * 60000;
      x.send(c.blob);
    });
  }

  // pintar() en cada avance de progreso redibuja todo; para que no se
  // pierda el scroll ni el foco, solo la parte "Lo que compartiste" se
  // repinta mientras sube.
  var pintarTodo = pintar;
  pintar = function () {
    if (hechoVivo) hechoVivo();
    var mios = raiz.querySelector(".mios");
    if (subiendo && mios && est && est.retos.length) { mios.replaceWith(compartido() || mios); return; }
    pintarTodo();
  };

  // ——— modo prueba (?prueba=1): servidor de mentira en el celular ———
  var prueba = (function () {
    var lista = null, P;
    try { P = JSON.parse(localStorage.getItem("fiesta_prueba")) || null; } catch (e) { P = null; }
    var videos = {};
    function guardarP() { try { localStorage.setItem("fiesta_prueba", JSON.stringify(P)); } catch (e) {} }
    function cargarLista() {
      return lista ? Promise.resolve(lista) : import("../worker/src/retos.js?v=202612250156").then(function (m) { lista = m; return m; });
    }
    function estado() {
      var porId = {}; lista.RETOS.forEach(function (r) { porId[r.id] = r; });
      var de = function (tp) { return P.archivos.filter(function (a) { return a.tipo === tp; }).length; };
      return { ok: true, nombre: P.nombre, retos: P.retos.map(function (id) { return porId[id]; }).filter(Boolean), puedeGirar: P.retos.length < 2,
        archivos: P.archivos.slice(), quedanFotos: Math.max(0, 20 - de("foto")), quedanVideos: Math.max(0, 5 - de("video")),
        maxVideos: 5, maxFotos: 20, maxFotoMB: 20, maxVideoMB: 60, maxVideoSeg: 15 };
    }
    function falla(status, msg) { var e = new Error(msg); e.status = status; return Promise.reject(e); }
    function api(ruta, op) {
      var body = typeof op.body === "string" ? JSON.parse(op.body) : (op.body || {});
      return cargarLista().then(function (m) {
        if (ruta === "/api/config") return { ok: true, categorias: m.CATEGORIAS, retosPorPersona: 2, maxVideos: 5, maxFotos: 20, maxFotoMB: 20, maxVideoMB: 60, maxVideoSeg: 15 };
        if (ruta.indexOf("/api/estado") === 0) return P ? estado() : falla(404, "Primero escribe tu nombre.");
        if (ruta === "/api/girar") {
          P = P || { nombre: "", retos: [], archivos: [] };
          var cats = [], elegidos = [];
          var mezcla = m.RETOS.slice().sort(function () { return Math.random() - 0.5; });
          mezcla.forEach(function (r) { if (elegidos.length < 2 && cats.indexOf(r.cat) < 0) { cats.push(r.cat); elegidos.push(r.id); } });
          P.retos = elegidos; guardarP();
          return new Promise(function (ok) { setTimeout(function () { ok(estado()); }, 300); });
        }
        if (ruta === "/api/inicio") { P.nombre = String(body.nombre || "").trim(); guardarP(); return estado(); }
        var r = ruta.match(/^\/api\/mio\/([^?]+)/);
        if (r && op.method === "DELETE") { P.archivos = P.archivos.filter(function (a) { return a.id !== r[1]; }); guardarP(); return estado(); }
        return falla(404, "No existe.");
      });
    }
    function dataURL(blob) {
      return new Promise(function (ok) { var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = function () { ok(""); }; fr.readAsDataURL(blob); });
    }
    function subir(c) {
      return new Promise(function (ok) {
        c.progreso = 0;
        var iv = setInterval(function () {
          c.progreso = Math.min(1, c.progreso + 0.12); pintar();
          if (c.progreso < 1) return;
          clearInterval(iv);
          var id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
          var listo = function (url) {
            P.archivos.push({ id: id, reto: c.reto, tipo: c.tipo, mini: false, url: url, creado: new Date().toISOString() });
            guardarP();
            var e = estado(); e.subido = id; ok(e);
          };
          if (c.tipo === "video") { videos[id] = URL.createObjectURL(c.blob); listo(null); }
          else (c.mini ? dataURL(c.mini) : achicarFoto(c.blob, 480, 0.72).then(dataURL)).then(listo);
        }, 140);
      });
    }
    return { api: api, subir: subir, videos: videos };
  })();
  if (PRUEBA) document.title = "Prueba · " + document.title;

  mostrarIntro();
  iniciar();
})();

/* retos.js — los retos de la fiesta (retos.html).

   Flujo: el invitado escribe su nombre → gira la ruleta (hasta 2 retos) →
   sube fotos o videos para sus retos o "momento libre". Límites por
   celular: 5 videos (se ve el contador) y 20 fotos (no se menciona hasta
   llegar; ahí recién sale el link al Drive). Las fotos de todos se ven
   en fotos.html. Backend: el Worker de worker/ (R2 + D1).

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
  var API = (new URLSearchParams(location.search).get("api") || (LOCAL ? "http://localhost:8787" : CONF.apiUrl) || "").replace(/\/+$/, "");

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
  // Al llegar al tope: aviso, y el link al Drive (si hay) queda abajo en
  // "Lo que compartiste".
  function avisoLimite(tipo) {
    var v = tipo === "video";
    var n = v ? est.maxVideos : est.maxFotos;
    aviso(v
      ? t("Ya usaste tus " + n + " videos." + (DRIVE ? " ¿Tienes más? Súbelos a nuestro Drive (abajo)." : ""),
          "You've used your " + n + " videos." + (DRIVE ? " Got more? Upload them to our Drive (below)." : ""))
      : t("¡Llegaste a " + n + " fotos!" + (DRIVE ? " Si tienes más, súbelas a nuestro Drive (abajo)." : ""),
          "You've reached " + n + " photos!" + (DRIVE ? " Got more? Upload them to our Drive (below)." : "")), "error");
    pintar();
  }

  // ——— video de bienvenida ———
  // Sale apenas escanean, una sola vez por celular (localStorage
  // fiesta_intro). Los celulares solo reproducen solos los videos sin
  // sonido: arranca en silencio, con "Toca para activar el sonido" y
  // "Saltar". Al terminar (o al saltar) queda la página de retos.
  function mostrarIntro(forzar) {
    // Antes de activar los retos no se gasta: si no, el día de la boda ya
    // no saldría para quien abrió el link antes.
    if (!API || (!forzar && leer("fiesta_intro"))) return;
    guardar("fiesta_intro", "1");
    var v = el("video", { class: "intro-video", src: "video/intro-retos.mp4", poster: "video/intro-retos.jpg",
      playsinline: true, autoplay: true, muted: true, preload: "auto" });
    v.muted = true;
    var sonido = el("button", { type: "button", class: "intro-btn intro-sonido", text: "🔊 " + t("Toca para activar el sonido", "Tap for sound") });
    var saltar = el("button", { type: "button", class: "intro-btn intro-saltar", text: t("Saltar", "Skip") + " ›" });
    var caja = el("div", { class: "intro", role: "dialog", "aria-modal": "true", "aria-label": t("Video de bienvenida", "Welcome video") }, [v, sonido, saltar]);
    function cerrar() {
      v.pause();
      caja.classList.add("is-saliendo");
      setTimeout(function () { caja.remove(); document.body.classList.remove("intro-abierta"); }, 400);
    }
    sonido.addEventListener("click", function () {
      v.muted = false;
      if (v.ended || v.currentTime > v.duration - 0.5) v.currentTime = 0;
      v.play().catch(function () {});
      sonido.remove();
    });
    // Tocar el video también activa el sonido (es lo que la gente hace).
    v.addEventListener("click", function () { if (v.muted) sonido.click(); });
    saltar.addEventListener("click", cerrar);
    v.addEventListener("ended", cerrar);
    v.addEventListener("error", cerrar);
    document.body.classList.add("intro-abierta");
    document.body.appendChild(caja);
    var p = v.play();
    if (p && p.catch) p.catch(function () { /* sin autoplay: se ve el póster y el botón de sonido lo arranca */ });
  }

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
    }).then(pintar, function () {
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

  function encabezado() {
    return el("div", { class: "retos-head" }, [
      el("div", { class: "section-kicker sage", text: t("Retos de la fiesta", "Party challenges") }),
      el("h1", { class: "section-title", text: est ? t("¡Hola, " + est.nombre.split(" ")[0] + "!", "Hi, " + est.nombre.split(" ")[0] + "!") : t("Gira la ruleta", "Spin the wheel") }),
      el("p", { class: "retos-lede", text: t(
        "Te tocan " + cfg.retosPorPersona + " retos. Diviértete cumpliéndolos durante la fiesta y sube la foto o el video como prueba: así André y Krisli verán la boda con tus ojos.",
        "You get " + cfg.retosPorPersona + " challenges. Have fun doing them during the party and upload the photo or video as proof, so André and Krisli can see the wedding through your eyes.") }),
    ]);
  }

  function pintar() {
    raiz.innerHTML = "";
    raiz.appendChild(encabezado());
    if (!est) { raiz.appendChild(formNombre()); return; }
    raiz.appendChild(el("a", { class: "retos-galeria-link", href: "fotos.html" }, [
      el("span", { "aria-hidden": "true", text: "📷" }),
      el("span", { text: t("Ver las fotos de todos", "See everyone's photos") }),
      el("span", { "aria-hidden": "true", text: "→" }),
    ]));
    raiz.appendChild(bloqueRuleta());
    est.retos.forEach(function (r) { raiz.appendChild(tarjetaReto(r)); });
    if (!est.puedeGirar || est.retos.length) raiz.appendChild(tarjetaLibre());
    raiz.appendChild(bloqueMios());
    raiz.appendChild(el("p", { class: "retos-pie" }, [
      el("button", { type: "button", class: "retos-link", text: t("Ver el video otra vez", "Watch the video again"), onclick: function () { mostrarIntro(true); } }),
      " · ",
      t("¿No eres " + est.nombre + "? ", "Not " + est.nombre + "? "),
      el("button", { type: "button", class: "retos-link", text: t("Cambiar nombre", "Change name"), onclick: function () {
        var nuevo = prompt(t("¿Cómo te llamas?", "What's your name?"), est.nombre);
        if (nuevo && nuevo.trim().length >= 2) api("/api/inicio", { method: "POST", body: { id: miId, nombre: nuevo } }).then(function (e) { est = e; pintar(); });
      } }),
    ]));
  }

  // ——— nombre ———
  function formNombre() {
    var input = el("input", { class: "input", id: "retos-nombre", name: "nombre", autocomplete: "name", required: true, maxlength: "60",
      placeholder: t("Tu nombre y apellido", "Your full name") });
    var err = el("p", { class: "retos-error", hidden: true });
    var boton = el("button", { type: "submit", class: "btn btn-primary btn-block", text: t("Empezar", "Start") });
    var form = el("form", { class: "retos-card", novalidate: true }, [
      el("div", { class: "field" }, [el("label", { for: "retos-nombre", text: t("¿Cómo te llamas?", "What's your name?") }), input]),
      el("p", { class: "retos-nota", text: t("Así sabremos de quién es cada foto.", "So we know who took each photo.") }),
      err, boton,
    ]);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var nombre = input.value.trim();
      if (nombre.length < 2) { err.textContent = t("Escribe tu nombre.", "Please enter your name."); err.hidden = false; input.focus(); return; }
      boton.disabled = true;
      api("/api/inicio", { method: "POST", body: { id: miId, nombre: nombre } }).then(function (e) { est = e; pintar(); }, function (e) {
        boton.disabled = false; err.textContent = t("No se pudo guardar. Revisa tu señal.", "Couldn't save. Check your signal."); err.hidden = false;
      });
    });
    setTimeout(function () { input.focus(); }, 50);
    return form;
  }

  // ——— ruleta ———
  function bloqueRuleta() {
    var cats = cfg.categorias, n = cats.length, paso = 360 / n;
    var colores = ["#f7f4ea", "#e1eecc", "#fff2eb", "#eae3d2"];
    var stops = cats.map(function (c, i) { return colores[i % colores.length] + " " + (i * paso) + "deg " + ((i + 1) * paso) + "deg"; }).join(", ");
    var rueda = el("div", { class: "ruleta-rueda", style: "background: conic-gradient(" + stops + "); transform: rotate(" + giro + "deg)" },
      cats.map(function (c, i) {
        // Cada gajo es una capa del tamaño de la rueda, girada hasta su
        // ángulo; el ícono y el nombre van arriba, en el borde.
        return el("span", { class: "ruleta-ico", style: "transform: rotate(" + (i * paso + paso / 2) + "deg)" },
          [el("span", {}, [el("b", { text: c.icono }), el("small", { text: t(c.es, c.en) })])]);
      }));
    var puede = est.puedeGirar;
    var boton = el("button", { type: "button", class: "ruleta-centro", disabled: !puede || null,
      text: puede ? t("Girar", "Spin") : "✓", "aria-label": t("Girar la ruleta", "Spin the wheel") });
    var caja = el("div", { class: "retos-card ruleta-card" + (puede ? "" : " is-hecha") }, [
      el("div", { class: "ruleta" }, [el("span", { class: "ruleta-flecha", "aria-hidden": "true" }), rueda, boton]),
      el("p", { class: "retos-nota retos-centro-txt", text: puede
        ? (est.retos.length ? t("¡Te falta un reto! Gira otra vez.", "One more challenge to go! Spin again.") : t("Toca el centro para girar.", "Tap the center to spin."))
        : t("Ya tienes tus " + est.retos.length + " retos. ¡A cumplirlos!", "You have your " + est.retos.length + " challenges. Go for it!") }),
    ]);
    boton.addEventListener("click", function () {
      boton.disabled = true;
      api("/api/girar", { method: "POST", body: { id: miId } }).then(function (e) {
        var i = cats.map(function (c) { return c.id; }).indexOf(e.nuevo.cat);
        // La flecha está arriba (0°): se gira para dejar el centro del
        // gajo i debajo de ella, con 5 vueltas completas de más.
        var destino = 360 - (i * paso + paso / 2) + (Math.random() - 0.5) * paso * 0.6;
        var actual = ((giro % 360) + 360) % 360;
        giro += 360 * 5 + ((destino - actual + 360) % 360);
        rueda.style.transform = "rotate(" + giro + "deg)";
        if (navigator.vibrate) navigator.vibrate(30);
        setTimeout(function () { est = e; pintar(); revelar(e.nuevo); }, 4300);
      }, function (e) {
        boton.disabled = false;
        aviso(e.message || t("No se pudo girar. Revisa tu señal.", "Couldn't spin. Check your signal."), "error");
      });
    });
    return caja;
  }

  function revelar(reto) {
    var c = categoria(reto.cat);
    var fondo = el("div", { class: "retos-modal", role: "dialog", "aria-modal": "true" });
    var cerrar = function () { fondo.remove(); var tarjeta = document.getElementById("reto-" + reto.id); if (tarjeta) tarjeta.scrollIntoView({ behavior: "smooth", block: "center" }); };
    fondo.appendChild(el("div", { class: "retos-modal-caja" }, [
      el("div", { class: "retos-modal-ico", text: c.icono }),
      el("div", { class: "section-kicker sage", text: t("Tu reto", "Your challenge") }),
      el("p", { class: "retos-modal-txt", text: textoReto(reto) }),
      el("span", { class: "tag tag-accent-2", text: etiquetaTipo(reto.tipo) }),
      el("button", { type: "button", class: "btn btn-primary btn-block", text: t("¡Acepto!", "Challenge accepted!"), onclick: cerrar }),
    ]));
    fondo.addEventListener("click", function (ev) { if (ev.target === fondo) cerrar(); });
    document.body.appendChild(fondo);
    if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
  }

  // ——— tarjetas de reto ———
  function cumplidos(retoId) {
    return est.archivos.filter(function (a) { return a.reto === retoId; }).length +
      cola.filter(function (c) { return c.reto === retoId && !c.error; }).length;
  }

  function botonesSubir(reto) {
    var tipo = reto.tipo;
    var hijos = [];
    if (tipo !== "video") hijos.push(el("button", { type: "button", class: "btn btn-primary",
      text: "📷 " + t("Tomar foto", "Take photo"), onclick: function () { elegirArchivo(reto, "image/*", true); } }));
    if (tipo !== "foto") hijos.push(el("button", { type: "button", class: "btn btn-primary",
      text: "🎥 " + t("Grabar video", "Record video"), onclick: function () { abrirGrabadora(reto); } }));
    hijos.push(el("button", { type: "button", class: "btn btn-secondary",
      text: t("Elegir de la galería", "Choose from gallery"),
      onclick: function () { elegirArchivo(reto, tipo === "foto" ? "image/*" : tipo === "video" ? "video/*" : "image/*,video/*", false); } }));
    return el("div", { class: "reto-acciones" }, hijos);
  }

  function tarjetaReto(reto) {
    var c = categoria(reto.cat);
    var hechos = cumplidos(reto.id);
    return el("article", { class: "retos-card reto" + (hechos ? " is-cumplido" : ""), id: "reto-" + reto.id }, [
      el("div", { class: "reto-top" }, [
        el("span", { class: "reto-ico", "aria-hidden": "true", text: c.icono }),
        el("div", {}, [
          el("p", { class: "reto-txt", text: textoReto(reto) }),
          el("div", { class: "reto-tags" }, [
            el("span", { class: "tag tag-neutral", text: etiquetaTipo(reto.tipo) }),
            hechos ? el("span", { class: "tag tag-accent-2", text: "✓ " + t("Cumplido", "Done") }) : null,
          ]),
        ]),
      ]),
      botonesSubir(reto),
    ]);
  }

  function tarjetaLibre() {
    var libre = { id: "libre", cat: "detalle", tipo: "cualquiera" };
    return el("article", { class: "retos-card reto reto-libre" }, [
      el("div", { class: "reto-top" }, [
        el("span", { class: "reto-ico", "aria-hidden": "true", text: "🌿" }),
        el("div", {}, [
          el("p", { class: "reto-txt", text: t("Momento libre", "Free moment") }),
          el("p", { class: "retos-nota", text: t("¿Capturaste algo bonito que no es un reto? Compártelo también.", "Captured something lovely that isn't a challenge? Share it too.") }),
        ]),
      ]),
      botonesSubir(libre),
    ]);
  }

  // ——— lo que subí ———
  function bloqueMios() {
    var maxV = est.maxVideos, quedanV = cupoDe("video");
    var sinFotos = cupoDe("foto") <= 0, sinVideos = quedanV <= 0;
    var hijos = [
      el("div", { class: "mios-head" }, [
        el("h2", { class: "mios-titulo", text: t("Lo que compartiste", "What you've shared") }),
        // Solo se cuentan los videos; las fotos no muestran tope.
        el("span", { class: "tag " + (sinVideos ? "tag-accent" : "tag-neutral"), title: t("Videos", "Videos"),
          text: "🎥 " + (maxV - quedanV) + " / " + maxV }),
      ]),
    ];
    var grilla = el("div", { class: "mios-grilla" });
    est.archivos.forEach(function (a) {
      var src = API + "/api/mio/" + a.id + "?id=" + encodeURIComponent(miId) + (a.mini ? "&mini=1" : "");
      var media = a.tipo === "video"
        ? el("video", { src: src + "#t=0.1", muted: true, playsinline: true, preload: "metadata" })
        : el("img", { src: src, alt: "", loading: "lazy" });
      grilla.appendChild(el("figure", { class: "mio" }, [
        media,
        a.tipo === "video" ? el("span", { class: "mio-badge", text: "▶" }) : null,
        el("button", { type: "button", class: "mio-quitar", "aria-label": t("Quitar", "Remove"), text: "✕", onclick: function () { quitar(a); } }),
      ]));
    });
    cola.forEach(function (c) {
      var estado = c.error ? c.error : c.progreso != null ? Math.round(c.progreso * 100) + "%" : t("En espera de señal…", "Waiting for signal…");
      var fig = el("figure", { class: "mio is-pendiente" + (c.error ? " is-error" : "") }, [
        c.url ? (c.tipo === "video" ? el("video", { src: c.url, muted: true, playsinline: true }) : el("img", { src: c.url, alt: "" })) : null,
        el("span", { class: "mio-estado", text: estado }),
        c.progreso != null && !c.error ? el("span", { class: "mio-barra", style: "width:" + Math.round(c.progreso * 100) + "%" }) : null,
        c.error ? el("button", { type: "button", class: "mio-quitar", "aria-label": t("Quitar", "Remove"), text: "✕", onclick: function () { sacarDeCola(c.id); pintar(); } }) : null,
      ]);
      grilla.appendChild(fig);
    });
    if (!est.archivos.length && !cola.length) grilla.appendChild(el("p", { class: "retos-nota", text: t(
      "Aún no subes nada. Comparte todas las fotos que quieras y hasta " + maxV + " videos.",
      "Nothing yet. Share as many photos as you like and up to " + maxV + " videos.") }));
    hijos.push(grilla);
    if (sinFotos || sinVideos) {
      var queLlego = sinFotos && sinVideos ? t("las fotos y los videos", "photos and videos")
        : sinFotos ? t("las fotos", "photos") : t("los videos", "videos");
      hijos.push(el("div", { class: "mios-tope" }, [
        el("p", { text: t("Llegaste al máximo de " + queLlego + " que se pueden subir aquí. Para cambiar uno, quítalo con la ✕.",
          "You've reached the limit for " + queLlego + " here. To swap one, remove it with the ✕.") }),
        DRIVE ? el("a", { class: "btn btn-primary btn-block", href: DRIVE, target: "_blank", rel: "noopener",
          text: t("¿Tienes más? Súbelas a nuestro Drive", "Got more? Upload them to our Drive") }) : null,
        DRIVE ? el("p", { class: "retos-nota", text: t("Te pedirá entrar con tu cuenta de Google.", "It will ask you to sign in with Google.") }) : null,
      ]));
    }
    return el("section", { class: "retos-card mios" }, hijos);
  }

  function quitar(a) {
    if (!confirm(t("¿Quitar este archivo? Se borra para todos.", "Remove this file? It will be deleted."))) return;
    api("/api/mio/" + a.id + "?id=" + encodeURIComponent(miId), { method: "DELETE" }).then(function (e) { est = e; pintar(); },
      function () { aviso(t("No se pudo quitar. Revisa tu señal.", "Couldn't remove it. Check your signal."), "error"); });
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
    var c = { id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), blob: blob, mini: mini || null, reto: reto.id, tipo: tipo,
      creado: Date.now(), url: URL.createObjectURL(blob), progreso: null };
    cola.push(c);
    guardarEnDB(c);
    pintar();
    aviso(t("¡Listo! Lo estamos subiendo.", "Got it! Uploading now."));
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
      aviso(t("✓ Se subió tu " + (c.tipo === "video" ? "video" : "foto") + ". ¡Gracias!", "✓ Your " + (c.tipo === "video" ? "video" : "photo") + " is uploaded. Thanks!"), "ok");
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
    fetch(API + "/api/mini/" + archivoId + "?id=" + encodeURIComponent(miId), { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: mini })
      .then(function (r) { if (!r.ok && r.status >= 500) throw 0; }).catch(function () {
        if ((intento || 0) < 3) setTimeout(function () { subirMini(archivoId, mini, (intento || 0) + 1); }, 5000);
      });
  }

  function subirUno(c) {
    return new Promise(function (ok, mal) {
      var x = new XMLHttpRequest();
      x.open("PUT", API + "/api/subir?id=" + encodeURIComponent(miId) + "&reto=" + encodeURIComponent(c.reto));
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
    var mios = raiz.querySelector(".mios");
    if (subiendo && mios && est) { mios.replaceWith(bloqueMios()); return; }
    pintarTodo();
  };

  mostrarIntro();
  iniciar();
})();

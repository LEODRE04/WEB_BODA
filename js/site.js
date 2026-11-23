// site.js — interactividad del prototipo v3 (sin build step, JS plano).
// FASE 3 (en curso): el RSVP habla con W.rsvp.apiUrl (config.js) — en
// desarrollo local es server/dev_api.py con una lista de invitados de
// prueba (server/invitados.json); en producción será el Google Apps
// Script real (ver docs/RSVP-BACKEND.md). Si la API no responde, cae
// solo a guardar en localStorage — no se rompe nada mientras tanto.

(function () {
  "use strict";
  var W = window.WEDDING || {};

  // El navegador puede "recordar" el scroll de la visita anterior y
  // restaurarlo solo, incluso con el sobre tapando todo — lo desactivamos
  // para que siempre arranque arriba (además del scrollTo explícito al
  // abrir el sobre, más abajo).
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";

  // Marca "esto no vino de nuestra API" (p.ej. el 404 HTML de GitHub Pages
  // antes de desplegar el backend real) para distinguirlo de un error de
  // validación real que sí hay que mostrarle al usuario.
  function BackendUnavailable() {}
  BackendUnavailable.prototype = Object.create(Error.prototype);

  // Abre un .dialog-backdrop en dos pasos (hidden=false, y en el frame
  // siguiente la clase que lo hace visible) para que corra la transición
  // de opacidad.
  //
  // El setTimeout no es redundante: requestAnimationFrame se PAUSA en
  // pestañas en segundo plano, y sin la clase "is-open" el backdrop queda
  // con opacity:0 pero sigue siendo position:fixed/inset:0/z-index:150 —
  // o sea, un panel invisible que se traga todos los clics de la página.
  // Pasaba de verdad: confirmar asistencia y cambiar de pestaña mientras
  // se enviaba dejaba la página "congelada" al volver. Agregar la clase
  // dos veces es inofensivo.
  // (js/regalos.js tiene su propia copia de esto: esa página no carga
  // site.js, así que no hay dónde compartirlo sin acoplarlas.)
  function abrirDialogo(modal) {
    modal.hidden = false;
    var mostrar = function () { modal.classList.add("is-open"); };
    requestAnimationFrame(mostrar);
    setTimeout(mostrar, 50);
    // El foco pasa al botón principal del diálogo: con teclado o lector de
    // pantalla, antes se quedaba detrás, en la página tapada.
    var principal = modal.querySelector(".btn-primary:not([hidden])") || modal.querySelector("button:not([hidden])");
    if (principal) setTimeout(function () { try { principal.focus({ preventScroll: true }); } catch (e) {} }, 60);
  }

  ready(init);

  function ready(fn) {
    if (document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn);
  }

  function init() {
    initNav();
    initPhotoFallbacks();
    initCountdown();
    initCopyButtons();
    initDynamicLinks();
    initMusicToggle();
    initPetals();
    initCalendario();

    // Se resuelve una sola vez el invitado del link (?codigo=...) y se
    // comparte entre el saludo de arriba y el formulario de RSVP, para no
    // consultar la API dos veces.
    var codigo = codigoDelLink();
    var guestPromise = codigo ? fetchGuest(codigo) : Promise.resolve(null);

    // thanksModal necesita codigo/guestPromise (tipo_invitacion, nombre del
    // invitado) para armar el pase descargable — por eso se crea recién
    // acá, después de tenerlos, y no arriba junto a los demás init*().
    var thanksModal = initThanksModal(codigo, guestPromise);

    applyInvitationType(guestPromise);
    initGuestGreeting(codigo, guestPromise);
    initEnvelopeGate(codigo, guestPromise);
    initRsvpForm(codigo, guestPromise, thanksModal);
    initRsvpBar(codigo, guestPromise);
    initVals();
    // Las tarjetas de cada sección entran al llegar a la pantalla.
    if (window.Efectos) window.Efectos.revelar("main .envelope-card, main .prayer-card");
    initGiftListLink(codigo);
  }

  // "Agregar al calendario" en "Reserva la fecha": arma un .ics al vuelo
  // (funciona con Apple/Google/Outlook Calendar) en vez de depender de un
  // link a un solo proveedor — no requiere backend ni conexión.
  // — agregar al calendario (resumen de la confirmación, solo si va) —
  // Google Calendar y Outlook web se abren con el evento listo para
  // guardar; el .ics (Apple Calendar, Outlook de escritorio y casi
  // cualquier otra app) además trae dos avisos, una semana y un día antes.
  // Google y Outlook web no aceptan avisos desde un link: usan el que cada
  // persona tenga configurado. La hora es la de llegada (weddingDateISO),
  // la misma que dice toda la invitación.
  function datosEvento() {
    var start = new Date(W.weddingDateISO);
    if (isNaN(start.getTime())) return null;
    var nombres = W.couple ? W.couple.a + " & " + W.couple.b : "André & Krisli";
    var codigo = codigoDelLink();
    var link = window.location.origin + window.location.pathname.replace(/[^/]*$/, "") +
      (codigo ? "index.html?codigo=" + encodeURIComponent(codigo) : "");
    return {
      start: start,
      end: new Date(start.getTime() + 5 * 60 * 60 * 1000), // 5h: ceremonia + recepción, aprox.
      titulo: "Boda de " + nombres,
      lugar: W.venue ? W.venue.name + ", " + W.venue.area : "",
      detalle: "Te esperamos a las " + (W.arrivalLabel || "") + " en la iglesia. Tu invitación: " + link,
    };
  }

  function initCalendario() {
    var menu = document.querySelector("#rsvp-saved-cal");
    var ev = datosEvento();
    if (!menu || !ev) return;
    function utc(d) { return d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z"; }

    var google = menu.querySelector('[data-cal="google"]');
    if (google) google.href = "https://calendar.google.com/calendar/render?action=TEMPLATE" +
      "&text=" + encodeURIComponent(ev.titulo) +
      "&dates=" + utc(ev.start) + "/" + utc(ev.end) +
      "&ctz=America/Lima" +
      "&location=" + encodeURIComponent(ev.lugar) +
      "&details=" + encodeURIComponent(ev.detalle);

    var outlook = menu.querySelector('[data-cal="outlook"]');
    if (outlook) outlook.href = "https://outlook.live.com/calendar/0/action/compose?path=%2Fcalendar%2Faction%2Fcompose&rru=addevent" +
      "&subject=" + encodeURIComponent(ev.titulo) +
      "&startdt=" + encodeURIComponent(ev.start.toISOString()) +
      "&enddt=" + encodeURIComponent(ev.end.toISOString()) +
      "&location=" + encodeURIComponent(ev.lugar) +
      "&body=" + encodeURIComponent(ev.detalle);

    var ics = menu.querySelector('[data-cal="ics"]');
    if (ics) ics.addEventListener("click", function () {
      function esc(t) { return String(t || "").replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/;/g, "\\;"); }
      function aviso(cuando, texto) {
        return ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + esc(texto), "TRIGGER:" + cuando, "END:VALARM"];
      }
      var lineas = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//" + esc(ev.titulo) + "//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        "UID:boda-" + ev.start.getTime() + "@boda-andre-krisli.vercel.app",
        "DTSTAMP:" + utc(new Date()),
        "DTSTART:" + utc(ev.start),
        "DTEND:" + utc(ev.end),
        "SUMMARY:" + esc(ev.titulo),
        "LOCATION:" + esc(ev.lugar),
        "DESCRIPTION:" + esc(ev.detalle),
      ].concat(aviso("-P7D", "En una semana: " + ev.titulo))
       .concat(aviso("-P1D", "Mañana: " + ev.titulo))
       .concat(["END:VEVENT", "END:VCALENDAR"]);
      var texto = lineas.join("\r\n");
      // En iPhone/iPad una descarga de .ics no abre el calendario; navegar
      // al archivo sí muestra "Agregar al calendario".
      if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
        window.location.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(texto);
        return;
      }
      var url = URL.createObjectURL(new Blob([texto], { type: "text/calendar;charset=utf-8" }));
      var a = document.createElement("a");
      a.href = url;
      a.download = "Boda-Andre-y-Krisli.ics";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });

    // Elegida una opción, el menú se cierra.
    menu.querySelectorAll(".cal-menu-op").forEach(function (op) {
      op.addEventListener("click", function () { menu.open = false; });
    });
  }

  // La lista de regalos elegible vive en su propia página (regalos.html)
  // — acá solo se le pasa el ?codigo= para que allá precargue el nombre
  // en "De parte de", igual que hace el RSVP.
  function initGiftListLink(codigo) {
    var link = document.querySelector("#gift-list-link");
    if (link && codigo) link.href = "regalos.html?codigo=" + encodeURIComponent(codigo);
  }

  // Invitación solo a la ceremonia (tipo_invitacion en la lista de
  // invitados, ver docs/RSVP-BACKEND.md): agrega una clase al <body> que
  // oculta por CSS todo lo marcado [data-reception-only] — ubicación de
  // la recepción y campos del RSVP que no aplican.
  function applyInvitationType(guestPromise) {
    // Por defecto se asume lo más restrictivo (solo ceremonia): si alguien
    // borra el "?codigo=" del link, escribe uno inventado, o el backend no
    // responde, NO debe ver que existe una recepción. Solo se desbloquea
    // la versión completa cuando el backend CONFIRMA un código válido con
    // tipo_invitacion "completa".
    // (Esto no oculta el HTML del navegador: alguien con las herramientas
    // de desarrollador podría igual ver el contenido marcado
    // [data-reception-only]. Frena el "borro el link y miro", no a alguien
    // que abre el inspector a propósito.)
    document.body.classList.add("solo-ceremonia");
    guestPromise.then(function (guest) {
      if (guest && guest.found && guest.tipo_invitacion !== "ceremonia") {
        document.body.classList.remove("solo-ceremonia");
      }
      // "Significativa": sabemos que no podrán venir. Ven la invitación
      // completa, pero sin regalos ni confirmación, y con las fotos.
      if (esSignificativa(guest)) {
        document.body.classList.add("significativa");
        initGaleriaFiesta();
      }
    });
  }

  function esSignificativa(guest) {
    return !!(guest && guest.found && guest.tipo_invitacion === "significativa");
  }

  // Fotos de la fiesta (WEDDING.galeriaFiesta en config.js). Cada foto abre
  // en grande en otra pestaña; sin fotos todavía, queda el aviso.
  function initGaleriaFiesta() {
    var fotos = (window.WEDDING && WEDDING.galeriaFiesta) || [];
    var grid = document.querySelector("#fotos-grid");
    var aviso = document.querySelector("#fotos-aviso");
    if (!grid || !fotos.length) return;
    fotos.forEach(function (src, i) {
      var a = document.createElement("a");
      a.href = src;
      a.target = "_blank";
      a.rel = "noopener";
      var img = document.createElement("img");
      img.src = src;
      img.alt = "Foto " + (i + 1) + " de la boda";
      img.loading = "lazy";
      img.decoding = "async";
      a.appendChild(img);
      grid.appendChild(a);
    });
    grid.hidden = false;
    if (aviso) aviso.textContent = "Gracias por acompañarnos con el corazón. Toca una foto para verla en grande.";
  }

  // Arma "1 pase reservado" / "3 pases reservados" + "la ceremonia" /
  // "la ceremonia y la recepción" — lo usan el saludo de arriba y el sobre.
  function guestPassInfo(guest) {
    var passes = 1 + (Number(guest.acompanantes_permitidos) || 0);
    return {
      passLabel: passes === 1 ? "1 pase reservado" : passes + " pases reservados",
      evento: guest.tipo_invitacion === "ceremonia" ? "la ceremonia" : "la ceremonia y la recepción",
    };
  }

  // — saludo personalizado arriba de la página, para quien entra con un
  // link de invitado (?codigo=...): nombre + cuántos pases tiene. Mientras
  // se resuelve el fetch (puede tardar 1-2s contra el backend real) se ve
  // un loader en vez de un hueco en blanco — pero solo si hay "codigo" en
  // el link: a un visitante sin código nunca le prometemos algo que no va
  // a llegar. —
  function initGuestGreeting(codigo, guestPromise) {
    var el = document.querySelector("#guest-greeting");
    if (!el) return;
    var loading = el.querySelector("[data-guest-loading]");
    var ready = el.querySelector("[data-guest-ready]");
    if (codigo && loading) {
      el.hidden = false;
      loading.hidden = false;
    }
    var welcome = document.querySelector("[data-guest-welcome]");
    guestPromise.then(function (guest) {
      if (loading) loading.hidden = true;
      if (!guest || !guest.found) { el.hidden = true; return; } // no reconocido o API caída: no se muestra nada
      var pases = 1 + (Number(guest.acompanantes_permitidos) || 0);
      var info = guestPassInfo(guest);

      // "Hola, {nombre}" y debajo, como oración, cuántos pases tiene. El
      // "nos encantaría que nos acompañes en…" pasa a la frase de
      // bienvenida de abajo, ya con la portada de por medio.
      el.querySelector("[data-guest-text]").textContent = guest.nombre;
      var frase = el.querySelector("[data-guest-pases-frase]");
      var cuantos = document.createElement("b");
      cuantos.textContent = pases + (pases === 1 ? " pase" : " pases");
      frase.textContent = "";
      if (esSignificativa(guest)) frase.textContent = "Queremos que seas parte de nuestra boda";
      else frase.append("Tienes ", cuantos, (pases === 1 ? " reservado" : " reservados") + " para nuestra boda");
      if (ready) ready.hidden = false;
      el.hidden = false;

      if (welcome) {
        // Los pases ya los dice el saludo de arriba: acá no se repiten.
        welcome.textContent = esSignificativa(guest)
          ? "Sabemos que esta vez no podrás acompañarnos, pero queríamos que tuvieras tu invitación. Después de la boda compartiremos aquí las fotos para que vivas este día con nosotros."
          : "Estamos muy felices de poder invitarte. Te esperamos en " + info.evento + ".";
        welcome.hidden = false;
      }
    });
  }

  // — sobre de apertura (tema "elegante dorado", ver css/theme-elegante.css):
  // muestra el mismo dato de pases antes de abrir, y anima la apertura. —
  function initEnvelopeGate(codigo, guestPromise) {
    var gate = document.querySelector("#envelope-gate");
    if (!gate) return;

    // Si ya abrió el sobre antes en esta misma sesión del navegador —
    // por ejemplo, volviendo de la lista de regalos (regalos.html) con
    // "← Volver a la invitación" — no lo vuelve a tapar todo: sigue
    // directo a la página ya abierta. sessionStorage a propósito (no
    // localStorage): en una visita nueva de verdad (otro día) sí lo
    // vuelve a ver, es solo para no repetirlo dentro de la misma visita.
    var yaAbrio = false;
    try { yaAbrio = sessionStorage.getItem("envelope_opened") === "1"; } catch (e) {}
    if (yaAbrio) {
      gate.hidden = true;
      // El navegador intenta saltar al #ancla de la URL (p.ej. "#rsvp"
      // al volver desde el modal de agradecimiento de un regalo) antes
      // de que este script corra, pero con el sobre todavía tapando
      // todo ese salto no sirve de nada — hay que repetirlo ya con el
      // sobre afuera. Se repite varias veces porque el layout todavía
      // se sigue moviendo un rato (foto grande cargando, banner de
      // "Hola, {nombre}" que aparece cuando responde la API) — sin esto
      // el salto puede quedar corto si algo de eso corre después.
      // behavior:"instant" a propósito: con el "scroll-behavior: smooth"
      // global (site.css), un scrollIntoView disparado por script (no
      // por un clic real) puede quedarse pegado en 0 sin completar la
      // animación — instantáneo evita ese problema y además no tiene
      // sentido animar un salto que pasa apenas se abre la página.
      if (window.location.hash) {
        var target = document.querySelector(window.location.hash);
        if (target) {
          var irAlAncla = function () { target.scrollIntoView({ block: "start", behavior: "instant" }); };
          irAlAncla();
          setTimeout(irAlAncla, 300);
          setTimeout(irAlAncla, 900);
          window.addEventListener("load", irAlAncla);
        }
      }
      return;
    }

    var guestText = gate.querySelector("#envelope-guest-text");
    var guestLoading = gate.querySelector("#envelope-guest-loading");
    var toBlock = gate.querySelector("#envelope-to");
    var toName = gate.querySelector("#envelope-to-name");
    var toCount = gate.querySelector("#envelope-to-count");
    // La línea "Preparando tu invitación…" de antes ya no se muestra: la
    // reemplaza la carga del sobre (iniciarCarga, más abajo), que dice lo
    // mismo con un porcentaje y un hilo alrededor del sobre.
    iniciarCarga(gate, codigo, guestPromise);
    guestPromise.then(function (guest) {
      if (guestLoading) guestLoading.hidden = true;
      if (!guest || !guest.found) return;
      var info = guestPassInfo(guest);

      // El nombre y los pases van dentro del sobre, en grande. La frase
      // de abajo se queda solo con lo que no cabe ahí (a qué está
      // invitado) — antes repetía las tres cosas en un párrafo gris.
      if (toBlock && toName && toCount) {
        toName.textContent = guest.nombre;
        var nPases = 1 + (Number(guest.acompanantes_permitidos) || 0);
        toCount.textContent = nPases;
        var toCountTxt = gate.querySelector("#envelope-to-count-txt");
        if (toCountTxt) toCountTxt.textContent = nPases === 1 ? "pase" : "pases";
        // A quien no podrá venir no se le muestran pases reservados.
        var toPases = gate.querySelector(".envelope-to-pases");
        if (toPases) toPases.hidden = esSignificativa(guest);
        toBlock.hidden = false;
      }
      if (guestText) {
        guestText.textContent = esSignificativa(guest) ? "Con cariño, tu invitación a nuestra boda." : "Te esperamos en " + info.evento + ".";
        guestText.hidden = false;
      }
    });

    var btn = gate.querySelector("#envelope-open-btn");
    if (!btn) return;
    btn.addEventListener("click", function () {
      if (gate.classList.contains("is-opening") || gate.dataset.abriendo) return; // evita doble click
      if (window.Efectos) window.Efectos.sonido.desbloquear(); // el sonido de papel necesita un toque
      gate.dataset.abriendo = "1";
      // Si llegó con un link a una sección (o quedó scrolleado de antes),
      // que al abrir el sobre siempre arranque desde arriba.
      window.scrollTo(0, 0);
      try { sessionStorage.setItem("envelope_opened", "1"); } catch (e) {}
      avisarApertura(codigo);
      // Si se abrió raspando el sello (js/sello-raspable.js), se deja
      // ver cómo salta el lacre antes de levantar la solapa: sin esta
      // pausa la solapa se va mientras el sello todavía se deshace.
      var pausa = gate.classList.contains("seal-broken") ? 420 : 0;
      setTimeout(abrirSobre, pausa);
    });

    function abrirSobre() {
      gate.classList.add("is-opening");
      if (window.Efectos) window.Efectos.sonido.papel();

      // Tres tiempos, encadenados con los de css/theme-elegante.css:
      //   0ms    se levanta la solapa y la hoja empieza a salir
      //   900ms  la hoja ya asomó: pasa al frente y crece hasta cubrir
      //          la pantalla, mientras el resto del sobre se apaga
      //   1750ms el sobre termina de desvanecerse, con la hoja todavía
      //          tapando, así que el cambio no se ve
      //   2150ms fuera del todo
      // setTimeout y no requestAnimationFrame a propósito: rAF se
      // congela si la pestaña pasa a segundo plano y el sobre se
      // quedaría trabado tapando la invitación.
      setTimeout(function () {
        // Cuánto tiene que crecer la hoja para tapar la pantalla desde
        // donde quedó: se mide en el momento, porque depende del tamaño
        // de la ventana y de si el sobre mostraba destinatario o no.
        var hoja = gate.querySelector(".envelope-letter");
        if (hoja) {
          var r = hoja.getBoundingClientRect();
          var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          var escala = Math.max(
            Math.max(cx, window.innerWidth - cx) / (r.width / 2),
            Math.max(cy, window.innerHeight - cy) / (r.height / 2)
          );
          gate.style.setProperty("--letter-scale", Math.ceil(escala * 1.15));
        }
        gate.classList.add("is-unfolding");
        // Cañón de confeti a toda la pantalla mientras la hoja crece.
        if (window.Efectos) window.Efectos.confeti();
      }, 900);
      setTimeout(function () { gate.classList.add("is-open"); }, 1750);
      setTimeout(function () { gate.hidden = true; window.scrollTo(0, 0); }, 2150);
    }
  }

  // — barra fija "Confirmar" (solo celular; el CSS la oculta en pantallas
  // anchas, donde el menú ya tiene el botón) —
  // Aparece solo si el invitado tiene link válido y todavía no respondió,
  // y se esconde mientras está a la vista el formulario o el botón
  // "Confirmar asistencia" de la portada: nunca hay dos "Confirmar" en
  // pantalla a la vez. Al responder desaparece para siempre.
  function initRsvpBar(codigo, guestPromise) {
    var bar = document.querySelector("#rsvp-bar");
    if (!bar || !codigo) return;
    var plazo = bar.querySelector("#rsvp-bar-deadline");
    // "Hasta el…" y no "Responde antes del…": con la letra más grande de
    // celular, la versión larga se partía en dos líneas en un teléfono de
    // 360px y la barra crecía.
    if (plazo && W.rsvp && W.rsvp.editUntilLabel) plazo.textContent = "Hasta el " + W.rsvp.editUntilLabel;

    var respondio = false;
    var puede = false;
    var aLaVista = {};
    function pintar() {
      var algunoVisible = Object.keys(aLaVista).some(function (k) { return aLaVista[k]; });
      var mostrar = puede && !respondio && !algunoVisible;
      bar.hidden = !mostrar;
      document.body.classList.toggle("has-rsvp-bar", mostrar);
    }

    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { aLaVista[e.target.id || "cta"] = e.isIntersecting; });
        pintar();
      });
      ["#rsvp", ".hero-cta"].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) io.observe(el);
      });
    }

    document.addEventListener("rsvp:respondido", function () { respondio = true; pintar(); });
    guestPromise.then(function (guest) {
      // Sin respuesta de la API igual se puede confirmar (el formulario
      // pide el nombre), así que la barra sale; con un link que no existe
      // o una respuesta ya guardada, no.
      if (guest && (!guest.found || guest.respuesta)) return;
      puede = true;
      pintar();
    });
  }

  // — mensajes de error, con el mismo formato en toda la web —
  // Qué falló (en negrita), por qué en una frase y qué hacer. Se arma con
  // nodos y no con innerHTML porque el detalle puede venir del servidor.
  var ERROR_CONEXION = "Parece que hay un problema de conexión. Inténtalo nuevamente en unos momentos.";
  // Los mensajes del servidor vienen en minúscula y algunos son técnicos:
  // los más comunes se dicen en lenguaje de invitado; el resto, con
  // mayúscula inicial y punto final.
  function detalleServidor(msg) {
    msg = String(msg || "").trim();
    if (!msg) return ERROR_CONEXION;
    var m = msg.match(/supera los asistentes de tu invitación \((\d+)\)/);
    if (m) return "Tu invitación es para " + m[1] + (m[1] === "1" ? " persona." : " personas.");
    if (/código de invitado no reconocido/.test(msg)) return "No reconocemos tu link de invitación. Escríbenos por WhatsApp y te enviamos el correcto.";
    if (/imagen es demasiado pesada/.test(msg)) return "La imagen de la constancia pesa demasiado. Prueba con una captura de pantalla.";
    if (/constancia tiene que ser una imagen/.test(msg)) return "La constancia tiene que ser una imagen (una foto o una captura de pantalla).";
    msg = msg.charAt(0).toUpperCase() + msg.slice(1);
    return /[.!?]$/.test(msg) ? msg : msg + ".";
  }
  function mostrarError(el, titulo, detalle) {
    el.innerHTML = "";
    var b = document.createElement("strong");
    b.textContent = titulo;
    el.appendChild(b);
    el.appendChild(document.createTextNode(" " + (detalle || ERROR_CONEXION)));
    el.hidden = false;
  }

  // — "puede tardar unos segundos" —
  // Con el backend dormido, un envío puede quedarse varios segundos en
  // "Enviando…" sin ninguna otra señal, y a los 4-5 s la gente vuelve a
  // tocar o cierra la página. Si pasan 4 s, aparece una línea debajo del
  // botón que lo explica. Devuelve la función que la quita.
  function avisoEnvioLento(btn) {
    var nota = null;
    var timer = setTimeout(function () {
      nota = document.createElement("p");
      nota.className = "envio-lento";
      nota.setAttribute("role", "status");
      nota.textContent = "Puede tardar unos segundos; no cierres la página.";
      btn.insertAdjacentElement("afterend", nota);
    }, 4000);
    return function () {
      clearTimeout(timer);
      if (nota) nota.remove();
    };
  }

  // — el vals del código de vestimenta —
  // La primera vez que la sección se ve, un segundo y medio después, el
  // vestido y el traje bailan (la animación está en site.css). Tocar
  // cualquiera de los dos lo repite. Con "reducir movimiento" no baila.
  function initVals() {
    var pista = document.querySelector(".dresscode");
    if (!pista) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var bailando = false;
    // Cuánto se acerca cada figura para que las manos de adentro se
    // encuentren: con los brazos en posición, de centro a centro tienen
    // que quedar a ~160 unidades del viewBox (que mide 120 de ancho).
    function medirPareja() {
      var v = pista.querySelector(".dresscode-figure-dress");
      var t = pista.querySelector(".dresscode-figure-suit");
      if (!v || !t) return;
      var rv = v.getBoundingClientRect(), rt = t.getBoundingClientRect();
      var ahora = (rt.left + rt.width / 2) - (rv.left + rv.width / 2);
      var meta = 160 * rv.width / 120;
      pista.style.setProperty("--acercar", ((ahora - meta) / 2).toFixed(1) + "px");
      // En la vuelta se juntan 50 unidades más cada uno: la mano de él
      // queda sobre la cabeza de ella.
      pista.style.setProperty("--giro", (50 * rv.width / 120).toFixed(1) + "px");
    }
    function bailar() {
      if (bailando) return;
      bailando = true;
      medirPareja();
      pista.classList.remove("is-bailando");
      void pista.offsetWidth; // reinicia la animación si ya había bailado
      pista.classList.add("is-bailando");
    }
    var traje = pista.querySelector(".dresscode-figure-suit");
    // Las partes (brazos, cabeza, pies) también disparan animationend y
    // suben hasta acá: solo cuenta el del traje entero.
    if (traje) traje.addEventListener("animationend", function (e) {
      if (e.target !== traje) return;
      bailando = false;
      pista.classList.remove("is-bailando");
    });
    pista.querySelectorAll(".dresscode-figure").forEach(function (f) {
      f.addEventListener("click", bailar);
    });
    if (!("IntersectionObserver" in window)) return;
    var io = new IntersectionObserver(function (entradas) {
      if (!entradas.some(function (e) { return e.isIntersecting; })) return;
      io.disconnect();
      setTimeout(bailar, 1500);
    }, { threshold: 0.6 });
    io.observe(pista);
  }

  // — la carga del sobre —
  // Pantalla de carga adaptada de "Carta escrita y enviada": una mano con
  // pluma escribe la carta, la carta entra al sobre, se cierra, se sella y
  // el sobre sale volando. Tapa el sobre de la invitación mientras se busca
  // el nombre del invitado (Apps Script tarda de 2 a 40 s si estaba
  // dormido). Al irse, llega el sobre de verdad y el sello se estampa.
  //
  // Cuándo se va:
  //   - como mínimo, una carta completa (hasta que el sobre sale volando);
  //   - si el nombre llegó, justo cuando el sobre vuela, salvo que falten
  //     más de 2,5 s para eso: entonces se va ya, sin hacer esperar;
  //   - si el nombre no llega en 12 s, se va igual y el nombre se escribe
  //     en el sobre cuando llegue.
  // Sin movimiento (reducir movimiento), se va en cuanto hay nombre.
  function iniciarCarga(gate, codigo, guestPromise) {
    var sobre = gate.querySelector(".envelope");
    var carta = gate.querySelector("#carta-loader");
    if (sobre) {
      var onda = document.createElement("span");
      onda.className = "seal-ripple";
      onda.setAttribute("aria-hidden", "true");
      sobre.appendChild(onda);
    }
    if (!carta) {
      gate.classList.add("is-loaded", "is-stamped");
      return;
    }

    var quieto = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var CICLO_MS = 5600;   // igual que --carta-dur en theme-elegante.css
    var VUELO = 0.9;       // fracción del ciclo en que el sobre ya salió volando
    var MIN_MS = quieto ? 300 : CICLO_MS * VUELO;
    var MAX_MS = 12000;
    var ESPERA_MAX_MS = 2500;
    var lento = carta.querySelector("#carta-lento");

    carta.hidden = false;
    gate.classList.add("is-loading");

    var t0 = performance.now();
    var resuelto = !codigo;
    guestPromise.then(function () { resuelto = true; }, function () { resuelto = true; });

    var terminado = false;
    // setInterval y no requestAnimationFrame: rAF se congela con la
    // pestaña en segundo plano y la carta no se iría nunca.
    var intervalo = setInterval(paso, 100);

    function paso() {
      if (terminado) return;
      var el = performance.now() - t0;
      if (lento && el > 8000) lento.hidden = false;
      var listo = resuelto || el > MAX_MS;
      if (!listo || el < MIN_MS) return;
      if (!quieto && el < MAX_MS) {
        var fase = (el % CICLO_MS) / CICLO_MS;
        var falta = fase < VUELO ? (VUELO - fase) * CICLO_MS : 0;
        if (falta > 0 && falta <= ESPERA_MAX_MS) return;
      }
      terminar();
    }

    function terminar() {
      terminado = true;
      clearInterval(intervalo);
      carta.classList.add("is-done");
      setTimeout(function () { carta.hidden = true; }, 550);
      gate.classList.remove("is-loading");
      gate.classList.add("is-loaded");
      // el sello cae cuando el sobre ya llegó, como en la versión anterior
      setTimeout(function () { gate.classList.add("is-stamped"); }, quieto ? 0 : 800);
    }
  }

  // — nav móvil —
  function initNav() {
    var nav = document.querySelector(".site-nav");
    var toggle = document.querySelector(".nav-toggle");
    if (!nav || !toggle) return;
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    nav.querySelectorAll(".nav-links a").forEach(function (a) {
      a.addEventListener("click", function () {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }

  // — placeholders de foto: si la <img> real (img/p1.jpg, etc.) carga,
  // se oculta la etiqueta "foto pendiente"; si falla (o no existe todavía),
  // se remueve la imagen rota y se deja el placeholder visible. —
  function initPhotoFallbacks() {
    document.querySelectorAll(".photo img").forEach(function (img) {
      var slot = img.closest(".photo");
      // Skeleton mientras baja: sin esto, en datos móviles se veía un rato
      // el marcador de desarrollo ("Foto de portada — coloca img/p3.jpg").
      if (window.Efectos) window.Efectos.esperarFoto(img, slot);
      img.addEventListener("load", function () {
        if (slot) slot.classList.add("has-img");
      });
      img.addEventListener("error", function () {
        img.remove();
      });
      if (img.complete && img.naturalWidth > 0 && slot) {
        slot.classList.add("has-img");
      }
    });
  }

  // — cuenta regresiva —
  // Actualiza TODAS las apariciones de cada unidad (hay un countdown en la
  // portada y otro en el pie de página, ambos con los mismos data-countdown).
  function initCountdown() {
    var els = {
      dias: document.querySelectorAll('[data-countdown="dias"]'),
      horas: document.querySelectorAll('[data-countdown="horas"]'),
      mins: document.querySelectorAll('[data-countdown="mins"]'),
      segs: document.querySelectorAll('[data-countdown="segs"]'),
    };
    if (!els.dias.length || !W.weddingDateISO) return;
    var target = new Date(W.weddingDateISO).getTime();

    // Pequeño "tick" (rebote) cada vez que el número realmente cambia —
    // se ve en las dos apariciones (portada y pie de página).
    function setAll(nodeList, text) {
      nodeList.forEach(function (el) {
        if (el.textContent === text) return;
        el.textContent = text;
        el.classList.remove("tick");
        void el.offsetWidth; // fuerza reflow para poder repetir la animación
        el.classList.add("tick");
      });
    }

    // El día de la boda (en hora de Lima, aunque el invitado esté en otro
    // país) la cuenta regresiva deja paso a un "¡Hoy es el día!": contar
    // horas y minutos esa misma mañana se siente frío. Solo ese día; antes
    // y después se queda la cuenta como siempre.
    var grid = document.querySelector(".countdown-grid");
    var hoyEl = document.querySelector("#countdown-hoy");
    function diaLima(t) { return new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Lima" }); }
    var diaBoda = diaLima(target);
    function esElDia() { return diaLima(Date.now()) === diaBoda; }
    function mostrarHoy() {
      if (!hoyEl || !grid) return false;
      grid.hidden = true;
      hoyEl.hidden = false;
      return true;
    }
    if (esElDia() && mostrarHoy()) return;

    function tick() {
      if (esElDia() && mostrarHoy()) { clearInterval(intervalo); return; }
      var diff = Math.max(0, target - Date.now());
      var s = Math.floor(diff / 1000);
      var d = Math.floor(s / 86400);
      s -= d * 86400;
      var h = Math.floor(s / 3600);
      s -= h * 3600;
      var m = Math.floor(s / 60);
      s -= m * 60;
      setAll(els.dias, String(d));
      setAll(els.horas, pad2(h));
      setAll(els.mins, pad2(m));
      setAll(els.segs, pad2(s));
    }
    var intervalo = setInterval(tick, 1000);
    tick();
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  // — pétalos cayendo (decorativo): la forma y la caída están en CSS
  // (.petal, @keyframes petal-fall en site.css) — acá solo se generan N
  // pétalos con tamaño/velocidad/balanceo al azar (para que no caigan
  // todos idénticos, se vería mecánico) y se reparten por el ancho de la
  // pantalla. Respeta "menos movimiento": si el visitante lo prefiere, ni
  // siquiera se generan (además el CSS los oculta por si acaso). —
  function initPetals() {
    var container = document.querySelector(".petals");
    if (!container) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    var count = window.innerWidth < 640 ? 8 : 14;
    for (var i = 0; i < count; i++) {
      var petal = document.createElement("span");
      petal.className = "petal";
      var size = 8 + Math.random() * 10; // 8-18px
      var duration = 11 + Math.random() * 9; // 11-20s: caída lenta y pareja
      var sway = 20 + Math.random() * 45; // 20-65px de balanceo
      var opacity = 0.5 + Math.random() * 0.35;
      petal.style.left = (Math.random() * 100).toFixed(1) + "%";
      petal.style.setProperty("--size", size.toFixed(1) + "px");
      petal.style.setProperty("--duration", duration.toFixed(1) + "s");
      // delay negativo: arranca a mitad de camino de su propia animación,
      // así no caen todos juntos desde arriba al cargar la página.
      petal.style.setProperty("--delay", (-Math.random() * duration).toFixed(1) + "s");
      petal.style.setProperty("--sway", sway.toFixed(0) + "px");
      petal.style.setProperty("--opacity", opacity.toFixed(2));
      container.appendChild(petal);
    }
  }

  // — música de fondo (tema "elegante dorado"): arranca al abrir el sobre
  // (ese clic cuenta como interacción real del usuario, así que el
  // navegador sí permite reproducir sonido ahí) y queda un botón flotante
  // para pausar/reanudar. Si no existe #bg-music (tema apagado), no hace
  // nada. —
  function initMusicToggle() {
    var audio = document.querySelector("#bg-music");
    var btn = document.querySelector("#music-toggle");
    if (!audio || !btn) return;

    var iconPlaying = btn.querySelector(".icon-playing");
    var iconPaused = btn.querySelector(".icon-paused");
    var label = btn.querySelector("#music-toggle-text");

    var revealTimer = null;
    function revealBriefly() {
      // Muestra la pastilla con el texto un momento sola (sin necesitar
      // :hover) — en el celular no existe el hover que la revela, así que
      // sin esto el botón nunca explica qué hace al tocarlo. Se dispara
      // acá mismo (cada cambio de estado: al aparecer y en cada toque).
      btn.classList.add("is-revealed");
      clearTimeout(revealTimer);
      revealTimer = setTimeout(function () { btn.classList.remove("is-revealed"); }, 1800);
    }

    function setPlayingUI(isPlaying) {
      // .hidden (la propiedad, no el atributo) no existe en elementos SVG,
      // así que asignarla no hacía nada — el ícono nunca cambiaba. Se
      // alterna el atributo "hidden" directamente, que sí funciona en
      // cualquier elemento vía la regla [hidden]{display:none} del navegador.
      iconPlaying.toggleAttribute("hidden", !isPlaying);
      iconPaused.toggleAttribute("hidden", isPlaying);
      var text = isPlaying ? "Pausar música" : "Reanudar música";
      btn.setAttribute("aria-pressed", String(isPlaying));
      btn.setAttribute("aria-label", text);
      if (label) label.textContent = text;
      revealBriefly();
    }

    // Música que sigue entre páginas (js/efectos.js): se anota si el
    // invitado la dejó sonando o la pausó, para que la mesa de regalos (y
    // la vuelta a la invitación) la retomen igual.
    var marcarMusica = function (sonando) { if (window.Efectos) window.Efectos.musica.marcar(sonando); };

    btn.addEventListener("click", function () {
      if (audio.paused) {
        window.Efectos.musica.sonar(audio).then(function () { setPlayingUI(true); marcarMusica(true); }).catch(function () {});
      } else {
        audio.pause();
        setPlayingUI(false);
        marcarMusica(false);
      }
    });

    var gate = document.querySelector("#envelope-gate");
    var openBtn = gate && gate.querySelector("#envelope-open-btn");
    if (openBtn) {
      openBtn.addEventListener("click", function () {
        btn.hidden = false;
        window.Efectos.musica.sonar(audio).then(function () { setPlayingUI(true); marcarMusica(true); }).catch(function () { setPlayingUI(false); });
      });
    }

    // Volviendo de la mesa de regalos (o recargando), el sobre ya no se
    // muestra y nadie toca "abrir": si la música venía sonando, se retoma.
    var sobreYaAbierto = false;
    try { sobreYaAbierto = sessionStorage.getItem("envelope_opened") === "1"; } catch (e) {}
    if (sobreYaAbierto && window.Efectos) {
      var estado = window.Efectos.musica.estado();
      if (estado) {
        btn.hidden = false;
        // En pausa hasta que de verdad suene: el navegador puede esperar al
        // primer toque del invitado para dejarla sonar.
        setPlayingUI(false);
        window.Efectos.musica.continuar(audio, function () { setPlayingUI(true); });
      }
    }

    // Pausa sola al salir de la pestaña (cambiar de pestaña, minimizar) o del
    // navegador (cambiar de app con el navegador de fondo), y reanuda al
    // volver — pero solo si fue ella la que pausó; si el invitado la pausó
    // a mano con el botón, se queda pausada aunque vuelva a la pestaña.
    var pausedAutomatically = false;
    function handleAutoPause(shouldPause) {
      if (shouldPause) {
        if (!audio.paused) {
          audio.pause();
          pausedAutomatically = true;
          setPlayingUI(false);
        }
      } else if (pausedAutomatically) {
        pausedAutomatically = false;
        window.Efectos.musica.sonar(audio).then(function () { setPlayingUI(true); }).catch(function () {});
      }
    }
    document.addEventListener("visibilitychange", function () { handleAutoPause(document.hidden); });
    window.addEventListener("blur", function () { handleAutoPause(true); });
    window.addEventListener("focus", function () { handleAutoPause(false); });
  }

  // — copiar Yape / cuentas bancarias —
  function initCopyButtons() {
    document.querySelectorAll("[data-copy]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var text = btn.getAttribute("data-copy");
        copyText(text).then(function (ok) {
          var row = btn.closest(".pay-row");
          // El botón de las tarjetas de pago es un icono (bloque 3c): si
          // acá se le escribiera textContent se borrarían los dos SVG de
          // adentro y quedaría un círculo vacío para siempre. Ese botón
          // avisa cambiando de icono y de color, vía la clase .copied.
          var esIcono = !!btn.querySelector("svg");
          var original = btn.textContent;
          if (!esIcono) btn.textContent = ok ? "Copiado" : "No se pudo";
          if (row) row.classList.toggle("copied", ok);
          setTimeout(function () {
            if (!esIcono) btn.textContent = original;
            if (row) row.classList.remove("copied");
          }, 1500);
        });
      });
    });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return false; }
      );
    }
    // Fallback para contextos sin Clipboard API (http:// en LAN, navegadores viejos).
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return Promise.resolve(ok);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  // Ceremonia y recepción son dos lugares distintos con su propia config
  // (W.venue / W.venueReception) — este helper elige cuál según el
  // atributo data-maps-url="ceremonia"|"recepcion" (etc.) de cada elemento.
  function venueConfigFor(key) {
    return key === "recepcion" ? W.venueReception : W.venue;
  }

  // — enlaces que dependen de datos "por confirmar" en config.js —
  function initDynamicLinks() {
    document.querySelectorAll("[aria-disabled='true']").forEach(function (el) {
      el.addEventListener("click", function (e) {
        if (el.getAttribute("aria-disabled") === "true") e.preventDefault();
      });
    });
    document.querySelectorAll("[data-maps-url]").forEach(function (maps) {
      var v = venueConfigFor(maps.getAttribute("data-maps-url"));
      if (v && v.mapsUrl) {
        maps.href = v.mapsUrl;
        maps.removeAttribute("aria-disabled");
      }
    });
    document.querySelectorAll("[data-directions-url]").forEach(function (dir) {
      var v = venueConfigFor(dir.getAttribute("data-directions-url"));
      if (v && (v.directionsUrl || v.mapsUrl)) {
        dir.href = v.directionsUrl || v.mapsUrl;
        dir.removeAttribute("aria-disabled");
      }
    });
    document.querySelectorAll("[data-waze-url]").forEach(function (waze) {
      var v = venueConfigFor(waze.getAttribute("data-waze-url"));
      if (v && v.wazeUrl) {
        waze.href = v.wazeUrl;
        waze.removeAttribute("aria-disabled");
      }
    });
    document.querySelectorAll("[data-maps-embed]").forEach(function (embed) {
      var v = venueConfigFor(embed.getAttribute("data-maps-embed"));
      if (v && v.mapEmbedSrc) {
        var iframe = document.createElement("iframe");
        iframe.src = v.mapEmbedSrc;
        // loading="lazy": cada mapa de Google trae bastante JavaScript, y
        // con carga inmediata los dos competían con la foto de portada y
        // la música en datos móviles, apenas se abría el sobre. Antes se
        // evitaba "lazy" para que el mapa no se viera cargar en vivo, pero
        // el navegador empieza a pedirlo bastante antes de que llegue a la
        // pantalla (del orden de una o dos pantallas de distancia), así que
        // en la práctica ya está listo cuando el invitado baja hasta acá.
        iframe.loading = "lazy";
        iframe.title = "Mapa de " + (embed.getAttribute("data-maps-embed") === "recepcion" ? "la recepción" : "la ceremonia");
        iframe.referrerPolicy = "no-referrer-when-downgrade";
        embed.innerHTML = "";
        // Skeleton del mapa: Google tarda 1-3 s en pintar (más en datos
        // móviles) y mientras tanto el iframe es un recuadro en blanco.
        // Va encima del iframe y se desvanece cuando este termina de
        // cargar; a los 20 s se quita igual, por si "load" nunca llega.
        var skel = document.createElement("div");
        skel.className = "map-skel";
        skel.setAttribute("aria-hidden", "true");
        skel.innerHTML =
          '<svg class="map-skel-calles" viewBox="0 0 300 250" preserveAspectRatio="xMidYMid slice">' +
            '<path d="M-10 70 Q90 90 160 60 T320 80M-10 180 Q120 150 200 190 T320 170M70 -10 Q90 120 60 260M210 -10 Q190 110 240 260"/></svg>' +
          '<svg class="map-skel-pin" viewBox="0 0 24 32"><path d="M12 0C5.4 0 0 5.2 0 11.7 0 20.5 12 32 12 32s12-11.5 12-20.3C24 5.2 18.6 0 12 0Z"/><circle cx="12" cy="11.5" r="4.5"/></svg>' +
          '<span class="map-skel-txt">Cargando mapa</span>';
        embed.classList.add("is-cargando");
        embed.setAttribute("aria-busy", "true");
        var quitarSkel = function () {
          if (!embed.classList.contains("is-cargando")) return;
          embed.classList.remove("is-cargando");
          embed.removeAttribute("aria-busy");
          setTimeout(function () { skel.remove(); }, 450);
        };
        iframe.addEventListener("load", quitarSkel);
        setTimeout(quitarSkel, 20000);
        embed.appendChild(iframe);
        embed.appendChild(skel);
      }
    });
    // querySelectorAll (no solo el primero): el botón de WhatsApp aparece
    // más de una vez — junto al RSVP y de nuevo en el modal de agradecimiento.
    var waButtons = document.querySelectorAll("[data-whatsapp]");
    if (waButtons.length && W.rsvp && W.rsvp.whatsapp) {
      var text = W.rsvp.whatsappMessage ? "?text=" + encodeURIComponent(W.rsvp.whatsappMessage) : "";
      var href = "https://wa.me/" + W.rsvp.whatsapp + text;
      waButtons.forEach(function (wa) {
        wa.href = href;
        wa.hidden = false;
      });
      var pending = document.querySelector("[data-whatsapp-pending]");
      if (pending) pending.hidden = true;
    }
  }

  // — modal de agradecimiento al confirmar el RSVP (sí / no asiste) —
  // Mensaje personalizado con el nombre y el número de asistentes que
  // acaba de escribir en el formulario, y un resumen (cuándo/dónde) con
  // los datos de config.js — así no queda un texto genérico igual para
  // todos. Basado en un mockup revisado en claude.ai/design.
  function initThanksModal(codigo, guestPromise) {
    var modal = document.querySelector("#rsvp-thanks");
    if (!modal) return null;
    var W = window.WEDDING || {};
    var msgYes = modal.querySelector("#rsvp-thanks-msg-yes");
    var msgNo = modal.querySelector("#rsvp-thanks-msg-no");
    var whenEl = modal.querySelector("#rsvp-thanks-when");
    var countEl = modal.querySelector("#rsvp-thanks-count");
    var paseBtn = modal.querySelector("#rsvp-thanks-pase");
    var cambiarBtn = modal.querySelector("#rsvp-thanks-cambiar");

    // "Sábado 9 de enero · 2:00 p.m.", armado desde config.js para que no
    // pueda decir una hora distinta a la del resto de la invitación.
    var cuando = "";
    var inicio = new Date(W.weddingDateISO);
    if (!isNaN(inicio.getTime())) {
      var dia = inicio.toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Lima" }).replace(",", "");
      var hora = inicio.toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Lima" })
        .replace(/^0/, "").replace(/\s*p\.?\s*m\.?/i, " p.m.").replace(/\s*a\.?\s*m\.?/i, " a.m.");
      cuando = dia.charAt(0).toUpperCase() + dia.slice(1) + " · " + hora;
    }

    // tipo_invitacion no viene en el POST del formulario (solo nombre,
    // num_asistentes, asistencia) — se saca del mismo guestPromise que ya
    // usa el resto de la página, resuelto una sola vez.
    var tipoInvitacion = "completa";
    guestPromise.then(function (guest) {
      if (guest && guest.found) tipoInvitacion = guest.tipo_invitacion || "completa";
    });

    var lastInfo = null;
    if (paseBtn) {
      paseBtn.addEventListener("click", function () {
        if (!lastInfo || !window.WeddingPase) return;
        window.WeddingPase.descargar({
          nombre: lastInfo.nombre,
          numAsistentes: parseInt(lastInfo.num_asistentes, 10) || 1,
          tipoInvitacion: tipoInvitacion,
          codigo: codigo,
        }, paseBtn);
      });
    }

    function open(attending, info) {
      info = info || {};
      lastInfo = info;
      var nombre = nombreCercano(info.nombre);
      var pases = parseInt(info.num_asistentes, 10) || 1;

      modal.querySelectorAll("[data-thanks-attending]").forEach(function (el) { el.hidden = !attending; });
      modal.querySelectorAll("[data-thanks-declined]").forEach(function (el) { el.hidden = attending; });

      if (attending) {
        msgYes.textContent = (nombre ? "Gracias, " + nombre + ". " : "Gracias. ") + "Tu lugar ya está guardado.";
        if (whenEl) whenEl.textContent = cuando;
        if (countEl) countEl.textContent = pases + (pases === 1 ? " pase confirmado" : " pases confirmados");
      } else {
        msgNo.textContent = (nombre ? "Gracias por avisarnos, " + nombre + ". " : "Gracias por avisarnos. ") +
          "Te tendremos presente ese día.";
      }

      abrirDialogo(modal);
      // Si va: el ramo de la tarjeta suelta pétalos por delante, y sigue
      // una lluvia breve. Un instante después de abrirse, para que la
      // tarjeta ya esté en su lugar.
      if (attending && window.Efectos) {
        var tarjeta = modal.querySelector(".rsvp-thanks-dialog");
        setTimeout(function () { window.Efectos.celebrar(tarjeta); }, 250);
      }
    }
    function close() {
      modal.classList.remove("is-open");
      setTimeout(function () { modal.hidden = true; }, 200);
    }

    modal.querySelectorAll("[data-thanks-close], #rsvp-thanks-ok").forEach(function (b) {
      b.addEventListener("click", close);
    });
    // "Cambiar mi respuesta": cierra y abre el formulario para editar, el
    // mismo que abre "Editar mi respuesta" en el resumen.
    if (cambiarBtn) {
      cambiarBtn.addEventListener("click", function () {
        close();
        var editar = document.querySelector("#rsvp-saved-edit");
        if (editar) editar.click();
        var form = document.querySelector("#rsvp-form");
        if (form) form.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    modal.addEventListener("click", function (e) { if (e.target === modal) close(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !modal.hidden) close();
    });

    return { open: open };
  }

  // — formulario de confirmación —
  function initRsvpForm(codigo, guestPromise, thanksModal) {
    var form = document.querySelector("#rsvp-form");
    if (!form) return;

    var nombreInput = form.querySelector('[name="nombre"]');
    var asistentesInput = form.querySelector('[name="num_asistentes"]');
    var codigoInput = form.querySelector("#rsvp-codigo");
    var banner = form.querySelector("#rsvp-guest-banner");
    var submitBtn = form.querySelector("#rsvp-submit");
    var savedState = initRsvpSavedState(form, codigo, guestPromise);

    // Si en una visita anterior se cortó la conexión justo al confirmar,
    // la respuesta quedó pendiente en este dispositivo: se reenvía sola
    // acá y, si llega, se muestra el resumen "ya respondiste" como si
    // hubiera funcionado a la primera.
    reintentarRSVPPendiente(function (data) {
      if (savedState) savedState.show(data);
      document.dispatchEvent(new CustomEvent("rsvp:respondido"));
    });

    function showBanner(text, isWarning) {
      banner.textContent = text;
      banner.classList.toggle("is-warning", !!isWarning);
      banner.hidden = false;
    }

    // Invitado identificado por link personal: pagina.html?codigo=familia-garcia
    // Precarga nombre y número de asistentes (fijos — ver más abajo por
    // qué), y si ya había respondido antes, si va o no (para editarla). Si
    // el código no existe, o si la API no responde (todavía no hay backend
    // desplegado), el formulario sigue funcionando abierto, como antes.
    // Sin link personal (o con uno que no existe) no se confirma: se
    // muestra un aviso para pedir el link por WhatsApp en lugar del
    // formulario. El backend rechaza igual esas respuestas; esto es para
    // que el invitado no llene algo que no se va a guardar.
    var sinLink = document.querySelector("#rsvp-sin-link");
    function bloquearSinLink(texto) {
      if (!sinLink) return;
      form.hidden = true;
      if (texto) {
        var p = sinLink.querySelector("#rsvp-sin-link-text");
        if (p) p.textContent = texto;
      }
      sinLink.hidden = false;
    }
    var fields = form.querySelector("#rsvp-fields");

    // — ¿Cuántos van? — un botón por número, de 1 al total de pases. El
    // elegido va al campo num_asistentes (oculto), que es el que se envía;
    // el backend ya acepta cualquier número hasta el de la invitación.
    var cuantos = form.querySelector("#rsvp-cuantos");
    var totalPases = 1;
    function marcarCuantos(n) {
      asistentesInput.value = n;
      cuantos.querySelectorAll("[data-n]").forEach(function (b) {
        var si = Number(b.getAttribute("data-n")) === n;
        b.classList.toggle("is-active", si);
        b.setAttribute("aria-checked", String(si));
      });
      var nota = cuantos.querySelector("#rsvp-cuantos-nota");
      if (nota) nota.textContent = n === totalPases
        ? "Van todos los de tu invitación."
        : "Tu invitación es para " + totalPases + "; confirmas " + n + (n === 1 ? " persona." : " personas.");
    }
    // Visible desde el inicio (antes salía recién al marcar "Sí" y muchos
    // no lo veían); solo se oculta si marcan que no podrán ir.
    function mostrarCuantos() {
      var no = form.querySelector('input[name="asistencia"][value="no"]');
      cuantos.hidden = !(totalPases > 1 && !(no && no.checked));
    }
    function prepararCuantos(pases, elegido) {
      if (!cuantos || pases < 2) return;
      totalPases = pases;
      var opts = cuantos.querySelector(".rsvp-cuantos-opts");
      opts.innerHTML = "";
      for (var n = 1; n <= pases; n++) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "rsvp-cuantos-btn";
        b.setAttribute("role", "radio");
        b.setAttribute("data-n", n);
        b.textContent = n;
        b.addEventListener("click", function (e) { marcarCuantos(Number(e.currentTarget.getAttribute("data-n"))); });
        opts.appendChild(b);
      }
      marcarCuantos(elegido);
      mostrarCuantos();
    }
    form.querySelectorAll('input[name="asistencia"]').forEach(function (r) {
      r.addEventListener("change", mostrarCuantos);
    });

    if (!codigo) {
      bloquearSinLink();
    } else {
      codigoInput.value = codigo;
      // Mientras se busca al invitado: en vez de mostrar los campos de
      // nombre y pases (que casi siempre se esconden al llegar la
      // respuesta, y saltaba todo), la línea "Para: … · N pases" en
      // skeleton.
      if (fields) fields.hidden = true;
      banner.textContent = "";
      banner.classList.add("is-cargando");
      banner.setAttribute("aria-busy", "true");
      banner.setAttribute("aria-label", "Buscando tu invitación");
      banner.hidden = false;
      var finCarga = function () {
        banner.classList.remove("is-cargando");
        banner.removeAttribute("aria-busy");
        banner.removeAttribute("aria-label");
      };
      guestPromise.then(function (guest) {
        finCarga();
        if (!guest) { banner.hidden = true; if (fields) fields.hidden = false; }
        // Sin respuesta de la API: no sabemos el nombre, así que quedan
        // los campos a la vista para escribirlo. El backend igual toma el
        // nombre de la hoja al guardar.
        if (!guest) return;
        if (!guest.found) {
          bloquearSinLink("No reconocemos este link de invitación. Escríbenos por WhatsApp y te enviamos el correcto.");
          return;
        }
        nombreInput.value = guest.nombre;
        nombreInput.readOnly = true;
        var pases = 1 + (Number(guest.acompanantes_permitidos) || 0);
        asistentesInput.value = pases;
        var previo = guest.respuesta && guest.respuesta.asistencia === "si"
          ? parseInt(guest.respuesta.num_asistentes, 10) : 0;
        prepararCuantos(pases, previo > 0 && previo <= pases ? previo : pases);
        if (fields) fields.hidden = true;
        var paraQuien = "Para: " + guest.nombre + " · " + pases + (pases === 1 ? " pase" : " pases");

        if (guest.respuesta) {
          // Solo "si"/"no": el valor viene de la hoja y va dentro de un
          // selector; cualquier otra cosa (p. ej. con comillas) lanzaba un
          // SyntaxError y dejaba la invitación de ese invitado rota.
          if (guest.respuesta.asistencia === "si" || guest.respuesta.asistencia === "no") {
            var radio = form.querySelector('input[name="asistencia"][value="' + guest.respuesta.asistencia + '"]');
            if (radio) radio.checked = true;
            mostrarCuantos(); // marcar por código no dispara "change"
          }
          submitBtn.textContent = "Actualizar";
          // Ya respondió antes: se muestra el resumen guardado en vez del
          // formulario (basado en un mockup de claude.ai/design) — "Editar
          // mi respuesta" en ese resumen vuelve a mostrar el formulario.
          if (savedState) savedState.show(guest.respuesta);
        }
        // El banner va siempre, también al editar una respuesta: es lo
        // único que dice para quién es la confirmación ahora que los dos
        // campos no se ven.
        showBanner(paraQuien);
      });
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var data = Object.fromEntries(new FormData(form).entries());
      data.enviado_en = new Date().toISOString();

      var errorEl = form.querySelector(".rsvp-error");
      if (!data.nombre || !data.asistencia) {
        // El mensaje nombra SOLO lo que falta: "completa tu nombre y si
        // podrás asistir" cuando ya escribió el nombre confunde.
        if (!data.nombre) {
          errorEl.textContent = "Nos falta tu nombre para guardar la confirmación.";
          errorEl.hidden = false;
          enfocarCampoFaltante(form.querySelector("#rsvp-nombre"));
        } else {
          errorEl.textContent = "Falta decirnos si podrás acompañarnos.";
          errorEl.hidden = false;
          enfocarCampoFaltante(form.querySelector("input[name=\"asistencia\"]"));
        }
        return;
      }
      errorEl.hidden = true;

      // Estado de envío: con el backend real la respuesta puede tardar
      // uno o dos segundos — sin esto, nada indica que el clic funcionó y
      // invita a apretar "Confirmar" de nuevo.
      var originalLabel = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = "Enviando…";
      var quitarAviso = avisoEnvioLento(submitBtn);

      submitRSVP(data)
        .then(function (res) {
          if (!res || !res.synced) {
            // No llegó al backend. Se guardó en este dispositivo y se
            // reintenta solo en la próxima visita, pero NO se muestra el
            // modal de "¡confirmado!" ni el resumen guardado: sería
            // decirle al invitado que ya está cuando los novios todavía
            // no tienen su respuesta. Se deja el formulario tal cual para
            // que pueda reintentar cuando le vuelva la señal.
            mostrarError(errorEl, "No pudimos guardar tu confirmación.");
            submitBtn.textContent = originalLabel;
            return;
          }
          document.dispatchEvent(new CustomEvent("rsvp:respondido"));
          var success = form.querySelector(".rsvp-success");
          if (success) success.classList.add("show");
          if (thanksModal) thanksModal.open(data.asistencia === "si", data);
          if (savedState) savedState.show(data);
          submitBtn.textContent = originalLabel;
        })
        .catch(function (err) {
          mostrarError(errorEl, "No pudimos guardar tu confirmación.", detalleServidor(err && err.message));
          console.error("RSVP error:", err);
          submitBtn.textContent = originalLabel;
        })
        .finally(function () {
          quitarAviso();
          submitBtn.disabled = false;
        });
    });
  }

  // — estado guardado del RSVP: una vez que el invitado ya respondió, el
  // formulario se reemplaza por este resumen (con botón para editar hasta
  // la fecha de W.rsvp.editUntilLabel) en vez de quedar siempre visible. Basado en un
  // mockup de claude.ai/design, adaptado a los datos reales que guardamos
  // (sin menú/acompañante por nombre/canción, que ese mockup sí traía). —
  function initRsvpSavedState(form, codigo, guestPromise) {
    var block = document.querySelector("#rsvp-saved");
    if (!block) return null;
    var W = window.WEDDING || {};
    var titleEl = document.querySelector("#rsvp-title");
    var ledeEl = document.querySelector("#rsvp-lede");
    var iconEl = block.querySelector("#rsvp-saved-icon");
    var cardTitleEl = block.querySelector("#rsvp-saved-title");
    var dateEl = block.querySelector("#rsvp-saved-date");
    var nombreEl = block.querySelector("#rsvp-saved-nombre");
    var asistentesWrap = block.querySelector("#rsvp-saved-asistentes-wrap");
    var asistentesEl = block.querySelector("#rsvp-saved-asistentes");
    var paseBtn = block.querySelector("#rsvp-saved-pase");
    var editBtn = block.querySelector("#rsvp-saved-edit");
    var noteEl = block.querySelector("#rsvp-saved-note");
    var editUntil = (W.rsvp && W.rsvp.editUntilLabel) || "la fecha límite";

    var tipoInvitacion = "completa";
    guestPromise.then(function (guest) {
      if (guest && guest.found) tipoInvitacion = guest.tipo_invitacion || "completa";
    });

    var lastData = null;
    if (paseBtn) {
      paseBtn.addEventListener("click", function () {
        if (!lastData || !window.WeddingPase) return;
        window.WeddingPase.descargar({
          nombre: lastData.nombre,
          numAsistentes: parseInt(lastData.num_asistentes, 10) || 1,
          tipoInvitacion: tipoInvitacion,
          codigo: codigo,
        }, paseBtn);
      });
    }

    var originalTitle = titleEl ? titleEl.textContent : "";
    var originalLede = ledeEl ? ledeEl.innerHTML : "";

    var ICON_CHECK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    var ICON_HEART = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-10.2-9.1C.4 9.7 0 8.4 0 7.1 0 3.9 2.5 1.5 5.6 1.5c1.9 0 3.6.9 4.9 2.4C11.8 2.4 13.5 1.5 15.4 1.5c3.1 0 5.6 2.4 5.6 5.6 0 1.3-.4 2.6-1.8 4.8C16.5 16.4 9 21 9 21"/></svg>';

    function formatDateEs(iso) {
      if (!iso) return "";
      try {
        return new Date(iso).toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });
      } catch (e) {
        return "";
      }
    }

    function show(data) {
      data = data || {};
      lastData = data;
      var attending = data.asistencia === "si";
      var nombre = (data.nombre || "").trim();
      var firstName = nombreCercano(nombre);
      var asistentes = parseInt(data.num_asistentes, 10) || 1;

      if (titleEl) titleEl.textContent = attending ? "Nos alegra tenerte aquí" : "Te vamos a extrañar";
      if (ledeEl) {
        ledeEl.textContent = attending
          ? (firstName ? "Tu lugar ya está guardado, " + firstName + ". " : "Tu lugar ya está guardado. ") +
            // "Nos vemos el sábado 9 de enero…": la etiqueta de config.js
            // empieza con mayúscula y no termina en punto.
            (W.weddingDateLabel
              ? ("Nos vemos el " + W.weddingDateLabel.charAt(0).toLowerCase() + W.weddingDateLabel.slice(1)).replace(/\.?$/, ".")
              : "Nos vemos pronto.")
          : (firstName ? "Gracias por avisarnos, " + firstName + ". " : "Gracias por avisarnos. ") +
            "Te vamos a extrañar ese día, y te agradecemos mucho el cariño de siempre.";
      }

      iconEl.innerHTML = attending ? ICON_CHECK : ICON_HEART;
      iconEl.classList.toggle("sage", !attending);
      cardTitleEl.textContent = attending ? "Asistencia confirmada" : "Respuesta registrada";
      dateEl.textContent = "Respondiste el " + formatDateEs(data.actualizado_en || data.enviado_en);
      nombreEl.textContent = nombre;
      asistentesWrap.hidden = !attending;
      if (attending) asistentesEl.textContent = asistentes === 1 ? "1 persona" : asistentes + " personas";
      if (paseBtn) paseBtn.hidden = !attending;
      var calMenu = block.querySelector("#rsvp-saved-cal");
      if (calMenu) { calMenu.hidden = !attending; calMenu.open = false; }
      var regalosEl = block.querySelector("#rsvp-saved-regalos");
      if (regalosEl) regalosEl.hidden = !attending;
      noteEl.textContent = attending
        ? "Puedes editar tu respuesta hasta el " + editUntil + "."
        : "Si tus planes cambian, puedes avisarnos hasta el " + editUntil + ".";

      form.hidden = true;
      block.hidden = false;
    }

    function hide() {
      block.hidden = true;
      form.hidden = false;
      if (titleEl) titleEl.textContent = originalTitle;
      if (ledeEl) ledeEl.innerHTML = originalLede;
    }

    if (editBtn) editBtn.addEventListener("click", function () {
      // Al editar una respuesta ya guardada el botón dice "Actualizar", no
      // "Confirmar" (antes solo lo decía si la página cargó con respuesta).
      var submit = document.querySelector("#rsvp-submit");
      if (submit) submit.textContent = "Actualizar";
      hide();
    });

    return { show: show, hide: hide };
  }

  // — capa de red —
  //
  // Sin timeout, un backend colgado (Apps Script a veces tarda en
  // despertar) deja el botón en "Enviando…" para siempre, sin error ni
  // forma de reintentar. AbortController corta a los 15s y el fallo se
  // trata igual que cualquier otro problema de conexión.
  // Apps Script arranca en frío: la PRIMERA petición después de un rato
  // sin uso levanta el contenedor y abre la hoja, y puede tardar 20-40s
  // (medido: 1.7s, 3.6s, 10.7s, 13.3s y hasta 21s en la misma tarde). Con
  // los 15s de antes, esa primera se abortaba y al invitado le salía "no
  // pudimos cargar la lista de regalos" — que es justo lo que pasaba.
  var API_TIMEOUT_MS = 30000;
  var PENDIENTE_KEY = "rsvp_pendiente";

  // — llevar la pantalla al campo que falta —
  // El aviso de error vive al pie del formulario, así que con el teclado
  // abierto en el celular queda fuera de vista: el invitado tocaba
  // "Confirmar", no pasaba nada visible y volvía a tocar. Esto marca el
  // campo, lo enfoca y lo trae al centro de la pantalla.
  // Va al centro de la pantalla (block: "center") y no arriba: así la
  // barra fija no lo tapa y no hace falta compensar su alto.
  function enfocarCampoFaltante(campo) {
    if (!campo) return;
    var envoltorio = campo.closest(".field") || campo;
    envoltorio.classList.add("is-missing");
    if (campo.setAttribute) campo.setAttribute("aria-invalid", "true");
    try {
      campo.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (e) {
      campo.scrollIntoView();
    }
    // El foco va después del scroll, y a propósito SIN preventScroll:
    // son dos vías independientes para lo mismo. Si el desplazamiento
    // suave ya dejó el campo centrado, focus() no mueve nada; y si por
    // lo que sea no ocurrió, focus() lo trae a la vista igual. Con
    // preventScroll, un scrollIntoView que falle dejaría al invitado sin
    // ver el campo y sin entender por qué no pasa nada.
    setTimeout(function () { campo.focus(); }, 320);
    var limpiar = function () {
      envoltorio.classList.remove("is-missing");
      campo.removeAttribute("aria-invalid");
      campo.removeEventListener("input", limpiar);
      campo.removeEventListener("change", limpiar);
    };
    campo.addEventListener("input", limpiar);
    campo.addEventListener("change", limpiar);
  }

  function fetchConTimeout(url, options, timeoutMs) {
    options = options || {};
    if (typeof AbortController === "undefined") return fetch(url, options);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || API_TIMEOUT_MS);
    options.signal = ctrl.signal;
    return fetch(url, options).then(
      function (r) { clearTimeout(timer); return r; },
      function (err) { clearTimeout(timer); throw err; }
    );
  }

  // localStorage tira excepción en modo privado de algunos navegadores y
  // cuando la cuota está llena. En el resto del archivo ya se accedía
  // siempre dentro de try/catch; estos helpers son para no olvidarlo.
  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }
  function storageRemove(key) {
    try { localStorage.removeItem(key); } catch (e) {}
  }

  // ¿El fallo fue de conexión (vale la pena reintentar) o el backend
  // respondió algo que no entendemos? En ambos casos la confirmación NO
  // llegó, que es lo que importa para no mentirle al invitado.
  function esFalloDeConexion(err) {
    return !!err && (
      err.name === "AbortError" ||          // timeout nuestro
      err instanceof TypeError ||           // red caída / CORS
      err instanceof BackendUnavailable     // respondió algo que no es JSON
    );
  }

  // Busca a un invitado por su código (?codigo=...). Devuelve null si la API
  // no responde: el formulario sigue abierto, sin restricciones.
  // El código tal como llega en el link, limpio: en minúsculas y sin la
  // puntuación que se pega al copiarlo de un mensaje ("…?codigo=ana-ruiz."
  // o con un paréntesis al final). Los códigos de la hoja son minúsculas
  // El nombre para un saludo cercano ("Gracias, Lucía."). Se usaba siempre
  // la primera palabra, y con "Familia García" o "Pastor Ruiz" salía
  // "Gracias, Familia." / "Gracias, Pastor.": si empieza con un título o
  // con "Familia", va el nombre completo.
  var TITULOS = /^(familia|flia\.?|pastor|pastora|pr\.?|hno\.?|hna\.?|hermano|hermana|sr\.?|sra\.?|srta\.?|se[ñn]or|se[ñn]ora|dr\.?|dra\.?|ing\.?|lic\.?|t[ií]o|t[ií]a|abuelo|abuela)$/i;
  function nombreCercano(nombre) {
    var limpio = String(nombre || "").trim().replace(/\s+/g, " ");
    if (!limpio) return "";
    var primera = limpio.split(" ")[0];
    return TITULOS.test(primera) ? limpio : primera;
  }

  // con guiones, así que esto nunca rompe uno bueno.
  function codigoDelLink() {
    var c = new URLSearchParams(window.location.search).get("codigo");
    if (!c) return null;
    c = c.trim().toLowerCase().replace(/[.,;:!?)\]}'"»”]+$/, "");
    return c || null;
  }

  // null = "no se pudo saber" (sin red, API caída): la página no afirma
  // nada sobre el link. Un error del backend ({error, reintentable}, p. ej.
  // la hoja lenta o sin cuota) se trataba como un invitado sin "found" y
  // terminaba en "No reconocemos este link", aunque el link fuera bueno.
  // Ahora se reintenta una vez y, si sigue fallando, también es null.
  function fetchGuest(codigo) {
    var url = W.rsvp && W.rsvp.apiUrl;
    if (!url) return Promise.resolve(null);
    function pedir() {
      return fetchConTimeout(url + "?codigo=" + encodeURIComponent(codigo) + "&sin_apertura=1", { cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    return pedir().then(function (body) {
      if (!body || !body.error) return body;
      return new Promise(function (ok) { setTimeout(ok, 1500); })
        .then(pedir)
        .then(function (otra) { return otra && !otra.error ? otra : null; });
    });
  }

  // "Leyó" en el panel = abrió el sobre, no "cargó la página": las vistas
  // previas de enlaces (iMessage, la hoja de compartir del iPhone) cargan
  // la página sin que nadie la lea. Por eso fetchGuest pide los datos con
  // sin_apertura=1 y la apertura se avisa recién acá, con un toque real.
  // Tampoco cuenta en un dispositivo donde se entró al panel (tiene la
  // clave guardada): son los novios revisando links. Telemetría: si falla,
  // no pasa nada.
  function avisarApertura(codigo) {
    var url = W.rsvp && W.rsvp.apiUrl;
    if (!url || !codigo || storageGet("boda_admin_clave")) return;
    fetchConTimeout(url + "?tipo=apertura&codigo=" + encodeURIComponent(codigo), { cache: "no-store" })
      .catch(function () {});
  }

  // Punto único de integración con el backend. El éxito/error se decide
  // por el CONTENIDO del JSON (campo "error"), no por el código HTTP:
  // Google Apps Script (ver docs/RSVP-BACKEND.md) siempre responde 200,
  // así que el status por sí solo no distingue nada.
  //
  // Devuelve { synced: true } si la respuesta quedó guardada en la hoja, o
  // { synced: false } si solo se pudo dejar pendiente en este dispositivo.
  // Esa diferencia es la clave: ANTES, un fallo de red guardaba en
  // localStorage y resolvía como si todo hubiera salido bien — el invitado
  // veía "¡Asistencia confirmada!" y los novios no se enteraban nunca.
  // Ahora quien llama decide qué mostrar, y reintentarRSVPPendiente()
  // vuelve a mandarlo solo en la siguiente visita.
  //
  // Si el backend respondió con {"error": "..."} es un rechazo real
  // (código inválido, supera acompañantes) — eso se propaga como
  // excepción y no se reintenta, porque reintentarlo daría igual.
  function submitRSVP(data) {
    var url = W.rsvp && W.rsvp.apiUrl;
    if (!url) return Promise.resolve(guardarPendiente(data));

    return fetchConTimeout(url, {
      method: "POST",
      // "text/plain" a propósito (no "application/json"): así el navegador
      // no manda un preflight CORS, que Google Apps Script no responde bien.
      // El cuerpo sigue siendo JSON válido; ambos backends (mock local y
      // Apps Script) lo leen igual sin mirar este header.
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(data),
    }).then(function (r) {
      return r.json().then(
        function (body) {
          if (body && body.error) {
            // reintentable:true = el backend tuvo un problema pasajero
            // (lock ocupado, cuota, hoja renombrada), no un rechazo de
            // estos datos. Se guarda pendiente y se reenvía solo, igual
            // que si se hubiera caído la conexión.
            if (body.reintentable) return guardarPendiente(data);
            storageRemove(PENDIENTE_KEY); // rechazo definitivo: reintentar no ayuda
            throw new Error(body.error);
          }
          storageRemove(PENDIENTE_KEY);
          registrarEnHistorial(data);
          return { synced: true };
        },
        function () {
          throw new BackendUnavailable(); // la respuesta no era JSON
        }
      );
    }).catch(function (err) {
      if (esFalloDeConexion(err)) {
        console.warn("No se pudo contactar al backend, queda pendiente de reenvío:", err);
        return guardarPendiente(data);
      }
      throw err;
    });
  }

  function guardarPendiente(data) {
    storageSet(PENDIENTE_KEY, JSON.stringify(data));
    registrarEnHistorial(data);
    return { synced: false };
  }

  // Historial local de todo lo enviado desde este dispositivo — no es la
  // fuente de verdad (esa es la hoja de cálculo), solo un respaldo para
  // poder recuperar a mano una respuesta si algo saliera muy mal.
  // Se recorta a las últimas HISTORIAL_MAX: un pendiente que falla en
  // cada visita agregaría una entrada por carga y, sin tope, terminaría
  // llenando la cuota de localStorage del invitado.
  var HISTORIAL_MAX = 20;
  function registrarEnHistorial(data) {
    var list;
    try { list = JSON.parse(storageGet("rsvp_responses") || "[]"); } catch (e) { list = []; }
    if (!Array.isArray(list)) list = [];
    list.push(data);
    if (list.length > HISTORIAL_MAX) list = list.slice(-HISTORIAL_MAX);
    storageSet("rsvp_responses", JSON.stringify(list));
  }

  // Al cargar la página: si quedó una confirmación sin llegar al backend
  // (se cortó la señal, el invitado estaba en el ascensor…), se reintenta
  // en silencio. Si funciona, la hoja queda al día sin que nadie tenga que
  // volver a llenar nada.
  function reintentarRSVPPendiente(onSynced) {
    var raw = storageGet(PENDIENTE_KEY);
    if (!raw) return;
    var data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      storageRemove(PENDIENTE_KEY);
      return;
    }
    if (!data || !data.nombre || !data.asistencia) {
      storageRemove(PENDIENTE_KEY);
      return;
    }
    submitRSVP(data)
      .then(function (res) {
        if (res && res.synced) {
          console.info("Confirmación pendiente reenviada correctamente.");
          if (onSynced) onSynced(data);
        }
      })
      .catch(function () { /* el backend la rechazó; submitRSVP ya limpió el pendiente */ });
  }

  // Expuesto para poder inspeccionar las respuestas guardadas desde la
  // consola: window.__rsvpResponses() mientras no hay panel de admin.
  window.__rsvpResponses = function () {
    try { return JSON.parse(storageGet("rsvp_responses") || "[]"); } catch (e) { return []; }
  };
})();

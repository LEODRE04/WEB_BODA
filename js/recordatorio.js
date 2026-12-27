// recordatorio.js — página corta de recordatorio (recordatorio.html).
// Mismo ?codigo= y mismo backend que la invitación: muestra el nombre,
// los pases confirmados (o reservados si no respondió), la recepción solo
// a quien la tiene, y el botón del pase en PDF (js/pase.js).
(function () {
  "use strict";
  var W = window.WEDDING || {};

  function codigoDelLink() {
    var c = new URLSearchParams(location.search).get("codigo");
    if (!c) return null;
    c = c.trim().toLowerCase().replace(/[.,;:!?)\]}'"»”]+$/, "");
    return c || null;
  }

  var TITULOS = /^(familia|flia\.?|pastor|pastora|pr\.?|hno\.?|hna\.?|hermano|hermana|sr\.?|sra\.?|srta\.?|se[ñn]or|se[ñn]ora|dr\.?|dra\.?|ing\.?|lic\.?|t[ií]o|t[ií]a|abuelo|abuela)$/i;
  function nombreCercano(nombre) {
    var limpio = String(nombre || "").trim().replace(/\s+/g, " ");
    var primera = limpio.split(" ")[0];
    return TITULOS.test(primera) ? limpio : primera;
  }

  function $(id) { return document.getElementById(id); }

  // — cuenta regresiva —
  function initCountdown() {
    var meta = new Date(W.weddingDateISO || "2027-01-09T14:00:00-05:00").getTime();
    var els = {};
    document.querySelectorAll("[data-cd]").forEach(function (e) { els[e.getAttribute("data-cd")] = e; });
    var faltan = $("rec-faltan");
    function pintar() {
      var ms = Math.max(0, meta - Date.now());
      var d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60, s = Math.floor(ms / 1e3) % 60;
      if (els.dias) els.dias.textContent = d;
      if (els.horas) els.horas.textContent = h;
      if (els.mins) els.mins.textContent = m;
      if (els.segs) els.segs.textContent = s;
      if (faltan) {
        faltan.textContent = ms <= 0 ? "¡Hoy es el día!"
          : d === 0 ? "¡Es hoy! Te esperamos a las 2:00 p.m."
          : d === 1 ? "¡Falta 1 día! · Sábado 9 de enero"
          : "Faltan " + d + " días · Sábado 9 de enero";
      }
    }
    pintar();
    setInterval(pintar, 1000);
  }

  function fetchGuest(codigo) {
    var url = W.rsvp && W.rsvp.apiUrl;
    if (!url) return Promise.resolve(null);
    function pedir() {
      var ctrl = "AbortController" in window ? new AbortController() : null;
      var t = ctrl ? setTimeout(function () { ctrl.abort(); }, 12000) : null;
      return fetch(url + "?codigo=" + encodeURIComponent(codigo) + "&sin_apertura=1", { cache: "no-store", signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; })
        .then(function (b) { if (t) clearTimeout(t); return b; });
    }
    return pedir().then(function (b) {
      if (b && !b.error) return b;
      return new Promise(function (ok) { setTimeout(ok, 1500); }).then(pedir)
        .then(function (o) { return o && !o.error ? o : null; });
    });
  }

  function initPase(codigo) {
    var hola = $("rec-hola"), num = $("rec-pase-num"), n = $("rec-pase-n"), txt = $("rec-pase-txt");
    var nota = $("rec-pase-nota"), btn = $("rec-pase-btn");

    if (!codigo) {
      hola.textContent = "Abre el link que te enviamos por WhatsApp para ver tu pase.";
      return;
    }

    fetchGuest(codigo).then(function (g) {
      if (!g || !g.found) {
        hola.textContent = g ? "No encontramos tu invitación." : "No pudimos cargar tu pase.";
        nota.textContent = "Escríbenos por WhatsApp y te ayudamos.";
        nota.hidden = false;
        return;
      }
      if (g.tipo_invitacion !== "ceremonia") document.body.classList.remove("solo-ceremonia");

      var r = g.respuesta;
      var reservados = 1 + (Number(g.acompanantes_permitidos) || 0);
      hola.innerHTML = "";
      hola.append("Hola, ");
      var b = document.createElement("strong");
      b.textContent = nombreCercano(g.nombre);
      hola.append(b);

      // "Significativa" = sabemos que no podrán venir: sin pase ni regalos.
      if (g.tipo_invitacion === "significativa") {
        nota.textContent = "Sabemos que no podrás acompañarnos ese día, pero te tendremos presente en nuestras oraciones. ¡Gracias por tu cariño!";
        nota.hidden = false;
        var reg = document.getElementById("regalos"); if (reg) reg.hidden = true;
        return;
      }
      if (r && r.asistencia === "no") {
        nota.textContent = "Nos dijiste que no podrás acompañarnos. Te tendremos presente ese día. Si algo cambió, escríbenos por WhatsApp.";
        nota.hidden = false;
        return;
      }
      var confirmados = r && r.asistencia === "si" ? (parseInt(r.num_asistentes, 10) || 1) : 0;
      if (confirmados) {
        n.textContent = confirmados;
        txt.textContent = confirmados === 1 ? "pase confirmado" : "pases confirmados";
        num.hidden = false;
        nota.textContent = (g.tipo_invitacion === "ceremonia" ? "Para la ceremonia." : "Para la ceremonia y la recepción.") +
          " Descárgalo y muéstralo en la entrada.";
        nota.hidden = false;
        if (window.WeddingPase) {
          btn.hidden = false;
          btn.addEventListener("click", function () {
            window.WeddingPase.descargar({
              nombre: r.nombre || g.nombre,
              numAsistentes: confirmados,
              tipoInvitacion: g.tipo_invitacion || "completa",
              codigo: codigo,
            }, btn);
          });
        }
      } else {
        n.textContent = reservados;
        txt.textContent = reservados === 1 ? "pase reservado" : "pases reservados";
        num.hidden = false;
        nota.textContent = "Todavía no tenemos tu confirmación. Escríbenos por WhatsApp para saber si nos acompañas.";
        nota.hidden = false;
      }
    });
  }

  function initLinks(codigo) {
    if (!codigo) return;
    var q = "?codigo=" + encodeURIComponent(codigo);
    var reg = $("rec-regalos-link"); if (reg) reg.href = "regalos.html" + q;
    var inv = $("rec-inv"); if (inv) inv.href = "index.html" + q;
  }

  function initWhatsapp() {
    var a = $("rec-wa");
    if (!a || !W.rsvp || !W.rsvp.whatsapp) return;
    a.href = "https://wa.me/" + W.rsvp.whatsapp + "?text=" + encodeURIComponent(W.rsvp.whatsappMessage || "");
  }

  var codigo = codigoDelLink();
  initCountdown();
  initPase(codigo);
  initLinks(codigo);
  initWhatsapp();
})();

// config.js — todos los datos de la boda en un solo lugar.
// Edita este archivo para actualizar textos/fechas/cuentas sin tocar el HTML.
// Los campos marcados pending:true muestran la etiqueta "por confirmar" en la página.
window.WEDDING = {
  couple: { a: "André", b: "Krisli" },

  // ISO 8601 con offset de Lima (UTC-5, sin horario de verano).
  // OJO: es la hora a la que pedimos que lleguen (2:00 p.m.), no la del
  // inicio real de la ceremonia, que a propósito no aparece en ningún
  // lado de la invitación. La cuenta regresiva y el pase usan esta hora.
  weddingDateISO: "2027-01-09T14:00:00-05:00",
  weddingDateLabel: "Sábado 9 de enero de 2027, 2:00 p.m.",
  arrivalLabel: "2:00 p.m.",

  venue: {
    name: "Iglesia Vida Nueva Rinconada",
    area: "La Rinconada, La Molina — Lima",
    // Ubicación exacta tomada del link de Google Maps que pasaron los
    // novios (https://maps.app.goo.gl/JD1ZnHYcVuXzntrSA). Se usan las
    // coordenadas y no el nombre: buscar "Iglesia Vida Nueva" por texto
    // puede llevar a otra sede con el mismo nombre.
    lat: -12.0853388,
    lng: -76.9257442,
    mapsUrl: "https://maps.app.goo.gl/JD1ZnHYcVuXzntrSA",
    get mapEmbedSrc() {
      return "https://www.google.com/maps?q=" + this.lat + "," + this.lng + "&z=16&output=embed";
    },
    get directionsUrl() {
      return "https://www.google.com/maps/dir/?api=1&destination=" + this.lat + "," + this.lng;
    },
    // Waze, además de Google Maps: son las dos apps de navegación que más
    // se usan en Lima. navigate=yes abre directo la ruta en el celular.
    get wazeUrl() {
      return "https://waze.com/ul?ll=" + this.lat + "," + this.lng + "&navigate=yes";
    },
  },

  // Local aparte para la recepción (distinto de la iglesia). Se muestra
  // solo a invitados con tipo_invitacion "completa" — ver js/site.js y
  // docs/RSVP-BACKEND.md. mapSearchQuery en null = mapa/links deshabilitados
  // (el bloque igual se ve, pero como "por confirmar"); en cuanto tengan
  // el local, pon aquí su nombre y dirección tal como harías con `venue`.
  venueReception: {
    mapSearchQuery: "Jirón La Laguna 510, La Planicie, La Molina, Lima, Perú",
    get mapEmbedSrc() {
      return this.mapSearchQuery ? "https://www.google.com/maps?q=" + encodeURIComponent(this.mapSearchQuery) + "&output=embed" : null;
    },
    get mapsUrl() {
      return this.mapSearchQuery ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(this.mapSearchQuery) : null;
    },
    get directionsUrl() {
      return this.mapSearchQuery ? "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(this.mapSearchQuery) : null;
    },
    get wazeUrl() {
      return this.mapSearchQuery ? "https://waze.com/ul?q=" + encodeURIComponent(this.mapSearchQuery) + "&navigate=yes" : null;
    },
  },

  rsvp: {
    deadlineISO: "2026-12-26",
    deadlineLabel: "26 de diciembre de 2026",
    editUntilLabel: "26 de diciembre",
    whatsapp: "51992770777", // sin '+' ni espacios — se arma el link solo
    whatsappMessage: "¡Hola! Tengo una consulta sobre la boda de André y Krisli 💍",

    // Backend real (Google Apps Script, ver docs/RSVP-BACKEND.md) ya
    // desplegado — funciona igual en local y en producción (GitHub Pages).
    apiUrl: "https://script.google.com/macros/s/AKfycbx_mBldIKxpTDNUtRX-de-pOnkgwlM0YNTIvjzEreXGqPIRiOZcATPO7tjZsT_O5hfh/exec",
  },

  // Solo referencia: ningún script lee este bloque. Los datos de pago que
  // ve el invitado están escritos en index.html (mesa de regalos) y en
  // regalos.html (cómo aportar). Si cambian, actualizar los tres lugares.
  gifts: {
    yape: { titular: "André Leon", numero: "992770777" },
    interbank: { titular: "André Leon", soles: "8983225047822", cci: "00389801322504782240" },
  },

  // Link al álbum con las fotos de la fiesta (Google Photos, Drive…) que
  // ven las invitaciones "significativas" (quienes sabemos que no podrán
  // venir). Vacío = el botón "Ver las fotos" sale apagado con "Disponible
  // después de la boda".
  fotosFiestaUrl: "",

  // Retos de la fiesta (retos.html, el QR de las mesas). apiUrl = la URL
  // del Worker de worker/ (Cloudflare), sin "/" al final; en local
  // (localhost) se usa sola http://localhost:8787. driveUrl = carpeta de
  // Drive (compartida con permiso de edición) para quien quiera subir más
  // de lo que permite la página; vacío = no se muestra.
  fiesta: {
    apiUrl: "https://boda-fiesta.boda-pendientes.workers.dev",
    driveUrl: "",
  },

  // Lo mismo que dice la sección "Código de vestimenta" de index.html —
  // acá vive aparte porque el pase en PDF (js/pase.js) usa el title como
  // etiqueta corta. Si cambia uno, cambiar el otro.
  dressCode: {
    title: "Semi elegante o elegante",
    description:
      "Queremos que estés cómodo, así que puedes elegir entre un look semi elegante o elegante. Y, con cariño, reservemos el blanco para la novia.",
  },
};

// Lista de retos de la fiesta. Editar acá y volver a desplegar
// (`npm run deploy`). Cada reto tiene:
//   id     — fijo, no cambiarlo una vez que empiece la fiesta (las
//            subidas quedan guardadas con este id).
//   cat    — una de las 8 categorías de la ruleta (CATEGORIAS abajo).
//   tipo   — "foto", "video" o "cualquiera" (lo que pide el reto).
//   es/en  — el texto en español y en inglés.

export const CATEGORIAS = [
  { id: "novios",  icono: "💍", es: "Novios",   en: "The couple" },
  { id: "selfie",  icono: "🤳", es: "Selfie",   en: "Selfie" },
  { id: "grupo",   icono: "👯", es: "Grupo",    en: "Group" },
  { id: "baile",   icono: "💃", es: "Baile",    en: "Dance" },
  { id: "mensaje", icono: "🎬", es: "Mensaje",  en: "Message" },
  { id: "detalle", icono: "✨", es: "Detalle",  en: "Detail" },
  { id: "brindis", icono: "🥂", es: "Brindis",  en: "Toast" },
  { id: "familia", icono: "🧡", es: "Familia",  en: "Family" },
];

export const RETOS = [
  { id: "selfie-novios",     cat: "novios",  tipo: "foto",  es: "Tómate una selfie con los novios.", en: "Take a selfie with the bride and groom." },
  { id: "novios-riendo",     cat: "novios",  tipo: "foto",  es: "Captura a André y Krisli riéndose.", en: "Catch André and Krisli laughing." },
  { id: "novios-mirada",     cat: "novios",  tipo: "foto",  es: "Captura una mirada entre André y Krisli.", en: "Catch a look between André and Krisli." },
  { id: "pose-novios",       cat: "novios",  tipo: "foto",  es: "Imita con alguien la pose de los novios en una foto.", en: "Copy the couple's pose with someone and take a photo." },

  { id: "selfie-nuevo",      cat: "selfie",  tipo: "foto",  es: "Selfie con alguien que conociste hoy.", en: "Selfie with someone you met today." },
  { id: "selfie-color",      cat: "selfie",  tipo: "foto",  es: "Selfie con alguien vestido de tu mismo color.", en: "Selfie with someone wearing your same color." },
  { id: "selfie-equipo",     cat: "selfie",  tipo: "foto",  es: "Selfie con alguien del equipo que hace posible la fiesta (DJ, mozos, fotógrafo…).", en: "Selfie with someone from the team behind the party (DJ, waiters, photographer…)." },
  { id: "selfie-corazon",    cat: "selfie",  tipo: "foto",  es: "Hagan un corazón con las manos con alguien de otra mesa.", en: "Make a heart with your hands with someone from another table." },

  { id: "grupo-seis",        cat: "grupo",   tipo: "foto",  es: "Foto grupal con 6 o más personas.", en: "Group photo with 6 or more people." },
  { id: "grupo-serios",      cat: "grupo",   tipo: "foto",  es: "Foto de tu mesa con la cara más seria posible.", en: "Photo of your table with the most serious faces possible." },
  { id: "grupo-zapatos",     cat: "grupo",   tipo: "foto",  es: "Foto de los zapatos de tu mesa, todos juntos.", en: "Photo of everyone's shoes at your table, all together." },
  { id: "grupo-salto",       cat: "grupo",   tipo: "cualquiera", es: "Foto o video de tu mesa saltando al mismo tiempo.", en: "Photo or video of your table jumping at the same time." },

  { id: "baile-paso",        cat: "baile",   tipo: "video", es: "Graba a alguien bailando su mejor paso.", en: "Film someone doing their best dance move." },
  { id: "baile-mejor",       cat: "baile",   tipo: "video", es: "Graba a la persona que mejor baila de tu mesa.", en: "Film the best dancer at your table." },
  { id: "baile-pista",       cat: "baile",   tipo: "video", es: "Graba el momento más divertido de la pista de baile.", en: "Film the funniest moment on the dance floor." },
  { id: "baile-novios",      cat: "baile",   tipo: "cualquiera", es: "Captura a los novios en la pista de baile.", en: "Catch the couple on the dance floor." },

  { id: "mensaje-consejo",   cat: "mensaje", tipo: "video", es: "Graba a tu mesa dándole un consejo a los novios.", en: "Film your table giving the couple a piece of advice." },
  { id: "mensaje-conocio",   cat: "mensaje", tipo: "video", es: "Graba a alguien contando cómo conoció a André o a Krisli.", en: "Film someone telling how they met André or Krisli." },
  { id: "mensaje-deseo",     cat: "mensaje", tipo: "video", es: "Graba a alguien de otra mesa deseándoles algo bonito a los novios.", en: "Film someone from another table wishing the couple something nice." },
  { id: "mensaje-prediccion", cat: "mensaje", tipo: "video", es: "Graba a alguien prediciendo cómo serán los novios en 20 años.", en: "Film someone predicting what the couple will be like in 20 years." },

  { id: "detalle-deco",      cat: "detalle", tipo: "foto",  es: "Foto de un detalle de la decoración que te encante.", en: "Photo of a decoration detail you love." },
  { id: "detalle-postre",    cat: "detalle", tipo: "foto",  es: "Foto del pastel o del postre antes de que desaparezca.", en: "Photo of the cake or dessert before it disappears." },
  { id: "detalle-abrazo",    cat: "detalle", tipo: "foto",  es: "Captura un abrazo.", en: "Capture a hug." },
  { id: "detalle-emocion",   cat: "detalle", tipo: "foto",  es: "Captura a alguien emocionado (¡o a punto de llorar!).", en: "Catch someone getting emotional (or about to cry!)." },

  { id: "brindis-mesa",      cat: "brindis", tipo: "video", es: "Graba a tu mesa haciendo un brindis por los novios.", en: "Film your table making a toast to the couple." },
  { id: "brindis-copas",     cat: "brindis", tipo: "foto",  es: "Foto de copas o vasos chocando.", en: "Photo of glasses clinking." },
  { id: "brindis-otra-mesa", cat: "brindis", tipo: "cualquiera", es: "Brinda con alguien de otra mesa y captúralo.", en: "Toast with someone from another table and capture it." },

  { id: "familia-abuelos",   cat: "familia", tipo: "foto",  es: "Foto con los abuelos o con la persona mayor de la fiesta.", en: "Photo with the grandparents or the oldest guest at the party." },
  { id: "familia-krisli",    cat: "familia", tipo: "foto",  es: "Foto con alguien de la familia de Krisli.", en: "Photo with someone from Krisli's family." },
  { id: "familia-andre",     cat: "familia", tipo: "foto",  es: "Foto con alguien de la familia de André.", en: "Photo with someone from André's family." },
  { id: "familia-lejos",     cat: "familia", tipo: "foto",  es: "Foto con alguien que vino desde lejos para estar aquí.", en: "Photo with someone who came from far away to be here." },
  { id: "familia-pareja",    cat: "familia", tipo: "foto",  es: "Foto de la pareja con más años juntos de la fiesta.", en: "Photo of the couple who has been together the longest." },
];

// Reto comodín: lo que suban sin reto ("momento libre"). No sale en la
// ruleta.
export const LIBRE = { id: "libre", cat: "detalle", tipo: "cualquiera", es: "Momento libre", en: "Free moment" };

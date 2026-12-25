// Lista de retos de la fiesta. Editar acá y volver a desplegar
// (`npm run deploy`). Cada reto tiene:
//   id     — fijo, no cambiarlo una vez que empiece la fiesta (las
//            subidas quedan guardadas con este id).
//   cat    — una de las 8 categorías de la ruleta (CATEGORIAS abajo).
//   tipo   — "foto", "video" o "cualquiera" (lo que pide el reto).
//   es/en  — el texto en español y en inglés.

export const CATEGORIAS = [
  { id: "novios",  icono: "💍", es: "Novios",   en: "The couple" },
  { id: "selfie",  icono: "🤳", es: "Gente nueva", en: "New people" },
  { id: "grupo",   icono: "👯", es: "Grupo",    en: "Group" },
  { id: "baile",   icono: "💃", es: "Baile",    en: "Dance" },
  { id: "mensaje", icono: "🎬", es: "Mensaje",  en: "Message" },
  { id: "detalle", icono: "✨", es: "Misión",   en: "Mission" },
  { id: "brindis", icono: "🥂", es: "Brindis",  en: "Toast" },
  { id: "familia", icono: "🧡", es: "Familia",  en: "Family" },
];

export const RETOS = [
  // Primero algo divertido que HACER; la foto o el video es la prueba.
  // Novios
  { id: "novios-portada",    cat: "novios",  tipo: "foto",  es: "Posa con los novios como si fueran la portada de una revista.", en: "Pose with the couple like you're on a magazine cover." },
  { id: "novios-paso",       cat: "novios",  tipo: "video", es: "Enséñale tu mejor paso de baile a André o a Krisli y grábenlo juntos.", en: "Teach André or Krisli your best dance move and film it together." },
  { id: "pose-novios",       cat: "novios",  tipo: "foto",  es: "Imita con alguien una pose de los novios… sin que se den cuenta.", en: "Copy one of the couple's poses with someone… without them noticing." },
  { id: "novios-cara",       cat: "novios",  tipo: "foto",  es: "Consigue que los novios hagan contigo su cara más chistosa.", en: "Get the couple to pull their funniest face with you." },
  // Gente nueva
  { id: "selfie-nuevo",      cat: "selfie",  tipo: "foto",  es: "Haz un amigo nuevo: aprende su nombre y tómense una selfie.", en: "Make a new friend: learn their name and take a selfie." },
  { id: "selfie-mes",        cat: "selfie",  tipo: "foto",  es: "Encuentra a alguien que cumpla años en tu mismo mes y tómense una foto.", en: "Find someone with a birthday in your month and take a photo." },
  { id: "selfie-color",      cat: "selfie",  tipo: "foto",  es: "Encuentra a alguien vestido de tu mismo color y posen igualitos.", en: "Find someone wearing your colour and strike the same pose." },
  { id: "selfie-corazon",    cat: "selfie",  tipo: "foto",  es: "Hagan un corazón con las manos con alguien de otra mesa.", en: "Make a hand heart with someone from another table." },
  // Grupo
  { id: "grupo-ocho",        cat: "grupo",   tipo: "foto",  es: "Junta a 8 o más personas en una sola foto. ¡Mientras más locos, mejor!", en: "Get 8 or more people into one photo. The sillier the better!" },
  { id: "grupo-pelicula",    cat: "grupo",   tipo: "foto",  es: "Recrea con tu mesa el póster de una película famosa.", en: "Recreate a famous movie poster with your table." },
  { id: "grupo-salto",       cat: "grupo",   tipo: "cualquiera", es: "Que toda tu mesa salte al mismo tiempo.", en: "Get your whole table to jump at the same time." },
  { id: "grupo-serios",      cat: "grupo",   tipo: "foto",  es: "Foto de tu mesa con la cara más seria posible. El que se ríe, pierde.", en: "Your table's most serious face. First one to laugh loses." },
  // Baile
  { id: "baile-trencito",    cat: "baile",   tipo: "video", es: "Arma un trencito de 5 personas o más y grábalo.", en: "Start a conga line of 5 or more people and film it." },
  { id: "baile-sacar",       cat: "baile",   tipo: "video", es: "Saca a bailar a alguien que todavía no ha bailado.", en: "Get someone who hasn't danced yet onto the dance floor." },
  { id: "baile-aprende",     cat: "baile",   tipo: "video", es: "Aprende un paso nuevo de alguien y báilenlo juntos.", en: "Learn a new move from someone and dance it together." },
  { id: "baile-paso",        cat: "baile",   tipo: "video", es: "Graba a alguien bailando su mejor paso.", en: "Film someone doing their best dance move." },
  // Mensajes
  { id: "mensaje-reportero", cat: "mensaje", tipo: "video", es: "Sé reportero de la boda: entrevista a alguien en 15 segundos.", en: "Be the wedding reporter: interview someone in 15 seconds." },
  { id: "mensaje-consejo",   cat: "mensaje", tipo: "video", es: "Graba a tu mesa dándole un consejo a los novios.", en: "Film your table giving the couple some advice." },
  { id: "mensaje-conocio",   cat: "mensaje", tipo: "video", es: "Graba a alguien contando cómo conoció a André o a Krisli.", en: "Film someone telling how they met André or Krisli." },
  { id: "mensaje-prediccion",cat: "mensaje", tipo: "video", es: "Graba a alguien prediciendo cómo serán los novios en 20 años.", en: "Film someone predicting what the couple will be like in 20 years." },
  // Misiones
  { id: "mision-equipo",     cat: "detalle", tipo: "foto",  es: "Consigue una foto con el DJ, un mozo o el fotógrafo haciendo un saludo inventado.", en: "Get a photo with the DJ, a waiter or the photographer doing a made-up handshake." },
  { id: "mision-inicial",    cat: "detalle", tipo: "foto",  es: "Encuentra a alguien cuyo nombre empiece con tu misma letra.", en: "Find someone whose name starts with your initial." },
  { id: "mision-dramatica",  cat: "detalle", tipo: "foto",  es: "Tómate con alguien la foto más dramática de la noche.", en: "Take the most dramatic photo of the night with someone." },
  { id: "detalle-postre",    cat: "detalle", tipo: "foto",  es: "Foto con el postre antes de que desaparezca (prueba que lo cuidaste).", en: "Photo with the dessert before it disappears (proof you guarded it)." },
  // Brindis
  { id: "brindis-otra-mesa", cat: "brindis", tipo: "cualquiera", es: "Brinda con alguien de otra mesa que no conozcas.", en: "Toast with someone from another table you don't know." },
  { id: "brindis-inventa",   cat: "brindis", tipo: "video", es: "Inventa un brindis de 10 segundos para los novios y grábalo.", en: "Make up a 10-second toast for the couple and film it." },
  { id: "brindis-copas",     cat: "brindis", tipo: "foto",  es: "Choca copas con 4 personas o más al mismo tiempo.", en: "Clink glasses with 4 or more people at once." },
  { id: "brindis-mesa",      cat: "brindis", tipo: "video", es: "Que tu mesa haga un brindis por los novios.", en: "Get your table to toast the couple." },
  // Familia
  { id: "familia-krisli",    cat: "familia", tipo: "foto",  es: "Busca a alguien de la familia de Krisli y tómense una foto.", en: "Find someone from Krisli's family and take a photo." },
  { id: "familia-andre",     cat: "familia", tipo: "foto",  es: "Busca a alguien de la familia de André y tómense una foto.", en: "Find someone from André's family and take a photo." },
  { id: "familia-pareja",    cat: "familia", tipo: "video", es: "Pídele a la pareja con más años juntos su secreto de amor.", en: "Ask the couple who's been together longest for their secret." },
  { id: "familia-lejos",     cat: "familia", tipo: "foto",  es: "Encuentra a quien vino desde más lejos y tómense una foto.", en: "Find whoever travelled the farthest and take a photo." },
];

// Reto comodín: lo que suban sin reto ("momento libre"). No sale en la
// ruleta.
export const LIBRE = { id: "libre", cat: "detalle", tipo: "cualquiera", es: "Un momento lindo de la fiesta", en: "A lovely moment from the party" };

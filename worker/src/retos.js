// Lista de retos de la fiesta. Editar acá y volver a desplegar
// (`npm run deploy`). Cada reto tiene:
//   id     — fijo, no cambiarlo una vez que empiece la fiesta (las
//            subidas quedan guardadas con este id).
//   cat    — una de las 6 categorías de la ruleta (CATEGORIAS abajo).
//   tipo   — "foto", "video" o "cualquiera" (lo que pide el reto).
//   es/en  — el texto en español y en inglés.

export const CATEGORIAS = [
  { id: "selfie",  icono: "🤳", es: "Gente nueva",       en: "New people" },
  { id: "detalle", icono: "✨", es: "Misión",            en: "Mission" },
  { id: "novios",  icono: "💍", es: "Novios",            en: "The couple" },
  { id: "familia", icono: "🧡", es: "Familia y amigos",  en: "Family & friends" },
  { id: "grupo",   icono: "👯", es: "Grupo",             en: "Group" },
  { id: "pose",    icono: "⭐", es: "Pose",              en: "Pose" },
];

export const RETOS = [
  // Ceremonia cristiana: sin alcohol ni baile. 29 de foto y 3 de video.
  { id: "selfie-nuevo", cat: "selfie", tipo: "foto", es: "Haz un amigo nuevo: aprende su nombre y tómense una selfie.", en: "Make a new friend: learn their name and take a selfie." },
  { id: "selfie-mes", cat: "selfie", tipo: "foto", es: "Encuentra a alguien que cumpla años en tu mismo mes y tómense una foto.", en: "Find someone with a birthday in your month and take a photo." },
  { id: "selfie-color", cat: "selfie", tipo: "foto", es: "Encuentra a alguien vestido de tu mismo color y posen igualitos.", en: "Find someone wearing your colour and strike the same pose." },
  { id: "selfie-origen", cat: "selfie", tipo: "foto", es: "Busca a alguien que conozca a los novios de un lugar distinto al tuyo (trabajo, universidad, iglesia, familia) y tómense una foto.", en: "Find someone who knows the couple from a different place than you (work, university, church, family) and take a photo." },
  { id: "selfie-profesion", cat: "selfie", tipo: "foto", es: "Encuentra a alguien que trabaje en algo totalmente distinto a ti y tómense una foto \"intercambiando profesiones\".", en: "Find someone whose job is totally different from yours and take a photo \"swapping professions\"." },
  { id: "selfie-universidad", cat: "selfie", tipo: "foto", es: "Encuentra a alguien que haya estudiado en la misma universidad que tú, o en la misma carrera, y tómense una foto.", en: "Find someone who went to your university, or studied your field, and take a photo." },
  { id: "selfie-otra-familia", cat: "selfie", tipo: "foto", es: "Conoce a alguien de \"la otra familia\" y descubran algo que tengan en común. ¡Foto!", en: "Meet someone from \"the other family\" and find something you have in common. Photo!" },
  { id: "mision-equipo", cat: "detalle", tipo: "foto", es: "Foto con el fotógrafo o un mozo haciendo un saludo inventado.", en: "Photo with the photographer or a waiter doing a made-up handshake." },
  { id: "mision-inicial", cat: "detalle", tipo: "foto", es: "Encuentra a alguien cuyo nombre empiece con tu misma letra y tómense una foto.", en: "Find someone whose name starts with your initial and take a photo." },
  { id: "detalle-postre", cat: "detalle", tipo: "foto", es: "Foto con el postre antes de que desaparezca.", en: "Photo with the dessert before it disappears." },
  { id: "mision-lejos", cat: "detalle", tipo: "foto", es: "Descubre quién vino desde más lejos y tómense una foto.", en: "Find out who came from the farthest away and take a photo." },
  { id: "mision-antiguo", cat: "detalle", tipo: "foto", es: "Encuentra a la persona que conoce a André o a Krisli desde hace más años y tómense una foto.", en: "Find the person who has known André or Krisli the longest and take a photo." },
  { id: "mision-hermanos", cat: "detalle", tipo: "foto", es: "Encuentra a alguien que tenga tu mismo número de hermanos y tómense una foto mostrándolo con los dedos.", en: "Find someone with the same number of siblings as you and show it with your fingers in a photo." },
  { id: "mision-deco", cat: "detalle", tipo: "foto", es: "Foto con el detalle de la decoración que más te guste.", en: "Photo with your favourite decoration detail." },
  { id: "novios-portada", cat: "novios", tipo: "foto", es: "Posa con los novios como si fueran la portada de una revista.", en: "Pose with the couple like you're on a magazine cover." },
  { id: "novios-cara", cat: "novios", tipo: "foto", es: "Consigue que los novios hagan contigo su cara más chistosa.", en: "Get the couple to pull their funniest face with you." },
  { id: "pose-novios", cat: "novios", tipo: "foto", es: "Imita con alguien una pose de los novios… sin que se den cuenta.", en: "Copy one of the couple's poses with someone… without them noticing." },
  { id: "novios-corazon", cat: "novios", tipo: "foto", es: "Foto haciendo un corazón con las manos junto a los novios.", en: "Photo making a hand heart next to the couple." },
  { id: "novios-gusto", cat: "novios", tipo: "video", es: "Pregúntale a André o a Krisli qué fue lo primero que le gustó del otro y grábalo.", en: "Ask André or Krisli what they first liked about the other and film it." },
  { id: "amigos-trabajo", cat: "familia", tipo: "foto", es: "Junta en una foto a los amigos del trabajo de André o de Krisli.", en: "Get André's or Krisli's work friends together in one photo." },
  { id: "amigos-universidad", cat: "familia", tipo: "foto", es: "Junta en una foto a los amigos de la universidad de los novios.", en: "Get the couple's university friends together in one photo." },
  { id: "amigos-iglesia", cat: "familia", tipo: "foto", es: "Junta en una foto a los amigos de la iglesia de los novios.", en: "Get the couple's church friends together in one photo." },
  { id: "familia-generaciones", cat: "familia", tipo: "foto", es: "Foto de tres generaciones de la familia juntas (abuelos, papás, hijos).", en: "Photo of three generations of the family together (grandparents, parents, kids)." },
  { id: "familia-secreto", cat: "familia", tipo: "video", es: "Pídele a la pareja con más años de casados su secreto de amor y grábalo.", en: "Ask the longest-married couple for their secret to love and film it." },
  { id: "grupo-ocho", cat: "grupo", tipo: "foto", es: "Junta a 8 o más personas que no se conocían en una sola foto.", en: "Get 8 or more people who didn't know each other into one photo." },
  { id: "grupo-pelicula", cat: "grupo", tipo: "foto", es: "Recrea con tus amigos el póster de una película famosa.", en: "Recreate a famous movie poster with your friends." },
  { id: "grupo-salto", cat: "grupo", tipo: "foto", es: "Foto de tu grupo saltando al mismo tiempo.", en: "Photo of your group jumping at the same time." },
  { id: "grupo-serios", cat: "grupo", tipo: "foto", es: "Foto de tu grupo con la cara más seria posible. El que se ríe, pierde.", en: "Your group's most serious face. First one to laugh loses." },
  { id: "pose-dramatica", cat: "pose", tipo: "foto", es: "Tómate con alguien la foto más dramática de la noche.", en: "Take the most dramatic photo of the night with someone." },
  { id: "pose-acepto", cat: "pose", tipo: "foto", es: "Foto de \"¡sí acepto!\" con alguien, con la cara más emocionada.", en: "An \"I do!\" photo with someone, with your most excited face." },
  { id: "pose-disco", cat: "pose", tipo: "foto", es: "Foto con alguien como si fueran la portada de un disco.", en: "Photo with someone like you're an album cover." },
  { id: "pose-reportero", cat: "pose", tipo: "video", es: "Sé reportero de la boda: entrevista a alguien en 15 segundos.", en: "Be the wedding reporter: interview someone in 15 seconds." },
];

// Reto comodín: lo que suban sin reto ("momento libre"). No sale en la
// ruleta.
export const LIBRE = { id: "libre", cat: "detalle", tipo: "cualquiera", es: "Un momento lindo de la fiesta", en: "A lovely moment from the party" };

/**
 * Titres avec un passage en italique vert : la cliente écrit « Des massages pensés *pour vous* » dans l'admin.
 *   <h2 set:html={titreRiche(titre)} />
 * Le reste du texte est protégé (aucun code HTML n'est interprété).
 */
const proteger = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const titreRiche = (titre: string | null | undefined) => proteger(titre ?? "").replace(/\*([^*]+)\*/g, "<em>$1</em>");
/** Même titre sans les étoiles (attributs, libellés pour lecteurs d'écran) */
export const titreSimple = (titre: string | null | undefined) => (titre ?? "").replace(/\*([^*]+)\*/g, "$1");

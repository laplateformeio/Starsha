# La Forge — template site vitrine (Astro + EmDash)

Le template contient **tous les composants** de l'offre site vitrine. Pour chaque client, La Forge :
1. garde les modules vendus,
2. compose les pages en appelant les composants,
3. redessine les composants au design du client.

Le **client** modifie seulement le **contenu** (photos, textes, services, FAQ, coordonnées…), en remplissant des champs dans l'administration (`/_emdash/admin`). Il ne peut pas créer de page ni toucher à la mise en page.

---

## Démarrage

Il faut Node.js 22.23 ou plus récent et pnpm (`npm install -g pnpm`). Les données locales (base + images) sont dans `data/`.

```bash
pnpm install
pnpm forge init          # base neuve + contenu de démo
pnpm dev                 # http://localhost:4321
pnpm forge setup-forms   # dans un 2e terminal, serveur lancé : crée le formulaire « contact »
```

Administration en local, sans compte : http://localhost:4321/_emdash/api/setup/dev-bypass?content=0&redirect=/_emdash/admin (à garder en favori : à refaire après chaque `pnpm forge init`, qui efface aussi les comptes).

À savoir :
- **`pnpm forge init` efface toute la base locale** (contenu, comptes, formulaire, inscriptions) : il refuse de tourner tant que `pnpm dev` est lancé (le site garderait l'ancienne base ouverte). Arrêter `pnpm dev` (Ctrl + C) avant. `--force` pour passer outre.
- Après un `init`, le formulaire de contact est à recréer avec `pnpm forge setup-forms` ; en local, la page Contact affiche un rappel tant qu'il manque. La commande trouve toute seule l'adresse du site lancé.
- `seed/seed.json` et `emdash-env.d.ts` sont **fabriqués automatiquement** (par `forge init` / `build-seed` et par `pnpm dev`) : ne pas les modifier à la main, juste les committer quand ils changent.

---

## Comment c'est construit

```
src/
  pages/              Les pages du site, composées par La Forge
    index.astro           <Hero page="accueil" /> <Services accueil /> <Galerie /> …
    a-propos.astro, services.astro, contact.astro, mentions-legales.astro, …
  components/         UN FICHIER PAR COMPOSANT, à redessiner pour chaque client
    Hero.astro, Services.astro, Galerie.astro, Faq.astro, Contact.astro, …
    ui/                   Briques communes : Section, SectionHeader, Button, Icon
  layouts/Layout.astro    <head>, en-tête, pied de page, bouton d'appel, bandeau cookies
  styles/global.css       Couleurs, polices, arrondis (Tailwind)
  modules/<module>/       Le « moteur » de chaque module (ne change pas d'un client à l'autre)
    module.json           Nom, description, dépendances, liste de ses composants
    seed.json             Les rubriques de l'admin (champs) + contenu de démo
    data.ts               Lecture du contenu saisi par le client
```

**Principe :** un composant va chercher **tout seul** son contenu dans l'admin. Une page n'est qu'une liste de composants :

```astro
<Layout title="Services">
  <Hero page="services" />
  <Services />
  <Faq titre="Questions fréquentes" rubrique="services" />
  <AppelAction texte="appel-devis" />
</Layout>
```

Les **titres de section** (« Ce que nous faisons », « Nos réalisations »…) sont passés en props dans le code : c'est La Forge qui les fixe.
**Une section sans contenu disparaît d'elle-même** : si le client supprime tous ses témoignages, la section n'est plus affichée.

---

## Les composants

| Composant | Usage | Contenu (admin) |
|---|---|---|
| `<Hero page="accueil" />` | En-tête de page avec `<h1>`. Avec image : image en fond ; sans image : en-tête simple | En-têtes de page › fiche `accueil` |
| `<TitrePage titre="Contact" />` | Titre simple, fixé dans le code | — |
| `<Texte texte="a-propos-histoire" />` | Texte mis en forme | Textes de page |
| `<TexteImage texte="accueil-atelier" imageAGauche />` | Texte + image | Textes de page |
| `<AppelAction texte="appel-devis" />` | Bandeau avec boutons | Textes de page |
| `<Services titre="…" accueil prix={false} duree={false} />` | Cartes de services : icône, titre, petite description, durée et prix (facultatifs, saisis en nombres : « À partir de » + 1500, durée 4 à 6 semaines). `accueil` = seulement ceux cochés pour l'accueil ; `prix={false}` / `duree={false}` = ne jamais les afficher sur cette page ; onglets automatiques par **catégorie** (`onglets={false}` pour les couper, `tous="Tous"` pour un onglet qui montre tout) | Services |
| `<Chiffres />` | Chiffres clés | Chiffres clés |
| `<Temoignages titre="…" />` | Avis clients avec étoiles | Témoignages |
| `<Faq titre="…" rubrique="services" />` | Questions dépliables + données pour Google | Questions fréquentes |
| `<Equipe titre="…" />` | Membres de l'équipe | Équipe |
| `<Galerie titre="…" album="chantiers" limite={6} />` | Photos avec agrandissement | Galerie photos |
| `<Partenaires titre="…" cartes />` | Logos (ou cartes avec présentation) | Partenaires |
| `<Contact />` | Formulaire + coordonnées + itinéraire + carte | Textes de page (`contact-intro`), Informations, Formulaires |
| `<Carte … />` | Google Maps chargée après consentement | Informations (adresse) |
| `<Horaires titre="…" />` | Tableau des horaires | Informations |
| `<MentionsLegales />` | Mentions légales générées automatiquement | Informations |
| `<BoutonAppel />` | Bouton d'appel et WhatsApp flottants sur mobile (dans le Layout) | Informations |
| `<BandeauCookies />` | Bandeau RGPD (dans le Layout) | — |
| `<DerniersArticles nombre={3} categorie="…" />` | Les derniers articles du blog (ex. sur l'accueil) | Articles du blog |
| `<Devis section="…" formulaire="devis" />` | Formulaire de demande de devis en 3 étapes (projet + photos/plans, budget et délai, coordonnées) | Formulaires › Demande de devis |
| `<Newsletter section="…" fond="accent" />` | Bloc d'inscription à la newsletter : icône ou image, titre, description, formulaire (e-mail, case d'accord) | Newsletter, Abonnés newsletter |
| `<CompteARebours section="…" />` | Offre à durée limitée : titre, texte, grand compte à rebours, bouton ; disparaît à la date de fin | Offre à durée limitée |
| `<Etapes titre="…" parcours="principal" numeros />` | Suite d'étapes numérotées reliées par une ligne (« Comment se passe votre séance »), avec icône ou numéro | Étapes |
| `<Agenda titre="…" nombre={3} />` | Les prochains événements (ex. sur l'accueil) ; disparaît s'il n'y en a aucun | Agenda |
| `<Boutique titre="…" />` | Produits en vente avec bouton « Acheter » / « S'abonner » (paiement Stripe) ; module paiement, éteint par défaut | Boutique › Produits |
| `<Reseaux titre="…" limite={8} filtres />` | Carrousel des publications (vidéos, photos) avec filtres par réseau | Réseaux sociaux |
| `<Header />`, `<Footer />` | En-tête (menu, logo, téléphone), pied de page (coordonnées, horaires, réseaux) | Informations (logo), Menus, Réglages (nom du site) |

Props communes à la plupart : `fond="defaut" | "alterne" | "accent" | "secondaire"`, `id="ancre"` (pour un lien `#ancre`) et `section="…"` (voir ci-dessous).

### Sections réglables par le client (`section="…"`)

Quand on pose un composant sur une page avec un identifiant de section, le client peut le régler dans l'admin, rubrique **Sections des pages** :

```astro
<Services section="accueil-services" titre="Ce que nous faisons" />
```

- **Afficher** : décocher masque la section sur le site (sans rien supprimer) ;
- **Surtitre, titre, intro** : remplacent ceux écrits dans le code (vide = on garde ceux du code) ;
- **Fond** : « Couleur prévue par le design » ou « Couleur libre » + sélecteur de couleur. Avec une couleur libre, le texte passe automatiquement en clair ou en foncé, et les cartes restent lisibles.

`pnpm forge build-seed` (et donc `pnpm forge init`) crée **tout seul** une fiche pour chaque `section="…"` trouvé dans `src/pages`, nommée « Page — titre ». Règles :
- un identifiant **unique** par section, de la forme `page-nom` (`accueil-avis`, `a-propos-equipe`) ;
- sans `section="…"`, le composant n'est pas réglable par le client (utile pour un bloc qu'on veut figer) ;
- sur un site **déjà en ligne**, la base existe déjà : si on ajoute une section, créer sa fiche à la main dans l'admin (Sections des pages › Nouveau, avec le même identifiant en slug).

Pour qu'un nouveau composant soit réglable : ajouter la prop `section`, puis `const r = await getSection(section)` (`src/lib/sections.ts`), passer `reglage={r}` à `<Section>` et utiliser `r.titre ?? titre`, `r.intro ?? intro`, `r.surtitre` (voir `Services.astro`).

---

## Les e-mails

Deux circuits, tous deux réglés **dans le `.env`** (rien dans le code ni dans l'admin) :

| Circuit | Sert à | Réglage |
|---|---|---|
| **SMTP** (n'importe quel fournisseur : Brevo, OVH, Google, Resend…) | **Tous** les e-mails envoyés par le site : formulaires (contact, devis), réservations et rappels, inscriptions à l'agenda, boutique, bienvenue newsletter, maintenance, invitations de l'admin | `EMAIL_SMTP_HOST`, `_PORT`, `_USER`, `_PASS`, `_FROM_EMAIL`, `_FROM_NAME` (et `_REPLY_TO` facultatif) |
| **Brevo** (API) | Les **newsletters** : chaque inscription rejoint la liste Brevo du client, qui écrit et envoie ses campagnes dans Brevo | `NEWSLETTER_OUTIL=brevo`, `BREVO_API_KEY`, `BREVO_LISTE` |

- **À la mise en ligne** : remplir `EMAIL_SMTP_*`, valider le domaine du client chez le fournisseur (SPF/DKIM, sinon spam), expéditeur `noreply@domaine-du-client.fr`, puis tester : admin › Settings › Email › « Send Test Email ». Le même compte Brevo peut servir aux deux circuits (SMTP Brevo : `smtp-relay.brevo.com`, identifiant et clé **SMTP** ; API : clé **API** `xkeysib-…`).
- **Laisser vide l'admin › Paramètres › E-mail** : un réglage enregistré là passe avant le `.env`. Les clients (rôle Éditeur) n'y ont pas accès.
- **SMTP non configuré** : aucun e-mail ne part, et l'encadré « Besoin d'aide ? » du tableau de bord affiche « Les e-mails du site ne partent pas ». En local (`pnpm dev`), les e-mails s'affichent dans le terminal.
- **Mise en page** (module `emails`, toujours allumé) : juste avant l'envoi, chaque e-mail reçoit une version HTML — bandeau avec le **logo**, **couleur** du site, détails dans un encadré, liens « Texte : https://… » en **boutons**, pied de page avec les coordonnées. Le texte simple part avec (messageries sans HTML). Concerne tous les e-mails, y compris ceux des formulaires de contact et de devis (mis en français au passage : « Nouvelle demande : Contact », date lisible, « Répondez à cet e-mail »). Les e-mails de connexion de l'admin ne sont pas touchés (EmDash les protège). Si la mise en page échoue, l'e-mail part quand même en texte simple.
- **Réglages du client** : admin › **E-mails** — logo (vide = celui de « Informations de l'entreprise »), couleur (vide = couleur principale du site : module apparence, sinon `--color-primaire` de `src/styles/global.css`), **signature** (remplace « À bientôt, Nom de l'entreprise »), **texte du bas** (horaires, slogan…), et un **petit mot** facultatif par e-mail (réservation reçue, confirmée, rappel, annulée ; commande, abonnement, commande envoyée ; inscription à un événement ; bienvenue newsletter). Le petit mot s'ajoute sous la phrase principale, jamais à la place des informations (date, lieu, liens). Traduisibles : un e-mail en anglais n'utilise que les textes traduits en anglais.
- **Formulaires de contact et de devis** : chaque demande part à l'**e-mail de l'entreprise** (admin › Informations de l'entreprise › E-mail) — celui du moment : il suffit de le changer là. (L'admin des formulaires n'a pas de réglage d'adresse ; `pnpm forge setup-forms` active l'envoi en créant les formulaires, le module emails le redirige ensuite vers l'e-mail de l'entreprise.) Les demandes restent aussi dans admin › Forms › Submissions.
- Technique : `src/modules/emails/` — `mise-en-forme.ts` (fonctions testées dans `emails.test.ts`), `plugin.ts` (hook `email:beforeSend`). Dans le texte d'un e-mail au visiteur, `marqueEmail("reservation-confirmee", langue)` (`src/lib/emails-marques.ts`) marque l'endroit du petit mot ; pour un nouveau type d'e-mail : l'ajouter à `TypeEmail`, à `INTROS` (`plugin.ts`) et un champ `intro_…` dans `seed.json`. Aperçu en local : `/_emdash/api/dev/emails` (connecté à l'admin) donne les derniers e-mails avec leur HTML.
- Les adresses qui **reçoivent** : l'e-mail de l'entreprise (admin › Informations de l'entreprise) pour les formulaires, réservations et ventes (sauf adresse propre dans les réglages d'un module) ; `FORGE_EMAIL_MAINTENANCE` pour la maintenance.

## Données personnelles (RGPD)

Module `donnees`, toujours allumé. Modèle La Forge inspiré des recommandations de la CNIL : **à faire relire une fois par un juriste pour l'agence** ; chaque client reste responsable de ses traitements.

- **Politique de confidentialité générée** (`/politique-de-confidentialite`, `src/modules/donnees/politique.ts`) d'après l'état réel du site : modules allumés (contact, devis, réservation, agenda, newsletter, boutique, blog, réseaux), fournisseurs du `.env` (SMTP reconnu d'après `EMAIL_SMTP_HOST`, Brevo, Stripe), Cal.com, carte, hébergeur (Informations de l'entreprise), durées de conservation, e-mail pour exercer ses droits. Transferts hors UE signalés automatiquement (Resend, Stripe, Cal.com, hébergeur américain…). Traduite. Le client ajoute ses propres paragraphes dans Pages du site › Textes de page › « politique-confidentialite » (affichés à la fin, « Informations complémentaires »).
- **Note d'information sous chaque formulaire** (`<NoteDonnees pour="contact|devis|reservation|newsletter|boutique" />`) : à quoi servent les données, durée, lien vers la politique — exigée par la CNIL au moment de la collecte.
- **Durées de conservation** (admin › Données personnelles › Durées de conservation ; défauts CNIL) : réservations 3 ans après le rendez-vous, inscriptions 3 ans après l'événement, paiements 10 ans (minimum imposé : obligation comptable), désinscrits de la newsletter effacés la nuit suivante, corbeille de ces rubriques vidée après 30 jours (sauf les paiements : 10 ans, même à la corbeille). **Suppression automatique chaque nuit** (tâche EmDash « nettoyage », `@daily`), ou bouton « Nettoyer maintenant ». Messages des formulaires : durée réglée sur chaque formulaire (admin › Forms › Retention, 3 ans par défaut), nettoyés par le plugin Formulaires.
- **Demandes des personnes** (page de l'admin, accessible au client) : chercher par e-mail tout ce que le site garde (réservations, inscriptions, newsletter avec la preuve de l'accord, paiements, messages des formulaires), **Exporter** (`/donnees/export.json`, fichier à envoyer à la personne — droit d'accès) et **Tout effacer** (suppression définitive, y compris dans Brevo/Resend pour la newsletter — si l'outil ne répond pas, l'abonné est gardé pour pouvoir réessayer — et les fichiers joints des formulaires ; les paiements restent pour la comptabilité, sans téléphone ni adresse). Réponse attendue sous un mois.
- **Newsletter** : simple opt-in (légal en France) — case non cochée + **preuve gardée** sur chaque abonné (date, texte exact de la case, page) ; l'e-mail de bienvenue contient le lien de désinscription.
- **Cookies** : aucun contenu externe ni police chargé sans accord (vérifié : aucune ressource tierce dans les pages). La catégorie « Mesure d'audience » n'apparaît dans le bandeau que si le site en a une : `forge.config.json › "mesureAudience": true` (la politique le mentionne alors).
- Reste à faire par client, hors site : CGV si boutique, contrat de sous-traitance (La Forge hébergeur/mainteneur), registre des traitements (la politique générée en donne la base).
- Technique : `registre.ts` (où sont les données, durées par défaut — testé dans `donnees.test.ts`), `serveur.ts` (chercher, exporter, effacer, nettoyer, via le runtime EmDash), `plugin.ts` (page et tâche de nuit). Nouveau module qui collecte des données : l'ajouter dans `STOCKS` (`registre.ts`) et dans `politique.ts`.

## Le module blog

| Adresse | Contenu |
|---|---|
| `/blog` | Liste des articles (9 par page, du plus récent au plus ancien), filtres par catégorie |
| `/blog/<article>` | Un article : image à la une, contenu, étiquettes, boutons de partage |
| `/blog/categorie/<slug>` | Articles d'une catégorie (indexée par Google) |
| `/blog/etiquette/<slug>` | Articles d'une étiquette (**exclue de Google par défaut** : `INDEXER_ETIQUETTES` dans le fichier de la page) |
| `/blog/rss.xml` | Flux RSS |

Dans l'admin : **Articles du blog** (titre, extrait, image à la une, contenu, catégories, étiquettes, SEO, date de publication programmable), **Catégories du blog**, **Étiquettes du blog**.

Dans le contenu d'un article, le client tape `/` pour insérer :
- une **image** ;
- une **vidéo YouTube ou Vimeo** (bloc *Iframe*, coller le lien) : elle ne se charge qu'après accord du visiteur (composant `VideoExterne.astro`) ;
- des **boutons** (bloc *Boutons*, ex. « Demander un devis ») : style du site (composant `BoutonsArticle.astro`).

Les articles sont ajoutés automatiquement au `sitemap.xml` (via `src/modules/blog/sitemap.ts`) et le lien « Blog » au menu principal.

## Le module devis

Page **`/devis`** (entrée « Devis » dans le menu) : un formulaire en **3 étapes** — 1. le projet (type, description, jusqu'à 2 photos, plans ou croquis en image ou PDF, 10 Mo chacun) ; 2. budget, délai, ville du chantier, particulier ou professionnel ; 3. coordonnées et accord RGPD. Puis la suite d'étapes « Et ensuite ? » (module étapes).

- Fait avec le **plugin Forms**, comme le contact : le formulaire est créé par `pnpm forge setup-forms` à partir de `src/modules/devis/forms/devis.json`.
- Dans **admin › Formulaires › Demande de devis**, le client voit les demandes et les fichiers joints, les exporte, et modifie les questions et les choix proposés (types de projet, tranches de budget…).
- **À régler pour chaque client** dans ce même écran : les **destinataires** des demandes (e-mail de l'entreprise) — comme pour le formulaire de contact.
- Le visiteur reçoit un **e-mail de confirmation** (« Nous avons bien reçu votre demande »), modifiable au même endroit.
- Les types de projet de la démo sont ceux d'un menuisier : **à adapter** au métier du client dans `devis.json` avant le `setup-forms`, ou ensuite dans l'admin.
- Le bouton « Demander un devis » de l'accueil pointe vers `/contact` dans la démo : le faire pointer vers `/devis` dans admin › Textes si le module est gardé.
- Les styles des formulaires (contact, devis) sont dans `src/styles/global.css` (`.forge-form`).

## Le module newsletter

Le site s'occupe de **l'inscription** ; le client **écrit et envoie ses newsletters dans son outil** (Brevo, Resend…).

1. Le visiteur met son e-mail dans le bloc `<Newsletter />` et coche la case d'accord (obligatoire) → il est **tout de suite inscrit** (admin › Abonnés newsletter), sans e-mail de confirmation, et **envoyé automatiquement dans l'outil du client** s'il est configuré.
2. E-mail de bienvenue (désactivable dans l'admin) avec un lien de désinscription (`/newsletter/desinscription`), qui marque « Désinscrit » ici et dans l'outil. Dans les newsletters elles-mêmes, c'est l'outil qui gère son lien de désinscription.

- **Contenu du bloc** : admin › Newsletter (titre, description, icône de la liste `/icones` ou image, texte du bouton, texte de la case d'accord, e-mail de bienvenue oui/non). Le surtitre, le masquage et le fond se règlent comme toute section (`section="…"`).
- **Export Excel** des abonnés : `/newsletter/abonnes.csv`, connecté à l'admin. Utile sans outil, ou pour changer d'outil.
- **Outil du client** (fichier `.env`, voir `.env.example`) :
  - `NEWSLETTER_OUTIL=brevo` + `BREVO_API_KEY` + `BREVO_LISTE` (numéro de la liste). Gratuit jusqu'à 300 e-mails/jour, interface en français : le plus simple pour un client qui écrit seul.
  - `NEWSLETTER_OUTIL=resend` + `RESEND_API_KEY` (+ `RESEND_SEGMENT` facultatif). Gratuit jusqu'à 1 000 contacts.
  - vide : les abonnés restent dans l'admin (export Excel).
  - La colonne « Envoi vers l'outil » de chaque abonné dit si l'envoi a marché ; en cas d'erreur (clé fausse, outil en panne), l'ajouter à la main dans l'outil.
- L'e-mail de bienvenue part par l'envoi d'e-mails du site (admin › Paramètres › E-mail, ou `EMAIL_SMTP_*` — par exemple le SMTP de Resend). En local, il s'affiche dans le terminal.
- **RGPD** : case d'accord obligatoire et lien vers la politique de confidentialité (à compléter avec la newsletter et l'outil utilisé).
- Code : `src/modules/newsletter/data.ts`, `outils.ts` (Brevo, Resend ; pour en ajouter un, écrire une fonction sur le même modèle).

## Le module offre à durée limitée (compte à rebours)

Un **bloc dans la page** à poser où l'on veut : `<CompteARebours section="accueil-offre" />` (sur l'accueil dans la démo). Surtitre, titre, petit texte, **grand compte à rebours** (jours / heures / minutes / secondes) et bouton, sur fond foncé, principal ou couleur libre.

Géré par le client dans **admin › Offre à durée limitée** : case « Offre active », textes, **date et heure de fin**, bouton (texte + lien), couleur, et en option **« Afficher aussi un bandeau en haut de toutes les pages »** (bandeau rappel avec le même compte à rebours, fermable par le visiteur).

- À la date de fin, le bloc et le bandeau **disparaissent tout seuls** (même sur une page déjà ouverte).
- Sans date de fin : bloc d'annonce sans compte à rebours.
- Comme toute section : masquable, titre et fond réglables dans « Sections des pages ».
- Design : `src/components/CompteARebours.astro` (bloc), `BandeauUrgence.astro` (bandeau du haut, placé par le Layout seulement si le module est présent).

## Le module étapes

Rubrique **Étapes** de l'admin : une fiche par étape (titre, petite description, icône, ordre). Composant `<Etapes />` : pastilles avec l'icône (ou le numéro si « Aucune »), « Étape 1, 2… », titre et texte ; une ligne pointillée relie les étapes en grand écran ; en dessous, elles s'empilent.

- `numeros={false}` enlève les « Étape 1, 2… » au-dessus des titres.
- **Plusieurs suites d'étapes** sur un site (ex. une séance et une formation) : dans l'admin, mettre un autre mot dans « Parcours » (ex. `formation`) pour ces étapes, puis `<Etapes parcours="formation" />`. Par défaut tout est dans `principal`.
- Design : `src/components/Etapes.astro`.

## Onglets (composant réutilisable)

`src/components/ui/Onglets.astro` filtre les éléments qu'on met à l'intérieur : chaque élément porte `data-onglet="Nom de l'onglet"`.

```astro
<Onglets libelle="Catégories de soins" onglets={["Pour elle", "Pour lui"]} tous="Tous">
  <ul class="grid …">
    <li data-onglet="Pour elle">…</li>
    <li data-onglet="Pour lui">…</li>
  </ul>
</Onglets>
```

- Moins de 2 onglets = pas de barre, tout est affiché (et sans JavaScript aussi).
- Accessible : clavier (flèches, Début, Fin), lecteurs d'écran.
- Déjà branché sur **Services** : dès que le client remplit au moins 2 « Catégories » différentes, les onglets apparaissent. Réutilisable pour la FAQ par thème, la galerie par type de réalisation, etc. : il suffit d'un champ « catégorie » dans la rubrique concernée.
- Style volontairement simple, à refaire au design. Un événement `onglet-change` est envoyé quand on change d'onglet (utile pour une animation).

## Icônes

- 66 icônes (dessins [Lucide](https://lucide.dev), licence ISC) dans `src/lib/icones.ts`, avec un nom en français ; la planche est visible sur la page **`/icones`** du site (non référencée par Google), que l'on peut montrer au client.
- Le client choisit l'icône d'un service dans la liste, ou envoie la sienne (« Icône personnalisée »).
- Pour afficher une icône dans un autre composant : `<IconeChoisie nom={…} image={…} class="size-7" />` (`src/components/ui/IconeChoisie.astro`).
- Pour en ajouter une : copier le contenu d'un SVG de lucide.dev dans `src/lib/icones.ts` **et** ajouter le même nom dans les options du champ `icone` (`src/modules/sections/seed.json`).

## Fiche « entreprise locale » pour Google (référencement local)

Sur l'accueil et la page contact, le site envoie à Google, de façon invisible, une fiche de l'entreprise (données structurées schema.org) : nom, **type d'activité**, adresse, téléphone, e-mail, logo, zone d'intervention, horaires, réseaux sociaux, raison sociale et SIRET. Tout est lu dans **Informations de l'entreprise** : rien à coder.

- **Type d'activité** (champ de « Informations de l'entreprise », à régler par La Forge) : artisan / bâtiment, beauté / bien-être / massage, restaurant, commerce, santé… Il indique à Google la catégorie exacte.
- **Horaires** : ils sont compris s'ils sont écrits simplement — jours « Lundi – Vendredi », « Du mardi au samedi », « Lundi, mercredi et vendredi », « Week-end », « Tous les jours » ; heures « 9h–12h / 14h–18h », « 9h00 - 19h », « 10:00 à 18:30 ». « Fermé » ou « Sur rendez-vous » ne sont simplement pas transmis.
- Pages concernées : `PAGES_FICHE_ENTREPRISE` dans `src/layouts/Layout.astro`. Code : `src/modules/infos/donnees-structurees.ts`.
- Vérifier une fois en ligne avec le **test des résultats enrichis** de Google (search.google.com/test/rich-results) ; cela ne remplace pas la fiche **Google Business Profile** du client, qui reste à créer de son côté.

## Le module agenda (événements)

Rubrique **Agenda** de l'admin : une fiche par événement — nom, début et fin (date + heure), « toute la journée », **récurrence**, résumé, image, lieu et adresse (vides = à l'adresse de l'entreprise), en ligne, prix (Gratuit, Prix fixe, À partir de + montant), **inscription sur le site** et nombre de places, lien d'inscription externe, complet, annulé, description.

| Adresse | Contenu |
|---|---|
| `/agenda` | Les événements à venir (du plus proche au plus lointain), puis les 6 derniers passés (réglable dans `src/pages/agenda/index.astro`, `PASSES_AFFICHES`) |
| `/agenda/<événement>` | La fiche : date (ou prochaine date + « Tous les mois, le 2e samedi »), lieu + itinéraire, prix, « Je m'inscris », « Ajouter à mon calendrier », description, partage |
| `/agenda/<événement>.ics?date=AAAA-MM-JJ` | Le fichier d'ajout au calendrier (Google Agenda, Apple, Outlook) pour une date |
| `/agenda/<événement>/inscrits.csv` | Les inscrits, pour Excel — **seulement connecté à l'admin** |
| `/agenda/annulation?code=…` | Le lien « Annuler mon inscription » envoyé par e-mail |

- **Les événements passés se rangent tout seuls** : la cliente n'a rien à supprimer.
- **Complet / Annulé** : un badge s'affiche, les inscriptions se ferment (l'événement annulé est barré).
- Les heures sont saisies et affichées à l'**heure de Paris** (réglage `timezone` du seed, et `FUSEAU` dans `src/modules/agenda/recurrence.ts`).
- Chaque date envoie à Google ses **données structurées « Event »** ; l'événement figure dans le `sitemap.xml`.
- Le menu reçoit l'entrée « Agenda » ; sur l'accueil : `<Agenda section="accueil-agenda" titre="Prochains rendez-vous" />`.

### Événements récurrents

Champ **« Se répète »** : chaque semaine, toutes les 2 semaines, chaque mois à la même date (le 15), ou chaque mois le même jour de la semaine (le 2e samedi ; si c'était le 5e, ce sera « le dernier »). Plus **« Se répète jusqu'au »** (vide = sur 12 mois) et **« Dates à sauter »** (une par ligne : `14/08/2027`).

- Une seule fiche et une seule page ; dans l'agenda, l'événement apparaît à sa **prochaine date**, avec « Tous les mois, le 2e samedi ».
- La durée de la première date (début → fin) est reprise pour toutes les dates. L'heure reste la même au changement d'heure été/hiver.
- Une date exceptionnelle (autre lieu, autre prix) : créer un événement à part (bouton **Dupliquer** de l'admin) et sauter cette date dans l'événement récurrent.

### Inscriptions sur le site (gratuites)

Cocher **« Inscription sur le site »** et indiquer un **nombre de places par date** (vide = illimité).

- Formulaire sur la page de l'événement : date (pour un événement récurrent, chaque date avec ses places restantes), nom, e-mail, téléphone (facultatif), nombre de personnes. Fonctionne sans JavaScript, avec un champ piège anti-robots.
- **Confirmée tout de suite** s'il reste de la place ; sinon **liste d'attente** (et personne ne passe devant la liste d'attente).
- **E-mails** : confirmation (ou liste d'attente) à la personne, avec le lien d'annulation et l'ajout au calendrier ; « Nouvelle inscription » à l'adresse e-mail de l'entreprise (Informations de l'entreprise). Il faut un envoi d'e-mails configuré (admin › Paramètres › E-mail, ou variables `EMAIL_SMTP_*`). En local, les e-mails s'affichent dans le terminal de `pnpm dev`.
- **Désinscription** : le lien de l'e-mail demande une confirmation, annule, puis **donne la place aux premiers de la liste d'attente** (ils reçoivent « Une place s'est libérée »), et prévient l'entreprise.
- **La liste des inscrits** : la cliente, **connectée à l'admin**, va sur la page de l'événement : un encadré « Inscrits » (visible par elle seule) montre chaque date, les inscrits, la liste d'attente, et des liens **Télécharger (Excel)**. Toutes les fiches sont aussi dans **admin › Inscriptions** (modifier, supprimer). Si elle libère une place à la main dans l'admin, la liste d'attente n'est pas avancée automatiquement.
- **RGPD** : les données servent uniquement à l'inscription (phrase sous le formulaire). Conseiller au client de supprimer les inscriptions quelques mois après l'événement, et l'ajouter à la politique de confidentialité.
- Pour un événement **payant**, utiliser plutôt « Lien d'inscription externe » (HelloAsso, Billetweb…).
- Technique : `src/modules/agenda/inscriptions.ts` (règles, e-mails), `recurrence.ts` (calcul des dates), `src/lib/emdash-serveur.ts` (écriture en base depuis une page publique — détail interne d'EmDash, **à revérifier après une mise à jour d'EmDash**).

## Le module réservation (prise de rendez-vous)

Repris du projet **laforge-booking** de Mourtalla Sall (Next.js + Payload, projet terminé : c'est désormais ici qu'il évolue) : son formulaire React et ses règles de calcul (créneaux, places, jours particuliers, jeton anti-robots) sont gardés tels quels ; Payload est remplacé par les rubriques EmDash.

Ses **trois modes**, au choix du client (Réglages des réservations › **Mode de réservation**) :

| Mode | Pour qui | Ce qui se passe |
|---|---|---|
| **Agenda du site** (défaut ; `payload` chez lui) | Le client gère ses rendez-vous dans le site | Le site ne propose que les créneaux libres et attribue les places. Confirmation automatique ou à la main. |
| **Demande** (`request`) | Le client tient son agenda ailleurs (papier, logiciel métier) | Le visiteur propose un créneau parmi les horaires d'ouverture (les places ne sont **pas** comptées). La demande est rangée dans Réservations (« Demande · … », En attente), l'entreprise reçoit un e-mail, et elle peut partir vers un **webhook** (Zapier, Make, CRM…) réglé dans « Mode Demande : envoyer aussi… ». |
| **Cal.com** (`calcom`) | Le client a déjà un compte Cal.com (relié à son Google Agenda / Outlook) | Le calendrier Cal.com s'affiche dans la page ou dans une fenêtre (bouton). Tout se gère chez Cal.com ; rien n'est enregistré dans le site. Le calendrier ne se charge qu'**après l'accord du visiteur** (case à cocher : Cal.com est un service extérieur), avec le lieu du rendez-vous si des lieux sont proposés. |

Dans l'admin, tout se fait depuis la page **Gestion des réservations**, rangée dans le dossier **Réservations** du menu (option `group` de la page). En mode Cal.com, ce dossier n'a plus d'autre rubrique visible : EmDash met alors la page dans la section Plugins.

| Onglet | Modes | Contenu |
|---|---|---|
| **À valider** | Agenda du site, Demande | Réservations en attente à venir : date, nom, prestation, contact, boutons **Confirmer** / **Annuler** (avec confirmation) → le visiteur reçoit un e-mail. |
| **Planning** | Agenda du site, Demande | Semaine du lundi au dimanche, jour par jour (heure, nom, prestation, statut « Confirmé » / « À confirmer », lien vers la fiche) ; semaine précédente / suivante. |
| **Réglages** | tous | Choix du **mode** (boutons radio), puis **seuls les réglages de ce mode** : Agenda du site → confirmation automatique, lieux, horaires par jour, fermetures, délais, messages, e-mail ; Demande → la même chose sans confirmation automatique, plus le webhook ; Cal.com → lien, affichage, texte du bouton. |

En mode **Cal.com**, la page montre les boutons « Mes rendez-vous sur Cal.com », « Mes horaires », « Mes prestations » puis les réglages Cal.com, sans onglets. Astuce pour le client : l'option **« Requires confirmation »** d'un type d'événement Cal.com (réglages avancés) met chaque rendez-vous en attente jusqu'à sa validation.

Saisie des horaires (un champ par jour) : `9h-12h, 14h-18h`, vide = fermé. Fermetures, une par ligne : `25/12/2026` (fermé), `du 01/08/2027 au 15/08/2027` (fermé, inclus), `27/12/2026 : 10h-16h` (ouvert exceptionnellement). Une saisie illisible est signalée et **rien n'est enregistré**.

Menu de l'admin (`src/modules/reservation/admin.ts`) :
- la fiche « Réglages des réservations » est **toujours masquée** (remplacée par l'onglet Réglages) ;
- **Prestations réservables** (durée, personnes en même temps sur un créneau, prix, ordre, horaires propres — vide = horaires généraux —, jours particuliers ; brouillon = pas proposée) et **Réservations** (une fiche par rendez-vous, historique complet ; changer le statut dans la fiche envoie aussi l'e-mail) : visibles en Agenda du site et Demande, **masquées en mode Cal.com** (fiches gardées, elles reviennent si on change de mode) ;
- mis à jour à l'enregistrement des réglages (recharger la page) et au démarrage (`src/lib/modules-admin.ts` appelle le `synchroniser()` de tout module qui a un `admin.ts`).

Encadré du **tableau de bord** : nombre à confirmer et rendez-vous du jour, bouton « Gérer les réservations » (en mode Cal.com : bouton vers Cal.com).

- Page **`/reservation`**, ou le bloc ailleurs : `<Reservation />` (`fond`, `id` en option). Couleurs et arrondis : ceux du thème du site.
- **Parcours en 3 étapes** (mode Agenda du site) : 1. **Créneau** — la prestation (photo, accroche, durée · prix) et le calendrier (jours fermés et hors délai grisés, créneaux libres) **côte à côte** dès que le formulaire est assez large ; 2. **Vos informations** — coordonnées, avec le **récapitulatif** à côté (prestation, date, durée · tarif, lieu affiché, infos pratiques, « Modifier ») ; 3. **Confirmation** — « C'est réservé, Camille ! » (ou « Demande envoyée » si elle attend validation), boutons **« Ajouter à mon agenda »** (fichier `.ics`, si confirmée) et « Nouvelle réservation ».
- Réglages de ce parcours (onglet Réglages) : **prénom et nom séparés**, **libellé et texte d'aide du champ message** (ex. « Quelque chose à me signaler ? »), **lieu affiché** (ex. « Quartier Périer / Prado, Marseille »), **adresse exacte** (envoyée **seulement** dans l'e-mail de confirmation et le fichier agenda d'une réservation confirmée, jamais affichée sur le site), **infos pratiques** (une par ligne, ex. « Règlement sur place »). Sur chaque prestation : **photo** (vignette 128 px en WebP) et **accroche**.
- **Pour elle / Pour lui** : sur chaque prestation, le champ **« Pour qui ? »** (Tout le monde, Pour elle, Pour lui). Dès qu'il y a au moins une prestation « Pour elle » et une « Pour lui », des onglets apparaissent à l'étape 1 ; « Tout le monde » est montré dans les deux. Le public est ajouté au nom dans l'admin et les e-mails à l'entreprise (« Massage du dos (pour lui) »). Champs facultatifs **Ustensiles** et **Produits** (un par ligne), pour les pages du site (`getPrestations()`).
- **Travailler seul·e** (Réglages, mode Agenda du site) : **« Un seul rendez-vous à la fois »** — un rendez-vous bloque aussi les autres prestations à la même heure (sinon, chaque prestation a ses propres places) — et **« Pause entre deux rendez-vous »** en minutes. Un cours collectif garde ses autres places à la même heure.
- **Départs réguliers** (Réglages) : « Proposer un départ toutes les … minutes » — 30 donne 9h, 9h30, 10h… quelle que soit la durée ; 0 (défaut) = les créneaux se suivent selon la durée de la prestation.
- **Lien direct** vers une prestation : `/reservation?prestation=<slug>` (elle est déjà choisie, dans le bon onglet).
- Vignettes et images du site : `sharp` est une dépendance directe du template (sinon, en production, Astro ne le trouve pas et sert les images d'origine, non redimensionnées).
- **Annulation par le visiteur** (réglage, allumé par défaut, 24 h avant) : lien « Annuler mon rendez-vous » dans l'e-mail de confirmation → page `/reservation/annulation?code=…`, qui demande de confirmer par un bouton. Le statut passe à « Annulée », le créneau est libéré, le visiteur et l'entreprise reçoivent un e-mail. Trop tard, ou rendez-vous payé en ligne : la page invite à contacter l'entreprise. Le code du lien est propre à chaque réservation (champ technique « code_annulation »). Règles : `annulation.ts`.
- **Rappel la veille** (réglage, allumé par défaut ; modes Agenda du site et Demande) : e-mail aux réservations **confirmées** quand le rendez-vous est dans moins de 24 h (et plus d'1 h), une seule fois (case technique « rappel_envoye », cochée seulement si l'e-mail est parti : sinon nouvel essai l'heure suivante). Pas de rappel pour une réservation faite moins de 36 h avant. Tâche planifiée EmDash « rappels » (`@hourly`), programmée à l'installation du plugin ou à la première ouverture de l'admin ; sur un serveur Node (VPS), elle tourne toute seule.
- **Export Excel** : bouton « Exporter toutes les réservations » de la page Gestion des réservations → `/reservation/reservations.csv` (admin connecté seulement ; cellules protégées contre les formules).
- **Paiement en ligne (Stripe, option)** — il faut le **module paiement** allumé (voir « Le module paiement ») et ses clés Stripe ; mode Agenda du site. Module paiement éteint : les réservations se font sans paiement, rien d'autre ne change ;
  - sur chaque prestation : « Paiement complet » ou « Acompte » (en %) ; il faut un **prix fixe** (0,50 € minimum à payer) ;
  - parcours : le récapitulatif affiche « Acompte à régler en ligne : 13,50 € », le bouton devient « Continuer vers le paiement », la réservation est créée « **Paiement en attente** » (**place bloquée** pendant la page de paiement, 30 min + 5 min de marge ; ensuite le site demande à Stripe et ne libère la place que si la page a expiré sans paiement — payée avec une notification en retard, paiement en cours de validation ou Stripe injoignable : la place reste bloquée) et le visiteur paie sur la page Stripe (Checkout, en français). Payé → « Confirmée », e-mails au visiteur et à l'entreprise avec le montant ; page abandonnée ou expirée → « Annulée », place libérée. Le retour sur `/reservation?paiement=ok|annule` affiche un message et vérifie le paiement auprès de Stripe si le webhook n'est pas encore arrivé ;
  - **annuler** une réservation payée (bouton Annuler de l'onglet À valider, ou « Annuler et rembourser » dans le Planning pour une réservation confirmée) **rembourse** le montant payé sur Stripe et le dit au visiteur (changer le statut dans la fiche ne rembourse pas) ;
  - filet de sécurité : un paiement qui arrive alors que la place n'est plus libre, ou un deuxième paiement pour la même réservation, est **remboursé automatiquement** (e-mail au visiteur et à l'entreprise) ; renvoyer le formulaire rouvre la même page de paiement ; une ancienne notification d'expiration n'annule pas une page de paiement plus récente ; les listes affichent « Acompte payé 13,50 € », « Payé », « Remboursé » ;
  - la page Réglages indique si le paiement est actif (et en mode test) ; une notification reçue deux fois n'est traitée qu'une fois, et une notification qui n'a pas pu être enregistrée (base indisponible) répond une erreur à Stripe, qui la renvoie plus tard ; chaque acompte payé apparaît aussi dans Boutique › Paiements (et passe à « Remboursé » en cas d'annulation).
- Fichier agenda : `/reservation/api/agenda/<clé>.ics` (clé secrète de la réservation), lien aussi dans les e-mails de confirmation ; heure de Paris convertie en UTC (heure d'été comprise). Créneaux = la durée de la prestation, les uns après les autres dans chaque plage horaire (9h–12h, 30 min → 9h, 9h30… 11h30).
- Horaires et dates se tapent comme on veut : `9h`, `9h30`, `09:30` ; `24/12/2026`. Une ligne illisible est ignorée.
- **E-mails** : au visiteur (demande reçue, ou confirmée) et à l'entreprise (« Réservation à confirmer », avec le lien vers l'admin) ; au visiteur encore quand le statut change dans l'admin. Il faut un envoi d'e-mails configuré (comme l'agenda).
- **Pas de double réservation** : les réservations sont enregistrées l'une après l'autre, chaque place n'est donnée qu'une fois (testé avec 5 demandes simultanées sur la dernière place). Une même demande envoyée deux fois (double clic) n'est enregistrée qu'une fois.
- **Webhook (mode Demande)** : même contenu que dans son projet (`site`, `service`, `serviceName`, `date`, `slot`, `name`, `email`, `phone`, `message`, `appointmentMode`, `appointmentAddress`, `extra`, `consent`, `submittedAt`), en-tête `Idempotency-Key`, `https://` obligatoire, 10 s maximum. Envoyé par le serveur (l'adresse n'apparaît pas dans la page). S'il échoue, la demande reste dans l'admin et l'e-mail part quand même.
- **Cal.com** : `connect-src`/`frame-src`/`script-src` vers `app.cal.com` à autoriser si une Content-Security-Policy est ajoutée au serveur. Mentionner Cal.com dans la politique de confidentialité.
- **Anti-robots** (modes Agenda et Demande) : jeton signé en mode Agenda (valable 30 min, au moins 3 secondes pour remplir), champ piège, contrôle d'origine et limite de 8 envois / 10 min par adresse IP. Secret du jeton : `RESERVATION_SECRET` dans `.env` (facultatif, voir `.env.example`).
- **Pas de JavaScript** : le formulaire en a besoin ; un message avec le téléphone de l'entreprise s'affiche à la place.
- **Site multilingue** : page `/en/booking` (adresse traduite dans `langues.json`), formulaire, messages d'erreur et e-mails au visiteur dans la langue de la page (textes dans `src/modules/multilingue/textes/en.ts`, passés au formulaire React par `config.textes` ; dates au format de la langue ; API appelée par `/en/booking/api/…` pour que le serveur réponde dans la bonne langue). La réservation garde la langue du visiteur (champ technique « langue ») : confirmation, annulation et rappel partent dans sa langue. Prestations : à traduire comme les autres contenus (bouton de traduction de l'admin). Textes des réglages (titre, messages, libellé du champ message, lieu affiché, infos pratiques) : champs « … — English » de l'onglet Réglages ; vides = texte par défaut traduit (lieu : texte français). Les e-mails à l'entreprise restent en français et indiquent la langue du client.
- Téléphone : format français ou international (`+44 20 7946 0958`).
- Technique : `src/modules/reservation/` — `data.ts` (lecture, réservation, e-mails), `saisie.ts` (horaires et dates de l'admin), `logique/` (code du stagiaire : `slot-utils.ts`, `schedule.ts`, `types.ts`), `plugin.ts` (e-mail au changement de statut), tests dans `reservation.test.ts`. Formulaire : `src/components/reservation/` (ses composants : `providers/PayloadProvider.tsx` = Agenda du site, `RequestProvider.tsx` = Demande, `CalcomProvider.tsx` = Cal.com ; changements : identifiants texte, lieux réglables, accord avant Cal.com, couleurs du site). API (mêmes adresses et réponses que son API Payload) : `src/pages/reservation/api/[...chemin].ts`. L'enregistrement « l'un après l'autre » vaut pour un serveur Node (VPS) ; sur Cloudflare (plusieurs serveurs), une double réservation reste possible en cas de clics exactement simultanés.

## Le module paiement (boutique, abonnements, acomptes)

**Éteint par défaut** (`forge.config.json › actifs.paiement: false`). Pour un client qui vend : `MODULE_PAIEMENT=true` dans son `.env` (ou `actifs.paiement: true`), puis ses clés Stripe. Aucun autre module n'en a besoin ; la réservation s'en sert pour ses acomptes s'il est allumé. Retirer complètement : `pnpm forge remove paiement`.

- **Compte Stripe du client** (pas de Stripe Connect, pas celui de La Forge) ; clés **dans le `.env` seulement** : `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` — jamais dans l'admin ni dans Git. Sans clés : la boutique s'affiche avec « Bientôt disponible en ligne » à la place des boutons.
- **Webhook** (une seule adresse pour tout le site) : Stripe › Développeurs › Webhooks › `https://<site>/paiement/webhook`, événements `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.deleted`. Signature vérifiée ; chaque module qui encaisse a son `stripe.ts` (`traiterEvenementStripe`) et la route les appelle tour à tour.
- **Abonnements** : activer une fois le **portail client** dans Stripe (Paramètres › Billing › Portail client) — c'est là que l'abonné change sa carte, voit ses factures et résilie.
- **Conditions générales de vente** : obligatoires pour vendre (rétractation, livraison, etc.). Le contenu est à rédiger par le client ou l'agence ; mettre leur lien dans Boutique › Réglages de la boutique (il s'affiche sous les produits).

Dans l'admin, dossier **Boutique** :
- **Produits** : nom, description, photo, prix TTC ; **type de paiement** (paiement unique, abonnement mensuel, abonnement annuel) ; **ce que reçoit l'acheteur** : *service ou bon cadeau* (rien à envoyer), *objet à livrer* (Stripe demande l'adresse et le téléphone ; frais de livraison fixes, 0 = offerts ; pour un abonnement, ajoutés à chaque échéance), *fichier à télécharger* (fichier de la médiathèque, envoyé par un lien personnel) ; **stock** facultatif (vide = illimité, diminue à chaque vente, « Épuisé » à 0) ; ordre. Traduisibles (site multilingue).
- **Gestion des paiements** (page) : stats du mois, onglet **À envoyer** (objets payés et box d'abonnement, chaque échéance, bouton « Envoyé » → e-mail au client), onglet **Paiements** (boutique, abonnements, acomptes des réservations) avec **Rembourser** (achat : Stripe rembourse, e-mail au client, téléchargement coupé) et **Résilier** (abonnement : plus de prélèvement, e-mail), **export Excel** (`/paiement/paiements.csv`, admin connecté seulement), bandeau « Mode test » ou « Stripe n'est pas connecté ». Encadré du tableau de bord : encaissé du mois et colis à envoyer.
- **Paiements** (rubrique) : une fiche par paiement, remplie par Stripe (ne pas modifier, sauf la case « Commande envoyée »). **Réglages de la boutique** : texte d'introduction, lien des CGV, pays de livraison, durée des liens de téléchargement (30 jours par défaut), e-mail qui reçoit les ventes.

Sur le site :
- Page **`/boutique`** (`/en/shop`), ou le bloc ailleurs : `<Boutique titre="Nos coffrets" />`. Bouton « Acheter » / « S'abonner » = vrai formulaire (marche sans JavaScript) → `POST /paiement/acheter` → page de paiement Stripe (30 min, dans la langue du visiteur). Annulé → retour sur la boutique « Paiement annulé : rien n'a été débité ». Les erreurs passent par un code (`?erreur=epuise`…), jamais par du texte dans l'adresse.
- Payé → `/boutique/merci` : bouton « Télécharger mon fichier », lien « Gérer mon abonnement ». La commande est rangée une seule fois, que le webhook ou le retour du client arrive en premier.
- **E-mails** : au client (reçu dans sa langue : livraison, lien de téléchargement valable N jours, lien de l'espace abonné ; Stripe envoie aussi son propre reçu), à l'entreprise (« Nouvelle vente » / « Nouvel abonnement », adresse de livraison), à l'entreprise encore quand un prélèvement d'abonnement est refusé ou qu'un abonnement est résilié. Renouvellements d'abonnement rangés dans Paiements (« Payé (renouvellement) »).
- Liens personnels : `/paiement/telechargement/<référence>?c=<clé>` (le fichier passe par le site : l'adresse de la médiathèque n'est jamais montrée ; plus valable après remboursement ou après N jours) et `/paiement/abonnement/<référence>?c=<clé>` (ouvre le portail Stripe).
- Module éteint : `/boutique` et `/paiement/…` donnent une 404, les rubriques Boutique disparaissent du menu, la réservation n'encaisse plus ; les données restent.
- Limites : un produit à la fois (pas de panier) ; stock vérifié au clic et diminué au paiement (deux achats simultanés du dernier exemplaire restent possibles) ; rembourser un renouvellement d'abonnement ou un acompte se fait depuis le tableau de bord Stripe ou la page Gestion des réservations.
- Tests en local sans Stripe : `STRIPE_API_URL` (faux serveur Stripe) — jamais en production. En mode test Stripe : carte `4242 4242 4242 4242`.
- Technique : `src/lib/stripe.ts` (clés, client, `paiementActif()`), `src/lib/paiements.ts` (journal des paiements, utilisé aussi par la réservation), `src/modules/paiement/` — `data.ts` (produits, achat, commandes, abonnements, e-mails), `logique.ts` (fonctions testées dans `paiement.test.ts`), `stripe.ts` (notifications), `plugin.ts` (page Gestion des paiements). Pages : `src/pages/boutique/`, `src/pages/paiement/`, composant `src/components/Boutique.astro`.

## Le module réseaux sociaux

Rubrique **Réseaux sociaux** de l'admin : une fiche par publication (légende, Vidéo ou Photo, réseau, lien, image, ordre). Composant `<Reseaux />` : carrousel avec flèches et filtres « Tous / Instagram / TikTok… » (seulement les réseaux présents).

- **Vidéos TikTok, YouTube, Instagram et Facebook** : la vidéo se lit **sur le site**, dans une fenêtre, après accord pour les contenus externes (cookies). Il suffit de coller le lien tel que le réseau le donne (« Copier le lien » / « Partager ») : `tiktok.com/@compte/video/…` ou lien court `vm.tiktok.com/…`, `instagram.com/reel/…` ou `/p/…`, `youtube.com/watch?v=…`, `/shorts/…`, `youtu.be/…`, `facebook.com/…/videos/…`.
- **Snapchat** (et les fiches de type Photo) : la carte ouvre la publication sur le réseau, dans un nouvel onglet.
- **Image de la carte** : récupérée automatiquement pour TikTok et YouTube si la cliente n'en met pas ; à fournir pour Instagram, Facebook et Snapchat (capture ou photo d'origine).
- Pas de récupération automatique de toutes les publications : l'API Instagram demande un compte professionnel et une application Meta, celle de TikTok une validation développeur, et Snapchat n'en a pas pour ça.
- Le design se refait dans `src/components/Reseaux.astro` (taille des cartes, grille au lieu du carrousel, etc.).

## Menu de l'admin

Le menu de gauche est rangé par dossiers : Informations de l'entreprise, Apparence du site, **Pages du site** (en-têtes, textes, sections), **Présentation** (services, chiffres, avis, FAQ, équipe, étapes, galerie, partenaires, réseaux), **Blog**, **Agenda** (événements, inscriptions), **Newsletter** (bloc, abonnés), Offre à durée limitée, Media.

Réglé dans chaque `seed.json`, pour chaque rubrique : `sortOrder` (position, le plus petit en haut), `group` (dossier), `icon` (icône [Phosphor](https://phosphoricons.com), ex. `calendar-blank`). Un module retiré emporte sa rubrique ; un dossier vide disparaît.

Menus d'EmDash masqués (inutiles aux clients) : `hiddenNavItems` dans `astro.config.mjs` (Calendar, Comments, Redirects, Widgets, Sections, Bylines, Import). Toujours accessibles par leur adresse, ex. `/_emdash/admin/redirects`.

Ces réglages sont appliqués au `forge init`. Sur un site déjà en ligne : admin › Content Types. Les pages de plugins (Forms, Submissions, Demander une maintenance) restent dans la section Plugins, en bas.

## Le module maintenance (demandes du client à La Forge)

Module **obligatoire** (ne se retire pas). Dans l'admin du client :
- une entrée **« Demander une maintenance »** dans le menu (en bas, section Plugins) ;
- un encadré **« Besoin d'aide ? »** sur le tableau de bord, avec un bouton vers ce formulaire.

Le client choisit le type (bug, modification, nouvelle fonctionnalité, question), l'urgence (pas pressé, dans la semaine, urgent), la page concernée, décrit sa demande et peut laisser un téléphone. À l'envoi :
- **La Forge reçoit un e-mail** « [Maintenance] Nom du site — type » (« [Maintenance URGENTE] » si urgent), avec le site, la personne connectée, son e-mail et la demande. Répondre à l'e-mail répond directement au client.
- **Le client reçoit une copie.** Pour une capture d'écran, il répond à cette copie en la joignant (le formulaire de l'admin ne permet pas d'envoyer un fichier).

**Adresse de La Forge** :
- `FORGE_EMAIL_MAINTENANCE` dans le `.env` de **chaque** site client (à remplir à la mise en ligne, comme les autres réglages du `.env`) ;
- volontairement écrite **nulle part dans le code** : le dépôt est public, et une adresse dans le template recevrait les demandes de tous ceux qui le réutilisent.

Tant qu'aucune adresse n'est réglée, le formulaire affiche « Adresse de La Forge non configurée » et n'envoie rien. Les e-mails partent par l'envoi d'e-mails du site (admin › Paramètres › E-mail, ou `EMAIL_SMTP_*`) ; en local, ils s'affichent dans le terminal.

Code : `src/modules/maintenance/plugin.ts` (plugin EmDash, écrans en « Block Kit »), déclaré dans `astro.config.mjs`.

## Le module multilingue (site en plusieurs langues)

Le français est la langue principale : ses adresses ne changent pas (`/a-propos`). Les autres langues ont un préfixe et des adresses traduites (`/en/about`). Un sélecteur **FR / EN** s'affiche dans le header (ordinateur et menu mobile). Les balises `hreflang` et le `sitemap.xml` listent chaque page dans chaque langue.

**Langues du site** : `src/modules/multilingue/langues.json`.

| Clé | Rôle |
|---|---|
| `ordre` | Langues du site, la première est la langue principale (`["fr", "en"]`) |
| `langues` | Nom affiché dans le sélecteur, abréviation, format des dates (`en-GB`) |
| `adresses` | Traduction des adresses : `"a-propos": "about"` → `/en/about` |

**Ajouter une langue (ex. espagnol)** : `pnpm forge langue es`. La commande :
- ajoute la langue dans `langues.json` (nom « Español », format des dates et des prix) ;
- crée `textes/es.ts` avec toutes les phrases du site, en français, et l'anglais en commentaire pour aider ;
- copie les formulaires en `forms/contact.es.json`, `forms/devis.es.json` (slug `contact-es`).

Il reste à traduire : les adresses (`adresses.es` dans `langues.json`), les phrases de `textes/es.ts`, les formulaires `*.es.json`. Tant que ce n'est pas fait, le site espagnol s'affiche en français. Ensuite : `pnpm forge init` (nouveau site), `pnpm dev`, `pnpm forge setup-forms`. Sur un site déjà en ligne, ne pas lancer `init` (il efface le contenu) : redémarrer le site, puis `setup-forms`.

Le client ne peut pas ajouter de langue lui-même : les langues font partie de la configuration du site. Une fois la langue ajoutée, il traduit ses fiches dans l'admin.

**Textes fixes du code** (boutons, messages, e-mails) : écrits en français dans les composants avec `t("Voir tout l'agenda")`. La traduction se trouve dans `textes/en.ts`. Une phrase sans traduction reste en français. Pour un lien interne, utiliser `lien("/contact")`, qui donne `/en/contact` sur une page anglaise.

**Contenu saisi dans l'admin** : chaque fiche (service, article, événement, texte…) se traduit depuis l'admin, avec le sélecteur de langue de la fiche. **Une fiche pas encore traduite s'affiche en français.** Les menus ont aussi une version par langue (les liens restent en français, ils sont convertis automatiquement). Un article ou un événement peut avoir une adresse traduite (`/en/blog/caring-for-solid-wood-furniture`). Le sélecteur de langue mène alors directement à la bonne page.

**Formulaires** : une version par langue dans l'admin (« Contact » et « Contact (English) »), créées par `setup-forms` à partir de `forms/contact.json` et `forms/contact.en.json`.

**Inscriptions aux événements** : elles sont communes à toutes les langues (les places restantes sont les mêmes en français et en anglais). L'e-mail de confirmation part dans la langue de la page où la personne s'est inscrite.

**Champs communs à toutes les langues** : dans les `seed.json`, un champ avec `"translatable": false` (image, icône, ordre, prix, durée, dates, téléphone, liens…) ne se saisit qu'une fois : le modifier dans une langue le change dans toutes les autres. Dans l'admin, son libellé se termine par « commun à toutes les langues ». Seuls les textes sont à traduire.

**Prix, durées, dates et nombres** : saisis une seule fois, ils s'écrivent automatiquement dans la langue de la page (`src/lib/format.ts`).

| Saisie dans l'admin | Français | Anglais |
|---|---|---|
| Prix « À partir de » + 1500 | À partir de 1 500 € | From €1,500 |
| Prix « Gratuit » / « Sur devis » | Gratuit / Sur devis | Free / On quotation |
| Durée 4, maximum 6, semaines | 4 à 6 semaines | 4 to 6 weeks |
| Durée 1,5 heures | 1 h 30 | 1 h 30 min |
| Chiffre clé « 4,9 » | 4,9 | 4.9 |

**Fiche supprimée ou dépubliée en français** : elle disparaît aussi des autres langues. Une fiche créée directement en anglais (sans version française) n'apparaît que sur le site anglais.

**Contenu de démo traduit** : `seed.en.json` dans chaque module. On n'y met que les textes : les champs communs reprennent toujours la valeur française.

```json
{
  "content": { "services": { "service-1": { "data": { "title": "Interior fittings" } } } },
  "menus": { "primary": { "items": { "/a-propos": "About" } } },
  "taxonomies": { "category": { "label": "Blog categories", "terms": { "conseils": "Tips" } } }
}
```

Site en français seulement : `pnpm forge remove multilingue` (le reste du site fonctionne tel quel, les fichiers `seed.en.json` sont ignorés).

## Le module apparence (couleurs modifiables par le client)

Dans l'admin, rubrique **Apparence du site** : 5 couleurs à choisir avec un sélecteur, et une case **« Utiliser mes couleurs »** (décochée = design d'origine de `global.css`, les couleurs choisies restent enregistrées).

| Couleur choisie | Variable du thème | Utilisée pour |
|---|---|---|
| Principale | `primaire` | Boutons, liens, éléments mis en avant |
| Secondaire | `secondaire` | Décorations, formes, fonds d'accompagnement |
| Foncée | `accent` | Pied de page, bandeaux |
| Fond | `fond` | Fond du site |
| Cartes et encadrés | `carte` (classe CSS `carte`) | Cartes de services, avis, formulaires, encadrés |

Tout le reste est **calculé automatiquement** pour rester lisible : couleur du texte (foncée ou claire selon le fond, et selon la couleur des cartes), texte atténué, fond des sections alternées (`surface`), bordures, texte des boutons, survol. Si la couleur principale est trop pâle (ou trop sombre) par rapport au fond pour des liens lisibles, elle est ajustée jusqu'à un contraste de 3:1.

**Règle de design pour que ça marche :** dans les composants, n'utiliser que les couleurs du thème (`bg-primaire`, `text-texte`, `bg-secondaire`, `border-bordure`…), jamais une couleur fixe (`bg-[#5a6e4f]`, `text-black`). Pour une carte ou un encadré, utiliser la classe **`carte`** (fond + texte lisible, même dans une section au fond personnalisé). Une couleur fixe ne suivra pas les choix du client.
Le logo, lui, est une image : il ne change pas de couleur (prévoir une version adaptée si le client choisit un fond sombre).

## Ce que le client peut modifier

| Rubrique de l'admin | Le client peut… |
|---|---|
| **Informations de l'entreprise** | Changer nom, **logo, favicon**, adresse (la carte et l'itinéraire suivent), téléphone (le bouton d'appel suit), e-mail, WhatsApp, horaires, réseaux sociaux (ajouter, retirer, changer un lien), informations légales (reprises dans les mentions légales) |
| **En-têtes de page** | Changer photo, titre, sous-titre, texte des boutons |
| **Textes de page** | Changer titres, textes, photos des blocs de présentation |
| **Agenda / Inscriptions** | Ajouter un événement (ponctuel ou récurrent), ouvrir les inscriptions, voir et exporter les inscrits (sur la page de l'événement, connectée) |
| **Newsletter / Abonnés newsletter** | Modifier le bloc (titre, description, icône ou image, texte du bouton, e-mail de bienvenue) ; voir les abonnés et leur statut |
| **Offre à durée limitée** | Activer une offre avec titre, texte, compte à rebours jusqu'à une date, bouton, couleur ; option bandeau rappel en haut des pages |
| **Étapes** | Ajouter, modifier, réordonner les étapes : titre, petite description, icône (ou rien = le numéro) |
| **Services** | Ajouter, modifier, supprimer un service : **icône** (liste visible sur la page `/icones` du site, ou sa propre image), titre, petite description, **prix** et **durée** (laisser vide = non affiché), **catégorie** (crée des onglets, ex. Pour elle / Pour lui), image, ordre |
| **Témoignages, Questions fréquentes, Équipe, Galerie photos, Partenaires, Chiffres clés** | Ajouter, modifier, supprimer ; l'ordre se règle avec le champ « Ordre d'affichage » |
| **Apparence du site** | Choisir les couleurs principale, secondaire, foncée, de fond et des cartes ; revenir au design d'origine |
| **Sections des pages** | Masquer / réafficher une section, changer son surtitre, titre, intro, et sa couleur de fond |
| **Réseaux sociaux** | Ajouter une vidéo ou une photo publiée sur Instagram, TikTok, Snapchat, Facebook ou YouTube (lien + image), en retirer, changer l'ordre |
| **Formulaires** | Consulter les messages reçus |
| **Réglages** (Paramètres) | Réservé à l'Administrateur : nom du site, slogan. Le logo et le favicon se gèrent dans « Informations de l'entreprise » |

Réservé à La Forge : pages, ordre et choix des sections, design, menu, liens des boutons, champs des formulaires, SEO.
Conseil : créez le compte du client avec le rôle **Éditeur**, pas Administrateur.

---

## Sécurité, tests et vérifications

**Formulaires publics** (newsletter, inscriptions aux événements, annulation, désinscription), dans `src/middleware.ts` et `src/lib/securite.ts` :
- un formulaire envoyé depuis un autre site est refusé (en-têtes `Origin` et `Sec-Fetch-Site` ; `SITE_URL` est accepté derrière un reverse proxy) ;
- au plus **8 envois en 10 minutes par adresse IP et par formulaire** (au-delà : page « Trop de demandes », code 429). L'adresse IP est la **dernière** de `X-Forwarded-For`, celle ajoutée par le reverse proxy (les précédentes peuvent être inventées par le visiteur). Le site ne doit donc être joignable que par le reverse proxy : `docker-compose.yml` lie le port à `127.0.0.1` ;
- les chemins de retour (`retour`) sont limités aux pages du site ;
- les exports Excel (`inscrits.csv`, `abonnes.csv`) désactivent les formules (`=`, `+`, `-`, `@`), sauf les numéros de téléphone.

**À régler sur le reverse proxy de chaque site** (Caddy, Traefik ou Nginx) :
- HTTPS avec HSTS ;
- compression gzip ou brotli (50 à 70 Ko gagnés par page) ;
- retirer l'en-tête `Server-Timing` (ajouté par EmDash, il montre des temps internes) ;
- transmettre l'adresse du visiteur (`X-Forwarded-For`) et le domaine (`Host`) ;
- facultatif : une Content-Security-Policy qui autorise les services utilisés (Google Maps, YouTube, TikTok, Instagram, Facebook).

Exemple Caddy :
```
client.fr {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		-Server-Timing
	}
	reverse_proxy localhost:4321
}
```

**Vérifications** :

| Commande | Rôle |
|---|---|
| `pnpm test` | Tests des fonctions du template (`tests/` : sécurité, prix, durées) |
| `pnpm check` | Vérification des types (TypeScript + Astro) : doit afficher 0 erreur |
| `pnpm build` | Construction du site |

Les trois tournent automatiquement sur GitHub à chaque push (`.github/workflows/verification.yml`, onglet **Actions** du dépôt).

## Nouveau client : la marche à suivre

1. Copier le template dans un nouveau dépôt, puis mettre le nom du client dans `forge.config.json`.
2. **Éteindre les modules non vendus** dans `forge.config.json` › `"actifs"` (`"blog": false`), puis relancer le site. Voir « Allumer et éteindre un module » ci-dessous. Rien n'est supprimé : un module vendu plus tard se rallume en remettant `true`.
3. **Composer les pages** dans `src/pages/` : ajouter, retirer ou réordonner les composants.
4. **Redessiner** : d'abord `src/styles/global.css` (couleurs, polices, arrondis), puis chaque composant de `src/components/`, librement.
   Règle à garder : les images EmDash s'affichent avec `<Image image={…} />` de `emdash/ui` (ce sont des objets, pas des URL).
5. Saisir le contenu réel du client dans l'admin, ou dans les `seed.json` avant `forge init`.
6. Déployer (voir plus bas).

### Allumer et éteindre un module (interrupteurs)

La méthode habituelle : chaque module optionnel a un interrupteur. On ne supprime aucun fichier, ce qui permet de récupérer les mises à jour du template sans conflit.

| Où | Exemple | Quand l'utiliser |
|---|---|---|
| `forge.config.json` › `"actifs"` | `"blog": false` | **Le réglage du client**, enregistré dans Git avec son site |
| `.env` du site | `MODULE_BLOG=false` | Pour changer sur un seul serveur, sans toucher au code. Prioritaire sur `forge.config.json` |

- Sans réglage, un module est **allumé** — sauf `paiement`, livré éteint (`"paiement": false`) car seuls certains clients vendent en ligne. `core`, `infos` et `maintenance` sont toujours allumés.
- `pnpm forge list` affiche l'état de chaque module (● allumé, ○ éteint).
- Après un changement : redémarrer le site (`pnpm dev`, ou `docker compose up -d` en ligne).

**Un module éteint :**
- ses pages répondent « page introuvable » (404), en français et en anglais ;
- ses blocs n'affichent rien (`<DerniersArticles />`, `<Agenda />`…) ;
- ses liens disparaissent du menu, des boutons et de l'offre à durée limitée ;
- il sort du plan du site (`sitemap.xml`) ;
- ses rubriques sont masquées dans l'admin, au démarrage du site ;
- le plugin Forms est coupé si ni `contact` ni `devis` ne sont allumés ;
- **ses données restent** : le rallumer fait tout revenir.

`MODULE_MULTILINGUE=false` dans le `.env` remet le site en français seulement. Pour que l'admin d'EmDash ne propose plus du tout les langues, mettre aussi `"multilingue": false` dans `forge.config.json` : c'est lu à la construction du site, avant le `.env` du serveur.

Code : `src/lib/modules.ts` (règle des interrupteurs), `src/lib/modules-admin.ts` (rubriques de l'admin), `src/middleware.ts` (pages). Un nouveau composant de module commence par `if (!moduleActif("mon-module")) return;`.

### Retirer un module : les commandes

Pour la plupart des cas, **éteindre** un module suffit (ci-dessus). Le retirer supprime ses fichiers : seulement si l'on veut vraiment alléger le code d'un site, sachant que les mises à jour du template seront plus difficiles à récupérer. Les modules se retirent dans le dépôt **du client** : le template d'origine garde tout. Plusieurs modules d'un coup : `pnpm forge remove blog galerie newsletter`. Toujours finir par `pnpm forge init` (repart d'une base propre, à faire avant de saisir le contenu réel du client).

| Module | Commande | Ce qui disparaît du site | Ce qui disparaît de l'admin |
|---|---|---|---|
| Multilingue | `pnpm forge remove multilingue` | Adresses `/en/…`, sélecteur FR / EN, version anglaise | Traductions (le site redevient 100 % français) |
| Sections | `pnpm forge remove sections` | En-têtes de page, services, chiffres clés, avis, FAQ, équipe | En-têtes de page, Services, Chiffres clés, Témoignages, Questions fréquentes, Équipe |
| Étapes | `pnpm forge remove etapes` | Blocs « étape par étape » | Étapes |
| Galerie | `pnpm forge remove galerie` | Galerie photos | Galerie photos |
| Partenaires | `pnpm forge remove partenaires` | Logos des partenaires | Partenaires |
| Contact | `pnpm forge remove contact` | Formulaire de contact, carte Google Maps, itinéraire | Formulaire « Contact » |
| Devis | `pnpm forge remove devis` | Page `/devis` et formulaire de devis | Formulaire « Demande de devis » |
| Blog | `pnpm forge remove blog` | Pages `/blog`, « Nos derniers articles », flux RSS | Articles du blog, catégories, étiquettes |
| Apparence | `pnpm forge remove apparence` | Couleurs choisies par le client (le design de `global.css` reste) | Apparence du site |
| Réseaux sociaux | `pnpm forge remove reseaux` | Carrousel des publications | Réseaux sociaux |
| Agenda | `pnpm forge remove agenda` | Pages `/agenda`, « Prochains rendez-vous », inscriptions | Agenda, Inscriptions |
| Newsletter | `pnpm forge remove newsletter` | Bloc d'inscription, page de désinscription | Newsletter, Abonnés newsletter |
| Offre à durée limitée | `pnpm forge remove bandeau` | Compte à rebours et bandeau en haut des pages | Offre à durée limitée |
| Cookies | `pnpm forge remove cookies` | Bandeau cookies, lien « Gérer les cookies » | — |

- **Impossible à retirer** : `core` (header, footer, textes, sections des pages), `infos` (coordonnées, horaires, mentions légales) et `maintenance` (demandes du client à La Forge). La commande refuse.
- **Cookies** : à garder dès que le site affiche une carte Google Maps, des vidéos (YouTube, TikTok…) ou une mesure d'audience. Sans bandeau, le visiteur peut encore accepter une carte ou une vidéo avec son bouton, mais il ne peut plus revenir sur son choix, ce que le RGPD demande.
- **Formulaires** : le plugin Forms (admin › Forms / Submissions) disparaît tout seul quand ni `contact` ni `devis` ne sont gardés.
- Les liens du menu, les blocs posés dans les pages (`<Agenda />` sur l'accueil…) et les adresses du plan du site sont retirés automatiquement.
- Voir les modules présents : `pnpm forge list`.

**Exemple : un client qui veut seulement les inscriptions à ses événements**
```bash
pnpm forge remove multilingue sections etapes galerie partenaires devis blog reseaux newsletter bandeau
pnpm forge init
```
Il garde : header, footer, coordonnées, mentions légales, agenda avec inscriptions, contact, cookies, couleurs.

### Ajouter une nouvelle page

Créer `src/pages/nom-de-la-page.astro`, puis l'ajouter au menu dans l'admin (Menus). Pour un en-tête modifiable par le client, créer une fiche dans « En-têtes de page » avec l'identifiant `nom-de-la-page`, puis utiliser `<Hero page="nom-de-la-page" />`.

### Ajouter un texte modifiable

Créer une fiche dans « Textes de page » (ex. identifiant `services-intro`), puis utiliser `<Texte texte="services-intro" />` ou `<TexteImage texte="services-intro" />`.

---

## Créer un nouveau module

Pour un module agenda, réservation, devis…

1. Créer `src/modules/<id>/module.json` avec `{ "id", "label", "description", "dependsOn": ["core"], "components": ["Agenda.astro"], "pages": ["agenda"] }`.
   `pages` liste les pages propres au module (fichiers ou dossiers de `src/pages/`), supprimées par `forge remove`.
2. Déclarer ses rubriques dans `seed.json` (`collections`, `content`). Format : https://docs.emdashcms.com
3. Écrire la lecture des données dans `data.ts`, en s'appuyant sur `getListe()` et `getFiche()` de `src/lib/contenus.ts`.
4. Créer le composant `src/components/Agenda.astro`.
5. Si le module a besoin de formulaires, les déclarer dans `forms/<slug>.json`.
   S'il a des pages à faire connaître à Google, exporter `sitemapUrls()` depuis `sitemap.ts` (voir le module blog).
   Pour ajouter un lien au menu, déclarer dans `seed.json` un menu `primary` avec ses `items` : il est fusionné avec le menu existant.
6. Ajouter le module dans `forge.config.json`, puis lancer `pnpm forge init`.

---

Pour qu'il ait un interrupteur : ajouter `"mon-module": true` dans `forge.config.json` › `actifs`, commencer chaque composant du module par `if (!moduleActif("mon-module")) return;` (import depuis `src/lib/modules`), et déclarer ses pages dans `module.json` › `pages` (elles répondront 404 quand il est éteint).

## Docker (mise en ligne sur VPS)

Chaque site client tourne dans un conteneur Docker. Les données du client (base SQLite + images envoyées) sont dans le dossier `data/`, monté en volume : elles survivent aux redémarrages et aux mises à jour.

### Tester en local

```bash
cp .env.example .env              # puis compléter .env (au minimum EMDASH_ENCRYPTION_KEY)
npx emdash secrets generate       # génère la valeur de EMDASH_ENCRYPTION_KEY
docker compose up --build
```

1. Ouvrir http://localhost:4321/_emdash/admin.
2. L'assistant de première connexion demande le nom du site, le slogan et s'il faut **installer le contenu de démo**, puis crée le compte administrateur.
3. Dans l'admin, ouvrir **Forms** et créer le formulaire `contact` (modèle : `src/modules/contact/forms/contact.json`).

### Fichiers

| Fichier | Rôle |
|---|---|
| `Dockerfile` | Construit l'image du site (Node 24, build Astro, dépendances de production) |
| `docker-compose.yml` | Lance le conteneur : port 4321, volume `./data`, variables du fichier `.env` |
| `.env.example` | Modèle des variables : adresse du site, clé de chiffrement, e-mails, newsletter, Stripe… Copier en `.env`, **jamais sur Git** |
| `.dockerignore` | Fichiers exclus de l'image |

### Variables d'environnement

| Variable | Obligatoire | Rôle |
|---|---|---|
| `SITE_URL` | Oui | Adresse publique du site, ex. `https://client.fr` |
| `EMDASH_ENCRYPTION_KEY` | Oui | Clé de chiffrement d'EmDash. À sauvegarder à part |
| `EMAIL_SMTP_*` | Oui | Envoi de **tous** les e-mails du site (voir « Les e-mails ») |
| `FORGE_EMAIL_MAINTENANCE` | Oui | Adresse de La Forge pour les demandes de maintenance |
| `NEWSLETTER_OUTIL`, `BREVO_API_KEY`, `BREVO_LISTE` | Si newsletter | Inscriptions envoyées à la liste Brevo du client |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `MODULE_PAIEMENT` | Si paiement | Paiement en ligne (module paiement) |

Tout se règle dans le `.env` : rien de secret ni de propre à un client n'est écrit dans le code (le dépôt est public).

### En production (à préciser avec la personne qui gère le serveur)

- Un reverse proxy (Traefik, Nginx, Caddy…) doit envoyer le domaine du client vers le port 4321 du conteneur et gérer le HTTPS. La connexion à l'admin par clé d'accès (passkey) exige le HTTPS.
- **Sauvegarder** régulièrement le dossier `data/` de chaque client, ainsi que sa clé `EMDASH_ENCRYPTION_KEY`.
- Mise à jour d'un site : `git pull`, puis `docker compose up -d --build`. Les données de `data/` sont conservées.

## Déploiement Cloudflare (alternative)

Le même code peut aussi tourner sur Cloudflare (Workers + D1 + R2) :

```bash
npx wrangler login
# dans wrangler.jsonc, remplacer « forge-client » par le nom du client, puis :
npx wrangler d1 create <client>
npx wrangler r2 bucket create <client>-media
pnpm deploy:cf
```

## Commandes

| Commande | Rôle |
|---|---|
| `pnpm dev` | Serveur de développement |
| `pnpm forge list` | Liste des modules et de leurs composants |
| `pnpm forge remove <id…>` | Supprimer des modules (et les retirer des pages) |
| `pnpm forge langue es` | Ajoute une langue (module multilingue) : réglages, phrases à traduire, formulaires |
| `pnpm forge init` | Base neuve + contenu de démo |
| `pnpm forge reset-db` | Effacer la base et les médias locaux |
| `pnpm forge setup-forms` | Créer les formulaires des modules (dev, serveur lancé) |
| `pnpm build` / `pnpm deploy:cf` | Build Node / build + déploiement Cloudflare |

> Les rubriques de l'admin ne sont créées qu'à la **création** de la base : après avoir ajouté ou retiré un module en local, relancer `pnpm forge init`.

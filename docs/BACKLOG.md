# Backlog

Idées et améliorations notées pour plus tard, pas encore planifiées dans un lot.

## Rapport d'observation

- [ ] Placer le cadre de notes global de l'observation **au-dessus** de la liste des cibles (actuellement en dessous).
- [x] Poses bon / passable / mauvais au niveau de l'observation (le champ), plus par cible : tout le stack est traité de la même façon pour chaque objet du champ. La cible garde sa hauteur et ses notes. Migration : remonter les comptes ; s'ils diffèrent entre cibles, prendre la première et signaler dans « Données à vérifier ».
- [x] Image favorite par cible : ouvrir une observation depuis une cible montre sa favorite à elle, et la galerie du rapport s'ouvre filtrée sur cette cible.
  - Base : `observations.favorite_image_id` (champ entier, remplace `is_favorite`) et `observation_targets.favorite_image_id` (une favorite par cible), remis à vide si l'image est supprimée.
  - Éditeur d'image : les coches deviennent des chips « Champ entier », « objet A », « objet B »… ; choix multiple pour les objets, « Champ entier » exclusive. Chaque chip cochée porte une étoile = favorite de cet objet (remplace l'ancienne favorite de l'objet).
  - Décocher une chip retire à l'image la favorite de cet objet seulement ; passer du champ entier aux objets (ou l'inverse) retire la favorite de l'ancien choix.
  - Liste des images : plus de bouton étoile, seulement la croix ; à sa gauche, alignés à droite : objets, puis type. L'étoile se place devant chaque objet dont l'image est la favorite, en gras (ex. « M 42 + ⭐ **NGC 1977** · Traitée »).
  - Liste principale : favorite du champ ; depuis une cible : favorite de la cible, sinon sa première image, sinon celle du champ.

## Général

- [x] Titre de l'app « All Night Long » partout. Aujourd'hui : `AllNightLong` dans `tauri.conf.json` (titre de fenêtre), `AwakeTonight` dans `TitleBar.svelte` et l'écran de chargement `+layout.svelte`. Trancher nom affiché (« All Night Long ») vs nom technique (`AllNightLong` : exe, installeur, `.db`) ; le `productName` reste `allnightlong` : le changer déplacerait le dossier d'installation et casserait la mise à jour des installations existantes.
- [x] Réglage de la taille des polices dans les paramètres : 90 %, 100 %, 115 %, 130 %, appliqué comme un zoom de toute la fenêtre (texte, boutons, images) et mémorisé dans la base.
- [x] Sauvegarde automatique de la base vers un dossier choisi (OneDrive ou autre), en plus de l'export manuel. Activable / désactivable et configurable dans les paramètres.
- [x] Refonte de la fenêtre des paramètres : aujourd'hui toutes les sections s'enchaînent verticalement (chacune bien rendue, mais l'ensemble devient un peu long). À la place, la liste des sections à gauche ; la section choisie affiche seule ses options à droite. Section choisie signalée autrement que par la couleur (gras, marque, bordure). Lot 29 : sections Affichage, Images, Météo, Planification, Sauvegarde (automatique et archive en deux sous-sections), À propos (version, emplacement de la base, crédits) ; noms seuls à gauche (version sous « À propos »), « ● modifié » sur une section non enregistrée, un seul « Enregistrer », dernière section retenue, flèches haut / bas.

## Apparence (look and feel)

Groupe de lots, une fois les fonctions stabilisées.

- [ ] Contrôles natifs dessinés dans le style de l'app (cases à cocher, boutons radio, listes déroulantes, curseurs), état lisible sans la couleur (coche, bord épais).
- [ ] Animations sobres (~150 ms) : survol des lignes et cartes, ouverture des fenêtres (fondu, léger zoom), dépliement d'une ligne de « Cette nuit », passage d'un onglet à l'autre. Respecter `prefers-reduced-motion` (réglage Windows « Afficher les animations »). Pas d'animation longue ou décorative.

## Ciel et astrométrie

- [x] Lire le calage (WCS : `CRVAL`, `CRPIX`, `CD`…) des FITS empilés du Seestar (ils le contiennent : TAN + SIP) : centre, échelle, champ et orientation de chaque image. « Caler depuis un FITS… » dans l'éditeur d'image, pour une image de même cadrage (seulement redimensionnée) ; l'aperçu du Seestar est calé d'office. Limite : une image en miroir ou tournée sans changer de dimensions n'est pas détectée (il faudrait regarder les étoiles).
- [x] Alignement sur les étoiles : « Caler depuis un FITS… » cale aussi une image retraitée (recadrée, tournée, redimensionnée, en miroir). Étoiles repérées sur les images réduites (~1200 px), appariées par triangles, transformation par RANSAC puis moindres carrés ; numpy et Pillow seulement (`align.py`), chargés au démarrage (chargés au premier calage, ils bloquent l'exécutable PyInstaller). Garde-fous contre les faux appariements : même échelle sur les deux axes, et au moins 30 % des étoiles communes retrouvées. Si les étoiles ne suffisent pas et que l'image a les proportions du FITS, calage « proportions du FITS, étoiles non vérifiées ». Mesures : 0,15 à 0,35 s par image, écart ≤ 2″ sur le jeu de test ; exécutable 15,8 → 32,8 Mo, démarrage +0,1 s environ (≈ 1,4 s). Jeu de test : `backend/tools/make_wcs_testset.py` (dans `testdata/wcs/`, non versionné).
- [x] Superposer une image calée dans Aladin (`MapModal`) : panneau « Mes images sur la carte » (images calées des observations de la cible et images du champ entier), une image à la fois, curseur d'opacité, « Centrer », « Masquer ». Calage passé à Aladin en en-tête FITS (`aladinOverlay.ts`), l'axe vertical retourné : Aladin compte les lignes depuis le bas. L'image est lue localement, rien n'est envoyé au CDS (contrairement à `displayJPG`). JPEG, PNG et WebP seulement (TIFF signalé). Dans un rapport, « Voir sur la carte du ciel » sous chaque image calée ouvre la carte sur cette image seule, par-dessus le rapport.
- [x] Objets présents dans le champ : section « Dans le champ » de l'éditeur d'image (image calée). « Tes cibles » : cibles déjà saisies sur l'image (coordonnées, ou désignation commune avec le catalogue), « + Ajouter à l'observation ». « Catalogue » : objets OpenNGC, « + Créer la cible » ouvre la fiche pré-remplie (désignations, nom usuel, constellation, type, magnitude, B − V, brillance de surface, taille, AD / Dec) puis l'ajoute à l'observation. Objets discrets (mag > 14 et < 1′) masqués derrière « tout afficher ». Catalogue OpenNGC embarqué tel quel (`backend/data/openngc/`, CC-BY-SA 4.0, ≈ 4 Mo), trié au chargement (`catalog.py`, ≈ 0,2 s au premier appel), recherche ≈ 0,01 s. SIMBAD écarté : moins homogène (pas de constellation, tailles et magnitudes souvent absentes pour les nébuleuses), doublons à fusionner. Exécutable 32,8 → 33,7 Mo ; PyInstaller : `--add-data data/openngc:data/openngc`.
- [ ] Transitoires et petits corps sur une image calée (idée : comparer la photo au même champ d'un relevé), en trois niveaux, du plus fiable au plus ambitieux :
  - [ ] Astéroïdes et comètes connus dans le champ : service SkyBoT de l'IMCCE (gratuit, sans compte, en ligne) pour la position, la date et le rayon de l'image ; placés sur l'image comme les objets du catalogue, avec leur magnitude prévue ; case « seulement ceux visibles (mag < 16) ». À faire en premier.
  - [ ] Sources sans équivalent connu : les étoiles déjà détectées pour le calage, comparées au catalogue Gaia (VizieR, en ligne) ; une source brillante absente de Gaia devient un candidat, d'abord comparé à SkyBoT, puis présenté « à vérifier ». Le Transient Name Server (supernovas déclarées) demande un compte et une clé.
  - [ ] Vraie soustraction d'images : référence pixel par pixel du relevé choisi par le service hips2fits du CDS sur le WCS de l'image, sur le FITS linéaire (pas l'image traitée, étirée), mise à la même échelle de flux par les étoiles communes, adaptation de la taille des étoiles (Alard-Lupton, HOTPANTS), puis détection au-dessus du bruit. Beaucoup de faux positifs (pixels chauds, rayons cosmiques, satellites, variables). Réaliste avec le Seestar (magnitude limite ≈ 15 à 17) : supernovas brillantes dans les galaxies proches, novas dans M 31, gros astéroïdes, comètes. Variante pour les astéroïdes : comparer le début et la fin d'une session, si le Seestar garde les poses individuelles.
- [x] Visionneuse d'images, étage 1 (lot 31, `ImageViewer.svelte`) : zoom à la molette vers le curseur, déplacement en glissant, double-clic entre image entière et 100 %, touches + − 0 1, ← → entre les images, pixels nets au-delà de 200 %, mini-carte de la partie visible (appuyer et glisser dessus pour se déplacer), barre d'infos (fichier, taille, type, logiciel, palette, date, calage) et pixel sous le curseur.
- [x] Astrométrie locale avec ASTAP (lot 32) : non embarqué ; Paramètres › Astrométrie détecte une installation (dossier de l'app, dossier choisi, emplacements habituels) et propose « Installer ASTAP… » : version en ligne de commande (≈ 340 ko à 1,4 Mo selon le système) et base D05 (102 Mo) depuis SourceForge, dans le dossier de données de l'app, sans droits administrateur, après accord (nom, source, taille), avec barre de progression. « Caler avec ASTAP » dans l'éditeur d'image, à la demande seulement : indice de position tiré d'une cible de l'image ou de l'observation (≈ 1 s) ; sans cible, recherche sur tout le ciel après avertissement, calage marqué « à vérifier ». Nouvelle tentative avec 200 étoiles quand la première échoue. Vérifié sur testdata/wcs (10 images, écart ≤ 30″, miroir reconnu).
- [ ] ASTAP, à suivre : tester l'installation sur macOS (signature locale du programme sur puces Apple) et Linux ; en aveugle, ASTAP a donné une fausse solution sur 1 image sur 10 : envisager un contrôle (nombre d'étoiles appariées, comparaison avec la cible). Base D50 proposée si des utilisateurs ont des champs sous 0,6°. Précision mesurée : 3 à 28″ d'écart au calage du FITS (base D05, quel que soit -z) ; le FITS reste à préférer pour une image du Seestar.
- [x] Visionneuse d'images, étage 2 (lot 33), sur une image calée : AD / Dec sous le curseur et nom de l'objet survolé dans la barre d'infos ; repères nord / est et barre d'échelle (touche R) ; grille de coordonnées en option (G) ; objets du catalogue en ellipses réelles (taille, forme, orientation) et cibles en réticule jaune + nom en gras (A). Budget d'étiquettes selon la place à l'écran (une pour ≈ 200 × 120 px, réglable : peu / normale / beaucoup), objets classés du plus visible au plus faible, sans chevauchement ; au-delà du budget, contour discret en pointillé. Paramètres › Images : annotations à l'ouverture, densité.
- [ ] Visionneuse : astéroïdes et comètes de SkyBoT sur une image calée (date de prise de vue, requête en ligne). Clic sur une cible annotée pour ouvrir sa fiche.
- [ ] Cadrage Seestar dans Aladin : rectangle du champ S50 (≈ 0,7° × 1,3°), orientable, pour préparer un cadrage ou une mosaïque.

## Planétarium

- [ ] Planétarium centré sur un lieu : ciel local (zénith au centre) avec le profil d'horizon du lieu, curseur d'heure, trajectoires des cibles de la nuit, Lune, planètes, et pins sur les objets déjà photographiés depuis ce lieu. Pins distingués par forme ou remplissage, jamais par la seule couleur. Prévu de toute façon.
- [ ] Carte de repérage par cible, juste après le planétarium (même moteur de dessin : étoiles, lignes des constellations, projection) : carte fixe en coordonnées célestes, constellation autour de l'objet, étoiles jusqu'à la magnitude 6 à 8, objet entouré, champ du Seestar dessiné. Demandée par l'utilisateur, qui se sert aujourd'hui d'images « Carte du ciel » importées (souvent des dessins de constellations) : elle pourrait les remplacer, générée à la demande. Aladin ne convient pas (dézoomé, mosaïque de photos sans constellations).

### Questions ouvertes (rien de décidé)

**Avec quoi dessiner le ciel local ?**

- **Aladin Lite (déjà dans l'app)** : atlas d'images du ciel (DSS, PanSTARRS…), catalogues, superposition de photos. Ne connaît que les coordonnées célestes : pas d'horizon, pas de haut / bas, pas d'heure ni de lieu, pas de Soleil / Lune / planètes, pas de rendu du crépuscule. Contournements possibles : planètes et Lune calculées par astronomy-engine (`astro.ts`) et dessinées comme repères ; profil d'horizon converti en coordonnées célestes pour l'heure choisie et tracé ; vue centrée sur le zénith, projection grand angle et rotation pour simuler un dôme. Faisabilité du dôme à vérifier par un prototype : Aladin n'est pas fait pour le ciel entier.
- **Stellarium Web Engine** (moteur de stellarium-web.org) : vrai Stellarium dans une page, horizon personnalisé. Mais licence AGPL, incompatible avec la licence Apache 2.0 de l'app sans la changer ; pas de paquet prêt à l'emploi, lourd à compiler. Déconseillé.
- **d3-celestial** : carte du ciel légère, ciel local d'un lieu à une heure donnée, horizon, constellations, Voie lactée. Peu maintenu depuis quelques années.
- **Carte maison** : catalogue d'étoiles brillantes + astronomy-engine + dessin sur canvas. Plus de travail, mais tout est maîtrisé (y compris le rendu adapté au daltonisme).
- **Piste combinée** : une vue « dôme local » (d3-celestial ou maison) pour la vue d'ensemble, et un clic sur un objet ouvre Aladin pour le détail (images des relevés, puis ses propres photos superposées).

**Export de l'horizon vers Stellarium ?**

- [ ] Exporter l'horizon d'un lieu au format « paysage » polygonal de Stellarium (fichier texte azimut / hauteur + petit fichier de description, environ une heure de travail).
  - Pour : Stellarium apporte ce que le planétarium maison n'aura pas (rendu réaliste, images du ciel profond, comètes, pollution lumineuse simulée) ; utile tout de suite, avant le gros lot planétarium.
  - Contre : peu utile pour un utilisateur qui n'a pas déjà Stellarium (installer, importer un paysage…) ; redondant en partie avec le planétarium prévu.
  - Si on le fait : un petit bouton « Exporter pour Stellarium » dans le lot planétarium ou dans l'éditeur d'horizon, plutôt qu'un lot à part.

## Exports

Extraire tout ou partie des observations, sous plusieurs formes. Un même choix de périmètre pour toutes : une observation, une cible, une période, un lieu, tout. Le partage sur le web n'est pas l'usage principal (l'utilisateur ne publie pas), mais reste intéressant pour l'app.

- [x] Archive ZIP complète (sauvegarde de sécurité manuelle, toujours complète) : `manifest.json` + copie de la base SQLite (plutôt qu'un JSON : restauration fidèle, migrations habituelles) + images des rapports et des fiches cibles (`images/` avec l'arborescence du dossier des images, `images/_externes/<lecteur>/…` pour les autres). JPEG / PNG stockés tels quels, base et TIFF compressés. FITS exclus (le calage est dans la base). Restauration : remplace la base (copie de sécurité avant, dans `backups/`), extrait les images dans le dossier choisi (qui devient le dossier des images), réécrit les chemins ; image identique déjà présente gardée, fichier différent jamais écrasé (« photo (2).jpg »), image d'un autre dossier toujours présente et identique gardée à sa place, sinon dans `Importées/`. Archive d'une version plus récente refusée. Export et restauration en arrière-plan avec progression (`archive.py`, `/api/archive/*`). Boutons dans la section « Sauvegarde » des paramètres ; l'export de la base seule (barre de titre) est retiré. Pas d'export partiel ni de sauvegarde automatique avec images (décidé).
- [ ] PDF avec Typst, compilé par le backend (paquet Python `typst`, Apache 2.0 : +29 Mo à l'exécutable, +0,6 s au démarrage, accepté). Toutes les données de l'observation, pas seulement celles de la première page. Fenêtre d'export avec aperçu du PDF (lecteur de WebView2) ; style, format, lieu affiché ou non, vignettes.
  - [x] Fiche d'une observation, style A « carnet classique », A4 et A5 : photo et chiffres, notes, cibles (hauteurs calculées, distance à la Lune), graphique de hauteur avec horizon du lieu, nuit, météo horaire, images avec calage et objets du champ.
  - [x] Styles B « fiche technique » (bandeau, cases de chiffres, graphique de hauteur en première page) et C « magazine » (grande photo recadrée, titre posé dessus), en Segoe UI du système (Arial en secours) : pas de police à embarquer.
  - [x] Dossier d'une cible : page de garde (caractéristiques, image de référence ou dernière favorite, notes), historique de ses observations et intégration cumulée, puis la fiche complète de chaque observation, dans le style choisi, chacune sur une nouvelle page. Signets PDF par observation.
  - [x] Carnet d'une période (bouton dans l'onglet Observations ; le mois affiché, sinon l'année de la dernière observation ; dates libres ou années d'un clic) : page de garde avec résumé (nuits, observations, cibles, intégration, lieux) et tableau par cible, sommaire cliquable avec numéros de page, puis la fiche de chaque observation, chacune sur une nouvelle page. Signets PDF.
  - [x] Option « Résumé / Complet » (résumé par défaut) : photo, capture avec bilan météo d'une ligne, notes, cibles en bref et vignettes des autres images, en une page par observation ; complet : tout. Choix d'export retenus d'une fois sur l'autre.
  - [ ] Vider le cache des images réduites (`report-cache` à côté de la base) quand il grossit.
- [x] Tableau CSV (bouton dans l'onglet Observations, même choix de période que le carnet, aperçu des premières lignes) : une ligne par observation et par cible, 46 colonnes au plus ; durées en minutes et mesures en nombres pour que le tableur calcule ; Excel en français (« ; », virgule décimale) ou international ; UTF-8 avec BOM ; coordonnées du lieu facultatives. Choix retenus d'une fois sur l'autre.
- [ ] Mini-site HTML hors ligne (`index.html` + une page par cible), lisible sans l'app. Moins utile si le PDF est bien fait.
- [x] Partager (bouton dans l'en-tête du rapport et sous chaque image ; pas de publication directe : API d'Instagram et de X fermées ou payantes) :
  - Détails d'acquisition à copier : texte simple (forums), Markdown (Reddit, Cloudy Nights) ou légende Instagram avec hashtags. Lieu masqué par défaut (le Bortle reste), notes en option.
  - Image prête à poster, composée par le backend (Pillow, Segoe UI) : 4:5 (1080 × 1350), carré ou taille d'origine ; ajustée sur fond noir ou recadrée ; ligne discrète (cibles, date, intégration) et signature en option. « Copier l'image » (PNG) et « Enregistrer l'image… » (JPEG). Choix retenus d'une fois sur l'autre.
- [ ] Plus marginal : format OpenAstronomyLog (XML d'échange, surtout pensé pour l'observation visuelle).

## Planification

- [x] Créneau utile par cible et par nuit : au-dessus de l'horizon réel du lieu, en nuit astronomique, assez loin de la Lune, croisé avec la météo prévue (`AltitudeChart`, `WeatherChart`, `HorizonView`). Onglet « Cette nuit » (lot 25) : liste ☆ « À observer », nuit astronomique ou nautique, distance à la Lune selon l'illumination, nébulosité Open-Meteo à 16 jours, heures locales.
- [x] Les prochaines nuits d'une cible : grille de 14 nuits sur sa fiche (durée utile, Lune, nébulosité prévue) pour répondre à « quand viser M 31 ? ». Lot 27 : sans créneau, la raison principale (« Lune », « crépuscule »…) ; la meilleure nuit marquée ★ et encadrée ; un clic ouvre la nuit dans « Cette nuit ».
- [x] Graphique de hauteur déplié dans « Cette nuit » : passer en heures locales et l'aligner sur l'axe des créneaux (il est en TU, comme dans les observations). Lot 28 : aligné au pixel sur l'axe des créneaux ; réglage « Heures affichées » (heure locale ou TU) pour toute la planification, graphique compris.
- [x] Événements à venir : pluies d'étoiles filantes, conjonctions, nouvelle Lune, croisés avec les prévisions météo. Lot 30 : vue « À venir » de l'onglet Cette nuit, en calendrier (une case par nuit, périodes sans Lune en bandes hachurées, détail au survol) ou en liste par semaine (phases et périodes sans Lune, dix grands essaims avec le taux attendu, rapprochements Lune–planète < 5°, planète–planète < 3°, Lune près des Pléiades, de la Ruche, d'Aldébaran, de Régulus, de l'Épi et d'Antarès, au meilleur moment visible au-dessus de l'horizon du lieu ; oppositions de Mars, Jupiter et Saturne, plus grandes élongations de Mercure et Vénus ; éclipses visibles du lieu), ciel prévu sur 16 jours, types masquables, horizon de 1 à 12 mois dans les réglages ; un clic ouvre la nuit, dont les événements s'affichent sous les repères et sur l'axe du temps.
- [ ] Prévenir quand la Lune passe près d'une cible ☆ à observer (plus tard).

## Statistiques

- [x] Temps de pose cumulé par cible sur toutes les nuits (ex. « M 31 : 3 h 40 sur 4 nuits ») : sur la fiche de la cible et dans « Cette nuit » (lot 25).
- [ ] Ce qui marche vraiment : taux de poses bonnes selon humidité, vent, Lune, Bortle et lieu.
- [ ] Calendrier des nuits façon tableau d'activité, l'intensité (pas la teinte) indiquant le temps de pose.
- [ ] Progression dans les catalogues (Messier, Caldwell, Herschel 400) : ce qui manque, et ce qui est visible ce soir.

## Saisie

- [x] Pré-remplir une nouvelle cible depuis le catalogue OpenNGC en tapant son nom (« NGC 891 », « M 42 ») : autocomplétion sur la désignation principale (lot 26), toutes désignations OpenNGC et noms usuels anglais ; nouvelle cible remplie en entier, cible existante seulement dans ses champs vides (« Tout remplacer par le catalogue ») ; un objet déjà saisi ouvre sa fiche.
- [ ] Import d'une nuit entière : pointer le dossier du Seestar ; observation, cibles et images créées à partir des en-têtes FITS.

## Ordre conseillé

1. ~~Titre, taille des polices, sauvegarde automatique~~ (fait).
2. ~~Calage FITS, puis superposition Aladin, puis objets dans le champ~~ (fait).
3. ~~Exports : archive ZIP avec images, PDF Typst, CSV, Partager~~ (fait).
4. ~~Créneau utile et temps cumulé par cible, prochaines nuits d'une cible~~ (fait).
5. Planétarium, une fois les questions ouvertes tranchées (export Stellarium éventuel en bonus), puis carte de repérage par cible.

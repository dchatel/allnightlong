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
- [ ] Sauvegarde automatique de la base vers un dossier choisi (OneDrive ou autre), en plus de l'export manuel. Activable / désactivable et configurable dans les paramètres.

## Ciel et astrométrie

- [ ] Lire le calage (WCS : `CRVAL`, `CRPIX`, `CD`…) des FITS empilés du Seestar, qui le contiennent normalement déjà : position, rotation et champ réels de chaque image.
- [ ] Superposer une image calée dans Aladin (`MapModal`), avec un curseur d'opacité. Dépend du calage.
- [ ] Objets présents dans le champ : à partir du calage, lister les objets catalogués dans l'image et les proposer comme cibles de l'observation.
- [ ] Astrométrie locale optionnelle avec ASTAP (Windows, hors ligne) pour les images sans calage (JPG/TIFF retraités). Éviter astrometry.net en ligne (clé, envoi des images, lenteur).
- [ ] Cadrage Seestar dans Aladin : rectangle du champ S50 (≈ 0,7° × 1,3°), orientable, pour préparer un cadrage ou une mosaïque.

## Planétarium

- [ ] Exporter l'horizon d'un lieu au format « paysage » polygonal de Stellarium : le vrai horizon dans un planétarium complet, pour pas cher. À faire avant le planétarium maison.
- [ ] Planétarium maison, centré sur un lieu : carte du ciel ronde (zénith au centre) avec le profil d'horizon du lieu, curseur d'heure, trajectoires des cibles de la nuit, Lune, et pins sur les objets déjà photographiés depuis ce lieu. Pins distingués par forme ou remplissage, jamais par la seule couleur. Seulement si l'export Stellarium ne suffit pas.

## Partage

- [ ] Fiche d'observation partageable, en PNG (forums, réseaux) et en PDF (archive, impression via l'impression de la webview Tauri, sans bibliothèque). Un seul gabarit HTML : image favorite, cibles, poses bonnes / passables / mauvaises, météo, Bortle, Lune, matériel.

## Planification

- [ ] Créneau utile par cible et par nuit : au-dessus de l'horizon réel du lieu, en nuit astronomique, assez loin de la Lune, croisé avec la météo prévue (`AltitudeChart`, `WeatherChart`, `HorizonView`).
- [ ] Événements à venir : pluies d'étoiles filantes, conjonctions, nouvelle Lune, croisés avec les prévisions météo.

## Statistiques

- [ ] Temps de pose cumulé par cible sur toutes les nuits (ex. « M 31 : 3 h 40 sur 4 nuits »).
- [ ] Ce qui marche vraiment : taux de poses bonnes selon humidité, vent, Lune, Bortle et lieu.
- [ ] Calendrier des nuits façon tableau d'activité, l'intensité (pas la teinte) indiquant le temps de pose.
- [ ] Progression dans les catalogues (Messier, Caldwell, Herschel 400) : ce qui manque, et ce qui est visible ce soir.

## Saisie

- [ ] Import d'une nuit entière : pointer le dossier du Seestar ; observation, cibles et images créées à partir des en-têtes FITS.

## Ordre conseillé

1. Titre, taille des polices, export de l'horizon vers Stellarium.
2. Calage FITS, puis superposition Aladin, puis objets dans le champ.
3. Fiche partageable PNG / PDF.
4. Créneau utile et temps cumulé par cible.
5. Planétarium maison, si l'export Stellarium ne suffit pas.

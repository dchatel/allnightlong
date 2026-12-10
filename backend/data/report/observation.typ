// Fiche d'une observation, A4 ou A5, en trois styles :
//   A « carnet classique » : petite photo à côté des données de capture, police à empattements ;
//   B « fiche technique » : bandeau, photo, cases de chiffres et graphique de hauteur en première page ;
//   C « magazine » : grande photo avec le titre, quelques chiffres, puis le texte.
// Seule la première page change : le détail qui suit (cibles, hauteur, nuit, météo, images) est commun.

#import "common.typ": *

#let data = json(sys.inputs.data)
#let opts = data.options
#let obs = data.observation
#let a5 = opts.paper == "a5"
#let style = opts.style
// Polices du système pour B et C (Windows) : Segoe UI, sinon Arial
#let sans = ("Segoe UI", "Arial", "Libertinus Serif")

#set document(title: obs.title + " · " + obs.date, author: "All Night Long")
#set page(
  paper: if a5 { "a5" } else { "a4" },
  margin: if a5 { (x: 11mm, top: 12mm, bottom: 14mm) } else { (x: 18mm, top: 17mm, bottom: 18mm) },
  footer: context {
    set text(size: 0.72em, fill: muted)
    data.footer
    h(1fr)
    counter(page).display("1 / 1", both: true)
  },
)
#set text(
  font: if style == "a" { "Libertinus Serif" } else { sans },
  lang: "fr",
  size: if style == "a" { if a5 { 8.6pt } else { 10.5pt } } else { if a5 { 7.8pt } else { 9.5pt } },
  fill: ink,
)
#set par(leading: 0.6em)

#let main = obs.images.find(i => i.main)
#let main-file = if main != none { main.file } else { "" }
#let acq = obs.acquisition
#let loc(field) = if obs.location != none { obs.location.at(field) } else { "" }
#let moon-text = if obs.moon != none { obs.moon.illumination + (if filled(obs.moon.altitude) { ", hauteur " + obs.moon.altitude } else { "" }) } else { "" }
#let window = if filled(obs.start) { obs.start + (if filled(obs.end) { " → " + obs.end } else { "" }) } else { "" }
#let poses = if filled(acq.total) { acq.total + (if filled(acq.subExposure) { " × " + acq.subExposure } else { "" }) } else { "" }

// Toutes les données de capture : à côté de la photo (A) ou dans leur propre partie (B, C)
#let capture = pairs((
  ("Date", obs.date),
  ("Début", obs.start),
  ("Fin", obs.end),
  ("Durée", obs.duration),
  ("Nuit du", obs.night),
  ("Lieu", loc("label")),
  ("Coordonnées", loc("coords")),
  ("Altitude", loc("elevation")),
  ("Bortle", obs.bortle),
  ("Lune", moon-text),
  ("Instrument", acq.instrument),
  ("Capteur", acq.sensor),
  ("Filtre", acq.filter),
  ("Temp. capteur", acq.sensorTemp),
  ("Poses", poses),
  ("Retenues", "bonnes " + acq.good + ", passables " + acq.pass + ", mauvaises " + acq.bad),
  ("Intégration", if filled(acq.integration) { acq.integration + " (poses bonnes)" } else { "" }),
  ("Temps total", acq.totalTime),
))

#let photo-caption = if main != none {
  set text(size: 0.78em, fill: muted)
  [#main.title#if filled(main.caption) [ · #main.caption]]
}

#let pose-conflict = if obs.poseConflict {
  text(size: 0.8em, fill: muted)[Les comptes de poses différaient entre les cibles dans l'ancien format : ceux de la première cible sont repris.]
}

// Chiffres-clés (B et C) : les cases vides sont omises
#let key-figures = (
  ("Intégration", acq.integration),
  ("Poses", poses),
  ("Durée", obs.duration),
  ("Bortle", obs.bortle),
  ("Lune", if obs.moon != none { obs.moon.illumination } else { "" }),
  ("Instrument", acq.instrument),
).filter(p => filled(p.at(1)))

// ================= STYLE A =================
#if style == "a" {
  grid(
    columns: (1fr, auto),
    align: (left + bottom, right + bottom),
    text(size: 2em, obs.title),
    text(fill: muted, obs.date),
  )
  if filled(obs.subtitle) { text(size: 1.1em, fill: muted, obs.subtitle) }
  v(-0.2em)
  text(fill: muted, (loc("label"), window).filter(filled).join("  ·  "))
  v(0.2em)
  rule()
  grid(
    columns: if a5 { (48%, 1fr) } else { (44%, 1fr) },
    column-gutter: 1.2em,
    {
      photo(main-file, height: if a5 { 7.2cm } else { 9.5cm })
      v(-0.3em)
      photo-caption
    },
    capture,
  )
  pose-conflict
}

// ================= STYLE B =================
#if style == "b" {
  // Bandeau : texte clair sur fond sombre, lisible aussi imprimé en niveaux de gris
  block(width: 100%, fill: ink, inset: (x: 1.1em, y: 0.9em), radius: 2pt, below: 1em, {
    set text(fill: white)
    grid(
      columns: (1fr, auto),
      align: (left + bottom, right + bottom),
      text(size: 1.8em, weight: "bold", obs.title),
      text(size: 1.05em, obs.date),
    )
    set text(fill: rgb("#d3d1c7"))
    let second = (obs.subtitle, loc("label"), window).filter(filled)
    if second.len() > 0 { v(-0.3em); second.join("  ·  ") }
  })
  grid(
    columns: if a5 { (52%, 1fr) } else { (50%, 1fr) },
    column-gutter: 1em,
    {
      photo(main-file, height: if a5 { 6.6cm } else { 8.8cm })
      v(-0.3em)
      photo-caption
    },
    grid(
      columns: (1fr, 1fr),
      gutter: 0.6em,
      ..key-figures.map(((label, value)) => block(
        width: 100%, inset: 0.6em, stroke: 0.5pt + hair, radius: 2pt,
        {
          text(size: 0.75em, fill: muted, upper(label))
          linebreak()
          text(size: 1.25em, weight: "bold", value)
        },
      )),
    ),
  )
  if obs.chart != none {
    section("Hauteur pendant la session (TU)")
    altitude-chart(obs.chart, height: if a5 { 3cm } else { 4cm })
  }
}

// ================= STYLE C =================
#if style == "c" {
  // Grande photo pleine largeur, titre posé dessus dans un cartouche sombre
  block(width: 100%, below: 0.8em, {
    photo(main-file, height: if a5 { 9cm } else { 13cm }, fit: "cover")
    place(bottom + left, dx: 0.8em, dy: -0.8em, block(fill: ink.transparentize(15%), inset: (x: 0.9em, y: 0.7em), radius: 2pt, {
      set text(fill: white)
      text(size: 2em, weight: "bold", obs.title)
      if filled(obs.subtitle) { linebreak(); text(size: 1.05em, obs.subtitle) }
    }))
  })
  grid(columns: (1fr, auto), photo-caption, text(fill: muted, (obs.date, loc("label")).filter(filled).join("  ·  ")))
  v(0.4em)
  // Chiffres-clés en ligne, séparés par des filets
  grid(
    columns: (1fr,) * key-figures.len(),
    column-gutter: 0.8em,
    ..key-figures.map(((label, value)) => block(stroke: (left: 1.5pt + ink), inset: (left: 0.6em, y: 0.2em), {
      text(size: 0.72em, fill: muted, upper(label))
      linebreak()
      text(size: 1.15em, weight: "bold", value)
    })),
  )
}

#if filled(obs.notes) {
  section("Notes")
  par(obs.notes)
}

#if style != "a" {
  section("Capture")
  capture
  pose-conflict
}

// --- Cibles ---
#section(if obs.targets.len() > 1 { "Cibles" } else { "Cible" })
#for t in obs.targets {
  block(breakable: false, below: 0.9em, {
    text(weight: "bold", t.name)
    if filled(t.usualName) { [ · #t.usualName] }
    linebreak()
    set text(size: 0.9em)
    let facts = (t.type, t.constellation, if filled(t.magnitude) { "mag " + t.magnitude } else { "" }, t.size).filter(filled)
    if facts.len() > 0 { text(fill: muted, facts.join("  ·  ")); linebreak() }
    let position = (t.ra, t.dec).filter(filled).join("  ")
    let heights = (
      if filled(t.altitudeEntered) { "notée " + t.altitudeEntered } else { "" },
      if filled(t.altitudeMiddle) { "calculée " + t.altitudeMiddle + " au milieu, " + t.altitudeMax + " au plus haut" } else { "" },
    ).filter(filled)
    pairs((
      ("Position", position),
      ("Désignations", t.designations),
      ("Hauteur", heights.join(" ; ")),
      ("Distance à la Lune", t.moonDistance),
      ("Notes", t.notes),
    ))
  })
}

// --- Hauteur pendant la session ---
#if obs.chart != none and style != "b" {
  section("Hauteur pendant la session (TU)")
  altitude-chart(obs.chart, height: if a5 { 3.4cm } else { 4.6cm })
}

// --- Nuit ---
#if obs.twilight != none {
  section("Nuit (TU)")
  let n = obs.twilight
  pairs((
    ("Coucher du Soleil", n.sunset),
    ("Nuit astronomique", if filled(n.astroDusk) { n.astroDusk + " → " + n.astroDawn } else { "pas de nuit astronomique" }),
    ("Lever du Soleil", n.sunrise),
  ))
}

// --- Météo ---
#if obs.weather != none {
  section("Météo (TU)")
  let w = obs.weather
  data-table(
    (auto,) + (1fr,) * w.columns.len(),
    ("Heure",) + w.columns.map(c => c.label),
    w.rows.map(r => (r.time,) + w.columns.map(c => r.at(c.field))),
    size: if a5 { 0.7em } else { 0.8em },
  )
  if filled(w.sources) { text(size: 0.75em, fill: muted, "Source : " + w.sources) }
}

// --- Images ---
#if obs.images.len() > 0 {
  section(if obs.images.len() > 1 { "Images" } else { "Image" })
  for image in obs.images {
    let details = pairs((
      ("Type", image.kind),
      ("Logiciel", image.software),
      ("Palette", image.palette),
      ("Légende", image.caption),
      ("Montre", image.shows),
      ("Favorite de", image.favoriteOf),
      ("Fichier", if image.missing { "introuvable sur le disque" } else { "" }),
      ("Centre", if image.wcs != none { image.wcs.center } else { "" }),
      ("Champ", if image.wcs != none { image.wcs.field } else { "" }),
      ("Échelle", if image.wcs != none { image.wcs.scale } else { "" }),
      ("Orientation", if image.wcs != none { image.wcs.orientation } else { "" }),
      ("Calage", if image.wcs != none { image.wcs.source + " (" + image.wcs.method + ")" } else { "" }),
      ("Dans le champ", if image.wcs != none { image.wcs.objects.join(", ") } else { "" }),
    ))
    block(breakable: false, below: 1em, {
      text(weight: "bold", image.title + if image.main { " · photo principale" } else { "" })
      v(-0.2em)
      set text(size: 0.9em)
      if filled(image.file) and (not image.main or style == "c") {
        grid(columns: (34%, 1fr), column-gutter: 1em, photo(image.file, height: if a5 { 3.6cm } else { 5cm }), details)
      } else {
        details
      }
    })
  }
}

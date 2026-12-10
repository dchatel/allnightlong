// Fiche d'une observation, style A « carnet classique ». A4 ou A5.
// Première page : l'essentiel (photo, chiffres, notes) ; le détail suit (cibles, hauteur, nuit, météo, images).

#import "common.typ": *

#let data = json(sys.inputs.data)
#let opts = data.options
#let obs = data.observation
#let a5 = opts.paper == "a5"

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
#set text(font: "Libertinus Serif", lang: "fr", size: if a5 { 8.6pt } else { 10.5pt }, fill: ink)
#set par(leading: 0.6em)

// --- En-tête ---
#grid(
  columns: (1fr, auto),
  align: (left + bottom, right + bottom),
  text(size: 2em, obs.title),
  text(fill: muted, obs.date),
)
#if filled(obs.subtitle) { text(size: 1.1em, fill: muted, obs.subtitle) }
#v(-0.2em)
#{
  let where = if obs.location != none { obs.location.label } else { "" }
  let line-items = (where, if filled(obs.start) { obs.start + (if filled(obs.end) { " → " + obs.end } else { "" }) } else { "" })
  text(fill: muted, line-items.filter(filled).join("  ·  "))
}
#v(0.2em)
#rule()

// --- Photo et chiffres ---
#let main = obs.images.find(i => i.main)
#let acq = obs.acquisition
#grid(
  columns: if a5 { (48%, 1fr) } else { (44%, 1fr) },
  column-gutter: 1.2em,
  {
    photo(if main != none { main.file } else { "" }, height: if a5 { 7.2cm } else { 9.5cm })
    if main != none {
      set text(size: 0.78em, fill: muted)
      v(-0.3em)
      [#main.title#if filled(main.caption) [ · #main.caption]]
    }
  },
  pairs((
    ("Date", obs.date),
    ("Début", obs.start),
    ("Fin", obs.end),
    ("Durée", obs.duration),
    ("Nuit du", obs.night),
    ("Lieu", if obs.location != none { obs.location.label } else { "" }),
    ("Coordonnées", if obs.location != none { obs.location.coords } else { "" }),
    ("Altitude", if obs.location != none { obs.location.elevation } else { "" }),
    ("Bortle", obs.bortle),
    ("Lune", if obs.moon != none { obs.moon.illumination + (if filled(obs.moon.altitude) { ", hauteur " + obs.moon.altitude } else { "" }) } else { "" }),
    ("Instrument", acq.instrument),
    ("Capteur", acq.sensor),
    ("Filtre", acq.filter),
    ("Temp. capteur", acq.sensorTemp),
    ("Poses", if filled(acq.total) { acq.total + (if filled(acq.subExposure) { " × " + acq.subExposure } else { "" }) } else { "" }),
    ("Retenues", "bonnes " + acq.good + ", passables " + acq.pass + ", mauvaises " + acq.bad),
    ("Intégration", if filled(acq.integration) { acq.integration + " (poses bonnes)" } else { "" }),
    ("Temps total", acq.totalTime),
  )),
)
#if obs.poseConflict {
  text(size: 0.8em, fill: muted)[Les comptes de poses différaient entre les cibles dans l'ancien format : ceux de la première cible sont repris.]
}

#if filled(obs.notes) {
  section("Notes")
  par(obs.notes)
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
#if obs.chart != none {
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
      if filled(image.file) and not image.main {
        grid(columns: (34%, 1fr), column-gutter: 1em, photo(image.file, height: if a5 { 3.6cm } else { 5cm }), details)
      } else {
        details
      }
    })
  }
}

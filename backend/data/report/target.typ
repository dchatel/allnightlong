// Dossier d'une cible : page de garde (fiche de la cible, image de référence), historique de ses
// observations et intégration cumulée, puis la fiche complète de chaque observation, de la plus ancienne
// à la plus récente, chacune sur une nouvelle page.

#import "common.typ": *
#import "sheet.typ": sheet

#let data = json(sys.inputs.data)
#let opts = data.options
#let target = data.target
#let a5 = opts.paper == "a5"

#show: document-setup.with(data, "Dossier " + target.name)
// Signets du PDF : un par observation (titres invisibles dans la page)
#show heading: it => none

// --- Page de garde ---
#heading(level: 1, bookmarked: true, target.name)
#text(size: 0.85em, fill: muted, upper("Dossier d'observation"))
#v(-0.4em)
#text(size: 2.6em, weight: if opts.style == "a" { "regular" } else { "bold" }, target.name)
#if filled(target.usualName) { v(-0.6em); text(size: 1.3em, fill: muted, target.usualName) }
#v(0.3em)
#rule()
#v(0.4em)
#grid(
  columns: if a5 { (50%, 1fr) } else { (46%, 1fr) },
  column-gutter: 1.2em,
  {
    photo(target.cover, height: if a5 { 7cm } else { 9.5cm })
    if filled(target.coverCaption) {
      v(-0.3em)
      text(size: 0.78em, fill: muted, target.coverCaption)
    }
  },
  pairs((
    ("Type", target.type),
    ("Constellation", target.constellation),
    ("Désignations", target.designations),
    ("Magnitude", target.magnitude),
    ("Brillance surf.", target.surfBrightness),
    ("Taille", target.size),
    ("Ascension droite", target.ra),
    ("Déclinaison", target.dec),
  )),
)
#if filled(target.notes) {
  section("Notes")
  par(target.notes)
}

// --- Historique ---
#let summary = data.summary
#section("Historique")
#pairs((
  ("Observations", summary.count),
  ("Première", summary.first),
  ("Dernière", summary.last),
  ("Intégration cumulée", if filled(summary.integration) { summary.integration + " (poses bonnes)" } else { "" }),
  ("Temps total", summary.totalTime),
  ("Lieux", summary.locations),
))
#v(0.6em)
#if data.history.len() > 0 {
  data-table(
    (auto, 1fr, auto, auto, auto, auto),
    ("Date", "Lieu", "Durée", "Poses", "Intégration", "Bortle"),
    data.history.map(h => (h.date, h.location, h.duration, h.poses, h.integration, h.bortle)),
    size: if a5 { 0.78em } else { 0.85em },
    left-columns: (0, 1),
  )
} else {
  text(fill: muted)[Aucune observation enregistrée pour cette cible.]
}

// --- Fiches ---
#for obs in data.observations {
  pagebreak(weak: true)
  heading(level: 2, bookmarked: true, obs.date + (if filled(obs.start) { " · " + obs.start } else { "" }))
  sheet(obs, opts)
}

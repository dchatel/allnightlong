// Carnet d'une période : page de garde et résumé (nuits, cibles, intégration, lieux), sommaire
// cliquable, puis la fiche complète de chaque observation dans l'ordre chronologique, chacune sur une
// nouvelle page.

#import "common.typ": *
#import "sheet.typ": sheet

#let data = json(sys.inputs.data)
#let opts = data.options
#let period = data.period
#let a5 = opts.paper == "a5"

#show: document-setup.with(data, "Carnet " + period.title)
// Titres invisibles : ils servent au sommaire et aux signets du PDF
#show heading: it => none

// --- Page de garde et résumé ---
#v(if a5 { 1.5cm } else { 3cm })
#text(size: 0.85em, fill: muted, upper("Carnet d'observation"))
#v(-0.4em)
#text(size: 2.6em, weight: if opts.style == "a" { "regular" } else { "bold" }, period.title)
#if filled(period.range) { v(-0.6em); text(size: 1.2em, fill: muted, period.range) }
#v(0.3em)
#rule()

#let summary = data.summary
#section("Résumé")
#pairs((
  ("Nuits", summary.nights),
  ("Observations", summary.count),
  ("Cibles", summary.targets),
  ("Intégration", if filled(summary.integration) { summary.integration + " (poses bonnes)" } else { "" }),
  ("Temps total", summary.totalTime),
  ("Lieux", summary.locations),
))

#if data.targetTable.len() > 0 {
  section("Par cible")
  data-table(
    (auto, 1fr, auto, auto),
    ("Cible", "Nom usuel", "Observations", "Intégration"),
    data.targetTable.map(t => (t.name, t.usualName, t.count, t.integration)),
    size: if a5 { 0.78em } else { 0.85em },
    left-columns: (0, 1),
  )
}

// --- Sommaire ---
#if data.observations.len() > 0 {
  pagebreak()
  section("Sommaire")
  context {
    let entries = query(heading.where(level: 2))
    set text(size: 0.95em)
    for entry in entries {
      let page = counter(page).at(entry.location()).first()
      link(entry.location(), box(width: 100%, entry.body + " " + box(width: 1fr, repeat(text(fill: hair)[.#h(0.3em)])) + " " + str(page)))
      linebreak()
    }
  }
} else {
  v(1em)
  text(fill: muted)[Aucune observation sur cette période.]
}

// --- Fiches ---
#for obs in data.observations {
  pagebreak(weak: true)
  heading(level: 2, bookmarked: true, obs.date + " · " + obs.title)
  sheet(obs, opts)
}

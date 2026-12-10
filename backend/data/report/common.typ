// Blocs communs aux fiches PDF (tous les styles). Les textes arrivent déjà mis en forme.
// Rien ne se lit par la seule couleur : les courbes se distinguent par leur trait et portent leur nom.

#let ink = rgb("#2c2c2a")
#let muted = rgb("#6f6e69")
#let hair = rgb("#b4b2a9")
#let wash = rgb("#f1efe8")

#let filled(value) = value != none and value != ""

#let rule() = line(length: 100%, stroke: 0.4pt + hair)

// Titre de partie : petites capitales grises sur un filet, jamais seul en bas de page
#let section(title) = block(above: 1.3em, below: 0.6em, sticky: true, width: 100%)[
  #text(size: 0.78em, tracking: 0.08em, fill: muted, upper(title))
  #v(-0.55em)
  #rule()
]

// Liste « libellé : valeur » ; les valeurs vides sont omises
#let pairs(items) = {
  let rows = items.filter(p => filled(p.at(1)))
  grid(
    columns: (auto, 1fr),
    column-gutter: 0.9em,
    row-gutter: 0.5em,
    ..rows.map(p => (text(fill: muted, p.at(0)), p.at(1))).flatten(),
  )
}

#let placeholder(height, message) = block(
  width: 100%, height: height, fill: wash, radius: 2pt,
  align(center + horizon, text(fill: muted, message)),
)

// fit "cover" : la photo remplit le cadre, recadrée (style C)
#let photo(file, height: auto, fit: "contain") = if filled(file) {
  image(file, width: 100%, height: height, fit: fit)
} else {
  placeholder(if height == auto { 5cm } else { height }, [Pas d'image])
}

// Tableau simple : en-tête gris, filets fins entre les lignes
#let data-table(columns, header, rows, size: 0.85em, left-columns: (0,)) = {
  set text(size: size)
  table(
    columns: columns,
    stroke: (x, y) => if y == 0 { (bottom: 0.6pt + hair) } else { (bottom: 0.3pt + wash) },
    inset: (x: 0.35em, y: 0.4em),
    align: (x, y) => if x in left-columns { left } else { right },
    table.header(..header.map(h => text(fill: muted, h))),
    ..rows.flatten(),
  )
}

// Hauteur des cibles pendant la session (± 30 min) : 0 à 90°, créneau grisé, horizon du lieu
#let dashes = ("solid", "dashed", "dotted", "dash-dotted", "loosely-dashed")
// Graphique et légende ne se séparent jamais
#let altitude-chart(chart, height: 4.5cm) = block(breakable: false, width: 100%, layout(size => {
  let w = size.width - 2.2em
  let ht = height
  let x(at) = 2.2em + at * w
  let y(alt) = ht - calc.clamp(alt, 0, 90) / 90 * ht
  let n = chart.moon.len()
  let at(i) = if n > 1 { i / (n - 1) } else { 0 }
  let polyline(values, stroke) = {
    let points = values.enumerate().map(((i, v)) => (x(at(i)), y(v)))
    place(curve(stroke: stroke, curve.move(points.first()), ..points.slice(1).map(p => curve.line(p))))
  }
  block(width: 100%, height: ht + 1.6em, {
    // Créneau de l'observation
    place(dx: x(chart.start), rect(width: (chart.end - chart.start) * w, height: ht, fill: wash, stroke: none))
    for alt in (0, 30, 60, 90) {
      place(dx: 2.2em, dy: y(alt), line(length: w, stroke: 0.3pt + hair))
      place(dx: 0pt, dy: y(alt) - 0.45em, text(size: 0.7em, fill: muted, str(alt) + "°"))
    }
    if chart.minAltitude != none {
      place(dx: 2.2em, dy: y(chart.minAltitude), line(length: w, stroke: (paint: muted, thickness: 0.5pt, dash: "densely-dotted")))
    }
    polyline(chart.moon, (paint: muted, thickness: 0.5pt, dash: "dashed"))
    for (i, s) in chart.series.enumerate() {
      let dash = dashes.at(calc.rem(i, dashes.len()))
      if s.horizon != none { polyline(s.horizon, (paint: hair, thickness: 0.8pt, dash: dash)) }
      polyline(s.alt, (paint: ink, thickness: 1.1pt, dash: dash))
    }
    for label in chart.labels {
      place(dx: x(label.at) - 1em, dy: ht + 0.3em, text(size: 0.7em, fill: muted, label.text))
    }
  })
  // Légende : le trait de chaque courbe, avec son nom
  let swatch(stroke) = box(width: 1.6em, height: 0.5em, baseline: -0.15em, line(start: (0pt, 0.25em), length: 1.6em, stroke: stroke))
  set text(size: 0.75em, fill: muted)
  let items = chart.series.enumerate().map(((i, s)) => [#swatch((paint: ink, thickness: 1.1pt, dash: dashes.at(calc.rem(i, dashes.len())))) #s.name])
  items.push([#swatch((paint: muted, thickness: 0.5pt, dash: "dashed")) Lune])
  if chart.series.any(s => s.horizon != none) { items.push([#swatch((paint: hair, thickness: 0.8pt)) horizon du lieu (même trait que la cible)]) }
  if chart.minAltitude != none { items.push([#swatch((paint: muted, thickness: 0.5pt, dash: "densely-dotted")) hauteur minimale]) }
  items.push([#box(width: 1.2em, height: 0.6em, fill: wash) créneau])
  items.join(h(1.2em))
}))

// Polices : à empattements (A, fournie par Typst) ou celle du système pour B et C (Segoe UI, sinon Arial)
#let sans = ("Segoe UI", "Arial", "Libertinus Serif")
#let text-font(opts) = if opts.style == "a" { "Libertinus Serif" } else { sans }
#let text-size(opts) = {
  let a5 = opts.paper == "a5"
  if opts.style == "a" { if a5 { 8.6pt } else { 10.5pt } } else { if a5 { 7.8pt } else { 9.5pt } }
}

// Page, pied de page et texte de base d'un document (fiche, dossier, carnet)
#let document-setup(data, title, body) = {
  let a5 = data.options.paper == "a5"
  set document(title: title, author: "All Night Long")
  set page(
    paper: if a5 { "a5" } else { "a4" },
    margin: if a5 { (x: 11mm, top: 12mm, bottom: 14mm) } else { (x: 18mm, top: 17mm, bottom: 18mm) },
    footer: context {
      set text(size: 0.72em, fill: muted)
      data.footer
      h(1fr)
      counter(page).display("1 / 1", both: true)
    },
  )
  set text(font: text-font(data.options), lang: "fr", size: text-size(data.options), fill: ink)
  set par(leading: 0.6em)
  body
}

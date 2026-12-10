// Fiche PDF d'une observation (le gabarit de la fiche est dans sheet.typ)

#import "common.typ": *
#import "sheet.typ": sheet

#let data = json(sys.inputs.data)
#show: document-setup.with(data, data.observation.title + " · " + data.observation.date)
#sheet(data.observation, data.options)

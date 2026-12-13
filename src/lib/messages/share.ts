import type { Messages } from './types'

export const en = {
  'share.button': 'Share as PDF',
  'share.failed': 'The PDF could not be made. Try again.',
  'share.origin': 'Origin',
  'share.rating': 'Rating',
  'share.tasted': 'Tasted on {date}',
  'share.about': '{kind} from {place}.',
  'share.kind.red': 'A red wine',
  'share.kind.white': 'A white wine',
  'share.kind.rose': 'A rosé wine',
  'share.kind.orange': 'An orange wine',
  'share.kind.sparkling': 'A sparkling wine',
  'share.kind.sweet': 'A sweet wine',
  'share.kind.fortified': 'A fortified wine',
  'share.kind.other': 'A wine',
} as const

export const fr: Messages<typeof en> = {
  'share.button': 'Partager en PDF',
  'share.failed': 'Le PDF n’a pas pu être créé. Réessayez.',
  'share.origin': 'Origine',
  'share.rating': 'Note',
  'share.tasted': 'Dégusté le {date}',
  'share.about': '{kind} de {place}.',
  'share.kind.red': 'Un vin rouge',
  'share.kind.white': 'Un vin blanc',
  'share.kind.rose': 'Un vin rosé',
  'share.kind.orange': 'Un vin orange',
  'share.kind.sparkling': 'Un vin effervescent',
  'share.kind.sweet': 'Un vin doux',
  'share.kind.fortified': 'Un vin muté',
  'share.kind.other': 'Un vin',
}

export const de: Messages<typeof en> = {
  'share.button': 'Als PDF teilen',
  'share.failed': 'Das PDF konnte nicht erstellt werden. Erneut versuchen.',
  'share.origin': 'Herkunft',
  'share.rating': 'Bewertung',
  'share.tasted': 'Verkostet am {date}',
  'share.about': '{kind} aus {place}.',
  'share.kind.red': 'Ein Rotwein',
  'share.kind.white': 'Ein Weißwein',
  'share.kind.rose': 'Ein Roséwein',
  'share.kind.orange': 'Ein Orange-Wein',
  'share.kind.sparkling': 'Ein Schaumwein',
  'share.kind.sweet': 'Ein Süßwein',
  'share.kind.fortified': 'Ein Likörwein',
  'share.kind.other': 'Ein Wein',
}

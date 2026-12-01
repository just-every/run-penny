export const productboardKinds = [
  'productboard-products', 'productboard-components', 'productboard-features',
  'productboard-hierarchy', 'productboard-users', 'productboard-notes',
  'productboard-cards', 'productboard-votes',
] as const

export type ProductboardKind = typeof productboardKinds[number]
export const productboardVersions = ['productboard-csv', 'productboard-api-v1'] as const

const kindLabels: Record<string, string> = {
  'productboard-board': 'Private board',
  'productboard-products': 'Products',
  'productboard-components': 'Components',
  'productboard-features': 'Features',
  'productboard-users': 'Contributors',
  'productboard-notes': 'Feedback notes',
  'productboard-note-links': 'Note-to-feature links',
  'productboard-cards': 'Portal cards',
  'productboard-votes': 'Portal votes',
  'productboard-response': 'API response metadata',
  'productboard-unsupported': 'Unsupported hierarchy rows',
}

export const importKindLabel = (kind: string) => Object.hasOwn(kindLabels, kind) ? kindLabels[kind] : kind

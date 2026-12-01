export const productboardKinds = [
  'productboard-products', 'productboard-components', 'productboard-features',
  'productboard-hierarchy', 'productboard-users', 'productboard-notes',
  'productboard-cards', 'productboard-votes',
] as const

export type ProductboardKind = typeof productboardKinds[number]
export const productboardVersions = ['productboard-csv', 'productboard-api-v1'] as const

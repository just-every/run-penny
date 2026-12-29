/** A merged request keeps the evidence it brought. The surviving request shows
 * that link without owning it, and only its original request can remove it. */
export interface LinkOrigin { id: string; slug: string; title: string }
export interface EvidenceLink {
  target: 'request' | 'bet'
  targetId: string
  label: string
  stance: 'supporting' | 'contradicting'
  /** Only on a link that merged requests supply. own says whether this request has a link of its own too. */
  inheritedFrom?: LinkOrigin[]
  own?: boolean
}

export function originNames(origins: readonly LinkOrigin[]) {
  const names = origins.slice(0, 3).map(origin => `“${origin.title}”`)
  if (origins.length > 3) names.push(`${origins.length - 3} more`)
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
}
export const wayOut = (count = 1) => count > 1
  ? 'unmerge those requests in Moderation, reload Feedback, then unlink the item from each.'
  : 'unmerge that request in Moderation, reload Feedback, then unlink the item from it.'
/** Origins are left out for a caller who may not read requests. */
export const refusedUnlinkMessage = (origins?: readonly LinkOrigin[]) => origins?.length
  ? `This link comes from ${originNames(origins)}, merged into this request. Nothing was saved. To remove the link, ${wayOut(origins.length)}`
  : `This link comes from a request merged into this one. Nothing was saved. To remove the link, ${wayOut()}`
export const remainingLinkMessage = (origins: readonly LinkOrigin[], named = true) =>
  `Saved. The link saved on this request was removed. The link from ${named ? originNames(origins) : 'a merged request'} remains. To remove it too, ${wayOut(origins.length)}`

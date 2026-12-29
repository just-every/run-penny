import { useState } from 'react'
import { LoopForm } from '@/core/app/ui/loop-form'
import { insetPanelClass, textLinkClass } from '@/core/ui/app/classes'
import { WorkspaceLink } from '@/core/features/workspace/ui/workspace-link'
import { originNames, wayOut, type EvidenceLink } from '../inherited-link'

/** Only the original request can give up this link, so the way there replaces the button. */
function InheritedLink({ link, notice }: { link: EvidenceLink; notice?: string }) {
  const origins = link.inheritedFrom ?? []
  return <section aria-label={`${link.label} · ${link.stance}`} className={`${insetPanelClass} space-y-3 p-4 break-words sm:p-5`}>
    <h3 className="text-lg font-bold text-penny-ink sm:text-xl">{link.label} · {link.stance}</h3>
    {notice ? <p role="status" className="text-sm font-semibold text-penny-ink">{notice}</p>
      : <p className="text-sm">This link comes from {origins.length > 1 ? 'requests' : 'a request'} merged into this one, so it cannot be unlinked here. To remove it, {wayOut(origins.length)}</p>}
    <ul className="space-y-1 text-sm">{origins.map(origin => <li key={origin.id}>
      <WorkspaceLink className={textLinkClass} href={`/app/moderation?item=${encodeURIComponent(origin.id)}#request-${encodeURIComponent(origin.slug)}`}>Review {origin.title} in Moderation</WorkspaceLink>
    </li>)}</ul>
  </section>
}

export function EvidenceLinks({ links, action, onSaved }: { links: EvidenceLink[]; action: string; onSaved: () => void }) {
  // The unlink form gives way to the link that remains. Keep its answer in view.
  const [saved, setSaved] = useState<{ targetId: string; notice?: string }>()
  return links.map(link => {
    const inherited = link.inheritedFrom?.length ? link.inheritedFrom : null
    if (inherited && !link.own) return <InheritedLink key={`${link.target}:${link.targetId}`} link={link} notice={saved?.targetId === link.targetId ? saved.notice : undefined} />
    return <LoopForm key={`${link.target}:${link.targetId}`} title={`${link.label} · ${link.stance}`} action={action} method="DELETE" submit="Unlink"
      onSaved={({ notice }) => { setSaved({ targetId: link.targetId, notice }); onSaved() }} transform={() => ({ target: link.target, targetId: link.targetId })}>
      <span className="text-sm">{inherited ? `Unlink removes only the link saved on this request. The link from ${originNames(inherited)} remains while merged here. ` : null}The original evidence is preserved.</span>
    </LoopForm>
  })
}

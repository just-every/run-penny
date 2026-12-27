import { Link } from '@tanstack/react-router'
import type { PublicRoadmapItem } from '@/core/shared/api/public'
import { dataLabelClass, textLinkClass } from '@/core/features/portal/ui/portal-classes'

export function RoadmapReleases({ item }: { readonly item: PublicRoadmapItem }) {
  const { releases } = item
  if (!releases?.length) return null
  return (
    <div className="mt-4 border-t border-penny-line pt-3">
      <p className={`${dataLabelClass} print:break-after-avoid`}>Released in</p>
      <ul className="mt-2 space-y-1">
        {releases.map(({ slug, title }) => (
          <li key={slug} className="min-w-0 print:break-inside-avoid">
            <Link
              to="/portal/updates/$releaseSlug"
              params={{ releaseSlug: slug }}
              className={`${textLinkClass} flex min-h-11 min-w-0 flex-col justify-center gap-1 py-1 text-sm font-medium [overflow-wrap:anywhere]`}
            >
              <span>{title}</span>
              <span className="font-mono text-xs font-normal text-penny-muted">{slug}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

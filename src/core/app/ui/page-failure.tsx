import { HeadContent, Scripts, useLocation, useMatches } from '@tanstack/react-router'
import { BrandRoot } from '@/core/ui/app/BrandRoot'
import { Wordmark } from '@/core/ui/app/Wordmark'
import { primaryButtonClass } from '@/core/ui/app/classes'
import { useCompanyName } from './use-company-name'
import { OperatorPageHeader } from './operator-page-header'
import { OperatorCard } from './operator-primitives'
import branding from '@/branding.json'

const title = 'This page did not load.', kept = 'Nothing you saved was changed. Wait a minute, then try again.'
/** A plain link: it asks the server again, also when the page's scripts did not load. */
const Retry = () => <a href={useLocation({ select: location => location.pathname + location.searchStr })} className={primaryButtonClass}>Try again</a>

function FullPage({ name }: { name: string }) {
  const operator = useLocation({ select: location => location.pathname === '/app' || location.pathname.startsWith('/app/') })
  return <BrandRoot><main className="grid min-h-svh place-items-center px-4 py-12 text-center sm:px-6"><div className="max-w-xl">
    <p><Wordmark name={name} /></p>
    <h1 className="mt-10 text-[34px] leading-[1.02] font-extrabold text-balance text-penny-ink sm:text-[42px]">{title}</h1>
    <p className="mt-5 mb-8 leading-7 text-penny-muted">{kept} {operator ? <Operator /> : 'If it keeps failing, tell the team.'}</p>
    <Retry />
  </div></main></BrandRoot>
}
const Operator = () => <>If it keeps failing, open <a href="/health" className="underline">/health</a>: it names the part that needs attention.</>
const NamedPage = () => <FullPage name={useCompanyName()} />

/** What a person reads when a page's data could not be read. The error itself is never shown: it is in the log. */
export function PageFailure() {
  const inWorkspace = useMatches({ select: matches => matches.some(match => match.routeId === '/app' && match.status === 'success') })
  if (!inWorkspace) return <NamedPage />
  return <><OperatorPageHeader eyebrow="Operator workspace" title={title}>{kept} <Operator /></OperatorPageHeader><OperatorCard className="mt-8 px-5 py-8 text-center sm:py-10"><Retry /></OperatorCard></>
}

/** The same for the frame around every page: it has no company name yet and writes the whole document itself. */
export function RootFailure() {
  return <html lang="en"><head><HeadContent /></head><body><FullPage name={branding.name} /><Scripts /></body></html>
}

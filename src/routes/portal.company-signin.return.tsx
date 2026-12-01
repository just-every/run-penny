import { createFileRoute } from '@tanstack/react-router'
import { publicLandingConfig } from '@/core/app/extension-config'
import { CompanySignInReturn } from '@/core/features/auth/ui/company-signin-return'

export const Route = createFileRoute('/portal/company-signin/return')({
  validateSearch: (search): { companyState?: string } => typeof search.companyState === 'string' ? { companyState: search.companyState } : {},
  component: function CompanySignInCallback() {
    const { companyState } = Route.useSearch()
    return <CompanySignInReturn content={publicLandingConfig} state={companyState ?? ''} />
  },
})

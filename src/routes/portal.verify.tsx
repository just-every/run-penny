import { createFileRoute } from '@tanstack/react-router'
import { publicLandingConfig } from '@/core/app/extension-config'
import { VerifyRequester } from '@/core/features/auth/ui/verify-requester'
import { CompanySignInReturn } from '@/core/features/auth/ui/company-signin-return'

export const Route = createFileRoute('/portal/verify')({
  validateSearch: (search): { companyState?: string } => typeof search.companyState === 'string' ? { companyState: search.companyState } : {},
  component: function RequesterVerification() {
    const { companyState } = Route.useSearch()
    return companyState === undefined ? <VerifyRequester content={publicLandingConfig} /> : <CompanySignInReturn key={companyState} content={publicLandingConfig} state={companyState} />
  },
})

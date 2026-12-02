import { useLoaderData } from '@tanstack/react-router'

export function useCompanyName() {
  return useLoaderData({ from: '__root__', select: data => data.companyName })
}

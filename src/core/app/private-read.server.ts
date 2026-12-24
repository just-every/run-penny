import { isNotFound } from '@tanstack/react-router'
import { failureSummary } from './failure-log'

/** The only words a failed page read may say. */
export class PageReadFailure extends Error {
  constructor() { super('This page did not load.') }
}

/** A loader's error is written into the page and into the answer of a client-side navigation, message included. So a
 * read hands the router its redirects and this fixed error, never a store's own words. The log names the read. */
export async function privateRead<T>(read: 'page_frame' | 'public_page' | 'operator_page', work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (error) {
    if (error instanceof Response || isNotFound(error)) throw error
    console.error('Penny page read failed', JSON.stringify({ read, ...failureSummary(error) }))
    throw new PageReadFailure()
  }
}

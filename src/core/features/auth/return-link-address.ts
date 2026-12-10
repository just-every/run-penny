/** A return-link customer's placeholder address, in the reserved `.invalid` domain (RFC 2606) that no mail reaches.
 * Shared by the server and the operator screens, which show it as "no email" rather than as an address. */
export const returnLinkDomain = 'return-link.invalid'
export function isReturnLinkEmail(email: string): boolean { return email.toLowerCase().endsWith(`@${returnLinkDomain}`) }
export function requesterEmailLabel(email: string): string { return isReturnLinkEmail(email) ? 'No email · posted with a return link' : email }

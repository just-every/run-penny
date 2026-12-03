// Base's owner mail proof (operator-auth mail-proof.mjs). Kept apart from public-paths, which reads seed.json,
// so operator auth stays importable from a checkout's runtime files alone.
export const ownerMailProofPath = '/auth/rer-mail-proof'

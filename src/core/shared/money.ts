export function recurringRevenueDollars(value: number | string): `${number}` {
  const cents = BigInt(value)
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}` as `${number}`
}

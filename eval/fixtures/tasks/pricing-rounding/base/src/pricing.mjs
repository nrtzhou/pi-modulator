export function applyDiscount(amountCents, percentOff) {
  return amountCents - (amountCents * percentOff) / 100;
}

export function buildCartResponse(cart) {
  const total = cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return { id: cart.id, total, currency: cart.currency };
}

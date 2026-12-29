export function buildCartResponse(cart) {
  const amount = cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return { id: cart.id, amount, currency: cart.currency };
}

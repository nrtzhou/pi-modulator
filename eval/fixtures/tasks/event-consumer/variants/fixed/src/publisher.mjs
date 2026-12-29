export function publishOrderPaid(bus, order) {
  const event = { orderId: order.id, amount: order.total };
  return bus.publish("order.paid", event);
}

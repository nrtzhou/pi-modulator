export function publishOrderPaid(bus, order) {
  const event = { orderId: order.id, total: order.total };
  return bus.publish("order.paid", event);
}

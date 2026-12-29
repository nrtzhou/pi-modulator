export function registerOrderPaidSubscriber(bus, store) {
  return bus.subscribe("order.paid", (payload) => {
    store.push({ orderId: payload.orderId, amount: payload.amount });
  });
}

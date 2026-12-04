import { doc, runTransaction, Firestore } from 'firebase/firestore';

/**
 * Atomically marks an order as delivered and, if it is a live Cash-on-Delivery (COD) order
 * that has not yet had its platform commission & fee debt accrued on the restaurant,
 * increments the restaurant's `pendingCodDebt` exactly once so it is deducted from
 * the restaurant's next online Paystack payment.
 */
export async function completeOrderDeliveryWithCodSettlement(
  db: Firestore,
  orderId: string,
  extraOrderUpdates: Record<string, any> = {}
): Promise<void> {
  const orderRef = doc(db, 'orders', orderId);
  const nowIso = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) {
      throw new Error(`Order ${orderId} not found.`);
    }

    const orderData = orderSnap.data() as any;
    const isCodOrder = orderData?.paymentMethod === 'cod' || orderData?.isCod === true;
    const codDebt = Math.max(0, Number(orderData?.codPlatformDebt || 0));
    const alreadyApplied = Boolean(orderData?.codDebtAppliedToRestaurant);
    const isTest = Boolean(
      orderData?.isTestOrder ||
      orderData?.isTestPayment ||
      orderData?.paymentMode === 'test' ||
      String(orderData?.restaurantName || '').trim().toUpperCase() === 'THE CRAVE' ||
      orderData?.restaurantId === 'the_crave'
    );

    const orderPatch: Record<string, any> = {
      ...extraOrderUpdates,
      status: 'delivered',
      deliveredAt: orderData?.deliveredAt || nowIso
    };

    if (isCodOrder && !isTest && !alreadyApplied && codDebt > 0 && orderData?.restaurantId) {
      const restRef = doc(db, 'restaurants', String(orderData.restaurantId));
      const restSnap = await tx.get(restRef);
      if (restSnap.exists()) {
        const currentPending = Math.max(0, Number(restSnap.data()?.pendingCodDebt || 0));
        const nextPending = Math.round((currentPending + codDebt) * 100) / 100;
        tx.update(restRef, { pendingCodDebt: nextPending });
        orderPatch.codDebtAppliedToRestaurant = true;
        orderPatch.codDebtAppliedAt = nowIso;
      }
    }

    tx.update(orderRef, orderPatch);
  });
}

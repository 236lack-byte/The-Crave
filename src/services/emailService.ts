import { Order } from '../types';

export const sendOrderReceipt = async (order: Order) => {
  try {
    const response = await fetch('/api/send-receipt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: order.id,
        customerEmail: order.customerEmail,
        customerName: order.customerName,
        totalAmount: order.totalAmount,
        items: order.items,
        paymentMethod: order.paymentMethod
      }),
    });

    if (!response.ok) {
      throw new Error('Failed to send receipt');
    }

    return await response.json();
  } catch (error) {
    console.error('Error in sendOrderReceipt:', error);
    // We don't want to throw error to the user if the receipt fails
    // as the order is already placed.
    return null;
  }
};

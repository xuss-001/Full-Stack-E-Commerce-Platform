import { SHIPPING_RATE } from "../constants";

export function calculateShippingFee(subtotal: number): number {
  return subtotal * SHIPPING_RATE;
}

export function calculateTotalWithShipping(subtotal: number): number {
  return subtotal + calculateShippingFee(subtotal);
}

export function formatShippingLabel(): string {
  return `Shipping (${(SHIPPING_RATE * 100).toFixed(0)}%)`;
}

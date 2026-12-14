import type { PlaceOrderResponse } from './checkout';

/**
 * Placement → confirmation handoff (T8.05).
 *
 * The delivery code exists exactly once: in the 201 placement
 * response (only its HMAC is stored server-side, phase4-notes
 * §7.2). It must reach the confirmation page without ever being
 * persisted — not localStorage, not sessionStorage, not the URL
 * (URLs land in history, logs and shared links). So the response
 * is handed over in module memory: client-side navigation keeps
 * it, a refresh loses it, and the confirmation page then falls
 * back to `GET /me/orders/{id}` and says plainly that the code
 * cannot be shown again.
 */
const placed = new Map<string, PlaceOrderResponse>();

export function rememberPlacement(response: PlaceOrderResponse): void {
  placed.set(response.id, response);
}

export function recallPlacement(orderId: string): PlaceOrderResponse | null {
  return placed.get(orderId) ?? null;
}

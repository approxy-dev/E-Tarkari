/**
 * Modal focus trap (T8.08, closing the T8.05 drawer note): while the cart
 * drawer is open, Tab/Shift+Tab cycle inside the dialog instead of
 * escaping into the page behind the overlay, and closing returns focus
 * to the element that opened it.
 *
 * The decision logic is pure/duck-typed so it is unit-testable without a
 * DOM environment (the web package has none — see the Playwright decision
 * in phase8-notes §8): the drawer passes its dialog element and the real
 * keyboard event; tests pass fakes with the same shape.
 */

/** Elements that can hold keyboard focus inside a dialog. */
export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The slice of an element the trap needs (real DOM nodes satisfy it). */
export interface FocusableLike {
  focus: () => void;
  tabIndex?: number;
  disabled?: boolean;
  /** `null` when hidden via `display:none` ancestors (real DOM only). */
  offsetParent?: unknown;
  getClientRects?: () => { length: number };
}

export interface TrapContainerLike {
  querySelectorAll: (selector: string) => ArrayLike<FocusableLike>;
}

export interface TrapKeyEventLike {
  key: string;
  shiftKey: boolean;
  preventDefault: () => void;
}

/**
 * Next index when Tab wraps inside a list of `total` focusables.
 * `current` is the focused element's index, or -1 when focus is outside
 * the list (e.g. it escaped, or the dialog just opened): Tab then lands
 * on the first element, Shift+Tab on the last — focus is pulled back in
 * rather than left behind the overlay.
 */
export function nextTrapIndex(current: number, total: number, shiftKey: boolean): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) return shiftKey ? total - 1 : 0;
  return shiftKey ? (current - 1 + total) % total : (current + 1) % total;
}

/** Focusable, visible, enabled descendants of the dialog, in tab order. */
export function focusableElements(container: TrapContainerLike): FocusableLike[] {
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.disabled) return false;
    if (element.tabIndex !== undefined && element.tabIndex < 0) return false;
    // Hidden elements (display:none) have no client rects; fakes in tests
    // omit the method and count as visible.
    if (element.getClientRects && element.getClientRects().length === 0) return false;
    return true;
  });
}

/**
 * Handles one keydown for the trap. Returns true when the key was a Tab
 * the trap consumed (focus moved / would escape): the caller does nothing
 * else. A Tab in the middle of the dialog is left to the browser (natural
 * order, including radio-group arrow behaviour) — only the wrap points
 * and focus-outside-the-dialog are intercepted.
 */
export function handleTrapKeyDown(
  container: TrapContainerLike,
  event: TrapKeyEventLike,
  activeElement: unknown,
): boolean {
  if (event.key !== 'Tab') return false;
  const focusables = focusableElements(container);
  if (focusables.length === 0) {
    // Nothing to focus: keep Tab from escaping behind the overlay.
    event.preventDefault();
    return true;
  }
  const current = focusables.indexOf(activeElement as FocusableLike);
  const atWrapPoint = event.shiftKey ? current <= 0 : current === focusables.length - 1;
  if (current !== -1 && !atWrapPoint) return false;
  event.preventDefault();
  const next = focusables[nextTrapIndex(current, focusables.length, event.shiftKey)];
  next?.focus();
  return true;
}

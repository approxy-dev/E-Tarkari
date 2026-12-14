import { describe, expect, it, vi } from 'vitest';
import {
  focusableElements,
  handleTrapKeyDown,
  nextTrapIndex,
  type FocusableLike,
  type TrapContainerLike,
} from './focus-trap';

/**
 * Drawer focus trap (T8.08): Tab wraps at both ends, Shift+Tab wraps
 * backwards, focus outside the dialog is pulled back in, middle-of-list
 * Tab is left to the browser, and disabled/hidden controls never enter
 * the cycle. Fakes stand in for DOM nodes (no DOM test environment).
 */
function fakeElement(overrides: Partial<FocusableLike> = {}): FocusableLike {
  return { focus: vi.fn(), tabIndex: 0, ...overrides };
}

function containerOf(elements: FocusableLike[]): TrapContainerLike {
  return { querySelectorAll: () => elements };
}

function tabEvent(shiftKey = false) {
  return { key: 'Tab', shiftKey, preventDefault: vi.fn() };
}

describe('nextTrapIndex', () => {
  it('wraps forward and backward', () => {
    expect(nextTrapIndex(0, 3, false)).toBe(1);
    expect(nextTrapIndex(2, 3, false)).toBe(0);
    expect(nextTrapIndex(0, 3, true)).toBe(2);
    expect(nextTrapIndex(2, 3, true)).toBe(1);
  });

  it('pulls outside focus to the first (Tab) or last (Shift+Tab) element', () => {
    expect(nextTrapIndex(-1, 3, false)).toBe(0);
    expect(nextTrapIndex(-1, 3, true)).toBe(2);
    expect(nextTrapIndex(0, 0, false)).toBe(-1);
  });
});

describe('focusableElements', () => {
  it('drops disabled, tabindex=-1 and hidden elements', () => {
    const visible = fakeElement();
    const elements = [
      visible,
      fakeElement({ disabled: true }),
      fakeElement({ tabIndex: -1 }),
      fakeElement({ getClientRects: () => ({ length: 0 }) }),
    ];
    expect(focusableElements(containerOf(elements))).toEqual([visible]);
  });
});

describe('handleTrapKeyDown', () => {
  it('wraps Tab from the last element to the first', () => {
    const elements = [fakeElement(), fakeElement(), fakeElement()];
    const event = tabEvent();
    expect(handleTrapKeyDown(containerOf(elements), event, elements[2])).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(elements[0]?.focus).toHaveBeenCalledOnce();
  });

  it('wraps Shift+Tab from the first element to the last', () => {
    const elements = [fakeElement(), fakeElement(), fakeElement()];
    const event = tabEvent(true);
    expect(handleTrapKeyDown(containerOf(elements), event, elements[0])).toBe(true);
    expect(elements[2]?.focus).toHaveBeenCalledOnce();
  });

  it('leaves middle-of-dialog Tab to the browser', () => {
    const elements = [fakeElement(), fakeElement(), fakeElement()];
    const event = tabEvent();
    expect(handleTrapKeyDown(containerOf(elements), event, elements[0])).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(elements[1]?.focus).not.toHaveBeenCalled();
  });

  it('pulls escaped focus back into the dialog', () => {
    const elements = [fakeElement(), fakeElement()];
    const outside = fakeElement();
    expect(handleTrapKeyDown(containerOf(elements), tabEvent(), outside)).toBe(true);
    expect(elements[0]?.focus).toHaveBeenCalledOnce();
    expect(handleTrapKeyDown(containerOf(elements), tabEvent(true), outside)).toBe(true);
    expect(elements[1]?.focus).toHaveBeenCalledOnce();
  });

  it('swallows Tab when the dialog has nothing focusable, ignores other keys', () => {
    const event = tabEvent();
    expect(handleTrapKeyDown(containerOf([]), event, null)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    const escape = { key: 'Escape', shiftKey: false, preventDefault: vi.fn() };
    expect(handleTrapKeyDown(containerOf([fakeElement()]), escape, null)).toBe(false);
    expect(escape.preventDefault).not.toHaveBeenCalled();
  });
});

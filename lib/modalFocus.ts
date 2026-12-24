export const MODAL_FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

type FocusCandidate = Pick<HTMLElement,
  'closest' | 'focus' | 'getAttribute' | 'getClientRects' | 'tagName'>;

type FocusContainer = Pick<HTMLElement, 'querySelectorAll'>;

export function getModalFocusableElements(container: FocusContainer): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE_SELECTOR))
    .filter((element: FocusCandidate) => {
      const closedDetails = element.closest('details:not([open])');
      return (
        element.getAttribute('aria-hidden') !== 'true'
        && element.getClientRects().length > 0
        && (!closedDetails || element.tagName === 'SUMMARY')
      );
    });
}

export function getModalTabWrapTarget<T>(
  focusableElements: T[],
  activeElement: T | null,
  shiftKey: boolean,
): T | null {
  const first = focusableElements[0];
  const last = focusableElements[focusableElements.length - 1];
  if (!first || !last) return null;
  if (activeElement === null || !focusableElements.includes(activeElement)) {
    return shiftKey ? last : first;
  }
  if (shiftKey && activeElement === first) return last;
  if (!shiftKey && activeElement === last) return first;
  return null;
}

/**
 * 視窗旁邊還有要一起操作的區塊時（例：甜點目錄上方的購物列），Tab 依序走過每一組再繞回來。
 * 組內的移動交給瀏覽器，只在每組的頭尾決定下一站；只有一組時等於 getModalTabWrapTarget。
 */
export function getModalGroupTabTarget<T>(
  groups: T[][],
  activeElement: T | null,
  shiftKey: boolean,
): T | null {
  const filled = groups.filter((group) => group.length > 0);
  const index = activeElement === null ? -1 : filled.findIndex((group) => group.includes(activeElement));
  if (index === -1) return getModalTabWrapTarget(filled.flat(), activeElement, shiftKey);
  const group = filled[index];
  if (shiftKey) {
    const previous = filled[(index - 1 + filled.length) % filled.length];
    return activeElement === group[0] ? previous[previous.length - 1] : null;
  }
  return activeElement === group[group.length - 1] ? filled[(index + 1) % filled.length][0] : null;
}

export function isModalDismissKey(key: string): boolean {
  return key === 'Escape';
}

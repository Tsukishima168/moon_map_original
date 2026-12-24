import React, { useEffect, useRef } from 'react';
import { getModalFocusableElements, getModalGroupTabTarget, isModalDismissKey } from '../lib/modalFocus';

interface ModalCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** 讀屏軟體唸出的視窗名稱 */
  label: string;
  onClose: () => void;
  /** 打開視窗的按鈕會跟著消失時（例：底部訂購列），關閉後改把焦點還給這個元素 */
  returnFocusSelector?: string;
  /** 視窗開著時仍浮在上面、要能用 Tab 走到的區塊（例：購物列）。有這個就不宣告 aria-modal，讀屏才讀得到它。 */
  companionSelector?: string;
}

// 目前開著的視窗，最後開的在最上面；只有最上面那個回應鍵盤。
const openCards: HTMLElement[] = [];

/**
 * 所有彈出視窗共用的卡片：打開時焦點移進來、Tab 留在裡面、Esc 關閉、關閉後焦點還給原本的按鈕。
 * 開關由外層決定（開才掛載），外觀沿用傳入的 className／style。
 */
export default function ModalCard({ label, onClose, returnFocusSelector, companionSelector, className = 'modal-card', children, ...rest }: ModalCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openCards.push(card);
    if (!card.contains(document.activeElement)) card.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (openCards[openCards.length - 1] !== card) return;
      // 選字中的 Esc、已被月曆等元件處理掉的按鍵，都不關視窗
      // （Safari 選字時 isComposing 是 false，只能靠 keyCode 229 辨認）
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (isModalDismissKey(event.key)) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const companion = companionSelector ? document.querySelector<HTMLElement>(companionSelector) : null;
      const groups = [getModalFocusableElements(card), companion ? getModalFocusableElements(companion) : []];
      const target = getModalGroupTabTarget(groups, active, event.shiftKey);
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const idx = openCards.indexOf(card);
      if (idx !== -1) openCards.splice(idx, 1);
      const target = opener?.isConnected && opener !== document.body
        ? opener
        : returnFocusSelector ? document.querySelector<HTMLElement>(returnFocusSelector) : null;
      target?.focus({ preventScroll: true });
    };
  }, [returnFocusSelector, companionSelector]);

  return (
    <div
      {...rest}
      ref={cardRef}
      role="dialog"
      aria-modal={companionSelector ? undefined : 'true'}
      aria-label={label}
      tabIndex={-1}
      className={className}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}

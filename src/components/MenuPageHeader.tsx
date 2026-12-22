import { CONFIG } from '../config/site';

type MenuPageHeaderProps = { pickupHint: string; onBrowse?: () => void };

export const MenuPageHeader = ({ pickupHint, onBrowse }: MenuPageHeaderProps) => (
  <header className="season04-menu-header">
    <div className="season04-menu-art" aria-hidden="true">
      <picture>
        <source media="(max-width: 519px)" srcSet="/assets/season-04/pause-mobile.avif" type="image/avif" />
        <source media="(max-width: 519px)" srcSet="/assets/season-04/pause-mobile.webp" type="image/webp" />
        <source srcSet="/assets/season-04/pause-desktop.avif" type="image/avif" />
        <img src="/assets/season-04/pause-desktop.webp" alt="" decoding="async" fetchPriority="high" />
      </picture>
    </div>
    <div className="season04-menu-copy">
      <div>
        <span className="font-mono season04-menu-kicker">DESSERT MENU · SEASON 04</span>
        <h1>甜點目錄</h1>
        <p>選好口味與規格，再到 LINE 確認預訂。今天想帶走？請先打電話或用 LINE 問店員現貨。</p>
        <p className="season04-menu-info">
          {CONFIG.LINKS.address_text}<br />
          {CONFIG.LINKS.hours_text}<br />
          <a href={CONFIG.LINKS.phone_url} style={{ textDecoration: 'underline', whiteSpace: 'nowrap', padding: '15px 0', position: 'relative' }}>電話 {CONFIG.LINKS.phone_text}</a><br />
          {pickupHint}
        </p>
      </div>
      <div className="menu-entry-actions">
        {onBrowse && <button type="button" onClick={onBrowse}>直接看甜點 ↓</button>}
        <a href="/">回首頁</a>
      </div>
    </div>
  </header>
);

import React from 'react';
import { CONFIG, MONO_FONT_STACK } from '../src/config/site';

interface OrderSendStepsProps {
  /** 手機：LINE 會自動帶入訊息，只剩按傳送。電腦：要先複製、再貼上。 */
  mobile: boolean;
  message: string;
  lineUrl: string;
  onCopy: () => void;
}

const COLORS = CONFIG.BRAND_COLORS;

const cardStyle: React.CSSProperties = { padding: '20px', borderRadius: '12px', marginBottom: '20px', background: '#f8f8f8' };
const titleStyle: React.CSSProperties = { margin: '0 0 12px', fontSize: '1rem', fontWeight: 700, lineHeight: 1.6, color: COLORS.emotionBlack };
const hintStyle: React.CSSProperties = { margin: '12px 0 0', fontSize: '0.85rem', lineHeight: 1.7, color: COLORS.grayText, textWrap: 'pretty' };

/** 訂單存好之後，客人還要自己在 LINE 按傳送；這裡只負責把那一步講清楚。 */
export function OrderSendSteps({ mobile, message, lineUrl, onCopy }: OrderSendStepsProps) {
  const send = (
    <div style={{ ...cardStyle, background: COLORS.creamWhite, border: `2px solid ${COLORS.forestGold}` }}>
      {!mobile && <p style={titleStyle}>2. 貼到月島的 LINE，按「傳送」</p>}
      <a
        href={lineUrl}
        {...(mobile ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
        className="btn-primary"
        style={{ width: '100%', minHeight: '48px', display: 'block', textAlign: 'center', background: 'var(--c-line-brand)', color: 'white', textDecoration: 'none', padding: '12px' }}
      >
        {mobile ? '打開 LINE，按「傳送」 ↗' : '打開月島的 LINE ↗'}
      </a>
      <p style={hintStyle}>
        {mobile ? '訊息會自動帶入。已經傳送的話，關掉這個視窗就好。' : '已經傳送的話，關掉這個視窗就好。'}
      </p>
    </div>
  );

  const copy = (
    <div style={cardStyle}>
      <p style={titleStyle}>{mobile ? 'LINE 裡沒有文字？複製再貼上' : '1. 複製訂單訊息'}</p>
      <button
        type="button"
        onClick={onCopy}
        className="btn-primary"
        style={{
          width: '100%', minHeight: '48px', marginBottom: '15px',
          ...(mobile
            ? { background: '#fff', color: COLORS.forestDeep, border: `1px solid ${COLORS.forestDeep}` }
            : { background: COLORS.forestDeep, color: COLORS.creamWhite }),
        }}
      >
        複製訂單訊息
      </button>
      <div style={{ background: 'white', padding: '15px', borderRadius: '8px', fontSize: '0.75rem', maxHeight: mobile ? '120px' : '200px', overflowY: 'auto', whiteSpace: 'pre-wrap', fontFamily: MONO_FONT_STACK, border: '1px solid #ddd' }}>
        {message}
      </div>
    </div>
  );

  return mobile ? <>{send}{copy}</> : <>{copy}{send}</>;
}

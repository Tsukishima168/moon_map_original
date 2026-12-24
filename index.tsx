import { useMemberBalance } from "./lib/useMemberBalance";
import StoreVisitProofPanel from './components/StoreVisitProofPanel';

import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import LazyPickupDatePicker from './components/LazyPickupDatePicker';
import ModalCard from './components/ModalCard';
import KiwimuUniverseRail, { readSupabaseLoginStatus } from './components/KiwimuUniverseRail';
import './styles/kiwimu-universe.css';
import './styles/window-plan.css';
import './styles/forest-a11y.css';
import './styles/hidden-seal.css';
import { supabase } from './lib/supabase';
import { openPassportLogin, PASSPORT_AUTH_COMPLETE_EVENT } from './lib/authStorage';
import { buildFromUrl, safeGaParams, trackEvent, trackOutboundClick, trackUtmLanding } from './lib/crossSiteTracking';
import { trackUserEvent } from './lib/eventTracker';
import { claimOrder, forgetOrderClaim, rememberOrderClaim, takeOrderClaim } from './lib/order-claim-client';
import { getOrderAttribution, syncAttributionFromUrl } from './lib/attribution';
import {
  PRICE_UPDATED_NOTICE,
  buildDiscordOrderPayload,
  buildGaPurchasePayload,
  buildLineOrderMessage,
  getPickupTimeSlots,
  parseCartUnitPrice,
  resolveMapOrderOutcome,
  REPEATED_ORDER_NOTICE,
  shouldRetryMapOrder,
  CHECKOUT_FIELD_LABELS,
  listCheckoutErrorFields,
  normalizeTwMobile,
  validateCheckoutForm,
  type CheckoutField,
  type CheckoutFieldErrors,
} from './lib/map-order-client';
import {
  attachMenuItemIds,
  sortPricesSmallToLarge,
  getMenuCatalogEntry,
  hasRenderableMenu,
  type MenuCategory,
  type MenuItemId,
} from './lib/menu-shared';
import { trackMetaEvent } from './lib/meta-pixel';
import { getEffectiveMaxAdvanceDays, getEffectiveMinAdvanceDays, isPickupDateSelectable } from './lib/pickup-closure';
import { STORE_LOCATION, STORE_RADIUS_METERS, distanceMeters } from './lib/store-location';
import { CONFIG, MONO_FONT_STACK } from './src/config/site';
import { SPOTIFY_PLAYLISTS } from './src/config/playlists';
import { MENU_CURATION_NOTES } from './src/config/menuCuration';
import { WALLPAPERS, cloudinaryResize } from './src/config/wallpapers';
import { FORTUNES } from './src/config/fortunes';
import { STATE_DATA } from './src/config/states';
import { MBTI_DESSERT_MAPPING } from './src/config/mbtiMapping';
import { EASTER_EGGS } from './src/config/easterEggs';
import { APP_STYLES } from './src/styles/appStyles';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { HeroArt } from './src/components/HeroArt';
import { MenuPageHeader } from './src/components/MenuPageHeader';

type MbtiApiRecommendation = {
  mbtiType: string;
  primaryItemId: string | null;
  primaryItemName: string | null;
  primaryItemDbId: string | null;
  primaryItemDescription: string | null;
  soulDessertName: string | null;
  linkageType: string | null;
};

type MbtiDisplayRecommendation = {
  personality: string;
  recommendedItemIds: string[];
  reason: string;
  primaryItemId: string | null;
};

type MoonMapWindow = Window & {
  __MOON_MAP_INITIAL_SEARCH__?: string;
};

type CartItem = {
  name: string;
  spec: string;
  price: string;
  count: number;
};

const getInitialUrlSearch = () => {
  if (typeof window === 'undefined') {
    return '';
  }

  return (window as MoonMapWindow).__MOON_MAP_INITIAL_SEARCH__ || window.location.search;
};

// Keep known browser guidance; provider diagnostics do not belong in public notices.
const getPassportLoginErrorMessage = ({ message }: { message?: string }) => {
  if (message === '登入視窗被瀏覽器阻擋，正在改用整頁登入…' ||
      message === '登入視窗已關閉，請再試一次。') return message;
  return '登入暫時無法完成，請確認網路後重試。';
};

// In-store badge (GPS) config
const STORE_BADGE_REWARD_ID = 'store_visit_2026_q1';
const STORE_BADGE_CODE_KEY = 'moonmoon_store_visit_code';
const PENDING_REWARD_CLAIM_KEY = 'moonmoon_pending_reward_claim';

// -- Fortune Slip (心情展籤) System --
const FORTUNE_DATE_KEY = 'moonmoon_fortune_date';
const FORTUNE_RESULT_KEY = 'moonmoon_fortune_result';

function getTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function getTodayFortune(): { level: string; text: string } | null {
  try {
    if (localStorage.getItem(FORTUNE_DATE_KEY) === getTodayKey()) {
      const s = localStorage.getItem(FORTUNE_RESULT_KEY);
      if (s) return JSON.parse(s);
    }
  } catch { /* */ }
  return null;
}
function drawAndSaveFortune(): { level: string; text: string } {
  const existing = getTodayFortune();
  if (existing) return existing;
  const drawn = FORTUNES[Math.floor(Math.random() * FORTUNES.length)];
  localStorage.setItem(FORTUNE_DATE_KEY, getTodayKey());
  localStorage.setItem(FORTUNE_RESULT_KEY, JSON.stringify(drawn));
  return drawn;
}

// --- SUPABASE STORAGE (圖床，與 Dessert-Booking 共用 menu-images bucket) ---
const supabaseUrl = typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL;
const MENU_IMAGES_BASE = supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/menu-images` : '';

/** 解析菜單圖片 URL：支援完整 URL 或檔名/路徑，自動接上 Supabase Storage */
function getMenuImageUrl(img: string | null | undefined): string | null {
  if (!img) return null;
  if (img.startsWith('http')) return img;
  const path = img.replace(/^\/?menu-images\/?/, '');
  return MENU_IMAGES_BASE ? `${MENU_IMAGES_BASE}/${path}` : img;
}

const VERIFIED_MENU_IMAGE_KEYS: Record<string, string | null> = {
  "經典提拉米蘇": "classic_tiramisu.webp",
  "烤焦糖布丁摩卡米蘇": "pudding_mocha_tiramisu.webp",
  "小山園抹茶米蘇": "matcha_tiramisu.webp",
  "日本柚子蘋果乳酪米蘇": "yuzu_apple_cheese_tiramisu.webp",
  "奶酒提拉米蘇": "baileys_tiramisu.webp",
  "原味巴斯克": "classic_basque.webp",
  "檸檬巴斯克": "lemon_basque.webp",
  "鹹蛋黃巴斯克": "saltedegg_basque.webp",
  "莓果巧克力戚風蛋糕": "berry_chocolate_chiffon.webp",
  "烤焦糖布丁戚風蛋糕": "caramel_pudding_chiffon.webp",
  "伯爵綠葡萄戚風蛋糕": null,
  "巧克力草莓莓果戚風蛋糕": "strawberry_chocolate_berry_chiffon.webp",
  "十勝草莓莓果戚風蛋糕": "strawberry_berry_chiffon.webp",
  "北海道十勝低糖原味千層": "lowsugar_original_millecrepe.webp",
  "法芙娜巧克力布朗尼千層": "chocolate_brownie_millecrepe.webp",
  "特濃抹茶千層": "rich_matcha_millecrepe.webp",
  "伯爵茶千層": "earlgrey_milkfoam_millecrepe.webp",
  "檸檬日本柚子千層": "lemon_yuzu_millecrepe.webp",
  "蜜香紅茶拿鐵千層": "honey_blacktea_latte_millecrepe.webp",
  "焙茶拿鐵千層": "rich_hojicha_latte_millecrepe.webp",
  "卡士達十勝草莓千層": "custard_strawberry_millecrepe.webp",
  "十勝低糖水果森林千層": "fruit_party_millecrepe.webp",
  "十勝低糖原味莓果草莓千層": "hokkaido_berry_strawberry_millecrepe.webp",
  "巧克力莓果草莓千層": "chocolate_berry_strawberry_millecrepe.webp",
  "檸檬日本柚子草莓千層": "lemon_yuzu_strawberry_millecrepe.webp",
  "布丁": "classic_pudding.webp",
};

function resolveMenuItemImage(name: string, img: string | null | undefined): string | null {
  const verifiedImageKey = VERIFIED_MENU_IMAGE_KEYS[name];
  if (verifiedImageKey === null) return null;
  if (verifiedImageKey) return getMenuImageUrl(verifiedImageKey);
  return getMenuImageUrl(img);
}

function normalizeMenuCategories(categories: MenuCategory[]) {
  return categories.map((cat) => ({
    id: cat.id,
    title: cat.title,
    subtitle: cat.subtitle,
    hidePrice: cat.hidePrice ?? cat.id === 'drinks',
    items: cat.items.map((item) => ({
      id: item.id ?? null,
      name: item.name,
      image: resolveMenuItemImage(item.name, item.image),
      description: item.description,
      prices: sortPricesSmallToLarge(item.prices || []),
      ...(item.seasonal === true ? { seasonal: true } : {}),
    })),
  }));
}

const getMbtiTypeKey = (mbtiValue: string | null | undefined) => mbtiValue?.split('-')[0] ?? null;

const buildDbBackedMbtiItemIds = (
  menuCategories: MenuCategory[],
  primaryItemId: string | null,
  fallbackItemIds: string[]
) => {
  const orderedActiveIds: string[] = [];
  const categoryItemIdsByItemId = new Map<string, string[]>();

  menuCategories.forEach((category) => {
    const categoryItemIds = category.items
      .map((item) => item.id)
      .filter((itemId): itemId is string => Boolean(itemId));

    categoryItemIds.forEach((itemId) => {
      orderedActiveIds.push(itemId);
      categoryItemIdsByItemId.set(itemId, categoryItemIds);
    });
  });

  const activeIds = new Set(orderedActiveIds);
  const recommendedIds: string[] = [];

  const pushItemId = (itemId: string | null | undefined) => {
    if (!itemId || !activeIds.has(itemId) || recommendedIds.includes(itemId)) return;
    recommendedIds.push(itemId);
  };

  pushItemId(primaryItemId);

  if (primaryItemId) {
    (categoryItemIdsByItemId.get(primaryItemId) ?? []).forEach(pushItemId);
  }

  fallbackItemIds.forEach(pushItemId);
  orderedActiveIds.forEach(pushItemId);

  return recommendedIds.slice(0, 3);
};

const resolveMbtiDisplayRecommendation = (
  mbtiValue: string | null | undefined,
  menuCategories: MenuCategory[],
  canonicalRecommendation: MbtiApiRecommendation | null
): MbtiDisplayRecommendation | null => {
  const mbtiKey = getMbtiTypeKey(mbtiValue);
  const fallbackRecommendation = mbtiKey ? MBTI_DESSERT_MAPPING[mbtiKey] : null;

  if (!fallbackRecommendation) return null;

  const recommendedItemIds = buildDbBackedMbtiItemIds(
    menuCategories,
    canonicalRecommendation?.primaryItemId ?? null,
    fallbackRecommendation.recommendedItemIds
  );

  return {
    personality: fallbackRecommendation.personality,
    reason: fallbackRecommendation.reason,
    recommendedItemIds:
      recommendedItemIds.length > 0
        ? recommendedItemIds
        : fallbackRecommendation.recommendedItemIds,
    primaryItemId: canonicalRecommendation?.primaryItemId ?? null,
  };
};

// --- UTILITIES ---
/** Check if user is on a mobile device */
const isMobileDevice = () => {
  if (typeof window === 'undefined') return false;
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)) return true;
  // iPadOS 13+ 的 Safari 預設回報桌機 UA（Macintosh），用觸控點數辨認
  return /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
};

type NoticeTone = 'info' | 'success' | 'warning' | 'error';

const generateOrderNumberCandidate = () => {
  const now = new Date();
  const datePart = `${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const timePart = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const randPart = Math.floor(Math.random() * 10000).toString().padStart(4, '0');

  return `ORD${datePart}${timePart}${randPart}`;
};

// --- CHECKOUT FORM STYLES ---
const CHECKOUT_ERROR_BORDER = '2px solid rgb(145, 29, 29)';
const CHECKOUT_FIELD_ERROR_STYLE: React.CSSProperties = {
  color: 'rgb(145, 29, 29)', fontSize: '0.85rem', lineHeight: 1.5, margin: '6px 0 0',
};
// 送出按鈕固定在表單可視範圍底部：手機上不用先捲到最下面才看得到
const CHECKOUT_STICKY_ACTIONS_STYLE: React.CSSProperties = {
  position: 'sticky', bottom: 0, margin: '0 -24px -24px', padding: '12px 24px 20px',
  background: 'rgba(255, 255, 255, 0.97)', borderTop: '1px solid rgba(0, 0, 0, 0.08)', zIndex: 2,
};

// --- TRACKING (Cross-site) ---
const track = (event: string, payload: any = {}) => {
  trackEvent(event, payload);
  trackMetaEvent(event, payload);
};

// R5: preorder_click／purchase 送出後緊接著會跳頁（LINE），預設的 gtag transport
// 常常來不及送出就被導頁打斷，導致這兩個事件在 GA4 幾乎量不到。改用
// transport_type: 'beacon'（navigator.sendBeacon，不受導頁影響）＋ event_callback，
// 並且最多只等 800ms 就繼續往下走，不讓追蹤拖住結帳流程。
const sendReliableGaEvent = (
  eventName: string,
  payload: Record<string, any>,
  timeoutMs = 800
): Promise<void> => {
  trackMetaEvent(eventName, payload);
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof (window as any).gtag !== 'function') {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    const timeoutId = window.setTimeout(finish, timeoutMs);

    try {
      (window as any).gtag('event', eventName, {
        ...safeGaParams(payload),
        transport_type: 'beacon',
        event_callback: () => {
          window.clearTimeout(timeoutId);
          finish();
        },
      });
    } catch (err) {
      console.warn(`[GA4] ${eventName} dispatch failed:`, err);
      window.clearTimeout(timeoutId);
      finish();
    }
  });
};

// --- DATA: MENU & RANDOMIZER ---

// Removed static import: import MENU_CATEGORIES from './menu.json';

// Simplified lists for random recommender (flattened from above)
const DESSERT_LIST = [
  "經典提拉米蘇", "小山園抹茶米蘇", "日本柚子蘋果乳酪米蘇", "原味巴斯克", "檸檬巴斯克", "鹹蛋黃巴斯克",
  "莓果巧克力戚風", "烤焦糖布丁戚風", "伯爵綠葡萄戚風", "北海道十勝低糖原味千層", "法芙娜巧克力布朗尼千層",
  "特濃抹茶千層", "伯爵茶千層", "檸檬日本柚子千層", "布丁"
];

const DRINK_LIST = [
  "美式咖啡", "經典拿鐵", "日本柚子美式", "薄荷茶", "焙茶拿鐵",
  "烤布丁拿鐵", "博士茶", "抹茶拿鐵", "花草茶", "西西里美式", "蕎麥茶"
];

const getRandomItem = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];

// --- COMPONENTS ---

// 元素進入視窗附近（預設上下 600px）才回傳 true，之後不再變回 false。
// 只用來延後載入首屏以外的 iframe／背景圖，不影響版面；沒有 IntersectionObserver 時直接視為已進入。
const useNearViewport = <T extends Element>(ref: React.RefObject<T | null>, rootMargin = '600px 0px') => {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setNear(true);
        io.disconnect();
      }
    }, { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, rootMargin]);
  return near;
};

const App = () => {
  const [user, setUser] = useState<any>(null);
  const memberBalance = useMemberBalance(supabase, user?.id);
  const [isLogoutBusy, setIsLogoutBusy] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [showLogin, setShowLogin] = useState(false);
  const [loginMessage, setLoginMessage] = useState('');
  const [selectedState, setSelectedState] = useState<string | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [recommendation, setRecommendation] = useState<string>("");
  const [showMenu, setShowMenu] = useState(false);
  // 僅甜點目錄頁：/menu 路徑只顯示目錄（與 Dessert-Booking / LINE 共用連結）
  const [onlyMenuView] = useState(() => typeof window !== 'undefined' && /^\/menu\/?$/i.test(window.location.pathname));
  const [headerImage, setHeaderImage] = useState('');
  const [showStory, setShowStory] = useState(false); // Original Easter Egg Modal (deprecated)
  const [showProfile, setShowProfile] = useState(false); // Profile Modal
  const [showDiscoverModal, setShowDiscoverModal] = useState(false);
  const [cartToast, setCartToast] = useState<{ message: string } | null>(null);
  useEffect(() => {
    if (!cartToast) return;
    const timeout = window.setTimeout(() => setCartToast(null), 2500);
    return () => window.clearTimeout(timeout);
  }, [cartToast]);
  const [uiNotice, setUiNotice] = useState<{ message: string; tone: NoticeTone } | null>(null);
  const [storeBadgeStatus, setStoreBadgeStatus] = useState<'idle' | 'checking' | 'granted' | 'denied' | 'error'>('idle');
  const [storeDistance, setStoreDistance] = useState<number | null>(null);
  const noticeTimeoutRef = useRef<number | null>(null);
  // v1.1：手機雙擊「前往結帳」會在同一個 tick 內觸發兩次 handleCheckout，
  // preorder_click 也跟著送兩次——用時間戳記擋掉 700ms 內的重複點擊。
  const preorderClickGuardRef = useRef(0);

  // Easter Egg System
  const [showEasterEgg, setShowEasterEgg] = useState(false);
  const [currentEasterEgg, setCurrentEasterEgg] = useState<number | null>(null);
  const [activePlaylist, setActivePlaylist] = useState(0);
  // Spotify 嵌入與 Journey 背景圖：進入視窗附近才載入（Spotify 嵌入單獨就是 ~0.8MB 的 JS／字體）
  const spotifyPanelRef = useRef<HTMLDivElement>(null);
  const spotifyNear = useNearViewport(spotifyPanelRef, '400px 0px');
  const journeyRef = useRef<HTMLDivElement>(null);
  const journeyNear = useNearViewport(journeyRef, '800px 0px');
  const [foundEggs, setFoundEggs] = useState<number[]>([]);
  const [eggMasterCode, setEggMasterCode] = useState<string | null>(() =>
    typeof window !== 'undefined' ? localStorage.getItem('moonmoon_egg_master_code') : null
  );
  const isEasterEggComplete = foundEggs.length >= 9;
  const easterEggRewardUrl = CONFIG.LINKS.easter_egg_reward_url || CONFIG.LINKS.wallpaper_url;
  // R3: 站內跨站連結（指向其他 *.kiwimu.com 站）不用 utm_*，改用 from=<來源站>_<位置>
  const mbtiLabUrl = buildFromUrl(CONFIG.LINKS.mbti_lab_url, 'map_profile');
  const passportUrl = buildFromUrl(CONFIG.LINKS.passport_url, 'map_hero_checkin', { screen: 'passport', tab: 'journey', journey_mode: 'store' });
  // v1.1：booking_url 指向 map 自己（map.kiwimu.com/menu），是自我連結，不是跨站連結，
  // 不需要任何 utm_* 或 from 參數（自己連自己不需要標來源）。
  const bookingMenuUrl = CONFIG.LINKS.booking_url;
  const mbtiRecommendationUrl = buildFromUrl(CONFIG.LINKS.mbti_lab_url, 'map_recommendation');
  const mbtiMissionUrl = buildFromUrl(CONFIG.LINKS.mbti_lab_url, 'map_mission_card');

  useEffect(() => {
    trackUtmLanding(getInitialUrlSearch());
    // R4: 同步第一接觸歸因 cookie kw_attr（只在 *.kiwimu.com 正式網域寫入）
    syncAttributionFromUrl(getInitialUrlSearch());
  }, []);

  // 彩蛋每月 renew：每月 1 號起用新月份 key，自動清空讓大家重新找
  const EGGS_RENEW_KEY = 'moonmoon_eggs_renew_month';
  useEffect(() => {
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const storedMonth = localStorage.getItem(EGGS_RENEW_KEY);
    if (storedMonth !== monthKey) {
      localStorage.removeItem('moonmoon_found_eggs');
      localStorage.removeItem('moonmoon_egg_master_code');
      localStorage.setItem(EGGS_RENEW_KEY, monthKey);
      setFoundEggs([]);
      setEggMasterCode(null);
      setRewardClaimStatus('idle');
      return;
    }
    const saved = localStorage.getItem('moonmoon_found_eggs');
    const savedEggCode = localStorage.getItem('moonmoon_egg_master_code');
    setEggMasterCode(savedEggCode);
    if (savedEggCode) {
      setRewardClaimStatus('saved');
    }
    if (saved) {
      try {
        setFoundEggs(JSON.parse(saved));
      } catch (e) {
        console.error('Failed to parse found eggs:', e);
      }
    }
  }, []);

  // Reward claim saving state
  const [rewardClaimStatus, setRewardClaimStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(() =>
    typeof window !== 'undefined' && localStorage.getItem('moonmoon_egg_master_code') ? 'saved' : 'idle'
  );
  const [storeBadgeMessage, setStoreBadgeMessage] = useState<string | null>(null);

  const showUiNotice = (message: string, tone: NoticeTone = 'info') => {
    setUiNotice({ message, tone });

    if (typeof window !== 'undefined') {
      if (noticeTimeoutRef.current) {
        window.clearTimeout(noticeTimeoutRef.current);
      }
      noticeTimeoutRef.current = window.setTimeout(() => {
        setUiNotice(null);
      }, 3200);
    }
  };

  const savePendingRewardClaim = (rewardId: string, method: 'easter_egg' | 'gps') => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(PENDING_REWARD_CLAIM_KEY, JSON.stringify({
        rewardId,
        method,
        createdAt: Date.now(),
      }));
    } catch {
      // localStorage can be unavailable in private browsing.
    }
  };

  const clearPendingRewardClaim = () => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(PENDING_REWARD_CLAIM_KEY);
    } catch {
      // ignore
    }
  };

  const getRewardClaimAccessToken = async () => {
    if (!supabase) return null;
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  };

  const syncEggProgress = async (eggIds: number[]) => {
    const uniqueEggIds = Array.from(new Set(eggIds.filter((eggId) => Number.isInteger(eggId) && eggId >= 1 && eggId <= 9)));
    if (uniqueEggIds.length === 0) return null;

    const accessToken = await getRewardClaimAccessToken();
    if (!accessToken) return null;

    const res = await fetch('/api/rewards/progress', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        reward_id: 'egg_master_2026_q1',
        source: 'moon_map',
        egg_ids: uniqueEggIds,
      }),
    });

    const payload = await res.json().catch(() => ({} as { count?: number; error?: string }));

    if (!res.ok) {
      throw new Error(payload.error || 'Failed to sync egg progress');
    }

    return typeof payload.count === 'number' ? payload.count : null;
  };

  const claimEggMasterReward = async (currentFoundEggs: number[]) => {
    if (typeof window === 'undefined') return;

    const existingCode = localStorage.getItem('moonmoon_egg_master_code');
    if (existingCode) {
      setEggMasterCode(existingCode);
      setRewardClaimStatus('saved');
      clearPendingRewardClaim();
      return;
    }

    setRewardClaimStatus('saving');

    try {
      const accessToken = await getRewardClaimAccessToken();
      if (!accessToken) {
        savePendingRewardClaim('egg_master_2026_q1', 'easter_egg');
        setRewardClaimStatus('idle');
        showUiNotice('登入 Passport 後會替你完成限定徽章領取。', 'info');
        openPassportLogin({
          intent: 'map_egg_master_reward',
          onError: (detail) => showUiNotice(getPassportLoginErrorMessage(detail), 'warning'),
        });
        return;
      }

      const syncedEggCount = await syncEggProgress(currentFoundEggs);
      if (typeof syncedEggCount === 'number' && syncedEggCount < 9) {
        throw new Error('Reward claim proof is incomplete');
      }

      const res = await fetch('/api/rewards/claim', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          reward_id: 'egg_master_2026_q1',
          source: 'moon_map',
        }),
      });

      const payload = await res.json().catch(() => ({} as { code?: string; error?: string }));

      if (!res.ok || typeof payload.code !== 'string' || !payload.code) {
        throw new Error(payload.error || 'Failed to create reward claim');
      }

      localStorage.setItem('moonmoon_egg_master_code', payload.code);
      setEggMasterCode(payload.code);
      setRewardClaimStatus('saved');
      clearPendingRewardClaim();
      track('reward_claimed', { reward_id: 'egg_master_2026_q1', method: 'easter_egg', site_id: 'moon_map' });
    } catch (e) {
      console.error('Failed to create reward claim:', e);
      localStorage.removeItem('moonmoon_egg_master_code');
      setEggMasterCode(null);
      setRewardClaimStatus('error');
    }
  };

  const copyTextWithNotice = async (
    text: string,
    successMessage: string,
    unsupportedMessage: string,
    errorMessage = unsupportedMessage
  ) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      showUiNotice(unsupportedMessage, 'warning');
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      showUiNotice(successMessage, 'success');
    } catch {
      showUiNotice(errorMessage, 'warning');
    }
  };

  useEffect(() => {
    return () => {
      if (noticeTimeoutRef.current && typeof window !== 'undefined') {
        window.clearTimeout(noticeTimeoutRef.current);
      }
    };
  }, []);

  // Save found eggs to localStorage
  const markEggAsFound = async (eggId: number) => {
    if (!foundEggs.includes(eggId)) {
      const newFound = [...foundEggs, eggId];
      setFoundEggs(newFound);
      localStorage.setItem('moonmoon_found_eggs', JSON.stringify(newFound));

      // Check if this was the 9th egg (completed all)
      if (newFound.length === 9) {
        await claimEggMasterReward(newFound);

        // Auto scroll to wallpaper section immediately
        setTimeout(() => {
          document.getElementById('wallpaper-section')?.scrollIntoView({
            behavior: 'smooth',
            block: 'start'
          });
        }, 500);
      }
    }
  };

  // Existing unlock effect
  const [showAllCompleteModal, setShowAllCompleteModal] = useState(false); // Added this state variable
  useEffect(() => {
    if (foundEggs.length === 9 && !showAllCompleteModal) {
      setTimeout(() => {
        // Only show if not already shown in this session (simple check)
        setShowAllCompleteModal(true);
        track('easter_egg_complete', { count: 9 });
      }, 1000);
    }
  }, [foundEggs, showAllCompleteModal]); // Added showAllCompleteModal to dependency array

  // Add localhost-only unlock_all query param for manual testing
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      if (isLocalHost && params.get('unlock_all') === 'true') {
        const cheatEggs = [1, 2, 3, 4, 5, 6, 7, 8];
        setFoundEggs(cheatEggs);
        localStorage.setItem('moonmoon_found_eggs', JSON.stringify(cheatEggs));
      }
    }
  }, []);

  // Open Easter Egg
  const openEasterEgg = (eggId: number) => {
    setCurrentEasterEgg(eggId);
    setShowEasterEgg(true);
    markEggAsFound(eggId);
    void syncEggProgress([eggId]).catch((error) => {
      console.warn('Failed to sync egg progress:', error);
    });
    track('easter_egg_found', { egg_id: eggId });
  };
  const [liffReady, setLiffReady] = useState(false);
  const [isLiff, setIsLiff] = useState(false);

  // --- CHECKOUT STATES ---
  const [showCheckoutConfirm, setShowCheckoutConfirm] = useState(false);
  const [pickupDate, setPickupDate] = useState<Date | null>(null);
  const [pickupTime, setPickupTime] = useState('');
  const [orderNote, setOrderNote] = useState('');
  // New "Smart Form" Fields
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // 同步鎖：state 要等下一次 render 才更新，快速連點時第二下會穿過 `if (submitting)`
  const submitLockRef = useRef(false);
  // 伺服器明確拒單（400）時顯示在結帳視窗裡的原因（不自動消失）
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  // 表單欄位錯誤：一次標出全部缺漏，各欄位下方顯示原因
  const [checkoutFieldErrors, setCheckoutFieldErrors] = useState<CheckoutFieldErrors>({});
  const checkoutFieldRefs = useRef<Partial<Record<CheckoutField, HTMLElement | null>>>({});
  // Desktop Order Success Modal
  const [showDesktopOrderSuccess, setShowDesktopOrderSuccess] = useState(false);
  const [orderMessage, setOrderMessage] = useState('');
  // 建單 API 失敗（訂單沒進資料庫）時，成功視窗改說「待門市確認」
  const [orderUnconfirmed, setOrderUnconfirmed] = useState(false);
  // 訪客剛下的訂單：登入後可存進護照
  const [guestOrderId, setGuestOrderId] = useState<string | null>(null);
  const [orderClaimStatus, setOrderClaimStatus] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [orderClaimMessage, setOrderClaimMessage] = useState('');
  // Valentine Golden Egg
  const [showValentineModal, setShowValentineModal] = useState(false);
  // VIP Island Modal
  const [showVipModal, setShowVipModal] = useState(false);
  const [showHiddenMenu, setShowHiddenMenu] = useState(false);

  // --- DYNAMIC BLOCKED DATES ---
  const [pickupSettings, setPickupSettings] = useState<{
    dailyCapacity: unknown;
    businessHours: unknown;
    reservationRules: unknown;
  }>({
    dailyCapacity: null,
    businessHours: null,
    reservationRules: null,
  });

  useEffect(() => {
    async function fetchPickupSettings() {
      if (!supabase) return;

      try {
        const { data, error } = await supabase
          .from('business_settings')
          .select('setting_key,setting_value')
          .in('setting_key', ['daily_capacity', 'business_hours', 'reservation_rules']);

        if (error) throw error;

        const valueOf = (key: string): unknown => data?.find((row) => row.setting_key === key)?.setting_value ?? null;
        setPickupSettings({
          dailyCapacity: valueOf('daily_capacity'),
          businessHours: valueOf('business_hours'),
          reservationRules: valueOf('reservation_rules'),
        });
      } catch (e) {
        console.error('Failed to fetch pickup settings', e);
      }
    }

    // Fetch on mount
    fetchPickupSettings();
  }, []);

  // Lunar New Year Eggs
  const [showRedEnvelopeModal, setShowRedEnvelopeModal] = useState(false);
  const [showGoldCoinModal, setShowGoldCoinModal] = useState(false);

  // Fortune Slip Modal
  const [showFortuneModal, setShowFortuneModal] = useState(false);
  const [currentFortune, setCurrentFortune] = useState<{ level: string; text: string } | null>(null);

  const [fullPickupDates, setFullPickupDates] = useState<ReadonlySet<string>>(() => new Set());

  // 打開結帳視窗時抓取最新滿單日期，讓日曆把滿單日變灰（只收日期陣列，不含訂單數；失敗時維持現狀）
  useEffect(() => {
    if (!showCheckoutConfirm) return;
    const controller = new AbortController();
    fetch('/api/map-order', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (!payload || !Array.isArray(payload.full_dates)) return;
        const nextSet = new Set<string>(payload.full_dates.filter((d: unknown): d is string => typeof d === 'string'));
        setFullPickupDates(nextSet);
        setPickupDate((prev) => {
          if (!prev) return prev;
          const key = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-${String(prev.getDate()).padStart(2, '0')}`;
          if (!nextSet.has(key)) return prev;
          setPickupTime('');
          return null;
        });
      })
      .catch(() => { /* 讀不到滿單清單時仍可照公休規則選日，送單由伺服器最終把關 */ });
    return () => controller.abort();
  }, [showCheckoutConfirm]);

  const leadDays = getEffectiveMinAdvanceDays(pickupSettings.reservationRules);
  const maxLeadDays = getEffectiveMaxAdvanceDays(pickupSettings.reservationRules);
  const pickupHint = leadDays > 0 ? `預訂請提前 ${leadDays} 天（最晚可訂 ${maxLeadDays} 天內），實際日期以日曆為準` : `最晚可訂 ${maxLeadDays} 天內，可取貨日期以日曆為準`;
  const getMinPickupDate = () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    today.setDate(today.getDate() + leadDays);
    return today;
  };
  const getMaxPickupDate = () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    today.setDate(today.getDate() + maxLeadDays);
    return today;
  };

  // 決定哪些日期不可選 (灰底：公休＋已滿單)
  const filterDate = (date: Date) => {
    const dateString = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return isPickupDateSelectable(dateString, pickupSettings.dailyCapacity, pickupSettings.businessHours, fullPickupDates);
  };

  // Store UTM params on page load (not on checkout)
  const [storedUTMParams, setStoredUTMParams] = useState<{
    utm_source: string | null;
    utm_medium: string | null;
    utm_campaign: string | null;
    utm_content: string | null;
    utm_term: string | null;
    referrer: string | null;
  } | null>(null);

  // Helper: Calculate Total Price
  const calculateTotal = () => {
    return cart.reduce((total, item) => {
      const priceVal = parseCartUnitPrice(item.price);
      return total + (priceVal * item.count);
    }, 0);
  };

  // --- GA4 & UTM TRACKING HELPERS ---
  const getGAClientId = (): string | null => {
    if (typeof window !== 'undefined') {
      // Try reading from GA cookie directly (synchronous)
      try {
        const cookies = document.cookie.split(';');
        const gaCookie = cookies.find(c => c.trim().startsWith('_ga='));
        if (gaCookie) {
          const parts = gaCookie.trim().split('.');
          if (parts.length >= 4) {
            return `${parts[2]}.${parts[3]}`;
          }
        }
      } catch (e) {
        // Silently fail
      }
    }
    return null;
  };

  // index.html 在 React 掛載前會把 utm_* 從網址列移除（replaceState），
  // 所以必須讀 getInitialUrlSearch()（頁面載入當下的 search），而不是 window.location.search。
  // 進站帶 utm 時存進 sessionStorage，整個瀏覽 session（含重新整理）下單時都取得到。
  const getUTMParams = () => {
    const empty = {
      utm_source: null as string | null,
      utm_medium: null as string | null,
      utm_campaign: null as string | null,
      utm_content: null as string | null,
      utm_term: null as string | null,
      referrer: null as string | null
    };
    if (typeof window === 'undefined') return empty;

    const STORAGE_KEY = 'moonmoon_utm_session';
    const urlParams = new URLSearchParams(getInitialUrlSearch());
    const fromUrl = {
      utm_source: urlParams.get('utm_source') || null,
      utm_medium: urlParams.get('utm_medium') || null,
      utm_campaign: urlParams.get('utm_campaign') || null,
      utm_content: urlParams.get('utm_content') || null,
      utm_term: urlParams.get('utm_term') || null,
      referrer: document.referrer || null
    };

    try {
      if (fromUrl.utm_source || fromUrl.utm_medium || fromUrl.utm_campaign) {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fromUrl));
        return fromUrl;
      }
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) return { ...empty, ...JSON.parse(saved) };
    } catch (e) {
      // sessionStorage 不可用（隱私模式等）→ 退回只用本次網址
    }
    return fromUrl;
  };

  // --- MENU & USER DATA ---
  const [menuCategories, setMenuCategories] = useState<MenuCategory[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [menuSeasonal, setMenuSeasonal] = useState<{ active: boolean; upcomingFrom: string | null } | null>(null);
  const [profile, setProfile] = useState<{ nickname: string, mbti_type: string } | null>(null);
  const [menuMbtiApiRecommendation, setMenuMbtiApiRecommendation] = useState<MbtiApiRecommendation | null>(null);
  const [profileMbtiApiRecommendation, setProfileMbtiApiRecommendation] = useState<MbtiApiRecommendation | null>(null);
  const [mbtiType] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('mbti');
  });

  useEffect(() => {
    async function fetchMenu() {
      try {
        setLoadingMenu(true);
        let categories: MenuCategory[] = [];
        let seasonalInfo: { active: boolean; upcomingFrom: string | null } | null = null;
        const normalizedMbtiType = getMbtiTypeKey(mbtiType);
        const menuApiUrl = normalizedMbtiType
          ? `/api/menu?mbti=${encodeURIComponent(normalizedMbtiType)}`
          : '/api/menu';

        try {
          const menuRes = await fetch(menuApiUrl);
          if (!menuRes.ok) throw new Error(`HTTP ${menuRes.status}`);

          const menuPayload = await menuRes.json();
          if (!Array.isArray(menuPayload?.data)) {
            throw new Error('Invalid merged menu payload');
          }

          categories = normalizeMenuCategories(menuPayload.data as MenuCategory[]);
          if (!hasRenderableMenu(categories)) {
            throw new Error('Merged menu payload was empty');
          }
          // 季節品資訊：缺 key 或格式不對一律當作沒有。
          const rawSeasonal: unknown = menuPayload.seasonal;
          if (rawSeasonal && typeof rawSeasonal === 'object') {
            const active = 'active' in rawSeasonal ? rawSeasonal.active : undefined;
            const upcomingFrom = 'upcomingFrom' in rawSeasonal ? rawSeasonal.upcomingFrom : undefined;
            seasonalInfo = {
              active: active === true,
              upcomingFrom: typeof upcomingFrom === 'string' ? upcomingFrom : null,
            };
          }
        } catch (menuErr) {
          console.warn('Failed to load merged menu contract, falling back to menu.json:', menuErr);

          seasonalInfo = null;
          const staticRes = await fetch('/menu.json');
          if (!staticRes.ok) throw new Error(`HTTP ${staticRes.status}`);

          const staticData = attachMenuItemIds(await staticRes.json() as MenuCategory[]);
          categories = normalizeMenuCategories(staticData);
          if (!hasRenderableMenu(categories)) {
            throw new Error('Fallback menu.json was empty');
          }
        }

        setMenuCategories(categories);
        setMenuSeasonal(seasonalInfo);
        const isOnlyMenuUrl = typeof window !== 'undefined' && /^\/menu\/?$/i.test(window.location.pathname);
        setCollapsedCategories(isOnlyMenuUrl ? new Set() : new Set(categories.map((cat) => cat.id)));
      } catch (err) {
        console.error('Failed to load menu categories:', err);
        setMenuCategories([]);
        setMenuSeasonal(null);
      } finally {
        setLoadingMenu(false);
      }
    }

    fetchMenu();
  }, [mbtiType]);

  const findMenuItemById = (itemId: string) => {
    for (const category of menuCategories) {
      const matchedItem = category.items.find((item) => item.id === itemId);
      if (matchedItem) return matchedItem;
    }
    return null;
  };

  const resolveRecommendedItemNames = (itemIds: string[]): string[] => {
    const GENERIC_RECOMMENDED_NAME = '推薦甜點（請以目前菜單為準）';
    const skipMissing = menuCategories.length > 0;
    const seen = new Set<string>();
    const names: string[] = [];

    for (const itemId of itemIds) {
      const matchedItem = findMenuItemById(itemId);
      // 現行菜單已載入時，不在菜單裡的品項（已下架／改名）不再顯示過期品名；
      // 菜單尚未載入才用 catalog 標籤墊底。
      if (skipMissing && !matchedItem) continue;
      const fallbackLabel = getMenuCatalogEntry(itemId)?.label;
      const displayName = matchedItem?.name ?? fallbackLabel ?? GENERIC_RECOMMENDED_NAME;

      if (seen.has(displayName)) continue;
      seen.add(displayName);
      names.push(displayName);
    }

    // 全部都不在現行菜單時，不退回已下架的名稱，改用通用字樣（避免卡片出現空白項目）
    return names.length === 0 && skipMissing ? [GENERIC_RECOMMENDED_NAME] : names;
  };

  const profileMbtiRecommendation = resolveMbtiDisplayRecommendation(
    profile?.mbti_type,
    menuCategories,
    profileMbtiApiRecommendation
  );

  // Random Header Image
  useEffect(() => {
    const images = [
      'https://res.cloudinary.com/dvizdsv4m/image/upload/v1768744158/Enter-05_nrt403.webp',
      'https://res.cloudinary.com/dvizdsv4m/image/upload/v1768744157/Enter-04_mfdlsz.webp',
      'https://res.cloudinary.com/dvizdsv4m/image/upload/v1768736617/mbti_%E5%B7%A5%E4%BD%9C%E5%8D%80%E5%9F%9F_1_zpt5jq.webp'
    ];
    setHeaderImage(images[Math.floor(Math.random() * images.length)]);
  }, []);

  // LIFF Initialization（僅於 LINE 內建瀏覽器或 LIFF 回跳時按需載入 SDK，避免一般訪客下載外部腳本）
  useEffect(() => {
    if (CONFIG.LINKS.liff_id === "YOUR_LIFF_ID") return;
    const params = new URLSearchParams(window.location.search);
    const shouldLoadLiff =
      /\bLine\//i.test(navigator.userAgent) ||
      params.has('liff.state') ||
      params.has('liffClientId');
    if (!shouldLoadLiff) return;

    let active = true;
    const initLiff = (liff: any) => {
      if (!active || !liff) return;
      liff.init({ liffId: CONFIG.LINKS.liff_id })
        .then(() => {
          if (!active) return;
          setLiffReady(true);
          setIsLiff(liff.isInClient());
        })
        .catch((err: any) => {
          console.error('LIFF Init failed', err);
        });
    };

    if ((window as any).liff) {
      initLiff((window as any).liff);
      return () => { active = false; };
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-liff-sdk="true"]');
    const script = existing ?? document.createElement('script');
    const onLoad = () => initLiff((window as any).liff);
    script.addEventListener('load', onLoad, { once: true });
    if (!existing) {
      script.dataset.liffSdk = 'true';
      script.async = true;
      script.charset = 'utf-8';
      script.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
      document.head.appendChild(script);
    }

    return () => {
      active = false;
      script.removeEventListener('load', onLoad);
    };
  }, []);

  // AUTO-OPEN MENU: 僅 hash #menu 時開 modal；路徑 /menu 用 onlyMenuView 渲染僅目錄頁
  useEffect(() => {
    if (window.location.hash === '#menu') {
      setShowMenu(true);
    }
  }, []);

  // /menu 專用：分頁標題與 scripts/static-pages.mjs 的 MENU_TITLE 一致（測試把關）
  useEffect(() => {
    if (typeof window !== 'undefined' && /^\/menu\/?$/i.test(window.location.pathname)) {
      const prev = document.title;
      document.title = '台南安南區甜點菜單｜千層、戚風、巴斯克、提拉米蘇｜月島甜點';

      // menu_view 已移至 index.html 的 GA 初始化區塊送出（避免雙計）

      return () => { document.title = prev; };
    }
  }, []);

  // Store UTM params on page load (before user navigates)
  useEffect(() => {
    const params = getUTMParams();
    setStoredUTMParams(params);
    // UTM params stored for checkout tracking
    if (typeof window !== 'undefined' && (window as any).gtag) {
      (window as any).gtag('event', 'map_view');
    }
  }, []);

  // Collapsible state: Set containing IDs of collapsed categories.  
  // Default: all collapsed (empty means show, so we initialize with all category IDs)
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());

  const categoryLabels: Record<string, string> = {
    tiramisu: '提拉米蘇', basque: '巴斯克', chiffon: '戚風', mille_crepe: '千層', pudding: '單點', drinks: '飲品',
  };
  const jumpToCategory = (id: string) => {
    setCollapsedCategories(previous => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    requestAnimationFrame(() => {
      const target = document.getElementById('menu-category-' + id);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'start' });
    });
    track('menu_category_jump', { category_id: id });
  };

  const toggleCategory = (catId: string) => {
    setCollapsedCategories(prev => {
      const next = new Set(prev);
      if (next.has(catId)) {
        next.delete(catId);
      } else {
        next.add(catId);
      }
      return next;
    });
  };

  // --- CART FUNCTIONS ---
  const addCartItem = (itemName: string, spec: string, price: string) => {
    const priceValue = parseCartUnitPrice(price);

    track('add_to_cart', {
      currency: 'TWD',
      value: priceValue,
      items: [{
        item_name: itemName,
        item_variant: spec,
        price: priceValue,
        quantity: 1
      }]
    });
    // 規格放前面：窄螢幕字太長被截掉時，至少看得到加的是哪個尺寸
    setCartToast({ message: `已加入 ${spec} 1 份：${itemName}` });
    setCart(prev => {
      const existingIndex = prev.findIndex(i => i.name === itemName && i.spec === spec);

      if (existingIndex >= 0) {
        const newCart = [...prev];
        newCart[existingIndex] = {
          ...newCart[existingIndex],
          count: newCart[existingIndex].count + 1,
        };
        return newCart;
      }

      return [...prev, { name: itemName, spec, price, count: 1 }];
    });
  };

  // --- STORE BADGE: GPS 100m unlock ---
  const handleStoreBadge = async () => {
    if (storeBadgeStatus === 'checking') return;
    setStoreBadgeStatus('checking');
    setStoreDistance(null);
    setStoreBadgeMessage(null);

    if (!('geolocation' in navigator)) {
      setStoreBadgeMessage('此裝置不支援定位，無法解鎖到店徽章。');
      setStoreBadgeStatus('error');
      return;
    }

    // 不能在 window.open 帶 'noopener'（標準會強制回傳 null，導致載入畫面與錯誤關閉失效並殘留空白頁）；
    // 改於取得視窗控制權後立即清空 opener 兼顧安全與控制權。
    const passportWindow = !isMobileDevice() ? window.open('', '_blank') : null;

    if (passportWindow) {
      passportWindow.opener = null;
      passportWindow.document.write(`
        <!DOCTYPE html>
        <html lang="zh-TW">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1.0" />
            <title>Passport 驗證中</title>
            <style>
              body {
                margin: 0;
                min-height: 100vh;
                display: grid;
                place-items: center;
                background: #f8f8f8;
                color: #111;
                font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Heiti TC", "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif;
              }
              .card {
                max-width: 320px;
                padding: 24px;
                border-radius: 16px;
                background: white;
                box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
                text-align: center;
                line-height: 1.8;
              }
            </style>
          </head>
          <body>
            <div class="card">
              正在驗證你是否已抵達門市，完成後會自動前往 Passport 領取徽章。
            </div>
          </body>
        </html>
      `);
      passportWindow.document.close();
    }

    const closePassportWindow = () => {
      if (passportWindow && !passportWindow.closed) {
        passportWindow.close();
      }
    };

    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude, longitude } = pos.coords;
      const dist = distanceMeters(latitude, longitude, STORE_LOCATION.lat, STORE_LOCATION.lng);
      setStoreDistance(dist);

      if (dist <= STORE_RADIUS_METERS) {
        // 已在範圍內，若已領取過則直接導向
        let code = localStorage.getItem(STORE_BADGE_CODE_KEY);
        if (!code) {
          try {
            const accessToken = await getRewardClaimAccessToken();
            if (!accessToken) {
              savePendingRewardClaim(STORE_BADGE_REWARD_ID, 'gps');
              closePassportWindow();
              setStoreBadgeStatus('idle');
              setStoreBadgeMessage('請先登入島民身份，登入完成後再點一次定位即可領徽章。');
              openPassportLogin({
                intent: 'map_store_badge_reward',
                onError: (detail) => showUiNotice(getPassportLoginErrorMessage(detail), 'warning'),
              });
              return;
            }

            const res = await fetch('/api/rewards/claim', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                reward_id: STORE_BADGE_REWARD_ID,
                source: 'moon_map',
                latitude,
                longitude,
              }),
            });
            const payload = await res.json().catch(() => ({} as { code?: string; error?: string }));
            if (!res.ok || typeof payload.code !== 'string' || !payload.code) {
              throw new Error(payload.error || 'Failed to create store badge claim');
            }
            code = payload.code;
            localStorage.setItem(STORE_BADGE_CODE_KEY, payload.code);
            clearPendingRewardClaim();
            track('reward_claimed', { reward_id: STORE_BADGE_REWARD_ID, method: 'gps', site_id: 'moon_map' });
          } catch (e) {
            console.error('Failed to create store badge claim:', e);
            closePassportWindow();
            setStoreBadgeMessage('兌換碼建立失敗，請稍後重試。');
            setStoreBadgeStatus('error');
            return;
          }
        }

        setStoreBadgeStatus('granted');
        setStoreBadgeMessage('驗證成功，正在開啟 Passport 領取到店徽章...');
        track('stamp_unlock', { site_id: 'moon_map', stamp_id: STORE_BADGE_REWARD_ID, method: 'gps' });
        trackUserEvent('map_checkin', { method: 'gps', reward_id: STORE_BADGE_REWARD_ID });

        // 直接導向護照，帶上 claim_code
        const url = `${CONFIG.LINKS.passport_url}?claim_code=${code}&reward=${STORE_BADGE_REWARD_ID}&from=map_store_badge`;
        if (passportWindow && !passportWindow.closed) {
          passportWindow.location.href = url;
        } else {
          window.location.href = url;
        }
      } else {
        closePassportWindow();
        setStoreBadgeStatus('denied');
        setStoreBadgeMessage(`尚未在店內範圍內（目前距離約 ${(dist / 1).toFixed(0)} 公尺），請靠近門市再試一次。`);
      }
    }, (err) => {
      console.error('Geolocation error', err);
      closePassportWindow();
      setStoreBadgeStatus('error');
      if (err.code === err.PERMISSION_DENIED) {
        setStoreBadgeMessage('無法取得定位，請確認已允許位置權限。');
      } else if (err.code === err.TIMEOUT) {
        setStoreBadgeMessage('定位逾時，請確認 GPS 與網路已開啟後再重試。');
      } else {
        setStoreBadgeMessage('無法取得定位，請稍後再試。');
      }
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };

  const addToCart = addCartItem;

  const changeCartItemCount = (itemName: string, spec: string, delta: number) => {
    setCart(prev => {
      const existingItem = prev.find(i => i.name === itemName && i.spec === spec);
      if (!existingItem) return prev;

      const priceValue = parseCartUnitPrice(existingItem.price);
      const nextCount = existingItem.count + delta;

      track(delta > 0 ? 'add_to_cart' : 'remove_from_cart', {
        currency: 'TWD',
        value: priceValue,
        items: [{
          item_name: existingItem.name,
          item_variant: existingItem.spec,
          price: priceValue,
          quantity: 1
        }]
      });

      if (nextCount <= 0) {
        const nextCart = prev.filter(i => !(i.name === itemName && i.spec === spec));
        if (nextCart.length === 0) {
          setShowCheckoutConfirm(false);
        }
        return nextCart;
      }

      return prev.map(i =>
        i.name === itemName && i.spec === spec
          ? { ...i, count: nextCount }
          : i
      );
    });
  };

  const removeFromCart = (itemName: string, spec: string) => {
    setCart(prev => prev.filter(i => !(i.name === itemName && i.spec === spec)));
  };

  const clearCart = () => {
    setCartToast(null);
    setCart([]);
  };

  const notifyDiscordOrder = async (payload: Record<string, unknown>) => {
    if (typeof window === 'undefined') return;

    const body = JSON.stringify(payload);
    const request = fetch('/api/notify-discord-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: body.length < 60000,
    })
      .then(async (res) => {
        const result = await res.json().catch(() => null);
        if (!res.ok || result?.status === 'error') {
          console.error('[DISCORD][ORDER] Failed to notify:', {
            status: res.status,
            result,
          });
        }
      })
      .catch((err) => {
        console.error('[DISCORD][ORDER] Failed to notify (client):', err);
      });

    // 手機跳 LINE 時可能取消未完成的 fetch，先給通知請求一小段時間送出。
    if (isMobileDevice()) {
      await Promise.race([
        request,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
      ]);
    }
  };

  const handleCheckout = () => {
    if (cart.length === 0) return;

    // v1.1：這裡不會立即跳頁（只是打開結帳確認 modal），不需要 await 事件送出結果，
    // 直接 fire-and-forget（beacon 本身就不受後續操作影響）；用時間戳記擋 700ms 內
    // 的重複點擊（手機雙擊），避免 preorder_click 送兩次。
    const now = Date.now();
    if (now - preorderClickGuardRef.current > 700) {
      preorderClickGuardRef.current = now;
      void sendReliableGaEvent('preorder_click', {
        item_name: cart.map(item => item.name).join(', ')
      });
    }

    // Pre-fill Name if available
    if (profile?.nickname) setCustomerName(profile.nickname);
    else if (user?.email) setCustomerName(user.email.split('@')[0]);

    // GA4: Track begin checkout
    const totalAmount = cart.reduce((sum, item) => {
      return sum + parseCartUnitPrice(item.price) * item.count;
    }, 0);

    track('begin_checkout', {
      currency: 'TWD',
      value: totalAmount,
      items: cart.map(item => ({
        item_name: item.name,
        item_variant: item.spec,
        price: parseCartUnitPrice(item.price),
        quantity: item.count
      }))
    });

    setCheckoutError(null);
    setShowCheckoutConfirm(true);
  };

  // 帶客人到第一個要補的欄位（日期欄位只捲過去，不自動打開月曆）
  const focusFirstCheckoutError = (fields: CheckoutField[]) => {
    const first = fields[0];
    if (!first || typeof window === 'undefined') return;
    const target = checkoutFieldRefs.current[first];
    if (!target) return;
    window.setTimeout(() => {
      target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      if (first !== 'date' && typeof (target as HTMLInputElement).focus === 'function') {
        (target as HTMLInputElement).focus({ preventScroll: true });
      }
    }, 0);
  };

  const clearCheckoutFieldError = (field: CheckoutField) => {
    setCheckoutFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  // 沒送出就關掉表單：記下還缺哪些欄位，才知道客人卡在哪一步
  const closeCheckoutForm = () => {
    if (!submitting) {
      const missing = listCheckoutErrorFields(
        validateCheckoutForm({ customerName, customerPhone, pickupDate, pickupTime }).errors
      );
      track('checkout_form_close', {
        missing_fields: missing.join(',') || 'none',
        missing_count: missing.length,
        had_error_shown: Object.keys(checkoutFieldErrors).length > 0 ? 'yes' : 'no',
      });
    }
    setCheckoutFieldErrors({});
    setShowCheckoutConfirm(false);
  };

  const confirmAndSend = async () => {
    if (cart.length === 0) {
      showUiNotice('請先選擇至少一份甜點。', 'warning');
      setShowCheckoutConfirm(false);
      return;
    }
    if (submitting || submitLockRef.current) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setCheckoutError(null);

    // 1. Validation：一次檢查全部欄位，標出所有缺漏並帶到第一個要補的欄位
    const validation = validateCheckoutForm({ customerName, customerPhone, pickupDate, pickupTime });
    if (!validation.ok || !pickupDate) {
      const errorFields = listCheckoutErrorFields(validation.errors);
      setCheckoutFieldErrors(validation.errors);
      focusFirstCheckoutError(errorFields);
      track('checkout_form_error', {
        error_fields: errorFields.join(','),
        error_count: errorFields.length,
        first_error_field: errorFields[0],
      });
      submitLockRef.current = false;
      setSubmitting(false);
      return;
    }
    setCheckoutFieldErrors({});
    const normalizedPhone = validation.phone;
    if (normalizedPhone !== customerPhone) setCustomerPhone(normalizedPhone);

    // 將 Date object 轉成字串格式 'YYYY-MM-DD' 以備進 DB 和傳送通知
    const pickupDateStr = `${pickupDate.getFullYear()}-${String(pickupDate.getMonth() + 1).padStart(2, '0')}-${String(pickupDate.getDate()).padStart(2, '0')}`;

    try {
      // 2. Generate Order ID (Simple Timestamp-Random)
      const proposedOrderId = generateOrderNumberCandidate();

      const totalAmount = calculateTotal();
      const gaClientId = getGAClientId();
      const utmParams = storedUTMParams || getUTMParams();
      // R4: kw_attr cookie 是第一接觸歸因的正本；目前這頁 URL 的 utm_* 只當作 cookie
      // 讀不到時的備援（例如非 kiwimu.com 環境沒有寫入 cookie）。cookie 壞掉/缺值時
      // getOrderAttribution() 一律回傳 null/false，不會讓建單失敗。
      const attribution = getOrderAttribution();
      // v1.1：UTM 整組取用，不逐欄混拼——cookie 有 src 就整組用 cookie，否則整組用備援，
      // 避免出現「utm_source 來自 cookie、utm_medium 來自當頁 URL」這種對不上的組合。
      const utmSet = attribution.utm_source
        ? {
            utm_source: attribution.utm_source,
            utm_medium: attribution.utm_medium,
            utm_campaign: attribution.utm_campaign,
            utm_content: attribution.utm_content,
            utm_term: attribution.utm_term,
          }
        : {
            utm_source: utmParams.utm_source,
            utm_medium: utmParams.utm_medium,
            utm_campaign: utmParams.utm_campaign,
            utm_content: utmParams.utm_content,
            utm_term: utmParams.utm_term,
          };

      const session = user && supabase ? (await supabase.auth.getSession()).data.session : null;
      if (user && (!session?.access_token || session.user.id !== user.id)) {
        setCheckoutError('會員狀態已變更，請重新登入後再送出訂單。');
        return;
      }
      let apiStatus: number | null = null;
      let apiBody: unknown = null;

      // 3. Save order via API（伺服器依資料庫價格重算金額，前端價格只作參考）
      // 網路失敗或 5xx 自動再送一次（同一個訂單編號，伺服器不會重複建立）。
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, 800));
        apiStatus = null;
        apiBody = null;
        try {
          const orderRes = await fetch('/api/map-order', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}),
            },
            body: JSON.stringify({
              order: {
                order_number: proposedOrderId,
                customer_name: customerName,
                customer_phone: normalizedPhone,
                customer_email: user?.email || null,
                total_amount: totalAmount,
                pickup_date: `${pickupDateStr} ${pickupTime}`,
                order_note: orderNote || null,
                user_id: user?.id || null,
                payment_status: 'pending',
                source: 'moon_map',
                ga_client_id: gaClientId,
                referrer: utmParams.referrer,
                ...utmSet,
                mbti_type: attribution.mbti_type,
                from_mbti_test: attribution.from_mbti_test,
              },
              items: cart.map(item => ({
                item_name: item.name,
                item_spec: item.spec,
                unit_price: parseCartUnitPrice(item.price),
                quantity: item.count,
                subtotal: parseCartUnitPrice(item.price) * item.count,
              })),
            }),
          });

          apiStatus = orderRes.status;
          apiBody = await orderRes.json().catch(() => null);
          if (!orderRes.ok) {
            console.error('訂單儲存錯誤 (API):', orderRes.status, apiBody);
          }
        } catch (err) {
          console.error('訂單 API 網路錯誤:', err);
        }
        if (!shouldRetryMapOrder(apiStatus)) break;
      }

      // 4. 依 API 回應決定下一步（規則見 lib/map-order-client.ts）
      const outcome = resolveMapOrderOutcome({ status: apiStatus, body: apiBody, proposedOrderId, cart });

      // 伺服器明確拒單（找不到品項、0 元、飲品、數量不合…）：停在結帳視窗說明原因，
      // 購物車保留讓顧客調整；不轉 LINE、不發 Discord、不送 GA4。
      if (outcome.kind === 'rejected') {
        setCheckoutError(outcome.message);
        showUiNotice(outcome.message, 'error');
        return;
      }

      if (outcome.kind === 'unconfirmed') {
        console.warn('Fallback: DB API failed, but proceeding to LINE redirect anyway (amount pending store confirmation).');
      }

      const orderContact = { customerName: validation.name, customerPhone: normalizedPhone, pickupDate: pickupDateStr, pickupTime, orderNote };

      // 5. GA4 event — v1.1：只在訂單真的存進 DB 時才送 purchase（confirmed），
      // 避免「送出 purchase 但實際上沒有訂單」的幽靈轉換污染 GA4；金額用伺服器算的。
      // R5: beacon + event_callback（≤800ms 逾時），送出後才繼續跳 LINE，避免像過去
      // 一樣事件被導頁打斷、GA4 量不到。
      if (outcome.kind === 'confirmed' && !outcome.repeated) {
        await sendReliableGaEvent('purchase', buildGaPurchasePayload(outcome));
      }

      // 6. Discord 通知：建單成功時 /api/map-order 已在伺服器端發過，這裡不再發。
      // 只有建單 API 失敗（訂單沒進資料庫）時才走備援端點，標示「待門市確認」。
      if (outcome.kind === 'unconfirmed') {
        await notifyDiscordOrder(buildDiscordOrderPayload(outcome, orderContact, cart));
      }

      // 7. Build LINE message（確認：伺服器金額；未確認：預估金額＋待門市確認）
      const msg = buildLineOrderMessage(outcome, orderContact, cart);

      if (outcome.kind === 'confirmed' && outcome.repeated) {
        showUiNotice(REPEATED_ORDER_NOTICE, 'info');
      } else if (outcome.kind === 'confirmed' && outcome.priceUpdated) {
        showUiNotice(PRICE_UPDATED_NOTICE, 'info');
      }

      // 8. Redirect
      const encodedMsg = encodeURIComponent(msg);
      const lineUrl = `https://line.me/R/oaMessage/%40kiwimu/?${encodedMsg}`;

      setShowCheckoutConfirm(false);
      clearCart();

      // 手機也先把成功視窗（含複製訊息與 LINE 按鈕）準備好：萬一 LINE 沒打開、顧客按返回，
      // 購物車雖已清空，訂單訊息還在，可以手動複製再傳。
      setOrderMessage(msg);
      setOrderUnconfirmed(outcome.kind === 'unconfirmed');
      setGuestOrderId(outcome.kind === 'confirmed' && !session ? outcome.orderNumber : null);
      setOrderClaimStatus('idle');
      setOrderClaimMessage('');
      setShowDesktopOrderSuccess(true);
      if (isMobileDevice()) {
        window.location.href = lineUrl;
      }
    } catch (error) {
      console.error('結帳錯誤:', error);
      showUiNotice('發生錯誤，請稍後再試。', 'error');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };


  // --- AUTH ---
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    let revision = 0;
    let account: string | null = null;
    // Supabase also emits SIGNED_IN while it restores a saved session on page load.
    // Until the first check finishes, that is a restore and not a new login.
    let restored = false;
    let profileRevision = 0;
    let refresh = 0;
    const sync = async (source: string) => {
      const current = ++revision;
      const { data: { session } } = await client.auth.getSession();
      if (!active || current !== revision) return;
      restored = true;
      const id = session?.user.id ?? null;
      setUser(session?.user ?? null);
      if (id === account) return;
      account = id;
      setProfile(null);
      if (!id) return;
      const expected = ++profileRevision;
      trackUserEvent('site_visited', { site_id: 'moon_map', source, path: window.location.pathname });
      trackUserEvent(source === 'initial_session' ? 'session_restored' : 'login_success', { source });
      void Promise.resolve(client.rpc('update_last_seen', { p_site: 'map' })).catch(() => {});
      const mine = () => active && account === id && profileRevision === expected;
      // 人格結果的正本在測驗紀錄（護照也讀這裡）；profiles.mbti_type 目前沒有人寫入，只當備用。
      // 會員資料先顯示，人格回來再補上，查詢較慢時不會拖住姓名。
      const latest = Promise.resolve(client.rpc('get_my_latest_mbti_result')).catch(() => null);
      const { data, error } = await client.from('profiles').select('nickname, mbti_type').eq('id', id).single();
      if (!mine() || error || !data) return;
      setProfile(data);
      const result = await latest;
      const row = !result || result.error || !Array.isArray(result.data) ? null : result.data[0];
      const code = [row?.mbti_type || row?.result_type, row?.suffix].filter(Boolean).join('-').toUpperCase()
        .match(/^([EI][NS][TF][JP])(-[AT])?/)?.[0];
      if (code && mine()) setProfile({ ...data, mbti_type: code });
    };
    const schedule = (source: string) => {
      revision++;
      window.clearTimeout(refresh);
      refresh = window.setTimeout(() => {
        if (active) void sync(source).catch(() => console.warn('[map] session sync failed'));
      }, 0);
    };
    schedule('initial_session');
    const { data: { subscription } } = client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        revision++;
        window.clearTimeout(refresh);
        account = null;
        profileRevision++;
        setUser(null);
        setProfile(null);
      } else if (event === 'SIGNED_IN') schedule(restored ? 'auth_session' : 'initial_session');
    });
    const handlePassportAuthComplete = () => schedule('passport_popup');
    window.addEventListener(PASSPORT_AUTH_COMPLETE_EVENT, handlePassportAuthComplete);

    return () => {
      active = false;
      window.clearTimeout(refresh);
      window.removeEventListener(PASSPORT_AUTH_COMPLETE_EVENT, handlePassportAuthComplete);
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user || typeof window === 'undefined') return;

    const pendingRaw = localStorage.getItem(PENDING_REWARD_CLAIM_KEY);
    if (!pendingRaw) return;

    try {
      const pending = JSON.parse(pendingRaw) as { rewardId?: string; method?: string };

      if (pending.rewardId === 'egg_master_2026_q1') {
        if (localStorage.getItem('moonmoon_egg_master_code')) {
          clearPendingRewardClaim();
          return;
        }

        if (foundEggs.length >= 9 && !localStorage.getItem('moonmoon_egg_master_code')) {
          void claimEggMasterReward(foundEggs);
        }
        return;
      }

      if (pending.rewardId === STORE_BADGE_REWARD_ID) {
        clearPendingRewardClaim();
        setStoreBadgeStatus('idle');
        setStoreBadgeMessage('登入完成。請再點一次到店解鎖，完成定位後就會前往 Passport。');
      }
    } catch {
      clearPendingRewardClaim();
    }
  }, [user, foundEggs]);

  const saveOrderToPassport = async (orderId: string) => {
    setOrderClaimStatus('busy');
    setOrderClaimMessage('');
    const session = supabase ? (await supabase.auth.getSession()).data.session : null;
    const problem = session ? await claimOrder(orderId, session.access_token) : '登入未完成，請再試一次';
    track('order_claim', { result: problem ? 'failed' : 'success' });
    setOrderClaimStatus(problem ? 'idle' : 'saved');
    setOrderClaimMessage(problem ?? '');
    showUiNotice(problem ?? '這筆訂單已存進你的護照。', problem ? 'warning' : 'success');
  };

  // 按過「登入並存進護照」的客人登入完成後（彈出視窗或整頁跳轉回來）自動存入。
  useEffect(() => {
    if (!user) return;
    const orderId = takeOrderClaim();
    if (orderId) void saveOrderToPassport(orderId);
  }, [user]);

  const handleSaveOrder = () => {
    if (!guestOrderId || orderClaimStatus !== 'idle') return;
    if (user) {
      void saveOrderToPassport(guestOrderId);
      return;
    }
    rememberOrderClaim(guestOrderId);
    setOrderClaimMessage('');
    openPassportLogin({
      intent: 'map_login',
      onError: (detail) => {
        // 視窗被擋時會接著整頁跳轉登入（帶 redirectTo），這時要留著記號，回來才能存。
        if (!detail.redirectTo) forgetOrderClaim();
        setOrderClaimMessage(getPassportLoginErrorMessage(detail));
      },
    });
  };

  const handleGoogleLogin = () => {
    setLoginMessage('前往 Google 登入...');
    openPassportLogin({
      intent: 'map_login',
      onComplete: () => {
        setLoginMessage('');
        setShowLogin(false);
      },
      onError: (detail) => {
        setLoginMessage('');
        showUiNotice(getPassportLoginErrorMessage(detail), 'warning');
      },
    });
  };

  const handleLogout = async () => {
    if (!supabase || isLogoutBusy) return;
    setIsLogoutBusy(true);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      showUiNotice('已成功登出島民身份。', 'success');
    } catch {
      showUiNotice('暫時無法登出，請確認網路後重試。', 'warning');
    } finally {
      setIsLogoutBusy(false);
    }
  };

  // /menu 是 position:fixed 的全螢幕目錄，內容只在容器內捲動。手機版 rail 是 position:relative，
  // 若 body 也能捲，rail 捲走後目錄仍固定在 top:var(--ku-rail-height)，頂部就會留下一條空白。
  // 所以 /menu 鎖住 html/body 捲動（樣式在 styles/forest-a11y.css 的 html.map-menu-view）。
  useEffect(() => {
    if (!onlyMenuView) return;
    const root = document.documentElement;
    root.classList.add('map-menu-view');
    return () => root.classList.remove('map-menu-view');
  }, [onlyMenuView]);

  // 首頁標題以 index.html 的 <title> 為準，不在這裡覆寫（曾被蓋成「… | Island Landing」，
  // Google 讀到的就會是那一個）。/menu 的標題由 scripts/menu-page.mjs 產生的 HTML 提供。

  const handleStateSelect = (stateKey: string) => {
    // Toggle: if clicking the same state, close it
    if (selectedState === stateKey) {
      setShowResult(false);
      setSelectedState(null);
      return;
    }

    setSelectedState(stateKey);
    setShowResult(false); // Reset animation
    track('select_state', { state: stateKey });

    // 不再使用隨機推薦，改為使用 STATE_DATA 中的固定推薦商品列表
    setRecommendation(''); // 不需要推薦字串，使用商品列表

    // Tiny delay for visual feedback
    setTimeout(() => {
      setShowResult(true);
      track('view_mission_card', { state: stateKey });
      track('view_recommendations', {
        recommendation_type: profileMbtiRecommendation ? 'mbti' : 'mood',
        mbti_type: profile?.mbti_type || null,
        mood_state: stateKey
      });
    }, 100);
  };

  const handleDownloadCard = () => {
    if (!selectedState) return;
    track('generate_mission_card', { state: selectedState });

    const data = STATE_DATA[selectedState];
    const recommendedItemsForCard = resolveRecommendedItemNames(
      profileMbtiRecommendation ? profileMbtiRecommendation.recommendedItemIds : data.recommendedItemIds
    );
    // 推薦不足 3 項時，只印有品名的行（不印空的「• 」）
    const cardItemLines = recommendedItemsForCard
      .slice(0, 3)
      .map((itemName, idx) => `<text x="40" y="${225 + idx * 30}" font-family="serif" font-size="15" font-style="italic" fill="#333">• ${itemName}</text>`)
      .join('\n        ');

    // 隨機展籤優惠（皆為「續杯半價」，但語氣不同）
    const commonVariants = [
      // Variant 1：屁股黏住篇
      {
        header: '屁股黏住了 COUPON',
        line1: '既然都坐這麼久了，不如再來一杯。',
        line2: '分享到 IG 限動＋標記 @moon_moon_dessert',
        footer: '出示此卡＋同日同款飲料・即可享續杯半價',
      },
      // Variant 2：咖啡因成癮篇
      {
        header: '續命專用 50% OFF',
        line1: '看你一臉需要咖啡因的樣子。',
        line2: '請先發 IG 限動並標記 @moon_moon_dessert',
        footer: 'VALID TODAY・SAME DRINK・SHOW STORY FOR REFILL 50% OFF',
      },
      // Variant 3：單純口渴篇
      {
        header: '再來一杯 HALF PRICE',
        line1: '第一杯是享受，第二杯是為了不想動。',
        line2: 'Kiwimu 要求：限動標記 @moon_moon_dessert 才能啟動續杯半價',
        footer: '限當日使用・限同品項・出示限動與此卡・Kiwimu 認證',
      },
    ];

    // 隱藏版 Variant 4：稀有出現（約 5% 機率）
    const rareVariant = {
      header: '老闆沒看見 SPECIAL',
      line1: '噓。雖然我很懶，但偷偷給你一個折扣。',
      line2: '記得先發 IG 限動＋標記 @moon_moon_dessert 再低調出示此卡。',
      footer: 'SECRET COUPON・TODAY ONLY・REFILL 50% OFF',
    };

    let coupon;
    const roll = Math.random();
    if (roll < 0.05) {
      coupon = rareVariant;
    } else {
      coupon = commonVariants[Math.floor(Math.random() * commonVariants.length)];
    }

    const width = 400;
    const height = 600;

    // 1. Create SVG String with recommended products
    const svgContent = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
        <rect width="100%" height="100%" fill="${CONFIG.BRAND_COLORS.creamWhite}"/>
        <rect x="20" y="20" width="${width - 40}" height="${height - 40}" fill="white" stroke="black" stroke-width="2" stroke-dasharray="8,8"/>
        <rect x="0" y="0" width="${width}" height="10" fill="${CONFIG.BRAND_COLORS.moss}"/>
        
        <text x="40" y="60" font-family="-apple-system, BlinkMacSystemFont, 'PingFang TC', 'Heiti TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', sans-serif" font-size="12" font-weight="600" letter-spacing="2" fill="#888">MOON MOON MISSION CARD</text>
        
        <text x="40" y="100" font-family="-apple-system, BlinkMacSystemFont, 'PingFang TC', 'Heiti TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', sans-serif" font-weight="bold" font-size="14" fill="#aaa">CURRENT STATE:</text>
        <text x="40" y="135" font-family="serif" font-size="28" font-weight="bold" letter-spacing="1" fill="${CONFIG.BRAND_COLORS.emotionBlack}">${data.title}</text>
        
        <line x1="40" y1="160" x2="360" y2="160" stroke="#000" stroke-width="0.5"/>
        
        <text x="40" y="195" font-family="-apple-system, BlinkMacSystemFont, 'PingFang TC', 'Heiti TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', sans-serif" font-weight="bold" font-size="14" fill="#000">為你推薦 RECOMMENDED:</text>
        ${cardItemLines}
        
        <line x1="40" y1="315" x2="360" y2="315" stroke="#000" stroke-width="0.5"/>
        
        <rect x="40" y="335" width="320" height="90" fill="#fcfcfc" stroke="#eee" stroke-width="1" rx="8"/>
        <text x="60" y="360" font-family="-apple-system, BlinkMacSystemFont, 'PingFang TC', 'Heiti TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', sans-serif" font-weight="800" font-size="12" fill="#aaa">OUR MISSION FOR YOU:</text>
        <text x="60" y="388" font-family="serif" font-size="14" line-height="1.6" fill="#444">
          <tspan x="60" dy="0">${data.mission.substring(0, 22)}</tspan>
          <tspan x="60" dy="20">${data.mission.substring(22, 44)}</tspan>
          <tspan x="60" dy="20">${data.mission.substring(44)}</tspan>
        </text>
        
        <rect x="40" y="445" width="320" height="95" fill="${CONFIG.BRAND_COLORS.forestGold}" stroke="black" stroke-width="2" rx="4"/>
        <text x="200" y="472" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'PingFang TC', 'Heiti TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', sans-serif" font-weight="900" font-size="18" fill="#000">${coupon.header}</text>
        <text x="200" y="497" text-anchor="middle" font-family="serif" font-size="13" font-weight="bold" fill="#000">${coupon.line1}</text>
        <text x="200" y="517" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'PingFang TC', 'Heiti TC', 'Noto Sans CJK TC', 'Microsoft JhengHei', sans-serif" font-size="10" font-weight="bold" fill="#000" opacity="0.9">${coupon.line2}</text>
        
        <text x="200" y="575" text-anchor="middle" font-family="monospace" font-size="9" fill="#bbb">${coupon.footer}</text>
      </svg>
    `;

    // 2. Convert to PNG via Canvas
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const img = new Image();

    // Create a Blob URL from the SVG
    const svgBlob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    img.onload = () => {
      try {
        if (!ctx) {
          throw new Error('Canvas context not available');
        }

        ctx.fillStyle = CONFIG.BRAND_COLORS.creamWhite;
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0);

        // Export as PNG
        const pngUrl = canvas.toDataURL('image/png');

        // 檢測是否為手機
        const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

        if (isMobile) {
          // 手機：開啟新視窗顯示圖片，讓用戶長按保存
          const newWindow = window.open('', '_blank');
          if (newWindow) {
            newWindow.opener = null;
            newWindow.document.write(`
              <!DOCTYPE html>
              <html>
              <head>
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>任務卡 - 長按保存</title>
                <style>
                  body { 
                    margin: 0; 
                    padding: 20px; 
                    background: #f5f5f5; 
                    text-align: center;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                  }
                  h2 { color: #333; margin: 20px 0; font-size: 20px; }
                  img { 
                    max-width: 100%; 
                    height: auto; 
                    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                    border-radius: 8px;
                    margin: 20px 0;
                  }
                  .tip {
                    background: ${CONFIG.BRAND_COLORS.forestGold};
                    padding: 15px;
                    border-radius: 8px;
                    margin: 20px 0;
                    font-size: 16px;
                    line-height: 1.6;
                  }
                  .close-btn {
                    background: #333;
                    color: white;
                    border: none;
                    padding: 12px 24px;
                    border-radius: 8px;
                    font-size: 16px;
                    margin-top: 20px;
                    cursor: pointer;
                  }
                </style>
              </head>
              <body>
                <h2>你的任務卡已生成</h2>
                <div class="tip">
                  <strong>保存方式：</strong><br/>
                  長按下方圖片 → 選擇「儲存影像」或「下載圖片」
                </div>
                <img src="${pngUrl}" alt="Mission Card" decoding="async" />
                <button class="close-btn" onclick="window.close()">關閉此頁面</button>
              </body>
              </html>
            `);
            newWindow.document.close();
          } else {
            // 如果彈窗被阻擋，使用替代方案
            showUiNotice('任務卡已生成。請允許彈出視窗，或直接截圖保存此畫面。', 'info');
          }
        } else {
          // 電腦：直接下載
          const link = document.createElement('a');
          link.href = pngUrl;
          link.download = `月島任務卡_${data.title.split('/')[0].trim()}_${Date.now()}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);

          showUiNotice('任務卡已下載到電腦，請查看下載資料夾。', 'success');
        }

        URL.revokeObjectURL(url);
      } catch (error) {
        console.error('Canvas rendering error:', error);
        URL.revokeObjectURL(url);
        showUiNotice('圖片生成失敗，請稍後再試，或直接截圖保存。', 'error');
      }
    };

    img.onerror = (error) => {
      console.error('Image loading error:', error);
      URL.revokeObjectURL(url);
      showUiNotice('圖片載入失敗，請檢查網路連線或稍後再試。', 'error');
    };

    img.src = url;
  };

  useEffect(() => {
    const normalizedMbtiType = getMbtiTypeKey(mbtiType);

    if (!normalizedMbtiType) {
      setMenuMbtiApiRecommendation(null);
      return;
    }

    let cancelled = false;

    const loadMenuMbtiRecommendation = async () => {
      try {
        const res = await fetch(`/api/mbti-dessert?mbti=${encodeURIComponent(normalizedMbtiType)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const payload = await res.json();
        if (!cancelled) {
          setMenuMbtiApiRecommendation(payload?.data ?? null);
        }
      } catch (error) {
        console.warn('Failed to load canonical MBTI menu recommendation:', error);
        if (!cancelled) {
          setMenuMbtiApiRecommendation(null);
        }
      }
    };

    loadMenuMbtiRecommendation();

    return () => {
      cancelled = true;
    };
  }, [mbtiType]);

  useEffect(() => {
    const normalizedMbtiType = getMbtiTypeKey(profile?.mbti_type);

    if (!normalizedMbtiType) {
      setProfileMbtiApiRecommendation(null);
      return;
    }

    let cancelled = false;

    const loadProfileMbtiRecommendation = async () => {
      try {
        const res = await fetch(`/api/mbti-dessert?mbti=${encodeURIComponent(normalizedMbtiType)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const payload = await res.json();
        if (!cancelled) {
          setProfileMbtiApiRecommendation(payload?.data ?? null);
        }
      } catch (error) {
        console.warn('Failed to load canonical profile MBTI recommendation:', error);
        if (!cancelled) {
          setProfileMbtiApiRecommendation(null);
        }
      }
    };

    loadProfileMbtiRecommendation();

    return () => {
      cancelled = true;
    };
  }, [profile?.mbti_type]);

  // Auto-expand categories containing recommended items
  useEffect(() => {
    if (mbtiType && menuCategories.length > 0) {
      const mapping = resolveMbtiDisplayRecommendation(
        mbtiType,
        menuCategories,
        menuMbtiApiRecommendation
      );

      if (mapping && mapping.recommendedItemIds) {
        const recItemIds = mapping.recommendedItemIds;
        const catsToExpand = new Set<string>();

        // Find which categories have these items
        menuCategories.forEach(cat => {
          const hasRec = cat.items.some((item) => item.id && recItemIds.includes(item.id as MenuItemId));
          if (hasRec) {
            catsToExpand.add(cat.id);
          }
        });

        // Update collapsedCategories: remove IDs that should be expanded
        setCollapsedCategories(prev => {
          const next = new Set(prev);
          catsToExpand.forEach(id => next.delete(id));
          return next;
        });
      }
    }
  }, [mbtiType, menuCategories, menuMbtiApiRecommendation]);

  const menuMbtiRecommendation = resolveMbtiDisplayRecommendation(
    mbtiType,
    menuCategories,
    menuMbtiApiRecommendation
  );

  // 甜點目錄區塊（modal 與 /menu 僅目錄頁共用）
  const menuBodyContent = (
    <div className="menu-catalog">
      {/* Personalized Welcome Banner */}
      {mbtiType && menuMbtiRecommendation && (
        <div style={{
          background: `linear-gradient(135deg, ${CONFIG.BRAND_COLORS.creamWhite} 0%, #fff 100%)`,
          border: `2px solid ${CONFIG.BRAND_COLORS.moss}`,
          borderRadius: '12px',
          padding: '20px',
          marginBottom: '30px',
          boxShadow: '0 4px 15px rgba(216, 224, 56, 0.15)',
          position: 'relative',
          overflow: 'hidden'
        }}>
          <div style={{ position: 'relative', zIndex: 2 }}>
            <div className="font-mono" style={{ fontSize: '0.75rem', color: CONFIG.BRAND_COLORS.grayText, marginBottom: '8px', letterSpacing: '1px' }}>
              SOUL DESSERT MATCH
            </div>
            <h3 style={{ fontSize: '1.2rem', marginBottom: '8px', color: CONFIG.BRAND_COLORS.emotionBlack }}>
              Hi, {menuMbtiRecommendation.personality} ({mbtiType}) 的朋友！
            </h3>
            <p style={{ fontSize: '0.9rem', color: '#555', lineHeight: '1.6' }}>
              這是為你準備的<strong>靈魂甜點清單</strong>。<br />
              {menuMbtiRecommendation.reason}
            </p>
          </div>
          <div style={{
            position: 'absolute',
            right: '-10px',
            bottom: '-10px',
            fontSize: '5rem',
            opacity: 0.1,
            zIndex: 1,
            pointerEvents: 'none'
          }}>
            ✨
          </div>
        </div>
      )}

      {(() => {
        // 季節品公告：開賣中／即將開賣；兩者皆無則不渲染。
        if (!menuSeasonal) return null;
        let noticeText: string | null = null;
        if (menuSeasonal.active) {
          noticeText = `${CONFIG.SEASONAL_CAMPAIGN_LABEL}開放預訂中｜季節限定品項排在各分類最前面`;
        } else if (menuSeasonal.upcomingFrom) {
          const fromDate = new Date(menuSeasonal.upcomingFrom);
          if (!Number.isNaN(fromDate.getTime())) {
            const parts = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' }).formatToParts(fromDate);
            const month = parts.find((part) => part.type === 'month')?.value;
            const day = parts.find((part) => part.type === 'day')?.value;
            if (month && day) noticeText = `${CONFIG.SEASONAL_CAMPAIGN_LABEL}｜${month}/${day} 起開放預訂`;
          }
        }
        return noticeText ? <p className="menu-seasonal-notice" role="status">{noticeText}</p> : null;
      })()}

      <section className="season04-menu-curation" aria-label="甜點目錄策展說明">
        <div className="font-mono season04-menu-curation-kicker">
          本季策展
        </div>
        <h3>甜點不是被陳列，是被光慢慢養出來。</h3>
        <p>
          這一季以「窗邊計畫」作為入口，把綠色系列整理成一份清楚好選的甜點目錄。
          茶的深綠、果實的光、奶油的陰影與安靜的甜，會在灰黑桌面、黑盤與窗影裡慢慢展開。
        </p>
      </section>

      {menuCategories.map((cat) => {
        const isCollapsed = collapsedCategories.has(cat.id);
        const curationNote = MENU_CURATION_NOTES[cat.id];

        // Check if category has recommended items to show indicator
        const recItemIds = menuMbtiRecommendation?.recommendedItemIds ?? [];
        const hasRecommendation = recItemIds.some((recId) => cat.items.some((item) => item.id === recId));

        return (
          <div className="menu-category" key={cat.id} style={{ marginBottom: '20px', borderBottom: '1px solid #eee', paddingBottom: '20px' }}>
            <div
              className="menu-category-toggle"
              id={onlyMenuView ? `menu-category-${cat.id}` : undefined}
              aria-expanded={!isCollapsed}
              onClick={() => toggleCategory(cat.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleCategory(cat.id);
                }
              }}
              style={{
                marginBottom: '15px',
                cursor: 'pointer',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start'
              }}
            >
              <div>
                <h4 style={{ fontSize: '1.1rem', margin: 0, borderBottom: `2px solid ${CONFIG.BRAND_COLORS.moss}`, display: 'inline-block', paddingBottom: '4px' }}>
                  {cat.title}
                  {hasRecommendation && isCollapsed && (
                    <span style={{
                      marginLeft: '10px',
                      background: CONFIG.BRAND_COLORS.forestGold,
                      color: 'black',
                      fontSize: '0.75rem',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      verticalAlign: 'middle',
                      opacity: 0.8
                    }}>
                      推薦在內
                    </span>
                  )}
                </h4>
                <div className="font-mono" style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText, marginTop: '4px', fontStyle: 'italic' }}>
                  {cat.subtitle}
                </div>
                {curationNote && (
                  <div className="season04-menu-category-curation">
                    <span className="font-mono season04-menu-category-axis">{curationNote.axis}</span>
                    <span className="season04-menu-category-note">{curationNote.note}</span>
                  </div>
                )}
              </div>
              <div style={{ fontSize: '1.5rem', fontWeight: 300, transform: isCollapsed ? 'rotate(0deg)' : 'rotate(45deg)', transition: 'transform 0.3s', lineHeight: 1 }}>
                +
              </div>
            </div>
            {!isCollapsed && (
              <div className="menu-grid" style={{ animation: 'fadeIn 0.3s' }}>
                {cat.items.map((item, idx) => {
                  // Check if this specific item is recommended
                  const isRecommended = item.id ? recItemIds.includes(item.id as MenuItemId) : false;

                  return (
                    <div key={idx} className="menu-item" style={{
                      position: 'relative',
                      outline: isRecommended ? `2px solid ${CONFIG.BRAND_COLORS.moss}` : 'none',
                      borderRadius: '8px',
                      background: isRecommended ? 'rgba(255,255,255,0.8)' : 'transparent',
                      boxShadow: isRecommended ? '0 4px 15px rgba(0,0,0,0.05)' : 'none'
                    }}>
                      {isRecommended && (
                        <div style={{
                          position: 'absolute',
                          top: '-10px',
                          right: '10px',
                          background: CONFIG.BRAND_COLORS.emotionBlack,
                          color: CONFIG.BRAND_COLORS.forestGold,
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          padding: '4px 10px',
                          borderRadius: '20px',
                          zIndex: 10,
                          boxShadow: '0 2px 5px rgba(0,0,0,0.2)'
                        }}>
                          你的靈魂甜點
                        </div>
                      )}

                      {item.image && (
                        <div style={{
                          width: '100%',
                          aspectRatio: '1 / 1',
                          borderRadius: '8px',
                          overflow: 'hidden',
                          marginBottom: '12px',
                          cursor: 'default',
                          background: '#f7f3ec'
                        }}
                        >
                          <img
                            src={item.image || ''}
                            alt={item.name}
                            loading="lazy"
                            decoding="async"
                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            onError={(e) => {
                              // Keep the reserved space to avoid moving category anchors during lazy loading.
                              const box = e.currentTarget.parentElement!;
                              if (onlyMenuView) {
                                e.currentTarget.style.display = 'none';
                                box.classList.add('menu-photo-unavailable');
                              } else {
                                box.style.display = 'none';
                              }
                            }}
                          />
                        </div>
                      )}
                      <div>
                        <h4 style={{ margin: '0 0 8px 0', fontSize: '1rem', fontWeight: 700 }}>{item.name}{item.seasonal && <span className="menu-seasonal-tag">季節限定</span>}</h4>
                        {item.description && (
                          <p style={{ fontSize: '0.85rem', color: '#666', lineHeight: '1.6', marginBottom: '12px', whiteSpace: 'pre-line' }}>
                            {item.description}
                          </p>
                        )}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' }}>
                          {cat.id === 'drinks' ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                showUiNotice(`飲品僅供店內飲用，不開放預訂。歡迎來店品嚐。營業時間：${CONFIG.LINKS.hours_text}。`, 'info');
                              }}
                              style={{
                                fontSize: '0.8rem',
                                color: CONFIG.BRAND_COLORS.grayText,
                                fontStyle: 'italic',
                                padding: '8px 12px',
                                background: 'rgba(0,0,0,0.03)',
                                border: '1px dashed #ccc',
                                borderRadius: '4px',
                                cursor: 'pointer',
                                transition: 'all 0.2s'
                              }}
                              onMouseOver={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.05)'; e.currentTarget.style.borderColor = '#999'; }}
                              onMouseOut={(e) => { e.currentTarget.style.background = 'rgba(0,0,0,0.03)'; e.currentTarget.style.borderColor = '#ccc'; }}
                            >
                              僅供店內飲用 / In-store Only
                            </button>
                          ) : (
                            item.prices && item.prices.length > 0 ? (
                              item.prices.map((p, pIdx) => {
                                const spec = p.spec ?? '標準';
                                const inCart = cart.find(c => c.name === item.name && c.spec === spec);
                                return (
                                  <button
                                    key={pIdx}
                                    className="font-mono"
                                    aria-label={`${item.name} ${spec} ${p.price}，加入一份，目前已選 ${inCart?.count ?? 0} 份`}
                                    onClick={(e) => { e.stopPropagation(); addToCart(item.name, spec, String(p.price)); }}
                                    style={{
                                      fontSize: '0.8rem',
                                      color: inCart ? 'white' : '#666',
                                      background: inCart ? CONFIG.BRAND_COLORS.forestMid : 'rgba(0,0,0,0.03)',
                                      padding: '4px 10px',
                                      borderRadius: '4px',
                                      border: '1px solid transparent',
                                      cursor: 'pointer',
                                      transition: 'all 0.2s',
                                      fontWeight: inCart ? 'bold' : 'normal'
                                    }}
                                  >
                                    {p.spec}: {p.price} {inCart ? `(已選 x${inCart.count})` : ''}
                                  </button>
                                );
                              })
                            ) : (
                              <span style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText, fontStyle: 'italic', padding: '4px 0' }}>預訂規格請透過 LINE 詢問</span>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <style>{APP_STYLES}</style>

      <main className="season04-main">
      <div className="container season04-shell">
        {/* 僅甜點目錄網址 /menu：全螢幕目錄，購物車與結帳 modal 仍在上層 */}
        {onlyMenuView && (
          <div className="season04-menu-page" style={{
            position: 'fixed',
            top: 'var(--ku-rail-height)',
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 1000,
            background: CONFIG.BRAND_COLORS.creamWhite,
            overflow: 'auto',
            padding: '20px',
            paddingBottom: '120px'
          }}>
            <MenuPageHeader pickupHint={pickupHint}
              onBrowse={menuCategories.length ? () => jumpToCategory(menuCategories[0].id) : undefined} />
            {menuCategories.length > 0 && (
              <nav className="menu-shortcuts" aria-label="甜點分類">
                {menuCategories.map(cat => (
                  <button type="button" key={cat.id} onClick={() => jumpToCategory(cat.id)}>
                    {categoryLabels[cat.id] ?? cat.title.split('/')[0]}
                  </button>
                ))}
              </nav>
            )}

            {/* Loading 狀態 */}
            {loadingMenu && (
              <div role="status" style={{ textAlign: 'center', padding: '60px 20px', color: '#666' }}>
                <div style={{ fontSize: '2rem', marginBottom: '12px' }}>🌙</div>
                <p style={{ fontSize: '0.9rem' }}>菜單載入中…</p>
              </div>
            )}

            {/* 菜單完全空白（API + fallback 都失敗）*/}
            {!loadingMenu && menuCategories.length === 0 && (
              <div style={{ textAlign: 'center', padding: '60px 20px' }}>
                <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🍰</div>
                <h2 style={{ fontSize: '1.1rem', marginBottom: '12px' }}>菜單暫時無法載入</h2>
                <p style={{ fontSize: '0.9rem', color: '#666', marginBottom: '24px', lineHeight: 1.7 }}>
                  暫時無法取得菜單資料，請確認網路後再試一次。<br />
                  請透過 LINE 官方帳號查詢最新商品。
                </p>
                <a
                  href={CONFIG.LINKS.line_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-block',
                    background: 'var(--c-line-brand)',
                    color: 'white',
                    padding: '12px 28px',
                    borderRadius: '999px',
                    fontWeight: 700,
                    fontSize: '0.95rem',
                    textDecoration: 'none',
                  }}
                >
                  LINE 查詢菜單
                </a>
              </div>
            )}

            {/* 正常或 fallback 菜單內容 */}
            {!loadingMenu && menuCategories.length > 0 && (
              <div className="season04-menu-content">
                {menuBodyContent}
              </div>
            )}
          </div>
        )}

        {!onlyMenuView && <>
        <button
          type="button"
          className="map-egg-badge"
          onClick={() => {
            track('click_easter_egg_progress_badge');
            if (isEasterEggComplete) {
              showUiNotice('你已集滿 9 顆彩蛋，已為你帶到限定獎勵區。', 'success');
              document.getElementById('wallpaper-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              return;
            }
            showUiNotice(`彩蛋收集進度：已發現 ${foundEggs.length}/9。提示：仔細觀察頁面中那些看似不起眼的小圖標，他們藏著 Kiwimu 的秘密。`, 'info');
          }}
          title="彩蛋收集進度"
        >
          🥚 {foundEggs.length}/9
        </button>
        {isEasterEggComplete && !onlyMenuView && (
          <button
            type="button"
            className="map-egg-reward"
            onClick={() => {
              track('click_easter_egg_reward');
              document.getElementById('wallpaper-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            title="下載限定桌布"
          >
            🎁 已解鎖限定桌布
          </button>
        )}

        {/* A. HERO */}
        <header className="season04-hero" style={{ paddingTop: '80px', paddingBottom: '20px', position: 'relative' }}>
          <div className="season04-hero-stage">
            <HeroArt />
            <div className="season04-hero-copy">
          {/* CURRENT EXHIBITION BANNER - Moved to Top */}
          <div className="season04-exhibition-badge">
            <span className="font-mono" style={{ display: 'block', marginBottom: '8px', fontSize: '0.75rem', letterSpacing: '0.1em' }}>CURRENT EXHIBITION</span>
            <strong style={{ fontSize: '1.1rem' }}>{CONFIG.CURRENT_SEASON}</strong>

            {/* Gold Coin Egg (Hidden in Yellow Background) */}
            {/* REMOVED: Moved to 'Fortune' (New_year-2.jpg) wallpaper based on user feedback */}
          </div>

          <div
            className={`header-bird ${showEasterEgg ? 'modal-open' : ''}`}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              track('click_easter_egg');
              openEasterEgg(4);
            }}
            style={{ cursor: 'pointer' }}
            title="Kiwimu?"
          >
            <img src={headerImage || "https://res.cloudinary.com/dvizdsv4m/image/upload/v1768744158/Enter-05_nrt403.webp"} alt="Kiwimu" decoding="async" style={{ width: '100%', height: 'auto' }} />
          </div>
          <div className="map-site-kicker" style={{ marginBottom: '14px' }}>04 / Window Plan</div>
          <div className="font-mono season04-hero-utility">
            <span>WELCOME TO MOON ISLAND</span>
            {user ? (
              <div className="map-account-controls">
                <button type="button" className="map-account-button" aria-label="查看會員資料" onClick={() => setShowProfile(true)}>
                  <span className="map-account-name">{profile?.nickname || user.email?.split('@')[0]}</span>
                  {profile?.mbti_type && <span className="map-account-badge">{profile.mbti_type}</span>}
                </button>
                <button type="button" className="map-account-button" disabled={isLogoutBusy} aria-busy={isLogoutBusy} onClick={handleLogout}>
                  {isLogoutBusy ? '登出中…' : '登出'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="map-status-button"
                onClick={() => setShowLogin(true)}
              >
                領取島民狀態 STATUS
              </button>
            )}
          </div>

          {/* Logo Integration */}
          <div className="season04-hero-logo" style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '20px' }}>
            <picture style={{ display: 'flex' }}>
              <source srcSet="/assets/logo-chinese.webp" type="image/webp" />
              <img src="/assets/logo-chinese.png" alt="Moon Moon Dessert" decoding="async" style={{ maxWidth: '280px', height: 'auto', filter: 'brightness(0)' }} />
            </picture>
            <h1 style={{ fontSize: '2rem', lineHeight: '1.2', fontWeight: 700, margin: 0, opacity: 0.8 }}>
              甜點目錄
            </h1>
            <span className="font-mono season04-hero-en">DESSERT MENU</span>
          </div>

          <p className="season04-hero-tagline" style={{ color: CONFIG.BRAND_COLORS.grayText, marginBottom: '40px', position: 'relative' }}>
            {CONFIG.TAGLINE}
            <strong>從窗邊開始，把抹茶、柚子、焙茶、咖啡與奶油整理成一份可以慢慢選的甜點目錄。</strong>
            {/* Easter Egg #5 - 島主筆記 */}
            <img
              src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-03_juymmq.webp"
              alt=""
              aria-hidden="true"
              decoding="async"
              className={`easter-egg-icon ${foundEggs.includes(5) ? 'found' : ''}`}
              onClick={() => openEasterEgg(5)}
              style={{
                display: 'inline-block',
                marginLeft: '8px',
                width: '18px',
                height: '18px',
                opacity: 0.25,
                cursor: 'pointer',
                transition: 'all 0.3s ease',
                verticalAlign: 'middle'
              }}
              onMouseOver={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1.3) rotate(10deg)'; }}
              onMouseOut={(e) => { e.currentTarget.style.opacity = '0.25'; e.currentTarget.style.transform = 'scale(1) rotate(0deg)'; }}
            />
          </p>
            </div>
          </div>

          <div className="season04-actions">
          {import.meta.env.VITE_STORE_VISIT_PROOF === 'true' && (
            <details><summary>門市到訪憑證</summary>
              <StoreVisitProofPanel key={user?.id ?? 'guest'} userId={user?.id ?? null} onRequestLogin={() => setShowLogin(true)} onEvent={track} />
            </details>
          )}
          <a href={passportUrl} target="_blank" rel="noreferrer" className="btn-entry" onClick={() => track('click_hero_checkin')}>
            <div>
              <span className="font-mono text-yellow" style={{ fontSize: '0.75rem' }}>01 // INTERACT</span>
              <strong style={{ display: 'block', fontSize: '1.05rem', marginTop: '6px' }}>到店後，回護照繼續集章</strong>
              <div style={{ fontSize: '0.75rem', color: 'var(--c-gray)', marginTop: '4px', fontWeight: 'normal' }}>開啟到店任務；抵達門市後再定位或掃 QR</div>
            </div>
            <span>↗</span>
          </a>
          <button className="btn-entry is-primary" onClick={() => {
            track('click_hero_pickup');
            if (typeof window !== 'undefined' && window.gtag) {
              window.gtag('event', 'order_redirect');
            }
            window.location.href = bookingMenuUrl;
          }}>
            <div>
              <span className="font-mono text-yellow" style={{ fontSize: '0.75rem' }}>02 // ORDER NOW</span>
              <strong style={{ display: 'block', fontSize: '1.05rem', marginTop: '6px' }}>我想帶走甜點 (預訂取貨)</strong>
            </div>
            <span>→</span>
          </button>
          <button className="btn-entry" onClick={() => {
            track('click_hero_music');
            document.getElementById('spotify-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }}>
            <div>
              <span className="font-mono text-yellow" style={{ fontSize: '0.75rem' }}>03 // MUSIC</span>
              <strong style={{ display: 'block', fontSize: '1.05rem', marginTop: '6px' }}>聽一段綠光裡的音樂</strong>
            </div>
            <span>↓</span>
          </button>
          <button className="btn-entry" onClick={() => {
            track('click_hero_store_badge');
            handleStoreBadge();
          }}>
            <div>
              <span className="font-mono text-yellow" style={{ fontSize: '0.75rem' }}>04 // VISIT</span>
              <strong style={{ display: 'block', fontSize: '1.05rem', marginTop: '6px' }}>到店解鎖徽章 (100m 內)</strong>
              <div style={{ fontSize: '0.75rem', color: 'var(--c-gray)', marginTop: '4px', fontWeight: 'normal' }}>
                需開啟定位；成功會跳轉護照
              </div>
              {storeBadgeStatus === 'checking' && (
                <div style={{ fontSize: '0.75rem', color: 'var(--c-gray)', marginTop: '6px' }}>檢查定位中...</div>
              )}
              {storeDistance !== null && storeBadgeStatus !== 'granted' && (
                <div style={{ fontSize: '0.75rem', color: 'var(--c-gray)', marginTop: '6px' }}>距離約 {storeDistance.toFixed(0)} m</div>
              )}
              {storeBadgeMessage && (
                <div
                  style={{
                    fontSize: '0.75rem',
                    color: storeBadgeStatus === 'granted' ? '#2A9D8F' : '#c2410c',
                    marginTop: '6px',
                    lineHeight: 1.5,
                    fontWeight: 600,
                  }}
                >
                  {storeBadgeMessage}
                </div>
              )}
            </div>
            <span>↗</span>
          </button>
          <button className="btn-entry" onClick={() => {
            track('click_hero_easter_egg_progress');
            setShowDiscoverModal(true);
          }}>
            <div>
              <span className="font-mono text-yellow" style={{ fontSize: '0.75rem' }}>05 // DISCOVER</span>
              <strong style={{ display: 'block', fontSize: '1.05rem', marginTop: '6px' }}>找尋彩蛋 ({foundEggs.length}/9)</strong>
            </div>
            <span>→</span>
          </button>
          </div>
          {/* 放在卡片格線外：格線是 2×2＋最後一張滿版，多一張卡就會跑版。 */}
          <a className="season04-wallet-link" href={buildFromUrl(CONFIG.LINKS.passport_url, 'map_wallet', { screen: 'passport' })} onClick={() => track('wallet_open', { source_site: 'map' })}>回護照查看會員點數{memberBalance === null ? "" : ` · ${memberBalance} P`} ↗</a>
        </header>

        {/* B. EXHIBITION STORY */}
        <section className="section-padding border-y season04-story" style={{ background: 'white', position: 'relative', overflow: 'hidden' }}>
          <h2 className="font-mono season04-section-heading" style={{ marginBottom: '30px', textAlign: 'center' }}>這一季的故事</h2>

          {/* Season 04 story card: the narrative bridge from Wonder to Journey */}
          <div className="season04-story-card" style={{ marginBottom: '40px', padding: '30px', background: `linear-gradient(165deg, ${CONFIG.BRAND_COLORS.forestMid} 0%, ${CONFIG.BRAND_COLORS.forestDeep} 100%)`, borderRadius: '12px', border: '1px solid rgba(201, 205, 216, 0.35)', position: 'relative', overflow: 'hidden' }}>
            {/* 月亮 */}
            <div aria-hidden="true" style={{
              position: 'absolute',
              top: '22px',
              right: '26px',
              width: '34px',
              height: '34px',
              borderRadius: '50%',
              background: CONFIG.BRAND_COLORS.forestGold,
              boxShadow: `0 0 24px 8px rgba(201, 205, 216, 0.35)`,
              pointerEvents: 'none'
            }} />
            <h3 style={{ fontSize: '1.3rem', marginBottom: '15px', color: CONFIG.BRAND_COLORS.forestGold, paddingRight: '60px' }}>{CONFIG.CURRENT_SEASON}</h3>
            <div style={{ lineHeight: '1.9', fontSize: '0.95rem', color: 'rgba(245, 240, 232, 0.94)' }}>
              <p style={{ marginBottom: '15px' }}>
                「窗邊計畫」是一扇入口；這次的綠色系列，我們把它整理成一份<strong style={{ color: CONFIG.BRAND_COLORS.creamWhite }}>甜點目錄</strong>。
              </p>
              <p style={{ marginBottom: '15px' }}>
                甜點在這裡像標本，也像正在呼吸的日常。抹茶、柚子、綠葡萄、焙茶與咖啡，不必都長成同一種綠，而是一起留下光的層次。
              </p>
              <p style={{ marginBottom: '15px' }}>
                不必急著抵達。<span style={{ borderBottom: `2px solid ${CONFIG.BRAND_COLORS.forestGold}`, color: CONFIG.BRAND_COLORS.creamWhite }}>挑一份今天願意停下來的甜點</span>，就算完成一次小小的參展。
              </p>
              <p>
                WONDER 是看見光的第一秒，JOURNEY 是沿著味道前進，PAUSE 是把時間留在甜點旁。
              </p>
            </div>
            {/* Easter Egg #1 - 北海道誕生 */}
            <img
              src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-02_t83hem.webp"
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className={`easter-egg-icon ${foundEggs.includes(1) ? 'found' : ''}`}
              onClick={() => openEasterEgg(1)}
              style={{
                position: 'absolute',
                bottom: '12px',
                right: '12px',
                width: '22px',
                height: '22px',
                opacity: 0.2,
                cursor: 'pointer',
                transition: 'all 0.3s ease'
              }}
              onMouseOver={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1.15)'; }}
              onMouseOut={(e) => { e.currentTarget.style.opacity = '0.2'; e.currentTarget.style.transform = 'scale(1)'; }}
            />
          </div>

          {/* Moon Moon Story */}
          <div className="season04-brand-note" style={{ padding: '25px', background: CONFIG.BRAND_COLORS.creamWhite, borderLeft: `4px solid ${CONFIG.BRAND_COLORS.moss}`, position: 'relative' }}>
            <h3 className="font-mono" style={{ fontSize: '1.1rem', marginBottom: '15px' }}>MOON MOON 月島甜點店</h3>
            <p style={{ fontSize: '0.9rem', lineHeight: '1.8', color: '#666', marginBottom: '12px' }}>
              月島不只是一間甜點店，更是一個<strong>情緒展覽空間</strong>。
            </p>
            <p style={{ fontSize: '0.9rem', lineHeight: '1.8', color: '#666' }}>
              我們相信，每一口甜點都是一個故事，每一次品嚐都是一場與自己的對話。<br />
              <em style={{ fontSize: '0.85rem', color: CONFIG.BRAND_COLORS.grayText }}>「每一季一個主題。你路過，也算參展。」</em>
            </p>
            {/* Easter Egg #3 - 為什麼叫 Kiwimu */}
            <img
              src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-03_juymmq.webp"
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className={`easter-egg-icon ${foundEggs.includes(3) ? 'found' : ''}`}
              onClick={() => openEasterEgg(3)}
              style={{
                position: 'absolute',
                bottom: '15px',
                right: '15px',
                width: '20px',
                height: '20px',
                opacity: 0.25,
                cursor: 'pointer',
                transition: 'all 0.3s ease'
              }}
              onMouseOver={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1.2)'; }}
              onMouseOut={(e) => { e.currentTarget.style.opacity = '0.25'; e.currentTarget.style.transform = 'scale(1)'; }}
            />
          </div>
        </section>

        {/* C. PEAK EXPERIENCE & D. CHECK-IN (Combined with Background) */}
        <div className="season04-journey" ref={journeyRef} data-bg-ready={journeyNear ? 'true' : undefined} style={{
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          borderRadius: '24px',
          padding: '40px 20px',
          margin: '40px 0',
          color: 'white',
          position: 'relative',
          overflow: 'hidden',
          minHeight: '600px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between'
        }}>
          {/* Overlay for readability */}
          <div className="season04-journey-overlay" style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0,0,0,0.3)',
            zIndex: 1
          }}></div>

          <div className="season04-journey-content" style={{ position: 'relative', zIndex: 2 }}>
            {/* 標題與按鈕的位置都為了讓 Kiwimu 完整露出：手機上下排、電腦左右排（window-plan.css） */}
            <div className="season04-journey-heading">
              <div className="font-mono season04-act-label">02 / JOURNEY</div>
              <h2 className="font-mono" style={{ color: 'white', marginBottom: '20px', textShadow: '0 2px 4px rgba(0,0,0,0.5)' }}>沿著綠光走 / 你幾點來的</h2>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
              <button
                className={`state-btn ${selectedState === 'noon' ? 'selected' : ''}`}
                onClick={() => handleStateSelect('noon')}
              >
                12:00<br />光剛落進來
              </button>
              <div className="checkin-grid">
                <button className={`state-btn ${selectedState === 'open' ? 'selected' : ''}`} onClick={() => handleStateSelect('open')}>
                  13:00<br />沿著綠光走
                </button>
                <button className={`state-btn ${selectedState === 'three' ? 'selected' : ''}`} onClick={() => handleStateSelect('three')}>
                  15:00<br />葉影最深
                </button>
                <button className={`state-btn ${selectedState === 'golden' ? 'selected' : ''}`} onClick={() => handleStateSelect('golden')}>
                  17:00<br />窗邊變金
                </button>
                <button className={`state-btn ${selectedState === 'closing' ? 'selected' : ''}`} onClick={() => handleStateSelect('closing')}>
                  18:00<br />在甜點旁停下
                </button>
              </div>
            </div>
          </div>

          {showResult && selectedState && (() => {
            const recommendedItems = resolveRecommendedItemNames(
              profileMbtiRecommendation
                ? profileMbtiRecommendation.recommendedItemIds
                : STATE_DATA[selectedState].recommendedItemIds
            );
            return (
              <div id="result-card" className="result-card" style={{ zIndex: 2, color: 'black', background: 'transparent', padding: 0 }}>
                {/* 主內容區：改為 btn-entry 風格但取消 Hover / 點擊互動功能 */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  background: '#F8F8F8',
                  borderRadius: '16px',
                  padding: '24px',
                  marginBottom: '20px',
                  position: 'relative',
                  textAlign: 'left'
                }}>
                  <div style={{ flex: 1 }}>
                    <p style={{
                      fontSize: '0.85rem',
                      letterSpacing: '0.1em',
                      color: '#666',
                      marginBottom: '10px'
                    }}>MISSION CARD ISSUED</p>

                    <h3 style={{
                      fontSize: '1.4rem',
                      fontWeight: '800',
                      margin: '0 0 12px 0',
                      lineHeight: '1.2',
                    }}>{STATE_DATA[selectedState].title}</h3>

                    <p style={{
                      fontSize: '0.95rem',
                      lineHeight: '1.6',
                      color: '#444',
                      fontStyle: 'italic',
                      marginBottom: '16px',
                      padding: '0 8px',
                      borderLeft: '3px solid #E0E0E0'
                    }}>
                      "{STATE_DATA[selectedState].advice}"
                    </p>

                    <div style={{
                      background: '#fff',
                      padding: '16px',
                      borderRadius: '12px',
                      boxShadow: '0 2px 10px rgba(0,0,0,0.03)',
                      marginBottom: '16px'
                    }}>
                      {profileMbtiRecommendation ? (
                        <>
                          <strong style={{ display: 'block', fontSize: '0.9rem', marginBottom: '5px' }}>
                            專屬於 {profileMbtiRecommendation.personality} ({profile?.mbti_type}) 的你
                          </strong>
                          <p style={{ fontSize: '0.85rem', color: '#666', marginBottom: '10px', fontStyle: 'italic' }}>
                            {profileMbtiRecommendation.reason}
                          </p>
                        </>
                      ) : (
                        <strong style={{ display: 'block', fontSize: '0.8rem', color: '#666', marginBottom: '10px' }}>為你推薦 RECOMMENDED:</strong>
                      )}

                      <ul style={{
                        margin: 0,
                        paddingLeft: '20px',
                        lineHeight: '1.8',
                        color: '#222'
                      }}>
                        {recommendedItems.map((item, idx) => (
                          <li key={idx} style={{ marginBottom: '4px' }}>{item}</li>
                        ))}
                      </ul>

                      {!profileMbtiRecommendation && mbtiRecommendationUrl && (
                        <div style={{
                          marginTop: '12px',
                          paddingTop: '12px',
                          borderTop: '1px solid #eee',
                          fontSize: '0.85rem',
                          fontWeight: 600,
                          textAlign: 'center'
                        }}>
                          <a
                            href={mbtiRecommendationUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => track('click_mbti_cta', { source: 'recommendation_cta', state: selectedState })}
                            style={{
                              display: 'block',
                              backgroundColor: CONFIG.BRAND_COLORS.forestGold,
                              color: '#000',
                              padding: '12px',
                              borderRadius: '8px',
                              textDecoration: 'none',
                              transition: 'all 0.2s',
                              boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
                            }}
                          >
                            完成 MBTI 測驗，獲得更精準推薦
                          </a>
                        </div>
                      )}
                    </div>


                    {/* 抽籤按鈕 */}
                    <button className="btn-primary" style={{ marginTop: '20px' }} onClick={() => {
                      const f = drawAndSaveFortune();
                      setCurrentFortune(f);
                      setShowFortuneModal(true);
                      track('fortune_drawn', { level: f.level, state: selectedState });

                      // Trigger Webhook
                      if (typeof window !== 'undefined') {
                        try {
                          fetch('/api/notify-discord-activity', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              activityType: 'draw_fortune',
                              level: f.level,
                              state: STATE_DATA[selectedState].title,
                            }),
                          }).catch((err) => {
                            console.error('[ACTIVITY] Failed to notify (client):', err);
                          });
                        } catch (err) {
                          console.error('[ACTIVITY] Failed to notify (unexpected):', err);
                        }
                      }
                    }}>
                      抽展籤 DRAW FORTUNE SLIP
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
          {/* Easter Egg #7 - 險些被吃掉 */}
          <img
            src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-03_juymmq.webp"
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            className={`easter-egg-icon ${foundEggs.includes(7) ? 'found' : ''}`}
            onClick={() => openEasterEgg(7)}
            style={{
              position: 'absolute',
              bottom: '18px',
              right: '18px',
              width: '22px',
              height: '22px',
              opacity: 0.25,
              cursor: 'pointer',
              transition: 'all 0.3s ease',
              zIndex: 3
            }}
            onMouseOver={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1.2) rotate(8deg)'; }}
            onMouseOut={(e) => { e.currentTarget.style.opacity = '0.25'; e.currentTarget.style.transform = 'scale(1) rotate(0deg)'; }}
          />

        </div>

        {/* E. SOFT BUY (MENU ENTRY) */}
        <section id="menu-section" className="section-padding border-t season04-pause" style={{ background: '#fcfcfc', scrollMarginTop: '20px', position: 'relative' }}>
          <div className="season04-pause-visual">
            <picture aria-hidden="true">
              <source media="(max-width: 767px)" srcSet="/assets/season-04/pause-mobile.avif" type="image/avif" />
              <source media="(max-width: 767px)" srcSet="/assets/season-04/pause-mobile.webp" type="image/webp" />
              <source srcSet="/assets/season-04/pause-desktop.avif" type="image/avif" />
              <img src="/assets/season-04/pause-desktop.webp" alt="" loading="lazy" decoding="async" />
            </picture>
            <div className="season04-pause-copy">
              <div className="font-mono season04-act-label">03 / PAUSE</div>
              <h2>停一下。</h2>
              <p>路的盡頭不是答案，是一份亮著綠光的甜點目錄，和一份剛好想吃的甜點。</p>
            </div>
          </div>
          <h2 className="font-mono season04-menu-heading" style={{ marginBottom: '20px', textAlign: 'center' }}>甜點目錄</h2>

          {/* HIDDEN MENU SECTION (Daily Secret) */}
          {(() => {
            const hiddenCat = menuCategories.find(c => c.id === 'hidden');
            if (!hiddenCat || hiddenCat.items.length === 0) return null;

            return (
              <div style={{ maxWidth: '600px', margin: '0 auto 40px auto' }}>
                {!showHiddenMenu ? (
                  <div
                    className="hidden-seal-container"
                    onClick={() => {
                      setShowHiddenMenu(true);
                      track('reveal_hidden_menu');
                    }}
                    style={{
                      background: '#fff',
                      border: '1px solid #ddd',
                      borderRadius: '8px',
                      padding: '40px 20px',
                      textAlign: 'center',
                      boxShadow: '0 4px 15px rgba(0,0,0,0.05)',
                      backgroundImage: 'radial-gradient(#f0f0f0 1px, transparent 1px)',
                      backgroundSize: '20px 20px'
                    }}
                  >
                    <div className="wax-seal"></div>
                    <div className="font-mono" style={{ fontSize: '0.75rem', color: CONFIG.BRAND_COLORS.grayText, marginBottom: '10px', letterSpacing: '0.2em' }}>
                      TOP SECRET
                    </div>
                    <h3 style={{ fontSize: '1.2rem', margin: 0, opacity: 0.6 }}>本日隱藏限定 / Daily Secret</h3>
                    <p style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText, marginTop: '15px' }}>
                      島主的私房信籤，揭開今日驚喜
                    </p>
                  </div>
                ) : (
                  <div className={`hidden-content ${showHiddenMenu ? 'revealed' : ''}`}>
                    <div style={{
                      background: '#fff9e6',
                      border: '2px solid #f0e0b0',
                      borderRadius: '16px',
                      padding: '30px',
                      boxShadow: '0 10px 30px rgba(0,0,0,0.05)',
                      position: 'relative'
                    }}>
                      <div style={{
                        position: 'absolute',
                        top: '15px',
                        right: '15px',
                        fontSize: '0.75rem',
                        color: '#b0a070',
                        fontWeight: 700,
                        border: '1px solid #b0a070',
                        padding: '2px 8px',
                        borderRadius: '4px'
                      }}>
                        SECRET SERIES
                      </div>
                      <h3 className="font-mono" style={{ textAlign: 'center', marginBottom: '25px', color: '#8b6b23' }}>
                        ✧ 本日隱藏限定 ✧
                      </h3>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '20px' }}>
                        {hiddenCat.items.map((item: any, idx: number) => (
                          <div key={idx} style={{ textAlign: 'center', padding: '15px', background: 'rgba(255,255,255,0.5)', borderRadius: '12px' }}>
                            {item.image && <img src={item.image} alt={item.name} loading="lazy" decoding="async" style={{ width: '80px', height: '80px', borderRadius: '50%', objectFit: 'cover', marginBottom: '10px', border: '2px solid #fff' }} />}
                            <div style={{ fontWeight: 800, fontSize: '1rem', color: '#333' }}>{item.name}</div>
                            {item.description && <div style={{ fontSize: '0.75rem', color: '#666', marginTop: '4px' }}>{item.description}</div>}
                            <div style={{ marginTop: '8px', color: '#8b6b23', fontWeight: 700 }}>
                              {item.prices && item.prices.length > 0 ? item.prices[0].price : '時價'}
                            </div>
                          </div>
                        ))}
                      </div>

                      <button
                        onClick={() => setShowHiddenMenu(false)}
                        style={{
                          display: 'block',
                          margin: '25px auto 0 auto',
                          background: 'none',
                          border: 'none',
                          color: '#b0a070',
                          fontSize: '0.8rem',
                          textDecoration: 'underline',
                          cursor: 'pointer'
                        }}
                      >
                        收起信籤
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Easter Egg #6 - 秘密配方 */}
          <img
            src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-02_t83hem.webp"
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            className={`easter-egg-icon ${foundEggs.includes(6) ? 'found' : ''}`}
            onClick={() => openEasterEgg(6)}
            style={{
              position: 'absolute',
              left: '20px',
              top: '20px',
              width: '24px',
              height: '24px',
              opacity: 0.2,
              cursor: 'pointer',
              transition: 'all 0.3s ease',
              zIndex: 10
            }}
            onMouseOver={(e) => { e.currentTarget.style.opacity = '0.9'; e.currentTarget.style.transform = 'scale(1.25) rotate(-10deg)'; }}
            onMouseOut={(e) => { e.currentTarget.style.opacity = '0.2'; e.currentTarget.style.transform = 'scale(1) rotate(0deg)'; }}
          />

          <button className="season04-menu-cta" style={{
            width: '100%',
            padding: '40px 30px',
            border: 'none',
            borderRadius: '16px',
            background: CONFIG.BRAND_COLORS.forestDeep,
            color: 'white',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            gap: '15px',
            cursor: 'pointer',
            transition: 'all 0.4s var(--ease-playful)',
            boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
            position: 'relative',
            overflow: 'hidden'
          }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'scale(1.02)';
              e.currentTarget.style.background = CONFIG.BRAND_COLORS.forestMid;
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'scale(1)';
              e.currentTarget.style.background = CONFIG.BRAND_COLORS.forestDeep;
            }}
            onClick={() => {
              setShowMenu(true);
              track('view_item_list', {
                item_list_name: 'main_menu'
              });
            }}
          >
            <div style={{ fontSize: '1.5rem', fontWeight: 800, letterSpacing: '0.06em', marginBottom: '10px', textWrap: 'balance' }}>
              本季甜點與店內飲品
            </div>
            <div style={{
              background: CONFIG.BRAND_COLORS.forestGold,
              color: CONFIG.BRAND_COLORS.forestDeep,
              padding: '10px 24px',
              borderRadius: '24px',
              fontSize: '0.95rem',
              fontWeight: 700
            }}>
              打開目錄 <span aria-hidden="true">→</span>
            </div>
          </button>

          <button
            onClick={() => setShowVipModal(true)}
            className="btn-entry"
            style={{ marginTop: '16px', cursor: 'pointer' }}
          >
            <div>
              <span className="font-mono" style={{ fontSize: '1rem' }}>VIP ISLAND</span><br />
              <strong>島民的VIP島嶼</strong>
            </div>
            <span>🏝️</span>
          </button>


          <div style={{ textAlign: 'center', marginBottom: '60px' }}>
            <p style={{ marginBottom: '20px' }}>
              這不只是一次選擇，而是一場狀態的確認。<br />
              選一個關鍵字，交換一份<span style={{ borderBottom: `2px solid ${CONFIG.BRAND_COLORS.moss}`, paddingBottom: '2px' }}>甜點處方箋</span>。
            </p>
          </div>
          {/* END OF SECTIONS */}
        </section>
        </>}
      </div>

      {!onlyMenuView && <>
      {/* NEW: CURATED CONTENT */}
      <div className="season04-curated" style={{ marginTop: '80px', padding: '0 20px' }}>
        <h2 className="font-mono" style={{ marginBottom: '30px' }}>CURATED PAUSE / 留下來的片刻</h2>

        <div className="season04-curated-grid">
          {/* 1. Spotify Embed */}
          <div
            id="spotify-section"
            className="season04-curated-card season04-spotify-card"
          >
            <div className="season04-curated-card-heading">
              <div>
                <span className="font-mono text-yellow">SPOTIFY</span>
                <strong>{SPOTIFY_PLAYLISTS[activePlaylist].label}</strong>
              </div>
              <span aria-hidden="true">♪</span>
            </div>
            <p>{SPOTIFY_PLAYLISTS[activePlaylist].note}</p>
            {/* Easter Egg #2 - 神秘好友 */}
            <img
              src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-03_juymmq.webp"
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className={`easter-egg-icon ${foundEggs.includes(2) ? 'found' : ''}`}
              onClick={() => openEasterEgg(2)}
              style={{
                position: 'absolute',
                right: '8px',
                top: '8px',
                width: '22px',
                height: '22px',
                opacity: 0.25,
                cursor: 'pointer',
                transition: 'all 0.3s ease',
                zIndex: 10
              }}
              onMouseOver={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1.3)'; }}
              onMouseOut={(e) => { e.currentTarget.style.opacity = '0.25'; e.currentTarget.style.transform = 'scale(1)'; }}
            />
            <div
              className="season04-playlist-tabs"
              role="tablist"
              aria-label="選擇播放清單"
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const step = e.key === 'ArrowRight' ? 1 : -1;
                const next = (activePlaylist + step + SPOTIFY_PLAYLISTS.length) % SPOTIFY_PLAYLISTS.length;
                setActivePlaylist(next);
                (e.currentTarget.children[next] as HTMLElement | undefined)?.focus();
              }}
            >
              {SPOTIFY_PLAYLISTS.map((playlist, index) => (
                <button
                  key={playlist.id}
                  type="button"
                  role="tab"
                  id={`playlist-tab-${index}`}
                  aria-selected={index === activePlaylist}
                  aria-controls="playlist-panel"
                  tabIndex={index === activePlaylist ? 0 : -1}
                  className={`season04-playlist-tab${index === activePlaylist ? ' is-active' : ''}`}
                  onClick={() => setActivePlaylist(index)}
                >
                  {playlist.label}
                </button>
              ))}
            </div>
            <div id="playlist-panel" ref={spotifyPanelRef} role="tabpanel" aria-labelledby={`playlist-tab-${activePlaylist}`}>
              <iframe
                key={SPOTIFY_PLAYLISTS[activePlaylist].id}
                title={`Spotify 播放清單 - ${SPOTIFY_PLAYLISTS[activePlaylist].label}`}
                src={spotifyNear ? `https://open.spotify.com/embed/playlist/${SPOTIFY_PLAYLISTS[activePlaylist].id}?utm_source=generator&theme=0` : undefined}
                width="100%"
                height="352"
                frameBorder="0"
                allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                loading="lazy"
                style={{ border: 'none' }}
              ></iframe>
            </div>
          </div>

          {/* 2. Downloadables Grid */}
          <div className="season04-download-stack">

            {/* Wallpaper (multi) with lock state */}
            <div
              id="wallpaper-section"
              className="season04-curated-card season04-wallpaper-card"
              style={{
                borderRadius: '12px',
                padding: '18px 16px',
                border: '1px solid rgba(0,0,0,0.06)',
                background: 'rgba(255,255,255,0.6)',
                scrollMarginTop: '100px',
                position: 'relative'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div>
                  <span className="font-mono text-yellow" style={{ fontSize: '0.75rem' }}>DOWNLOAD</span><br />
                  <strong>WALLPAPER (桌布)</strong>
                  <div style={{ fontSize: '0.75rem', color: CONFIG.BRAND_COLORS.grayText, marginTop: '4px', lineHeight: 1.5 }}>
                    小提醒：桌布裡藏著一些小細節，多多放大觀察，說不定會發現限定小彩蛋喔！
                  </div>
                </div>
                {isEasterEggComplete ? (
                  <span style={{ opacity: 0.6 }}>🔓</span>
                ) : (
                  <span style={{ fontSize: '1.5rem' }}>🔒</span>
                )}
              </div>

              {!isEasterEggComplete && (
                <div style={{
                  background: 'rgba(255, 255, 255, 0.9)',
                  borderRadius: '10px',
                  padding: '20px',
                  textAlign: 'center',
                  border: '2px dashed rgba(0, 0, 0, 0.1)',
                  marginBottom: '12px'
                }}>
                  <div style={{ fontSize: '2rem', marginBottom: '10px' }}>🔒</div>
                  <div style={{ fontSize: '0.9rem', fontWeight: 600, marginBottom: '8px', color: '#333' }}>
                    桌布已鎖定
                  </div>
                  <div style={{ fontSize: '0.8rem', color: '#666', lineHeight: '1.6' }}>
                    找到全部 9 顆彩蛋即可解鎖<br />
                    <strong style={{ color: CONFIG.BRAND_COLORS.forestGold, background: '#000', padding: '2px 8px', borderRadius: '4px', display: 'inline-block', marginTop: '8px' }}>
                      目前進度：{foundEggs.length}/9
                    </strong>
                  </div>
                </div>
              )}

              {/* 鎖定時：整格 inert（不可聚焦、不進無障礙樹），只讓圖片淡出；標籤文字維持全不透明 */}
              <div
                className="map-wallpaper-grid"
                data-locked={!isEasterEggComplete}
                inert={!isEasterEggComplete}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                  gap: '10px',
                  filter: isEasterEggComplete ? 'none' : 'blur(8px) grayscale(1)',
                  pointerEvents: isEasterEggComplete ? 'auto' : 'none',
                  transition: 'all 0.5s ease'
                }}
              >
                {WALLPAPERS.map((wp) => (
                  <a key={wp.label} href={wp.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                    <div style={{
                      border: '1px solid rgba(0,0,0,0.08)',
                      borderRadius: '10px',
                      padding: '10px',
                      background: '#fff',
                      transition: 'transform 0.2s, box-shadow 0.2s'
                    }}>
                      <div style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        color: CONFIG.BRAND_COLORS.forestDeep,
                        marginBottom: '6px',
                        display: 'flex',
                        justifyContent: 'space-between'
                      }}>
                        <span>{wp.label}</span>
                        <span>⬇</span>
                      </div>
                      <div style={{ position: 'relative' }}>
                        <img src={cloudinaryResize(wp.url, 360)} alt={wp.label} loading="lazy" decoding="async" style={{ width: '100%', height: 'auto', borderRadius: '6px', aspectRatio: '9/16', objectFit: 'cover' }} />

                        {/* Red Envelope Egg (Hidden in Spring Wallpaper) */}
                        {wp.label === 'Spring' && (
                          <div
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setShowRedEnvelopeModal(true);
                              track('lny_egg_clicked', { source: 'wallpaper_red_envelope' });
                            }}
                            style={{
                              position: 'absolute',
                              bottom: '25%',
                              left: '20%',
                              width: '24px',
                              height: '24px',
                              cursor: 'pointer',
                              fontSize: '20px',
                              lineHeight: '24px',
                              textAlign: 'center',
                              filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))',
                              transition: 'transform 0.2s, filter 0.2s',
                              zIndex: 10
                            }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.transform = 'scale(1.3)';
                              e.currentTarget.style.filter = 'drop-shadow(0 4px 8px rgba(255,0,0,0.5))';
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.transform = 'scale(1)';
                              e.currentTarget.style.filter = 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))';
                            }}
                          >
                            🧧
                          </div>
                        )}

                        {/* Gold Coin Egg (Hidden in Fortune/Yellow Wallpaper) */}
                        {wp.label === 'Fortune' && (
                          <div
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setShowGoldCoinModal(true);
                              track('lny_egg_clicked', { source: 'wallpaper_gold_coin' });
                            }}
                            style={{
                              position: 'absolute',
                              top: '25%',
                              right: '20%',
                              width: '24px',
                              height: '24px',
                              cursor: 'pointer',
                              fontSize: '20px',
                              lineHeight: '24px',
                              textAlign: 'center',
                              filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))',
                              transition: 'transform 0.2s, filter 0.2s',
                              zIndex: 10
                            }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.transform = 'scale(1.3)';
                              e.currentTarget.style.filter = 'drop-shadow(0 4px 8px rgba(255,215,0,0.8))';
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.transform = 'scale(1)';
                              e.currentTarget.style.filter = 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))';
                            }}
                          >
                            💰
                          </div>
                        )}
                      </div>
                    </div>
                  </a>
                ))}
              </div>

              {isEasterEggComplete && (
                <div style={{ marginTop: '20px', textAlign: 'center' }}>
                  <p style={{ fontSize: '0.85rem', color: '#666', marginBottom: '15px' }}>
                    🎉 恭喜通關！還有兩份特別獎勵...
                  </p>

                  {/* Reward Claim Code Display */}
                  {(() => {
                    if (rewardClaimStatus === 'saving') {
                      return (
                        <p style={{ fontSize: '0.85rem', color: CONFIG.BRAND_COLORS.grayText }}>正在產生兌換碼...</p>
                      );
                    }
                    if (rewardClaimStatus === 'error' && !eggMasterCode) {
                      return (
                        <p style={{ fontSize: '0.85rem', color: '#c00' }}>兌換碼產生失敗，請重新整理頁面或聯繫客服。</p>
                      );
                    }
                    if (eggMasterCode) {
                      return (
                        <div style={{
                          background: '#f9f9f9',
                          border: '1px solid #eee',
                          borderRadius: '12px',
                          padding: '15px',
                          marginBottom: '15px'
                        }}>
                          <p style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText, marginBottom: '8px' }}>
                            你的兌換碼（截圖保存）
                          </p>
                          <div
                            onClick={() => {
                              copyTextWithNotice(
                                eggMasterCode,
                                '已複製兌換碼。',
                                '目前裝置不支援一鍵複製，請長按選取文字手動複製或截圖保存。',
                                '複製失敗，請手動複製或截圖保存兌換碼。'
                              );
                            }}
                            style={{
                              background: '#000',
                              color: CONFIG.BRAND_COLORS.forestGold,
                              padding: '12px',
                              borderRadius: '8px',
                              fontFamily: MONO_FONT_STACK,
                              fontSize: '0.85rem',
                              letterSpacing: '1px',
                              cursor: 'pointer',
                              textAlign: 'center',
                              wordBreak: 'break-all'
                            }}
                          >
                            {eggMasterCode}
                            <div style={{ fontSize: '0.75rem', color: '#888', marginTop: '4px' }}>
                              TAP TO COPY
                            </div>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {/* Passport Badge Button */}
                  {eggMasterCode && (
                    <a
                      href={`${CONFIG.LINKS.passport_url}?claim_code=${eggMasterCode}&reward=egg_master_2026_q1&from=map_egg_master`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'inline-block',
                        background: CONFIG.BRAND_COLORS.forestDeep,
                        color: CONFIG.BRAND_COLORS.creamWhite,
                        border: 'none',
                        padding: '10px 20px',
                        borderRadius: '999px',
                        fontWeight: 700,
                        fontSize: '0.9rem',
                        cursor: 'pointer',
                        boxShadow: '0 6px 16px rgba(31, 47, 31, 0.18)',
                        width: '100%',
                        maxWidth: '300px',
                        textDecoration: 'none',
                        textAlign: 'center'
                      }}
                    >
                      🏅 前往護照領取限定徽章
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Theme */}
            <div style={{ position: 'relative' }}>
              <a href={CONFIG.LINKS.line_theme_url} target="_blank" rel="noreferrer" className="btn-entry" style={{ minHeight: '80px' }}>
                <div>
                  <span className="font-mono text-blue" style={{ fontSize: '0.8rem' }}>LINE STORE</span><br />
                  <strong>OFFICIAL THEME (主題)</strong>
                </div>
                <span>↗</span>
              </a>
              {/* Easter Egg #9 - 對了，我們有出貼圖 */}
              <img
                src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-03_juymmq.webp"
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className={`easter-egg-icon ${foundEggs.includes(9) ? 'found' : ''}`}
                onClick={() => openEasterEgg(9)}
                style={{
                  position: 'absolute',
                  top: '8px',
                  right: '8px',
                  width: '20px',
                  height: '20px',
                  opacity: 0.15,
                  cursor: 'pointer',
                  transition: 'all 0.3s ease',
                  zIndex: 3
                }}
                onMouseOver={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1.2) rotate(8deg)'; }}
                onMouseOut={(e) => { e.currentTarget.style.opacity = '0.15'; e.currentTarget.style.transform = 'scale(1) rotate(0deg)'; }}
                title="?"
              />
            </div>

          </div>
        </div>
        {/* Container closing div removed */}
        {/* F. FOOTER */}
        <footer className="season04-footer" style={{ padding: '60px 0', borderTop: '1px solid black', fontSize: '0.9rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '40px', marginBottom: '40px' }}>
            <div>
              <h5 className="font-mono" style={{ marginBottom: '15px' }}>ISLAND INFO</h5>
              <p style={{ marginBottom: '10px' }}>
                {/* Google Maps Link */}
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(CONFIG.LINKS.address_text)}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'underline' }}
                >
                  {CONFIG.LINKS.address_text} ↗
                </a>
              </p>
              <p>
                {CONFIG.LINKS.hours_text}<br />
                <span style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.creamWhite }}>(依 Google Maps 與公告為主)</span>
              </p>
              <p style={{ marginTop: '10px' }}>
                <a href={CONFIG.LINKS.phone_url} style={{ textDecoration: 'underline', whiteSpace: 'nowrap' }}>電話 {CONFIG.LINKS.phone_text}</a>
              </p>
            </div>
            <div>
              <h5 className="font-mono" style={{ marginBottom: '15px' }}>CONTACT</h5>
              <ul style={{ listStyle: 'none' }}>
                <li style={{ marginBottom: '12px' }}>
                  <a href={CONFIG.LINKS.instagram_moonmoon_url} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" /></svg>
                    <span>Instagram</span>
                  </a>
                </li>
                <li style={{ marginBottom: '12px' }}>
                  <a href={CONFIG.LINKS.line_url} target="_blank" rel="noreferrer" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M24 10.304c0-5.231-5.383-9.504-12-9.504-6.617 0-12 4.273-12 9.504 0 4.691 4.272 8.611 10.05 9.358.391.084.922.258 1.057.592.121.298.079.766.038 1.068l-.164 1.006c-.049.303-.239 1.187 1.029.648 1.268-.539 6.848-4.032 9.339-6.903l.01-.01c1.479-1.637 2.641-3.619 2.641-5.859zm-16.142 4.671h-2.131c-.347 0-.631-.284-.631-.631v-4.437c0-.347.284-.631.631-.631h2.131c.347 0 .631.284.631.631s-.284.631-.631.631h-1.5v.942h1.5c.347 0 .631.284.631.631s-.284.631-.631.631h-1.5v.942h1.5c.347 0 .631.284.631.631s-.284.631-.631.631zm3.837 0h-2.131c-.347 0-.631-.284-.631-.631v-4.437c0-.347.284-.631.631-.631.347 0 .631.284.631.631v3.806h1.5c.347 0 .631.284.631.631s-.284.631-.631.631zm2.345 0c-.347 0-.631-.284-.631-.631v-4.437c0-.347.284-.631.631-.631s.631.284.631.631v4.437c0 .347-.284.631-.631.631zm5.222 0h-2.131c-.347 0-.631-.284-.631-.631v-4.437c0-.347.284-.631.631-.631h2.131c.347 0 .631.284.631.631s-.284.631-.631.631h-1.5v.942h1.5c.347 0 .631.284.631.631s-.284.631-.631.631h-1.5v.942h1.5c.347 0 .631.284.631.631s-.284.631-.631.631h-1.5v.942h1.5c.347 0 .631.284.631.631s-.284.631-.631.631z" /></svg>
                    <span>LINE Official</span>
                  </a>
                </li>
                <li style={{ marginBottom: '12px' }}>
                  <a
                    href="#spotify-section"
                    onClick={(e) => {
                      e.preventDefault();
                      track('click_footer_spotify_playlists');
                      document.getElementById('spotify-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.52 17.34c-.24.36-.66.48-1.02.24-2.82-1.74-6.36-2.1-10.56-1.14-.42.12-.78-.18-.9-.54-.12-.42.18-.78.54-.9 4.56-1.02 8.52-.6 11.64 1.32.42.18.48.66.3 1.02zm1.44-3.3c-.3.42-.84.6-1.26.3-3.24-1.98-8.16-2.58-11.94-1.38-.48.12-1.02-.12-1.14-.6-.12-.48.12-1.02.6-1.14C9.6 9.9 15 10.56 18.72 12.84c.36.18.54.78.24 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.3c-.6.18-1.2-.18-1.38-.72-.18-.6.18-1.2.72-1.38 4.26-1.26 11.28-1.02 15.72 1.62.54.3.72 1.02.42 1.56-.3.42-1.02.6-1.56.3z" /></svg>
                    <span>Spotify Playlists</span>
                  </a>
                </li>
              </ul>
            </div>
          </div>
          <div style={{ position: 'relative' }}>
            <p style={{ textAlign: 'center', color: '#999', fontSize: '0.8rem', paddingInline: '40px' }}>
              © {new Date().getFullYear()} {CONFIG.STORE_NAME_EN}. All Rights Reserved.
            </p>
            {/* Easter Egg #8：原本藏在「新篇章準備中」那一塊，該塊收起後移到這裡，9 個彩蛋才收得齊 */}
            <img
              src="https://res.cloudinary.com/dvizdsv4m/image/upload/f_auto,q_auto,w_96/v1768744157/Enter-02_t83hem.webp"
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className={`easter-egg-icon ${foundEggs.includes(8) ? 'found' : ''}`}
              onClick={() => openEasterEgg(8)}
              style={{
                position: 'absolute',
                right: '4px',
                top: '50%',
                translate: '0 -50%',
                width: '24px',
                height: '24px',
                opacity: 0.2,
                cursor: 'pointer',
                transition: 'all 0.3s ease'
              }}
              onMouseOver={(e) => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.transform = 'scale(1.2) rotate(8deg)'; }}
              onMouseOut={(e) => { e.currentTarget.style.opacity = '0.2'; e.currentTarget.style.transform = 'scale(1) rotate(0deg)'; }}
              title="?"
            />
          </div>
        </footer >
      </div >
      </>}
      </main>

      {/* --- MODALS --- */}

      {/* DISCOVER PROGRESS MODAL (M1) */}
      {showDiscoverModal && (
        <div className="modal-overlay" onClick={() => setShowDiscoverModal(false)} style={{ zIndex: 1000 }}>
          <ModalCard className="modal-card" label="找尋彩蛋" onClose={() => setShowDiscoverModal(false)} style={{ maxWidth: '400px', backgroundColor: 'rgba(255,255,255,0.85)', backdropFilter: 'blur(20px)' }}>
            <div className="modal-header" style={{ border: 'none', paddingBottom: 0 }}>
              <div className="font-mono" style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText }}>PROGRESS</div>
              <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowDiscoverModal(false)}>×</button>
            </div>
            <div className="modal-body" style={{ textAlign: 'center', padding: '10px 30px 40px 30px' }}>
              <div style={{ fontSize: '3rem', marginBottom: '20px' }}>🥚</div>
              <h3 className="font-mono" style={{ fontSize: '1.2rem', marginBottom: '15px' }}>找尋彩蛋 ({foundEggs.length}/9)</h3>
              <div style={{ height: '8px', width: '100%', background: '#eee', borderRadius: '4px', marginBottom: '20px', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${(foundEggs.length / 9) * 100}%`, background: CONFIG.BRAND_COLORS.moss, transition: 'width 0.8s ease-out' }} />
              </div>
              <p style={{ lineHeight: '1.8', color: '#555', fontSize: '0.9rem' }}>
                目前收集到 {foundEggs.length} / 9 個彩蛋！<br />
                仔細觀察頁面中那些看似不起眼的小圖標...<br />
                他們藏著 Kiwimu 的秘密 ✨
              </p>
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: '8px',
                marginTop: '18px',
                textAlign: 'left'
              }}>
                {EASTER_EGGS.map((egg) => {
                  const isFound = foundEggs.includes(egg.id);
                  return (
                    <button
                      key={egg.id}
                      type="button"
                      onClick={() => {
                        if (!isFound) return;
                        setCurrentEasterEgg(egg.id);
                        setShowEasterEgg(true);
                      }}
                      disabled={!isFound}
                      style={{
                        minHeight: '76px',
                        border: `1px solid ${isFound ? CONFIG.BRAND_COLORS.emotionBlack : 'rgba(0,0,0,0.08)'}`,
                        borderRadius: '8px',
                        background: isFound ? '#fff' : 'rgba(255,255,255,0.45)',
                        color: isFound ? '#111' : '#9a9a9a',
                        padding: '8px',
                        cursor: isFound ? 'pointer' : 'default',
                        textAlign: 'left',
                        boxShadow: isFound ? '0 6px 14px rgba(31, 47, 31, 0.14)' : 'none'
                      }}
                    >
                      <div className="font-mono" style={{ fontSize: '0.75rem', marginBottom: '5px' }}>
                        #{String(egg.id).padStart(2, '0')} {isFound ? 'FOUND' : 'LOCKED'}
                      </div>
                      <div style={{ fontSize: '0.76rem', fontWeight: 700, lineHeight: 1.35 }}>
                        {isFound ? egg.title : '???'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </ModalCard>
        </div>
      )}

      {/* 加入購物列的朗讀區（看不到，只給螢幕閱讀器；畫面上的提示在 .map-cart-bar） */}
      <div className="map-cart-feedback" role="status" aria-atomic="true">
        {cartToast && !showCheckoutConfirm && <span>{cartToast.message}</span>}
      </div>

      {uiNotice && (
        <div
          aria-live="polite"
          className="map-ui-notice"
          data-tone={uiNotice.tone}
          style={{
            position: 'fixed',
            top: 'calc(var(--ku-rail-height) + 12px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 10000,
            width: 'min(92vw, 560px)',
            background:
              uiNotice.tone === 'success' ? CONFIG.BRAND_COLORS.forestMid :
              uiNotice.tone === 'warning' ? CONFIG.BRAND_COLORS.forestGold :
              uiNotice.tone === 'error' ? 'rgba(145, 29, 29, 0.96)' :
              CONFIG.BRAND_COLORS.forestDeep,
            color: uiNotice.tone === 'warning' ? CONFIG.BRAND_COLORS.forestDeep : CONFIG.BRAND_COLORS.creamWhite,
            padding: '14px 18px',
            borderRadius: '14px',
            boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
            fontSize: '0.92rem',
            lineHeight: 1.6,
            whiteSpace: 'pre-line',
            textAlign: 'center',
            animation: 'fadeInUp 0.25s ease-out'
          }}
        >
          {uiNotice.message}
        </div>
      )}

      {/* MENU MODAL */}
      {
        showMenu && (
          <div className="modal-overlay season04-menu-modal" onClick={() => setShowMenu(false)}>
            <ModalCard className="modal-card season04-menu-modal-card" label="甜點目錄" onClose={() => setShowMenu(false)} companionSelector=".map-cart-bar">
              <div className="modal-header">
                <div>
                  <h3 className="font-mono" style={{ margin: 0, fontSize: '1.5rem', letterSpacing: '0.05em' }}>甜點目錄</h3>
                </div>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowMenu(false)}>×</button>
              </div>

              <div className="modal-body">
                {loadingMenu ? (
                  <div style={{ textAlign: 'center', padding: '60px', color: CONFIG.BRAND_COLORS.grayText }}>
                    <div style={{ fontSize: '1.5rem', marginBottom: '10px' }}>⏳</div>
                    載入甜點目錄中...
                  </div>
                ) : menuCategories.length === 0 ? (
                  <div role="status" style={{ textAlign: 'center', padding: '60px 20px', color: '#666' }}>
                    <div style={{ fontSize: '1.5rem', marginBottom: '10px' }}>🍰</div>
                    菜單暫時無法載入，請透過 LINE 官方帳號查詢最新菜單。
                  </div>
                ) : (
                  menuBodyContent
                )}
              </div>
            </ModalCard>
          </div>
        )
      }

      {/* Easter Egg Modal - NEW */}
      {
        showEasterEgg && currentEasterEgg !== null && (
          <div
            className="modal-overlay"
            onClick={() => setShowEasterEgg(false)}
            style={{ zIndex: 3500, background: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(10px)' }}
          >
            <ModalCard
              className="result-card"
              label="彩蛋" onClose={() => setShowEasterEgg(false)}
              style={{
                maxWidth: '420px',
                background: 'rgba(255, 255, 255, 0.95)',
                backdropFilter: 'blur(30px) saturate(200%)',
                border: `3px solid ${CONFIG.BRAND_COLORS.moss}`,
                borderRadius: '20px',
                boxShadow: '0 25px 50px rgba(0,0,0,0.25), inset 0 0 0 1px rgba(255,255,255,0.6)',
                padding: '35px 30px',
                color: CONFIG.BRAND_COLORS.emotionBlack
              }}
            >
              <div style={{ textAlign: 'center', marginBottom: '25px' }}>
                <div style={{
                  fontSize: '3rem',
                  marginBottom: '15px',
                  filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.1))'
                }}>🥚</div>
                <h3 style={{
                  fontSize: '1.3rem',
                  color: CONFIG.BRAND_COLORS.emotionBlack,
                  marginBottom: '8px',
                  fontWeight: 700
                }}>
                  {EASTER_EGGS[currentEasterEgg - 1]?.title}
                </h3>
                <p style={{
                  fontSize: '0.75rem',
                  color: CONFIG.BRAND_COLORS.grayText,
                  fontFamily: MONO_FONT_STACK,
                  letterSpacing: '0.05em'
                }}>
                  EASTER EGG #{currentEasterEgg}/9
                </p>
              </div>

              <div style={{
                lineHeight: '1.9',
                fontSize: '0.95rem',
                color: '#333',
                whiteSpace: 'pre-line',
                marginBottom: EASTER_EGGS[currentEasterEgg - 1]?.link ? '15px' : '25px',
                padding: '20px',
                background: 'rgba(248, 248, 248, 0.6)',
                borderRadius: '12px',
                border: '1px solid rgba(0,0,0,0.05)'
              }}>
                {EASTER_EGGS[currentEasterEgg - 1]?.content}
              </div>
              {EASTER_EGGS[currentEasterEgg - 1]?.link && (
                <a
                  href={EASTER_EGGS[currentEasterEgg - 1]!.link}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '12px',
                    marginBottom: '20px',
                    background: 'var(--c-line-brand-alt)',
                    color: '#fff',
                    textAlign: 'center',
                    borderRadius: '10px',
                    fontWeight: 700,
                    fontSize: '0.9rem',
                    textDecoration: 'none',
                    letterSpacing: '0.05em'
                  }}
                >
                  {EASTER_EGGS[currentEasterEgg - 1]!.linkText}
                </a>
              )}

              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '15px 20px',
                background: `linear-gradient(135deg, ${CONFIG.BRAND_COLORS.moss}20, ${CONFIG.BRAND_COLORS.forestMid}10)`,
                borderRadius: '10px',
                marginBottom: '20px'
              }}>
                <span style={{ fontSize: '0.85rem', color: '#666' }}>
                  收集進度
                </span>
                <strong style={{ fontSize: '1.1rem', color: CONFIG.BRAND_COLORS.emotionBlack }}>
                  {foundEggs.length} / 9
                </strong>
              </div>

              <button
                onClick={() => setShowEasterEgg(false)}
                style={{
                  width: '100%',
                  padding: '14px',
                  background: CONFIG.BRAND_COLORS.emotionBlack,
                  color: 'white',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '0.95rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  transition: 'all 0.3s ease',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.background = '#333';
                  e.currentTarget.style.transform = 'translateY(-2px)';
                  e.currentTarget.style.boxShadow = '0 6px 16px rgba(0,0,0,0.2)';
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.background = CONFIG.BRAND_COLORS.emotionBlack;
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.15)';
                }}
              >
                繼續探索 ✨
              </button>
            </ModalCard>
          </div>
        )
      }


      {/* OLD Story Modal - Keep for header bird */}
      {
        showStory && (
          <div className="modal-overlay" onClick={() => setShowStory(false)} style={{ zIndex: 3000, background: 'rgba(255,255,255,0.4)', backdropFilter: 'blur(4px)' }}>
            {/* Story Modal - Glassmorphism Style */}
            <ModalCard
              className="result-card"
              label="Kiwimu 的故事" onClose={() => setShowStory(false)}
              style={{
                maxWidth: '400px',
                border: '1px solid rgba(255,255,255,0.8)',
                background: 'rgba(255,255,255,0.7)',
                backdropFilter: 'blur(20px) saturate(180%)',
                boxShadow: '0 20px 40px rgba(0,0,0,0.1), inset 0 0 0 1px rgba(255,255,255,0.5)',
                color: CONFIG.BRAND_COLORS.emotionBlack,
                marginTop: '0' // Align centered in modal-overlay
              }}
            >
              <div style={{ textAlign: 'center', marginBottom: '30px' }}>
                <div style={{ width: '80px', height: '80px', background: 'white', borderRadius: '50%', margin: '0 auto 20px', overflow: 'hidden', padding: '10px', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                  <img src={headerImage} alt="Kiwimu" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                </div>
                <h3 className="font-mono" style={{ fontSize: '1.2rem', color: CONFIG.BRAND_COLORS.moss, marginBottom: '5px', textShadow: '0 1px 2px rgba(0,0,0,0.1)' }}>WHO IS KIWIMU?</h3>
                <p style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText }}>(The Origin Story)</p>
              </div>

              <div style={{ lineHeight: '1.8', fontSize: '0.95rem', fontFamily: 'serif', padding: '0 10px', color: '#444' }}>
                <p style={{ marginBottom: '20px' }}>
                  Kiwimu 是從<span style={{ color: CONFIG.BRAND_COLORS.moss, fontWeight: 700 }}>鮮奶油</span>裡誕生的生物。
                </p>
                <p style={{ marginBottom: '20px' }}>
                  牠不是誰的答案，也不是完美模板——牠更像一面溫柔的鏡子。
                </p>
                <p style={{ marginBottom: '20px' }}>
                  當你焦慮、委屈、逞強，或覺得自己不夠好時，牠會先融化，像一團柔軟的白，把你的情緒接住；
                </p>
                <p>
                  等你願意整理，它又會重新打發成形，變回可以前進的你。
                </p>
              </div>

              <button
                onClick={() => setShowStory(false)}
                style={{
                  marginTop: '40px',
                  width: '100%',
                  padding: '15px',
                  border: '1px solid rgba(0,0,0,0.1)',
                  borderRadius: '30px',
                  background: 'rgba(255,255,255,0.5)',
                  color: '#666',
                  fontSize: '0.8rem',
                  letterSpacing: '0.1em',
                  cursor: 'pointer',
                  transition: 'all 0.2s'
                }}
                onMouseOver={(e) => e.currentTarget.style.background = 'white'}
                onMouseOut={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.5)'}
              >
                CLOSE DIARY
              </button>
            </ModalCard>
          </div>
        )
      }

      {/* CHECKOUT CONFIRMATION MODAL */}
      {
        showCheckoutConfirm && (
          <div className="modal-overlay" onClick={closeCheckoutForm} style={{ zIndex: 3000 }}>
            <ModalCard className="modal-card" label="訂購確認" onClose={closeCheckoutForm} returnFocusSelector="[data-checkout-trigger]" style={{ maxWidth: '500px', zIndex: 3001, background: '#fff' }}>
              <div className="modal-header" style={{ background: CONFIG.BRAND_COLORS.forestGold }}>
                <h3 className="font-mono" style={{ margin: 0 }}>訂購確認 Check Order</h3>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={closeCheckoutForm}>×</button>
              </div>
              <div className="modal-body">
                <div style={{ marginBottom: '20px', maxHeight: '30vh', overflowY: 'auto' }}>
                  {cart.map((item, idx) => {
                    const unitPrice = parseCartUnitPrice(item.price);

                    return (
                      <div
                        key={`${item.name}-${item.spec}-${idx}`}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'minmax(0, 1fr) auto',
                          gap: '12px',
                          alignItems: 'center',
                          padding: '12px 0',
                          borderBottom: '1px solid #eee'
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, lineHeight: 1.45 }}>{item.name}</div>
                          <div style={{ fontSize: '0.85rem', color: '#666' }}>
                            {item.spec} / {item.price}
                          </div>
                        </div>
                        <div style={{ display: 'grid', justifyItems: 'end', gap: '6px' }}>
                          <div
                            aria-label={`${item.name} ${item.spec} 數量`}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '44px 38px 44px',
                              alignItems: 'center',
                              border: '1px solid var(--c-line)',
                              borderRadius: '999px',
                              overflow: 'hidden',
                              background: '#fff'
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => changeCartItemCount(item.name, item.spec, -1)}
                              disabled={submitting}
                              aria-label={`減少 ${item.name} ${item.spec} 數量`}
                              style={{
                                height: '44px',
                                fontSize: '1rem',
                                fontWeight: 700,
                                color: '#333',
                                borderRight: '1px solid #eee',
                                cursor: submitting ? 'wait' : 'pointer'
                              }}
                            >
                              -
                            </button>
                            <span style={{ textAlign: 'center', fontWeight: 700, fontSize: '0.95rem' }}>
                              {item.count}
                            </span>
                            <button
                              type="button"
                              onClick={() => changeCartItemCount(item.name, item.spec, 1)}
                              disabled={submitting}
                              aria-label={`增加 ${item.name} ${item.spec} 數量`}
                              style={{
                                height: '44px',
                                fontSize: '1rem',
                                fontWeight: 700,
                                color: '#333',
                                borderLeft: '1px solid #eee',
                                cursor: submitting ? 'wait' : 'pointer'
                              }}
                            >
                              +
                            </button>
                          </div>
                          <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>
                            ${unitPrice * item.count}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '15px 0', borderTop: '2px solid black', fontWeight: 700, fontSize: '1.2rem', marginBottom: '20px' }}>
                  <span>TOTAL</span>
                  <span>${calculateTotal()}</span>
                </div>

                <p style={{ background: '#f8f8f8', padding: '10px', fontSize: '0.85rem', color: '#555', borderRadius: '8px', marginBottom: '20px' }}>
                  請確認以下資訊正確，我們會用此資訊與您對帳。
                </p>

                <div style={{ marginBottom: '15px' }}>
                  <label htmlFor="checkout-name" style={{ display: 'block', marginBottom: '5px', fontWeight: 700, fontSize: '0.9rem' }}>訂購人姓名 Name <span style={{ color: 'red' }}>*</span></label>
                  <input
                    id="checkout-name"
                    ref={(el) => { checkoutFieldRefs.current.name = el; }}
                    type="text"
                    autoComplete="name"
                    placeholder="請輸入真實姓名"
                    value={customerName}
                    aria-invalid={checkoutFieldErrors.name ? true : undefined}
                    aria-describedby={checkoutFieldErrors.name ? 'checkout-name-error' : undefined}
                    onChange={(e) => { setCustomerName(e.target.value); clearCheckoutFieldError('name'); }}
                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: checkoutFieldErrors.name ? CHECKOUT_ERROR_BORDER : '1px solid var(--c-line)', fontSize: '1rem' }}
                  />
                  {checkoutFieldErrors.name && <p id="checkout-name-error" style={CHECKOUT_FIELD_ERROR_STYLE}>{checkoutFieldErrors.name}</p>}
                </div>

                <div style={{ marginBottom: '15px' }}>
                  <label htmlFor="checkout-phone" style={{ display: 'block', marginBottom: '5px', fontWeight: 700, fontSize: '0.9rem' }}>手機號碼 Phone <span style={{ color: 'red' }}>*</span></label>
                  <input
                    id="checkout-phone"
                    ref={(el) => { checkoutFieldRefs.current.phone = el; }}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="0912 345 678"
                    maxLength={20}
                    value={customerPhone}
                    aria-invalid={checkoutFieldErrors.phone ? true : undefined}
                    aria-describedby={checkoutFieldErrors.phone ? 'checkout-phone-error' : undefined}
                    onChange={(e) => { setCustomerPhone(e.target.value); clearCheckoutFieldError('phone'); }}
                    onBlur={() => {
                      const normalized = normalizeTwMobile(customerPhone);
                      if (/^09\d{8}$/.test(normalized) && normalized !== customerPhone) setCustomerPhone(normalized);
                    }}
                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: checkoutFieldErrors.phone ? CHECKOUT_ERROR_BORDER : '1px solid var(--c-line)', fontSize: '1rem' }}
                  />
                  {checkoutFieldErrors.phone && <p id="checkout-phone-error" style={CHECKOUT_FIELD_ERROR_STYLE}>{checkoutFieldErrors.phone}</p>}
                </div>

                <div
                  ref={(el) => { checkoutFieldRefs.current.date = el; }}
                  style={{ marginBottom: '20px', borderRadius: '10px', outline: checkoutFieldErrors.date ? CHECKOUT_ERROR_BORDER : undefined, outlineOffset: '4px' }}
                >
                  <label style={{ display: 'block', marginBottom: '8px', fontWeight: 700, fontSize: '0.9rem' }}>預計取貨日期 Pickup Date <span style={{ color: 'red' }}>*</span></label>
                  <LazyPickupDatePicker
                    selected={pickupDate}
                    onChange={(date: Date | null) => {
                      setPickupDate(date);
                      setPickupTime('');
                      // 日期選好了：清掉日期的錯誤；時間的提示改成「請選擇取貨時間」
                      setCheckoutFieldErrors((prev) => {
                        if (!prev.date && !prev.time) return prev;
                        const next = { ...prev };
                        delete next.date;
                        if (next.time && date) next.time = '請選擇取貨時間';
                        return next;
                      });
                    }}
                    minDate={getMinPickupDate()}
                    maxDate={getMaxPickupDate()}
                    filterDate={filterDate}
                  />
                  {checkoutFieldErrors.date && <p role="alert" style={CHECKOUT_FIELD_ERROR_STYLE}>{checkoutFieldErrors.date}</p>}
                  <p style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText, marginTop: '5px' }}>
                    *請選擇您要來店取貨的日期<br />
                    {pickupHint}。灰色為滿單或公休日。<br />
                    營業時間：{CONFIG.LINKS.hours_text}
                  </p>
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <label htmlFor="pickup-time" style={{ display: 'block', marginBottom: '8px', fontWeight: 700, fontSize: '0.9rem' }}>預計取貨時間 Pickup Time <span style={{ color: 'red' }}>*</span></label>
                  <select
                    id="pickup-time"
                    ref={(el) => { checkoutFieldRefs.current.time = el; }}
                    value={pickupTime}
                    aria-invalid={checkoutFieldErrors.time ? true : undefined}
                    onChange={(e) => { setPickupTime(e.target.value); clearCheckoutFieldError('time'); }}
                    disabled={!pickupDate}
                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: checkoutFieldErrors.time ? CHECKOUT_ERROR_BORDER : '1px solid var(--c-line)', fontSize: '1rem' }}
                  >
                    <option value="">{pickupDate ? '請選擇整點時段' : '請先選擇取貨日期'}</option>
                    {pickupDate && getPickupTimeSlots(pickupDate).map((slot) => (
                      <option key={slot} value={slot}>{slot}</option>
                    ))}
                  </select>
                  {checkoutFieldErrors.time && <p style={CHECKOUT_FIELD_ERROR_STYLE}>{checkoutFieldErrors.time}</p>}
                </div>

                <div style={{ marginBottom: '30px' }}>
                  <label style={{ display: 'block', marginBottom: '8px', fontWeight: 700, fontSize: '0.9rem' }}>備註 Note (選填)</label>
                  <textarea
                    value={orderNote}
                    onChange={(e) => setOrderNote(e.target.value)}
                    placeholder="例如：需要蠟燭、生日卡片..."
                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid var(--c-line)', fontSize: '1rem', minHeight: '80px' }}
                  />
                </div>

                <div style={CHECKOUT_STICKY_ACTIONS_STYLE}>
                {listCheckoutErrorFields(checkoutFieldErrors).length > 0 && (
                  <p role="alert" style={{ ...CHECKOUT_FIELD_ERROR_STYLE, margin: '0 0 10px', fontWeight: 700 }}>
                    還有 {listCheckoutErrorFields(checkoutFieldErrors).length} 項要補：{listCheckoutErrorFields(checkoutFieldErrors).map((field) => CHECKOUT_FIELD_LABELS[field]).join('、')}
                  </p>
                )}
                {checkoutError && (
                  <p
                    role="alert"
                    style={{
                      background: 'rgba(145, 29, 29, 0.08)',
                      border: '1px solid rgba(145, 29, 29, 0.35)',
                      color: 'rgb(145, 29, 29)',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      fontSize: '0.9rem',
                      lineHeight: 1.6,
                      marginBottom: '12px'
                    }}
                  >
                    {checkoutError}
                  </p>
                )}

                <button
                  onClick={confirmAndSend}
                  disabled={submitting}
                  className={`btn-primary ${submitting ? 'btn-checkout-loading' : ''}`}
                  style={{ background: 'var(--window-forest-deep)', color: 'var(--window-cream)' }}
                >
                  {submitting ? '傳送中...' : '確認並傳送至 LINE ➔'}
                </button>
                </div>
              </div>
            </ModalCard>
          </div>
        )
      }

      {/* DESKTOP ORDER SUCCESS MODAL */}
      {
        showDesktopOrderSuccess && (
          <div className="modal-overlay" onClick={() => setShowDesktopOrderSuccess(false)} style={{ zIndex: 3000 }}>
            <ModalCard className="modal-card" label={orderUnconfirmed ? '訂單已送出，待門市確認' : '訂單已建立'} onClose={() => setShowDesktopOrderSuccess(false)} style={{ maxWidth: '500px', zIndex: 3001, background: '#fff' }}>
              <div className="modal-header" style={{ background: CONFIG.BRAND_COLORS.forestGold }}>
                <h3 className="font-mono" style={{ margin: 0 }}>{orderUnconfirmed ? '📨 訂單已送出・待門市確認' : '✅ 訂單已建立 Order Confirmed'}</h3>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowDesktopOrderSuccess(false)}>×</button>
              </div>
              <div className="modal-body">
                <div style={{ textAlign: 'center', marginBottom: '30px' }}>
                  <p style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: '10px' }}>
                    {orderUnconfirmed ? '系統暫時無法確認訂單，請把訊息傳到 LINE，門市會回覆確認。' : '🎉 訂單已成功送出！'}
                  </p>
                  <p style={{ fontSize: '0.9rem', color: '#666', lineHeight: '1.6' }}>
                    請完成以下步驟以確認訂單：
                  </p>
                </div>

                <div style={{ background: '#f8f8f8', padding: '20px', borderRadius: '12px', marginBottom: '20px' }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, marginBottom: '10px', color: '#333' }}>
                    📋 步驟 1：複製訂單訊息
                  </div>
                  <button
                    onClick={() => {
                      copyTextWithNotice(
                        orderMessage,
                        '已複製訂單訊息到剪貼簿。',
                        '目前裝置不支援一鍵複製，請手動複製下方訂單訊息。',
                        '複製失敗，請手動複製下方訂單訊息。'
                      );
                    }}
                    className="btn-primary"
                    style={{
                      width: '100%',
                      background: 'black',
                      color: CONFIG.BRAND_COLORS.forestGold,
                      marginBottom: '15px'
                    }}
                  >
                    📋 複製訊息到剪貼簿
                  </button>

                  <div style={{
                    background: 'white',
                    padding: '15px',
                    borderRadius: '8px',
                    fontSize: '0.75rem',
                    maxHeight: '200px',
                    overflowY: 'auto',
                    whiteSpace: 'pre-wrap',
                    fontFamily: MONO_FONT_STACK,
                    border: '1px solid #ddd'
                  }}>
                    {orderMessage}
                  </div>
                </div>

                <div style={{ background: '#fff3cd', padding: '20px', borderRadius: '12px', marginBottom: '20px', border: '2px solid #ffc107' }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, marginBottom: '10px', color: '#856404' }}>
                    📱 步驟 2：傳送到 LINE 官方帳號
                  </div>
                  <a
                    href={CONFIG.LINKS.line_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary"
                    style={{
                      width: '100%',
                      display: 'block',
                      textAlign: 'center',
                      background: 'var(--c-line-brand)',
                      color: 'white',
                      textDecoration: 'none',
                      padding: '12px'
                    }}
                  >
                    💬 開啟月島甜點 LINE@
                  </a>
                  <p style={{ fontSize: '0.75rem', color: '#856404', marginTop: '10px', marginBottom: 0, textAlign: 'center' }}>
                    點擊上方按鈕後，將剪貼簿的訊息貼上並傳送
                  </p>
                </div>

                {guestOrderId && !orderUnconfirmed && (
                  <div style={{ background: '#f8f8f8', padding: '20px', borderRadius: '12px', marginBottom: '20px' }}>
                    {orderClaimStatus === 'saved' ? (
                      <p role="status" style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700 }}>這筆訂單已存進你的護照。</p>
                    ) : (
                      <>
                        <p style={{ margin: '0 0 12px', fontSize: '0.85rem', lineHeight: 1.6 }}>
                          <strong>想之後查得到這筆訂單？</strong><br />登入月島護照存起來（可略過，不影響訂單）。<br />現在存好，取貨完成後實付每滿 NT$100 累積 1 點。
                        </p>
                        <button type="button" className="btn-primary" onClick={handleSaveOrder} disabled={orderClaimStatus === 'busy'}
                          style={{ width: '100%', minHeight: '44px', background: '#fff', color: '#333', border: '1px solid #333' }}>
                          {orderClaimStatus === 'busy' ? '存入中…' : '登入並存進護照'}
                        </button>
                        {orderClaimMessage && <p role="alert" style={{ margin: '10px 0 0', fontSize: '0.8rem', lineHeight: 1.6 }}>{orderClaimMessage}</p>}
                      </>
                    )}
                  </div>
                )}

                <div style={{ textAlign: 'center', fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText }}>
                  完成付款後，我們會盡快與您確認訂單！
                </div>
              </div>
            </ModalCard>
          </div>
        )
      }

      {/* VALENTINE GOLDEN EGG MODAL */}
      {
        showValentineModal && (
          <div className="modal-overlay" onClick={() => setShowValentineModal(false)} style={{ zIndex: 3000 }}>
            <ModalCard className="modal-card" label="隱藏彩蛋" onClose={() => setShowValentineModal(false)} style={{ maxWidth: '450px', zIndex: 3001 }}>
              <div
                className="modal-header"
                style={{
                  background: '#fff',
                  color: '#000',
                  borderBottom: '1px solid #eee'
                }}
              >
                <h3 className="font-mono" style={{ margin: 0, fontSize: '1rem', letterSpacing: '2px' }}>HIDDEN EGG NO.9</h3>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowValentineModal(false)} style={{ color: '#000' }}>×</button>
              </div>

              <div className="modal-body" style={{ padding: '30px 20px' }}>
                {/* Success Message */}
                <div style={{ textAlign: 'center', marginBottom: '30px' }}>
                  <div style={{ fontSize: '2rem', marginBottom: '15px' }}>💛</div>
                  <p style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '8px', color: '#000', letterSpacing: '1px' }}>
                    妳發現了隱藏彩蛋
                  </p>
                  <p style={{ fontSize: '0.8rem', color: CONFIG.BRAND_COLORS.grayText, fontFamily: MONO_FONT_STACK }}>
                    The Golden Valentine Egg
                  </p>
                </div>

                {/* Kiwimu's Confession */}
                <div style={{
                  background: '#fff',
                  padding: '25px',
                  borderRadius: '0',
                  marginBottom: '30px',
                  border: '1px solid #000',
                  position: 'relative'
                }}>
                  {/* Decorative corner */}
                  <div style={{ position: 'absolute', top: '-5px', left: '-5px', width: '10px', height: '10px', background: '#000' }}></div>
                  <div style={{ position: 'absolute', bottom: '-5px', right: '-5px', width: '10px', height: '10px', background: '#000' }}></div>

                  <div style={{ fontSize: '0.85rem', lineHeight: '2', color: '#333', textAlign: 'center' }}>
                    <p style={{ marginBottom: '15px' }}>
                      我本來是一坨普通的鮮奶油<br />
                      直到那天，甜點師打發我的時候<br />
                      我看見了妳
                    </p>
                    <p style={{ marginBottom: '15px' }}>
                      我的心跳變成了 100 下/分鐘<br />
                      我的質地變得更蓬鬆了<br />
                      我整個人都升溫了 3 度
                    </p>
                    <p style={{ marginBottom: '15px' }}>
                      科學無法解釋這種現象<br />
                      甜點師說這叫做『質變』
                    </p>
                    <p style={{ fontWeight: 700, fontSize: '0.9rem', color: '#000', letterSpacing: '1px', marginTop: '20px' }}>
                      我想，這就是愛吧
                    </p>
                  </div>
                  <div style={{ textAlign: 'center', fontSize: '0.75rem', marginTop: '20px', color: CONFIG.BRAND_COLORS.grayText, textTransform: 'uppercase', letterSpacing: '2px' }}>
                    — Kiwimu
                  </div>
                </div>

                {/* Redemption Code */}
                <div style={{
                  marginBottom: '10px'
                }}>
                  <div style={{ fontSize: '0.75rem', color: CONFIG.BRAND_COLORS.grayText, marginBottom: '15px', textAlign: 'center', letterSpacing: '1px' }}>
                    實體兌換需店員確認，請透過 LINE 官方帳號洽詢
                  </div>

                  {/* Code Display */}
                  <div
                    onClick={() => {
                      copyTextWithNotice(
                        'KIWIMU KISS',
                        '已複製通關密語。',
                        '目前裝置不支援一鍵複製，請手動複製通關密語。',
                        '複製失敗，請手動複製通關密語。'
                      );
                    }}
                    style={{
                      background: '#000',
                      padding: '15px',
                      textAlign: 'center',
                      marginBottom: '15px',
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    <div style={{ fontSize: '0.75rem', color: CONFIG.BRAND_COLORS.creamWhite, marginBottom: '5px', textTransform: 'uppercase', letterSpacing: '1px' }}>
                      SECRET CODE
                    </div>
                    <div style={{
                      fontSize: '1.2rem',
                      fontWeight: 700,
                      fontFamily: MONO_FONT_STACK,
                      color: '#fff',
                      letterSpacing: '2px'
                    }}>
                      KIWIMU KISS
                    </div>
                    <div style={{ fontSize: '0.75rem', color: CONFIG.BRAND_COLORS.creamWhite, marginTop: '5px' }}>
                      (TAP TO COPY)
                    </div>
                  </div>

                  {/* LINE Button */}
                  <a
                    href={CONFIG.LINKS.line_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary"
                    style={{
                      width: '100%',
                      display: 'block',
                      textAlign: 'center',
                      background: '#fff',
                      color: '#000',
                      textDecoration: 'none',
                      padding: '12px',
                      border: '1px solid #000',
                      fontSize: '0.85rem',
                      letterSpacing: '1px'
                    }}
                  >
                    前往 LINE@ 兌換
                  </a>
                  {/* Checkout Button */}
                  <button
                    onClick={confirmAndSend}
                    disabled={submitting}
                    className={`checkout-btn ${submitting ? 'btn-checkout-loading' : ''}`}
                    style={{
                      width: '100%',
                      padding: '16px',
                      borderRadius: '8px',
                      background: CONFIG.BRAND_COLORS.forestGold,
                      color: 'black',
                      fontWeight: 700,
                      border: 'none',
                      fontSize: '1.1rem',
                      cursor: submitting ? 'not-allowed' : 'pointer',
                      marginTop: '10px'
                    }}
                  >
                    {submitting ? '提交中...' : '確認訂單並提交'}
                  </button>
                </div>

                <div style={{ textAlign: 'center', fontSize: '0.75rem', color: CONFIG.BRAND_COLORS.grayText, marginTop: '20px' }}>
                  LIMITED QUANTITY
                </div>
              </div>
            </ModalCard>
          </div>
        )
      }

      {/* VIP ISLAND MODAL */}
      {
        showVipModal && (
          <div className="modal-overlay" onClick={() => setShowVipModal(false)} style={{ zIndex: 3000 }}>
            <ModalCard className="modal-card" label="島民專屬" onClose={() => setShowVipModal(false)} style={{ maxWidth: '400px', zIndex: 3001 }}>
              <div
                className="modal-header"
                style={{
                  background: '#fff',
                  color: '#000',
                  borderBottom: 'none',
                  paddingBottom: '0'
                }}
              >
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowVipModal(false)} style={{ color: '#000', fontSize: '1.5rem' }}>×</button>
              </div>

              <div className="modal-body" style={{ padding: '30px 30px 60px 30px', textAlign: 'center' }}>

                <div style={{
                  fontSize: '0.95rem',
                  lineHeight: '2.2',
                  color: '#333',
                  fontFamily: 'serif',
                  letterSpacing: '1px',
                  fontStyle: 'italic'
                }}>
                  <p style={{ marginBottom: '20px' }}>
                    「在這個島上，<br />
                    每一片甜點都是為你而生。」
                  </p>
                  <p style={{
                    fontSize: '0.9rem',
                    fontWeight: 700,
                    color: '#000',
                    marginTop: '20px',
                    fontStyle: 'normal'
                  }}>
                    — Kiwimu
                  </p>
                  <p style={{
                    fontSize: '0.8rem',
                    color: CONFIG.BRAND_COLORS.grayText,
                    marginTop: '40px',
                    letterSpacing: '2px',
                    fontFamily: MONO_FONT_STACK,
                    fontStyle: 'normal'
                  }}>
                    限定內容尚未開放，敬請留意官方公告。
                  </p>
                </div>
              </div>
            </ModalCard>
          </div >
        )
      }



      {/* FORTUNE SLIP MODAL */}
      {
        showFortuneModal && currentFortune && (
          <div className="modal-overlay" onClick={() => setShowFortuneModal(false)} style={{ zIndex: 3000 }}>
            <ModalCard className="modal-card" label="今日籤詩" onClose={() => setShowFortuneModal(false)} style={{ maxWidth: '420px', zIndex: 3001 }}>
              <div
                className="modal-header"
                style={{
                  background: CONFIG.BRAND_COLORS.forestDeep,
                  color: CONFIG.BRAND_COLORS.creamWhite,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 20px'
                }}
              >
                <span style={{ fontWeight: 700, fontSize: '0.85rem', letterSpacing: '0.1em' }}>🌙 心情展籤</span>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowFortuneModal(false)} style={{ color: '#fff', fontSize: '1.5rem', background: 'none', border: 'none', cursor: 'pointer' }}>×</button>
              </div>

              <div className="modal-body" style={{ padding: '30px', textAlign: 'center', background: `linear-gradient(175deg, ${CONFIG.BRAND_COLORS.forestMid} 0%, ${CONFIG.BRAND_COLORS.forestDeep} 100%)` }}>
                {/* Fortune Level Badge */}
                <div style={{ marginBottom: '20px' }}>
                  <span style={{
                    display: 'inline-block',
                    padding: '6px 20px',
                    borderRadius: '999px',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    letterSpacing: '0.15em',
                    border: '2px solid',
                    ...(currentFortune.level === '隱藏版'
                      ? { background: CONFIG.BRAND_COLORS.forestGold, color: '#000', borderColor: CONFIG.BRAND_COLORS.forestGold, boxShadow: '0 0 18px 4px rgba(201, 205, 216, 0.45)' }
                      : currentFortune.level === '大吉'
                        ? { background: 'rgba(201, 205, 216, 0.15)', color: CONFIG.BRAND_COLORS.forestGold, borderColor: CONFIG.BRAND_COLORS.forestGold }
                        : currentFortune.level === '中吉'
                          ? { background: 'rgba(245, 240, 232, 0.12)', color: CONFIG.BRAND_COLORS.creamWhite, borderColor: 'rgba(245, 240, 232, 0.6)' }
                          : { background: 'rgba(245, 240, 232, 0.06)', color: 'rgba(245, 240, 232, 0.75)', borderColor: 'rgba(245, 240, 232, 0.3)' })
                  }}>
                    {currentFortune.level}
                  </span>
                </div>

                {/* Fortune Text */}
                <p style={{
                  fontSize: '1.2rem',
                  fontWeight: 700,
                  lineHeight: '1.8',
                  color: CONFIG.BRAND_COLORS.creamWhite,
                  fontFamily: '"Noto Serif TC", serif',
                  marginBottom: '15px',
                  padding: '0 10px'
                }}>
                  「{currentFortune.text}」
                </p>

                <p style={{ fontSize: '0.75rem', color: 'rgba(245, 240, 232, 0.75)', letterSpacing: '0.15em' }}>窗邊計畫 · 來自 Kiwimu 的祝福</p>

                {/* IG Promo Message */}
                <div style={{
                  background: 'rgba(245, 240, 232, 0.1)',
                  border: '1px solid rgba(245, 240, 232, 0.15)',
                  padding: '16px',
                  borderRadius: '12px',
                  margin: '16px 0',
                  textAlign: 'left'
                }}>
                  <p style={{ fontSize: '0.9rem', color: 'rgba(245, 240, 232, 0.9)', lineHeight: '1.6', margin: 0, fontWeight: 600 }}>
                    🎁 第一步：下載並截圖此展籤<br />
                    📷 第二步：發布限時動態並標記 <strong style={{ color: CONFIG.BRAND_COLORS.forestGold }}>@moon_moon_dessert</strong><br />
                    即可獲得「第二杯飲品半價優惠」！
                  </p>
                </div>

                {/* Divider */}
                <div style={{ borderTop: '2px dashed rgba(245, 240, 232, 0.2)', margin: '20px 0' }} />

                {/* Download Card CTA */}
                <button
                  onClick={() => {
                    handleDownloadCard();
                    setShowFortuneModal(false);
                  }}
                  style={{
                    width: '100%',
                    padding: '12px',
                    background: CONFIG.BRAND_COLORS.forestGold,
                    border: '2px solid #000',
                    borderRadius: '8px',
                    fontSize: '0.85rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    boxShadow: 'var(--shadow-stamp-strong)',
                    transition: 'transform 0.1s',
                    color: '#000'
                  }}
                  onMouseDown={e => e.currentTarget.style.transform = 'translate(4px, 4px)'}
                  onMouseUp={e => e.currentTarget.style.transform = 'translate(0, 0)'}
                  onMouseLeave={e => e.currentTarget.style.transform = 'translate(0, 0)'}
                >
                  下載展籤與任務卡 DOWNLOAD
                </button>

                <p style={{ fontSize: '0.75rem', color: 'rgba(245, 240, 232, 0.75)', marginTop: '12px' }}>每日一籤 · 明晚再來試試運氣</p>
              </div>
            </ModalCard>
          </div>
        )
      }

      {/* RED ENVELOPE MODAL */}
      {
        showRedEnvelopeModal && (
          <div className="modal-overlay" onClick={() => setShowRedEnvelopeModal(false)} style={{ zIndex: 3000 }}>
            <ModalCard className="modal-card" label="新年紅包" onClose={() => setShowRedEnvelopeModal(false)} style={{ maxWidth: '450px', zIndex: 3001 }}>
              <div
                className="modal-header"
                style={{
                  background: '#D93025', // Red
                  color: '#fff',
                  borderBottom: '1px solid #eee'
                }}
              >
                <h3 className="font-mono" style={{ margin: 0, fontSize: '1rem', letterSpacing: '2px' }}>LUNAR NEW YEAR SPECIAL</h3>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowRedEnvelopeModal(false)} style={{ color: '#fff', background: 'rgba(0,0,0,0.2)' }}>×</button>
              </div>

              <div className="modal-body" style={{ padding: '30px 20px', textAlign: 'center' }}>
                <div style={{ fontSize: '3rem', marginBottom: '15px' }}>🧧</div>
                <h3 style={{ fontSize: '1.5rem', marginBottom: '15px', color: '#D93025' }}>新年快樂！Happy New Year!</h3>
                <p style={{
                  fontSize: '1rem',
                  lineHeight: '1.8',
                  color: '#444',
                  whiteSpace: 'pre-line',
                  marginBottom: 0,
                  fontStyle: 'italic'
                }}>
                  "這包不是壓歲錢，是壓驚錢。<br />
                  過去一年你辛苦了，真的。<br />
                  新的一年，願你的焦慮像鮮奶油一樣融化，<br />
                  願你的福氣像海綿蛋糕一樣蓬鬆！"
                  <br /><br />
                  — Kiwimu (遞)
                </p>

              </div>
            </ModalCard>
          </div>
        )
      }

      {/* GOLD COIN MODAL */}
      {
        showGoldCoinModal && (
          <div className="modal-overlay" onClick={() => setShowGoldCoinModal(false)} style={{ zIndex: 3000 }}>
            <ModalCard className="modal-card" label="招財金幣" onClose={() => setShowGoldCoinModal(false)} style={{ maxWidth: '450px', zIndex: 3001 }}>
              <div
                className="modal-header"
                style={{
                  background: '#FFD700', // Gold
                  color: '#000',
                  borderBottom: '1px solid #eee'
                }}
              >
                <h3 className="font-mono" style={{ margin: 0, fontSize: '1rem', letterSpacing: '2px' }}>WEALTH & FORTUNE</h3>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowGoldCoinModal(false)} style={{ color: '#000', background: 'rgba(255,255,255,0.4)' }}>×</button>
              </div>

              <div className="modal-body" style={{ padding: '30px 20px', textAlign: 'center' }}>
                <div style={{ fontSize: '3rem', marginBottom: '15px' }}>💰</div>
                <h3 style={{ fontSize: '1.5rem', marginBottom: '15px', color: '#B8860B' }}>今年財源滾滾來！</h3>
                <p style={{
                  fontSize: '1rem',
                  lineHeight: '1.8',
                  color: '#444',
                  whiteSpace: 'pre-line',
                  marginBottom: 0,
                  fontStyle: 'italic'
                }}>
                  "錢不是萬能的，但沒有錢買甜點是萬萬不能的。<br />
                  這枚金幣送給你，<br />
                  祝你新的一年，荷包跟我的肚子一樣，<br />
                  越來越圓，越來越滿！"
                  <br /><br />
                  — Kiwimu (拍肚皮)
                </p>

              </div>
            </ModalCard>
          </div>
        )
      }

      {/* LOGIN MODAL */}
      {
        showLogin && (
          <div className="modal-overlay" onClick={() => setShowLogin(false)} style={{ zIndex: 2000 }}>
            <ModalCard className="modal-card" label="登島手續" onClose={() => setShowLogin(false)} style={{ maxWidth: '400px', padding: '0', zIndex: 2001 }}>
              <div className="modal-header">
                <h3 className="font-mono">登島手續：領取島民狀態</h3>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowLogin(false)}>×</button>
              </div>
              <div className="modal-body" style={{ textAlign: 'center' }}>
                <div style={{ marginBottom: '25px', padding: '0 10px' }}>
                  <p style={{ fontSize: '0.9rem', color: '#666', lineHeight: '1.6' }}>
                    <strong>「成為月島島民，記錄你的數位足跡。」</strong><br />
                    登入後可同步您的 MBTI 測驗結果，<br />
                    解鎖專屬甜點處方，並獲取島嶼導覽優先權。
                  </p>
                </div>
                <button
                  onClick={handleGoogleLogin}
                  disabled={!!loginMessage}
                  style={{
                    background: 'white',
                    color: '#444',
                    padding: '16px',
                    borderRadius: '40px',
                    fontWeight: 700,
                    fontSize: '1rem',
                    border: '1px solid #ddd',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '10px',
                    cursor: loginMessage ? 'wait' : 'pointer',
                    opacity: loginMessage ? 0.7 : 1,
                    boxShadow: '0 4px 10px rgba(0,0,0,0.05)'
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
                  </svg>
                  使用 Google 登入
                </button>

                {loginMessage && (
                  <p style={{ marginTop: '15px', fontSize: '0.8rem', color: 'green' }}>
                    {loginMessage}
                  </p>
                )}
              </div>
            </ModalCard>
          </div>
        )
      }

      {/* PROFILE MODAL */}
      {
        showProfile && user && (
          <div className="modal-overlay" onClick={() => setShowProfile(false)} style={{ zIndex: 2000 }}>
            <ModalCard className="modal-card" label="島民檔案" onClose={() => setShowProfile(false)} style={{ maxWidth: '420px', padding: '0', zIndex: 2001 }}>
              <div className="modal-header">
                <h3 className="font-mono">🌙 島民檔案 RESIDENT PROFILE</h3>
                <button type="button" aria-label="關閉視窗" className="close-btn" onClick={() => setShowProfile(false)}>×</button>
              </div>
              <div className="modal-body">
                {/* Basic Info */}
                <div style={{ marginBottom: '30px', textAlign: 'center' }}>
                  <div style={{
                    width: '80px',
                    height: '80px',
                    borderRadius: '50%',
                    background: CONFIG.BRAND_COLORS.forestGold,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 15px',
                    fontSize: '2rem'
                  }}>
                    {profile?.nickname?.[0] || user.email?.[0].toUpperCase()}
                  </div>
                  <h2 style={{ fontSize: '1.3rem', marginBottom: '5px' }}>
                    {profile?.nickname || user.email?.split('@')[0]}
                  </h2>
                  <p style={{ fontSize: '0.85rem', color: '#666', marginBottom: '10px' }}>{user.email}</p>
                  {profile?.mbti_type && (
                    <div style={{
                      display: 'inline-block',
                      padding: '6px 16px',
                      background: CONFIG.BRAND_COLORS.emotionBlack,
                      color: 'white',
                      borderRadius: '20px',
                      fontSize: '0.9rem',
                      fontWeight: 700
                    }}>
                      MBTI: {profile.mbti_type}
                    </div>
                  )}
                </div>

                {/* Sync Status */}
                <div style={{
                  background: '#f8f8f8',
                  borderRadius: '12px',
                  padding: '20px',
                  marginBottom: '25px'
                }}>
                  <h4 className="font-mono" style={{ fontSize: '0.85rem', marginBottom: '15px', opacity: 0.7 }}>
                    我的島民資訊
                  </h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '0.9rem' }}>
                        {profile?.mbti_type ? '已取得你的 MBTI 測驗結果' : '目前沒有你的 MBTI 結果，可前往測驗網站查看或完成測驗'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '0.9rem' }}>島民身份已啟用</span>
                    </div>
                  </div>
                </div>

                {/* Description */}
                <div style={{
                  background: '#fffdf0',
                  border: '1px solid #ffd93d',
                  borderRadius: '8px',
                  padding: '15px',
                  marginBottom: '25px',
                  fontSize: '0.85rem',
                  lineHeight: '1.6'
                }}>
                  <strong>跨站同步說明</strong><br />
                  在月島的所有網站（MBTI Lab、甜點店）都使用同一個帳號。<br />
                  無論您在哪裡更新資料，其他網站都會自動同步。
                </div>

                {/* Cross-site Links */}
                <div style={{ textAlign: 'center' }}>
                  <a
                    href={mbtiLabUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'inline-block',
                      background: CONFIG.BRAND_COLORS.forestDeep,
                      color: CONFIG.BRAND_COLORS.creamWhite,
                      padding: '12px 24px',
                      borderRadius: '24px',
                      fontWeight: 700,
                      textDecoration: 'none',
                      border: 'none',
                      boxShadow: '0 6px 16px rgba(31, 47, 31, 0.18)',
                      transition: 'transform 0.2s'
                    }}
                    onClick={() => trackOutboundClick(mbtiLabUrl, 'profile_mbti_link', {
                      entrySurface: 'profile_modal',
                      destinationType: 'internal',
                    })}
                    onMouseOver={(e) => e.currentTarget.style.transform = 'translateY(-2px)'}
                    onMouseOut={(e) => e.currentTarget.style.transform = 'translateY(0)'}
                  >
                    前往 MBTI Lab 查看測驗歷史 ↗
                  </a>
                </div>
              </div>
            </ModalCard>
          </div>
        )
      }


      {/* FLOATING CART BAR */}
      {
        cart.length > 0 && !showCheckoutConfirm && (
          <div className="map-cart-bar" style={{
            position: 'fixed',
            bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
            left: '50%',
            transform: 'translateX(-50%)',
            width: '90%',
            maxWidth: '500px',
            background: CONFIG.BRAND_COLORS.forestDeep,
            color: CONFIG.BRAND_COLORS.creamWhite,
            border: '1px solid rgba(245, 240, 232, 0.28)',
            borderRadius: '50px',
            padding: '15px 25px',
            boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            zIndex: 1500,
          }}>
            {/* 加入提示直接顯示在這一列，不另外浮出一塊蓋住下一個商品；朗讀交給上面的 .map-cart-feedback */}
            {cartToast ? (
              <div key={cartToast.message} className="map-cart-bar-label is-added" aria-hidden="true">{cartToast.message}</div>
            ) : (
              <div className="map-cart-bar-label">已選 {cart.reduce((a, c) => a + c.count, 0)} 份甜點</div>
            )}
            <div style={{ display: 'flex', gap: '10px', flexShrink: 0 }}>
              <button onClick={clearCart} style={{ fontSize: '0.8rem', textDecoration: 'underline', color: 'inherit', background: 'none', border: 'none', cursor: 'pointer' }}>清空</button>
              <button data-checkout-trigger onClick={handleCheckout} style={{
                background: CONFIG.BRAND_COLORS.forestGold,
                color: CONFIG.BRAND_COLORS.forestDeep,
                padding: '8px 20px',
                borderRadius: '30px',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: '5px'
              }}>
                查看清單
              </button>
            </div>
          </div>
        )
      }

    </>
  );
};

// 森林導覽的 login_status：直接讀本站既有的 supabase client（./lib/supabase，已在 import 時建立、與頁面用同一個 session）。
// 刻意不用 lib/auth 的 getAuthClient()：那會另外 createClient 一個沒有 pkce 設定的第二個 client。getSession() 只讀取，不寫入、不送事件。
const getRailLoginStatus = () => readSupabaseLoginStatus(supabase);

const rootElement = document.getElementById('root');
if (rootElement) {
  const root = createRoot(rootElement);
  root.render(
    <ErrorBoundary>
      <KiwimuUniverseRail currentSite="map" onTrack={trackEvent} getLoginStatus={getRailLoginStatus} />
      <App />
    </ErrorBoundary>
  );
}

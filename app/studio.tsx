'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  CalendarDays,
  Clock3,
  Link2,
  Plus,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  ArrowRight,
  Check,
  X,
  Image as ImageIcon,
  Settings2,
  Download,
  Upload,
  Flower2,
  LogOut,
  CheckCircle2,
  RefreshCw,
  Copy,
  LockKeyhole,
  Sparkles,
  CircleHelp,
  ExternalLink,
  Bell,
  Search,
  SlidersHorizontal,
  ChevronDown,
  Palette,
  RotateCcw,
  Eye,
  Trash2,
  User,
} from 'lucide-react';
import {
  buildLineOaMessageUrl,
  closeLiffWindow,
  formatBookingLineMessage,
  initLiff,
  sendLiffMessages,
  type LiffMessagePayload,
} from '@/lib/liff';
import {
  buildBookingFlexCard,
  formatCompactPairingLineMessage,
} from '@/lib/line-flex';
import {
  BRAND_FONTS,
  DEFAULT_BRAND_FONT_ID,
  ensureAllBrandFontsLoaded,
  ensureBrandFontLoaded,
  isValidBrandFontId,
  resolveBrandFont,
  type BrandFontId,
} from '@/lib/brand-fonts';
import { LiquidClockLoader } from '@/components/liquid-clock-loader';
import { SlidingPillGroup } from '@/components/sliding-pill-group';
import { RevealSelect } from '@/components/reveal-select';
import {
  AvatarGooeyMenu,
  type AvatarGooeyMenuItem,
} from '@/components/avatar-gooey-menu';
import { StudioNav } from '@/components/studio-nav';
import { ConfirmModal } from '@/components/confirm-modal';
import {
  UnsavedChangesModal,
  type UnsavedGuardEntry,
} from '@/components/unsaved-changes-modal';
import {
  ServicesSettingsCard,
  parseCategoryRules,
  type CategoryRule,
  type StudioCategoryRecord,
  type StudioServiceRecord,
} from '@/components/services-settings-card';
import {
  CustomerServicePicker,
  evaluateCustomerSelection,
  formatEstimatePrice,
  parseBookedSnapshots,
} from '@/components/customer-service-picker';

type Slot = {
  id: string;
  date: string;
  time: string;
  status: string;
  customer?: string;
  phone?: string;
  note?: string;
  booking_id?: string;
  service_id?: string | null;
  service_ids?: string | null;
};

type Shop = {
  id: string;
  name: string;
  description: string;
  theme?: string | null;
  avatar?: string | null;
  open_days?: string | null;
  open_time?: string | null;
  close_time?: string | null;
  slot_interval?: number | null;
  auto_open_enabled?: number | null;
  auto_open_day?: number | null;
  auto_open_last_month?: string | null;
  min_advance_days?: number | null;
  show_price?: number | null;
  show_duration?: number | null;
  category_rules?: string | null;
};

type ServiceCategory = StudioCategoryRecord;

type ServiceItem = StudioServiceRecord;

function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h} 小時 ${m} 分鐘`;
  if (h > 0) return `${h} 小時`;
  return `${m} 分鐘`;
}

function normalizeTaiwanMobile(raw: string): string | null {
  let cleaned = raw.replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+8860')) {
    cleaned = '0' + cleaned.slice(5);
  } else if (cleaned.startsWith('+886')) {
    cleaned = '0' + cleaned.slice(4);
  }
  if (!/^09\d{8}$/.test(cleaned)) return null;
  if (/^09(\d)\1{7}$/.test(cleaned)) return null;
  if (cleaned === '0912345678' || cleaned === '0987654321') return null;
  return cleaned;
}

function timeToMinutes(t: string): number {
  const [hh, mm] = t.split(':').map(Number);
  return hh * 60 + mm;
}

function minutesToTime(mins: number): string {
  const clamped = Math.min(Math.max(0, mins), 23 * 60 + 59);
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function parseOpenDays(raw?: string | null): number[] {
  if (!raw) return [2, 3, 4, 5, 6, 0];
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return arr
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    }
  } catch {}
  return [2, 3, 4, 5, 6, 0];
}

function canBookStartSlot(
  slot: Slot,
  durationMinutes: number,
  daySlots: Slot[],
  interval: number,
  nowStr: string,
  minBookableDate?: string,
): boolean {
  if (minBookableDate && slot.date < minBookableDate) {
    return false;
  }
  if (slot.status !== 'open' || `${slot.date}T${slot.time}` <= nowStr) {
    return false;
  }
  const safeInterval = interval > 0 ? interval : 15;
  const dur = durationMinutes > 0 ? durationMinutes : safeInterval;
  const startMins = timeToMinutes(slot.time);
  const endMins = startMins + dur;
  if (endMins > 24 * 60) return false;

  const openSet = new Set(
    daySlots.filter((s) => s.status === 'open').map((s) => s.time),
  );
  for (let m = startMins; m < endMins; m += safeInterval) {
    if (!openSet.has(minutesToTime(m))) return false;
  }
  return true;
}

function mergeOpenRanges(times: string[], interval: number): string[] {
  if (!times.length) return [];
  const safeInterval = interval > 0 ? interval : 15;
  const mins = [...new Set(times.map(timeToMinutes))].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = mins[0];
  let prev = mins[0];
  for (let i = 1; i < mins.length; i++) {
    if (mins[i] - prev === safeInterval) {
      prev = mins[i];
    } else {
      const endMins = prev + safeInterval;
      ranges.push(
        `${minutesToTime(start)}–${endMins >= 24 * 60 ? '24:00' : minutesToTime(endMins)}`,
      );
      start = mins[i];
      prev = mins[i];
    }
  }
  const endMins = prev + safeInterval;
  ranges.push(
    `${minutesToTime(start)}–${endMins >= 24 * 60 ? '24:00' : minutesToTime(endMins)}`,
  );
  return ranges;
}

/** Merges consecutive closed slots into compact labels like "13~15" or "13:30~15". */
function mergeClosedRanges(times: string[], interval: number): string[] {
  if (!times.length) return [];
  const safeInterval = interval > 0 ? interval : 15;
  const mins = [...new Set(times.map(timeToMinutes))].sort((a, b) => a - b);
  const fmt = (m: number) => {
    const h = Math.floor(m / 60);
    const min = m % 60;
    return min === 0 ? String(h) : `${h}:${String(min).padStart(2, '0')}`;
  };
  const ranges: string[] = [];
  let start = mins[0];
  let prev = mins[0];
  for (let i = 1; i < mins.length; i++) {
    if (mins[i] - prev <= safeInterval) {
      prev = mins[i];
    } else {
      ranges.push(`${fmt(start)}~${fmt(prev + safeInterval)}`);
      start = mins[i];
      prev = mins[i];
    }
  }
  ranges.push(`${fmt(start)}~${fmt(prev + safeInterval)}`);
  return ranges;
}

async function compressAvatarImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('請選擇圖片檔案');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('圖片讀取失敗'));
      el.src = url;
    });
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('瀏覽器不支援圖片處理');
    const minSide = Math.min(img.width, img.height);
    const sx = (img.width - minSide) / 2;
    const sy = (img.height - minSide) / 2;
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
    const webp = canvas.toDataURL('image/webp', 0.84);
    if (webp.startsWith('data:image/webp')) return webp;
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

type ThemeColors = {
  primary: string;
  accent: string;
  bg: string;
  font: BrandFontId;
};

type ThemeSlotKey = 'primary' | 'accent' | 'bg';
type TabKey =
  | 'calendar'
  | 'requests'
  | 'poster'
  | 'settings'
  | 'brand'
  | 'profile'
  | 'booking-link';
type ApiPayload = Record<string, unknown>;
type ApiResponse = {
  error?: string;
  shop?: Shop | null;
  slots?: Slot[];
  bookingId?: string;
  theme?: string;
  lineLinked?: boolean;
  linePushSent?: boolean;
  linePushReason?: string;
};

const DEFAULT_THEME: ThemeColors = {
  primary: '#1f4d3a',
  accent: '#f2bac9',
  bg: '#faf6ee',
  font: DEFAULT_BRAND_FONT_ID,
};

const THEME_PRESETS: {
  name: string;
  subtitle: string;
  colors: Pick<ThemeColors, 'primary' | 'accent' | 'bg'>;
}[] = [
  {
    name: '松綠霧粉（預設）',
    subtitle: '復古俱樂部松綠 × 嫩粉紅',
    colors: { primary: '#1f4d3a', accent: '#f2bac9', bg: '#faf6ee' },
  },
  {
    name: '深棕暖沙',
    subtitle: '韓系溫柔可可 × 燕麥奶杏',
    colors: { primary: '#523a28', accent: '#e8c5b0', bg: '#fbf7f2' },
  },
  {
    name: '午夜柔金',
    subtitle: '摩登皇家藍 × 奶油鵝黃',
    colors: { primary: '#1e325c', accent: '#f3d97d', bg: '#f8f7f2' },
  },
  {
    name: '酒紅煙粉',
    subtitle: '法式酒紅 × 乾燥玫瑰粉',
    colors: { primary: '#5e2129', accent: '#f2c2cb', bg: '#faf5f5' },
  },
  {
    name: '苔綠淺杏',
    subtitle: '日系抹茶綠 × 暖杏奶茶',
    colors: { primary: '#38523f', accent: '#e6cca5', bg: '#f9f6ef' },
  },
  {
    name: '暮色霧紫',
    subtitle: '優雅深梅紫 × 薰衣草粉',
    colors: { primary: '#3b2854', accent: '#dec4f2', bg: '#f9f6fc' },
  },
];

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [31, 77, 58];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixHex(hex1: string, hex2: string, weight1: number): string {
  const [r1, g1, b1] = hexToRgb(hex1);
  const [r2, g2, b2] = hexToRgb(hex2);
  const w = clamp(weight1, 0, 1);
  return rgbToHex(
    r1 * w + r2 * (1 - w),
    g1 * w + g2 * (1 - w),
    b1 * w + b2 * (1 - w),
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
    }
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function hexToHsv(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const s = max === 0 ? 0 : d / max;
  const v = max;
  if (max !== min) {
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(v * 100)];
}

function hsvToHex(h: number, s: number, v: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(v, 0, 100) / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function derivePalette(theme: ThemeColors) {
  const [ph, ps, pl] = rgbToHsl(...hexToRgb(theme.primary));
  const [ah, as, al] = rgbToHsl(...hexToRgb(theme.accent));

  const green = theme.primary;
  const greenHover = hslToHex(ph, ps, clamp(pl - 7, 8, 85));
  const greenMid = hslToHex(ph, clamp(ps, 25, 80), clamp(pl + 11, 24, 62));
  const greenSoft = mixHex(theme.primary, '#ffffff', 0.13);
  const greenDarkest = hslToHex(ph, clamp(ps + 5, 25, 85), clamp(pl - 8, 10, 22));

  const pink = theme.accent;
  const pinkHover = hslToHex(ah, clamp(as + 6, 20, 95), clamp(al - 7, 18, 88));
  const pinkSoft = mixHex(theme.accent, '#ffffff', 0.18);
  const pinkBorder = mixHex(theme.accent, '#ffffff', 0.45);
  const pinkDeep = hslToHex(ah, clamp(as + 15, 48, 85), clamp(al, 30, 40));

  const cream = theme.bg;
  const bg = mixHex(theme.primary, theme.bg, 0.045);
  const ink = hslToHex(ph, clamp(ps, 18, 38), 13);
  const muted = hslToHex(ph, clamp(ps, 8, 18), 44);
  const border = mixHex(theme.primary, '#edf0ee', 0.1);

  return {
    '--green': green,
    '--green-hover': greenHover,
    '--green-mid': greenMid,
    '--green-soft': greenSoft,
    '--green-darkest': greenDarkest,
    '--pink': pink,
    '--pink-hover': pinkHover,
    '--pink-soft': pinkSoft,
    '--pink-border': pinkBorder,
    '--pink-deep': pinkDeep,
    '--cream': cream,
    '--bg': bg,
    '--ink': ink,
    '--muted': muted,
    '--border': border,
    '--font-sans': resolveBrandFont(theme.font).family,
  };
}

function applyThemeToDocument(theme: ThemeColors, cacheScope?: string) {
  if (typeof document === 'undefined') return;
  const brandFont = resolveBrandFont(theme.font);
  ensureBrandFontLoaded(brandFont.id);
  const vars = derivePalette(theme);
  const root = document.documentElement;
  Object.entries(vars).forEach(([k, v]) => {
    root.style.setProperty(k, v);
  });
  if (cacheScope) {
    try {
      localStorage.setItem(
        `goodtime_theme_vars_${cacheScope}`,
        JSON.stringify(vars),
      );
      if (brandFont.googleHref) {
        localStorage.setItem(
          `goodtime_theme_font_href_${cacheScope}`,
          brandFont.googleHref,
        );
      } else {
        localStorage.removeItem(`goodtime_theme_font_href_${cacheScope}`);
      }
    } catch {}
  }
}

function parseShopTheme(raw?: string | null): ThemeColors {
  if (!raw) return DEFAULT_THEME;
  try {
    const parsed = JSON.parse(raw) as Partial<ThemeColors>;
    if (
      parsed &&
      typeof parsed.primary === 'string' &&
      /^#[0-9a-fA-F]{6}$/.test(parsed.primary) &&
      typeof parsed.accent === 'string' &&
      /^#[0-9a-fA-F]{6}$/.test(parsed.accent) &&
      typeof parsed.bg === 'string' &&
      /^#[0-9a-fA-F]{6}$/.test(parsed.bg)
    ) {
      return {
        primary: parsed.primary.toLowerCase(),
        accent: parsed.accent.toLowerCase(),
        bg: parsed.bg.toLowerCase(),
        font: isValidBrandFontId(parsed.font)
          ? parsed.font
          : DEFAULT_BRAND_FONT_ID,
      };
    }
  } catch {}
  return DEFAULT_THEME;
}

const statuses: Record<string, string> = {
  open: '可預約',
  pending: '待確認',
  booked: '已預約',
  closed: '未開放',
};

const tabBreadcrumbLabels: Record<TabKey, string> = {
  calendar: '預約月曆總覽',
  requests: '預約申請與紀錄',
  poster: 'IG 空檔時刻表',
  settings: '工作室品牌設定',
  brand: '品牌風格設定',
  profile: '工作室資訊',
  'booking-link': '專屬預約連結',
};

const tabDescriptions: Record<TabKey, string> = {
  calendar: '整合預約與空檔，清楚掌握行程',
  requests: '集中查看申請，快速確認預約',
  poster: '自動帶入空檔，一鍵生成預約時刻表',
  settings: '設定營業時間、排程開放與服務項目',
  brand: '',
  profile: '',
  'booking-link': '',
};

const actionMessages: Record<string, string> = {
  confirm: '預約已確認',
  reject: '已婉拒並重新開放',
  close: '時段已移除',
  remove: '時段已移除',
  reopen: '時段已重新開放',
  cancel: '預約已取消，請聯繫客人',
};

const twNow = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16);
const dateNow = () => twNow().slice(0, 10);
function addDaysToDateStr(dateStr: string, offsetDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}
function formatShortMonthDay(dateStr: string): string {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m}/${d}`;
}
const monthLabel = (m: string) => `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`;
const weekdays = ['日', '一', '二', '三', '四', '五', '六'];

function days(m: string) {
  const [y, mo] = m.split('-').map(Number);
  const start = new Date(y, mo - 1, 1).getDay();
  const count = new Date(y, mo, 0).getDate();
  return Array.from({ length: Math.ceil((start + count) / 7) * 7 }, (_, i) =>
    i >= start && i < start + count
      ? `${m}-${String(i - start + 1).padStart(2, '0')}`
      : '',
  );
}

function changeMonth(m: string, d: number) {
  const [y, mo] = m.split('-').map(Number);
  const dt = new Date(y, mo - 1 + d, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

/** Formats YYYY-MM-DD as "MM/DD 週X" for table date cells. */
function formatSlotDate(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const wd = weekdays[new Date(y, m - 1, d).getDay()];
  return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')} 週${wd}`;
}

const DEFAULT_CONFIRM_TEMPLATE = `{姓名} 您好，已為您保留預約！

日期｜{日期}
時間｜{時間}

當天再麻煩您準時抵達，期待見到您！`;

function formatConfirmDate(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const wd = weekdays[new Date(y, m - 1, d).getDay()];
  return `${m}/${d}（${wd}）`;
}

function renderConfirmMessage(template: string, slot: Slot) {
  return template
    .replaceAll('{姓名}', slot.customer || '貴賓')
    .replaceAll('{日期}', formatConfirmDate(slot.date))
    .replaceAll('{時間}', slot.time);
}

function extractConfirmTemplate(text: string, slot: Slot) {
  let tpl = text;
  if (slot.customer) {
    tpl = tpl.replaceAll(slot.customer, '{姓名}');
  }
  tpl = tpl.replaceAll(formatConfirmDate(slot.date), '{日期}');
  tpl = tpl.replaceAll(slot.time, '{時間}');
  return tpl;
}

function Brand({ clickable = true }: { clickable?: boolean }) {
  const inner = (
    <>
      <span className="brand-mark">
        <span />
      </span>
      <span>
        GOODTIME<small>BOOKING STUDIO</small>
      </span>
    </>
  );
  if (!clickable) {
    return <div className="brand">{inner}</div>;
  }
  return (
    <a className="brand" href="/">
      {inner}
    </a>
  );
}

async function api(body: ApiPayload): Promise<ApiResponse> {
  const r = await fetch('/api/studio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = (await r.json()) as ApiResponse;
  if (!r.ok) throw Error(j.error || '連線失敗');
  return j;
}

function MonthSwitch({
  month,
  setMonth,
}: {
  month: string;
  setMonth: (s: string) => void;
}) {
  return (
    <div className="month-switch">
      <button
        type="button"
        className="icon-btn"
        aria-label="上個月"
        onClick={() => setMonth(changeMonth(month, -1))}
      >
        <ChevronLeft size={16} />
      </button>
      <h2>{monthLabel(month)}</h2>
      <button
        type="button"
        className="icon-btn"
        aria-label="下個月"
        onClick={() => setMonth(changeMonth(month, 1))}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

function Calendar({
  month,
  slots,
  selected,
  onSelect,
  customer = false,
  serviceDuration = 0,
  slotInterval = 15,
  minBookableDate,
  rangeMode = false,
  rangeStart = null,
  rangeEnd = null,
}: {
  month: string;
  slots: Slot[];
  selected: string;
  onSelect: (s: string) => void;
  customer?: boolean;
  serviceDuration?: number;
  slotInterval?: number;
  minBookableDate?: string;
  rangeMode?: boolean;
  rangeStart?: string | null;
  rangeEnd?: string | null;
}) {
  const now = twNow();
  const today = dateNow();
  return (
    <div
      className={
        'calendar ' +
        (customer ? 'customer-calendar ' : '') +
        (rangeMode ? 'is-range-mode' : '')
      }
    >
      <div className="weekdays">
        {weekdays.map((d) => (
          <span key={d}>週{d}</span>
        ))}
      </div>
      <div className="calendar-grid">
        {days(month).map((d, i) => {
          if (!d) return <div className="day blank" key={'blank' + i} />;
          const allForDay = slots.filter((s) => s.date === d);
          const open = allForDay.filter((s) =>
            canBookStartSlot(
              s,
              serviceDuration,
              allForDay,
              slotInterval,
              now,
              minBookableDate,
            ),
          );

          if (!customer) {
            const bookedList = allForDay
              .filter((s) => s.status === 'booked')
              .sort((a, b) => a.time.localeCompare(b.time));
            const openCount = allForDay.filter((s) => s.status === 'open').length;
            const closedTimes = allForDay
              .filter((s) => s.status === 'closed')
              .map((s) => s.time);
            const closedRanges = mergeClosedRanges(closedTimes, slotInterval);
            const isFullClosed =
              allForDay.length > 0 &&
              openCount === 0 &&
              bookedList.length === 0 &&
              closedTimes.length > 0;

            type OwnerCellItem =
              | { kind: 'booked'; id: string; text: string }
              | { kind: 'closed'; id: string; text: string };
            const ownerItems: OwnerCellItem[] = [
              ...bookedList.map((s) => ({
                kind: 'booked' as const,
                id: s.id,
                text: s.time,
              })),
              ...closedRanges.map((r, idx) => ({
                kind: 'closed' as const,
                id: `closed-${idx}`,
                text: r,
              })),
            ];

            const isRangeStart = Boolean(
              rangeMode && rangeStart && d === rangeStart,
            );
            const isRangeEnd = Boolean(rangeMode && rangeEnd && d === rangeEnd);
            const isInRange = Boolean(
              rangeMode &&
                rangeStart &&
                rangeEnd &&
                d >= rangeStart &&
                d <= rangeEnd,
            );
            const isRangeDisabled = Boolean(rangeMode && d < today);

            return (
              <button
                type="button"
                key={d}
                disabled={isRangeDisabled}
                className={`day ${!rangeMode && d === selected ? 'selected' : ''} ${d === today ? 'today' : ''} ${d < today ? 'past' : ''} ${isInRange ? 'is-in-range' : ''} ${isRangeStart ? 'is-range-start' : ''} ${isRangeEnd ? 'is-range-end' : ''}`}
                onClick={() => onSelect(d)}
                aria-label={`${d}，${bookedList.length} 筆已預約`}
                aria-pressed={rangeMode ? isInRange || isRangeStart : d === selected}
              >
                <span className="day-number">
                  <b>{Number(d.slice(8))}</b>
                  {isRangeStart && isRangeEnd ? (
                    <i className="range-tag">起迄</i>
                  ) : isRangeStart ? (
                    <i className="range-tag">起</i>
                  ) : isRangeEnd ? (
                    <i className="range-tag">迄</i>
                  ) : (
                    d === today && <i>今天</i>
                  )}
                </span>
                <div className="day-slots">
                  {allForDay.length === 0 ? (
                    <span className="no-slot">未開放</span>
                  ) : isFullClosed ? (
                    <span className="no-slot closed-day">不接受預約</span>
                  ) : (
                    <>
                      {ownerItems.slice(0, 3).map((item) => (
                        <span
                          key={item.id}
                          className={`calendar-slot ${item.kind === 'booked' ? 'booked' : 'closed-range'}`}
                        >
                          {item.kind === 'booked' && <b />}
                          {item.text}
                        </span>
                      ))}
                      {ownerItems.length > 3 && (
                        <span className="more">+{ownerItems.length - 3}</span>
                      )}
                    </>
                  )}
                </div>
              </button>
            );
          }

          const available = open.length > 0;
          return (
            <button
              type="button"
              key={d}
              disabled={!available}
              className={`day-circle ${available ? 'available' : 'unavailable'} ${d === selected && available ? 'selected' : ''} ${d === today ? 'today' : ''}`}
              onClick={() => {
                if (available) onSelect(d);
              }}
              aria-label={
                available ? `${d}，可預約` : `${d}，未開放或已約滿`
              }
              aria-pressed={d === selected && available}
            >
              <span>{Number(d.slice(8))}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PosterFlipCard({
  month,
  onOpen,
}: {
  month: string;
  onOpen: () => void;
}) {
  const [flipDir, setFlipDir] = useState<'left' | 'right' | 'top' | 'bottom'>(
    'right',
  );
  const [flipped, setFlipped] = useState(false);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveredRef = useRef(false);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    };
  }, []);

  function detectEdge(
    e: React.PointerEvent<HTMLButtonElement>,
  ): 'left' | 'right' | 'top' | 'bottom' {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / Math.max(rect.width, 1);
    const y = (e.clientY - rect.top) / Math.max(rect.height, 1);
    const dLeft = x;
    const dRight = 1 - x;
    const dTop = y;
    const dBottom = 1 - y;
    const min = Math.min(dLeft, dRight, dTop, dBottom);
    if (min === dLeft) return 'left';
    if (min === dRight) return 'right';
    if (min === dTop) return 'top';
    return 'bottom';
  }

  function handlePointerEnter(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.pointerType !== 'mouse') return;
    hoveredRef.current = true;
    setFlipDir(detectEdge(e));
    setFlipped(true);
  }

  function handlePointerLeave(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.pointerType !== 'mouse') return;
    hoveredRef.current = false;
    setFlipped(false);
  }

  function handleClick() {
    if (hoveredRef.current || flipped) {
      onOpen();
      return;
    }
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    setFlipDir('right');
    setFlipped(true);
    tapTimerRef.current = setTimeout(() => {
      onOpen();
    }, 480);
  }

  const axis = flipDir === 'top' || flipDir === 'bottom' ? 'x' : 'y';

  return (
    <button
      type="button"
      className={`poster-promo poster-flip ${flipped ? 'is-flipped' : ''}`}
      data-dir={flipDir}
      data-axis={axis}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
      aria-label="一鍵製作 IG 時刻表，立即前往製圖"
    >
      <span className="poster-flip-inner">
        <span className="poster-face poster-front">
          <span className="poster-sweep" aria-hidden="true" />
          <div className="promo-left">
            <strong>
              一鍵製作
              <br />
              IG 時刻表
            </strong>
            <p>自動帶入本月空檔 · 支援貼文與限動</p>
          </div>
          <div className="mini-poster" aria-hidden="true">
            <b className="mini-poster-month">{month.slice(5)}</b>
            <span className="mini-poster-date">
              {month.slice(0, 4)} · {Number(month.slice(5))} 月
            </span>
            <div className="mini-poster-grid">
              {Array.from({ length: 21 }, (_, idx) => (
                <i
                  key={idx}
                  className={idx % 4 === 1 || idx % 5 === 2 ? 'has-slot' : ''}
                />
              ))}
            </div>
          </div>
        </span>

        <span className="poster-face poster-back">
          <span className="poster-sweep" aria-hidden="true" />
          <span className="poster-back-inner">
            <strong>立即前往製圖</strong>
            <span className="poster-back-divider" aria-hidden="true" />
            <p>點擊套用主題配色一鍵匯出</p>
          </span>
        </span>
      </span>
    </button>
  );
}

function Welcome() {
  return (
    <div className="welcome">
      <header>
        <Brand />
      </header>
      <div className="stripe-banner">
        <div className="welcome-hero-frame">
          <main className="welcome-main">
            <div>
              <h1>
                把時間留給美好，
                <br />
                <span className="welcome-h1-nowrap">
                  把預約交給<span className="welcome-brand-pill">GOODTIME</span>
                </span>
              </h1>
              <p>
                從客人的下一次預約，到你的下一篇貼文
                <br />
                讓工作室的每一個空檔，都剛剛好
              </p>
              <div className="welcome-cta-group">
                <a className="btn primary large" href="/login">
                  登入管理後台
                </a>
              </div>
              <div className="welcome-features">
                <span>
                  <CalendarDays size={16} /> 預約自動同步
                </span>
                <span>
                  <ImageIcon size={16} /> 空檔一鍵成圖
                </span>
                <span>
                  <Link2 size={16} /> 專屬預約連結
                </span>
              </div>
            </div>
            <div className="welcome-art">
              <div className="art-arch">
                <Flower2 size={140} strokeWidth={0.8} />
                <span>
                  Helping You
                  <br />
                  <i>BUILD, GROW &amp; THRIVE.</i>
                </span>
              </div>
            </div>
          </main>
        </div>
      </div>
      <div className="ribbon-ticker">
        <span className="ribbon-zh">從空檔到見面，中間只差一個預約連結</span>
        <span className="ribbon-sep" aria-hidden="true">
          ｜
        </span>
        <span className="ribbon-en">
          <span>From an open slot to “See you then!”</span>
          <span className="ribbon-dash" aria-hidden="true">
            {' '}—{' '}
          </span>
          <span>all it takes is one booking link.</span>
        </span>
      </div>
    </div>
  );
}

function BusinessHoursCard({
  shop,
  busy,
  onSave,
  onRegisterGuard,
}: {
  shop: Shop;
  busy: boolean;
  onSave: (payload: {
    open_days: number[];
    open_time: string;
    close_time: string;
    slot_interval: number;
  }) => Promise<boolean | void>;
  onRegisterGuard?: (entry: UnsavedGuardEntry | null) => void;
}) {
  const savedOpenDays = parseOpenDays(shop.open_days);
  const savedOpenTime = shop.open_time || '09:00';
  const savedCloseTime = shop.close_time || '17:00';
  const savedInterval = shop.slot_interval || 15;

  const [openDays, setOpenDays] = useState<number[]>(() => savedOpenDays);
  const [openTime, setOpenTime] = useState(savedOpenTime);
  const [closeTime, setCloseTime] = useState(savedCloseTime);
  const [interval, setInterval] = useState(savedInterval);

  const guardRef = useRef<UnsavedGuardEntry>({
    isDirty: () => false,
    save: async () => true,
    discard: () => {},
  });
  guardRef.current = {
    isDirty: () => {
      const a = [...openDays].sort((x, y) => x - y).join(',');
      const b = [...savedOpenDays].sort((x, y) => x - y).join(',');
      return (
        a !== b ||
        openTime !== savedOpenTime ||
        closeTime !== savedCloseTime ||
        interval !== savedInterval
      );
    },
    save: async () => {
      const res = await onSave({
        open_days: openDays,
        open_time: openTime,
        close_time: closeTime,
        slot_interval: interval,
      });
      return res !== false;
    },
    discard: () => {
      setOpenDays(savedOpenDays);
      setOpenTime(savedOpenTime);
      setCloseTime(savedCloseTime);
      setInterval(savedInterval);
    },
  };

  useEffect(() => {
    if (!onRegisterGuard) return;
    onRegisterGuard({
      isDirty: () => guardRef.current.isDirty(),
      save: () => guardRef.current.save(),
      discard: () => guardRef.current.discard(),
    });
    return () => onRegisterGuard(null);
  }, [onRegisterGuard]);

  const timeOptions = Array.from({ length: 36 }, (_, i) => {
    const mins = 6 * 60 + i * 30;
    return minutesToTime(mins);
  });

  const dayOrder = [1, 2, 3, 4, 5, 6, 0];

  function toggleDay(day: number) {
    setOpenDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  }

  return (
    <section className="card settings-card hours-settings-card">
      <h2>營業時間設定</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await onSave({
            open_days: openDays,
            open_time: openTime,
            close_time: closeTime,
            slot_interval: interval,
          });
        }}
      >
        <div className="hours-field">
          <span className="hours-label">固定營業日</span>
          <div className="weekday-pills">
            {dayOrder.map((d) => {
              const active = openDays.includes(d);
              return (
                <button
                  type="button"
                  key={d}
                  className={`weekday-pill ${active ? 'active' : ''}`}
                  onClick={() => toggleDay(d)}
                  aria-pressed={active}
                >
                  週{weekdays[d]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="hours-row">
          <div className="hours-select-group">
            <span className="hours-select-label">開始時間</span>
            <RevealSelect
              ariaLabel="開始時間"
              value={openTime}
              onChange={setOpenTime}
              options={timeOptions.map((t) => ({ value: t, label: t }))}
            />
          </div>
          <div className="hours-select-group">
            <span className="hours-select-label">打烊時間</span>
            <RevealSelect
              ariaLabel="打烊時間"
              value={closeTime}
              onChange={setCloseTime}
              options={timeOptions.map((t) => ({ value: t, label: t }))}
            />
          </div>
          <div className="hours-select-group">
            <span className="hours-select-label">時段間隔</span>
            <RevealSelect
              ariaLabel="時段間隔"
              value={interval}
              onChange={setInterval}
              options={[
                { value: 15, label: '15 分鐘' },
                { value: 30, label: '30 分鐘' },
                { value: 60, label: '60 分鐘' },
              ]}
            />
          </div>
        </div>

        <div className="settings-actions">
          <button
            type="submit"
            className="btn primary"
            disabled={busy || !openDays.length}
          >
            儲存營業時間 <Check size={16} />
          </button>
        </div>
      </form>
    </section>
  );
}

function AutoOpenCard({
  shop,
  busy,
  onSave,
  onRegisterGuard,
}: {
  shop: Shop;
  busy: boolean;
  onSave: (payload: {
    auto_open_enabled: boolean;
    auto_open_day: number;
    min_advance_days: number;
  }) => Promise<boolean | void>;
  onRegisterGuard?: (entry: UnsavedGuardEntry | null) => void;
}) {
  const savedEnabled = !!shop.auto_open_enabled;
  const savedDay =
    shop.auto_open_day && shop.auto_open_day >= 1 && shop.auto_open_day <= 31
      ? shop.auto_open_day
      : 20;
  const [enabled, setEnabled] = useState(savedEnabled);
  const [day, setDay] = useState(savedDay);
  const initialAdvanceDays =
    typeof shop.min_advance_days === 'number' &&
    shop.min_advance_days >= 0 &&
    shop.min_advance_days <= 30
      ? shop.min_advance_days
      : 0;
  const advancePresets = [
    { days: 0, label: '當天可約' },
    { days: 1, label: '1 天後' },
    { days: 2, label: '2 天後' },
    { days: 3, label: '3 天後' },
    { days: 7, label: '7 天後' },
    { days: 14, label: '14 天後' },
  ];
  const [minAdvanceDays, setMinAdvanceDays] = useState(initialAdvanceDays);
  const [useCustomAdvance, setUseCustomAdvance] = useState(
    !advancePresets.some((p) => p.days === initialAdvanceDays),
  );

  const guardRef = useRef<UnsavedGuardEntry>({
    isDirty: () => false,
    save: async () => true,
    discard: () => {},
  });
  guardRef.current = {
    isDirty: () =>
      enabled !== savedEnabled ||
      (enabled && day !== savedDay) ||
      minAdvanceDays !== initialAdvanceDays,
    save: async () => {
      const res = await onSave({
        auto_open_enabled: enabled,
        auto_open_day: day,
        min_advance_days: minAdvanceDays,
      });
      return res !== false;
    },
    discard: () => {
      setEnabled(savedEnabled);
      setDay(savedDay);
      setMinAdvanceDays(initialAdvanceDays);
      setUseCustomAdvance(
        !advancePresets.some((p) => p.days === initialAdvanceDays),
      );
    },
  };

  useEffect(() => {
    if (!onRegisterGuard) return;
    onRegisterGuard({
      isDirty: () => guardRef.current.isDirty(),
      save: () => guardRef.current.save(),
      discard: () => guardRef.current.discard(),
    });
    return () => onRegisterGuard(null);
  }, [onRegisterGuard]);
  const wheelRef = useRef<HTMLDivElement>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ITEM_HEIGHT = 38;
  const todayStr = dateNow();
  const previewEarliest = addDaysToDateStr(todayStr, minAdvanceDays);

  useEffect(() => {
    if (!enabled) return;
    const el = wheelRef.current;
    if (el) {
      el.scrollTop = (day - 1) * ITEM_HEIGHT;
    }
  }, [enabled, day]);

  function handleWheelScroll() {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      const el = wheelRef.current;
      if (!el) return;
      const idx = Math.round(el.scrollTop / ITEM_HEIGHT);
      const nextDay = Math.min(31, Math.max(1, idx + 1));
      setDay(nextDay);
    }, 90);
  }

  return (
    <section className="card settings-card auto-open-card">
      <h2>排程開放管理</h2>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await onSave({
            auto_open_enabled: enabled,
            auto_open_day: day,
            min_advance_days: minAdvanceDays,
          });
        }}
      >
        <div className="schedule-rule-block">
          <span className="hours-label">每月自動開放下個月預約</span>
          <SlidingPillGroup
            className="auto-open-toggle"
            value={enabled ? 'on' : 'off'}
            onChange={(next) => setEnabled(next === 'on')}
            items={[
              { key: 'on', content: '開啟' },
              { key: 'off', content: '不開啟' },
            ]}
          />

          {enabled && (
            <div className="auto-open-picker-block">
              <span className="hours-label">
                每月自動開放日期：<strong>{day} 號</strong>
              </span>

              {/* Desktop clickable day grid */}
              <div className="auto-open-day-grid">
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                  <button
                    type="button"
                    key={d}
                    className={day === d ? 'active' : ''}
                    onClick={() => setDay(d)}
                  >
                    {d}
                  </button>
                ))}
              </div>

              {/* Mobile vertical scroll-snap wheel */}
              <div className="auto-open-wheel-wrap">
                <div className="auto-open-wheel-highlight" />
                <div
                  ref={wheelRef}
                  className="auto-open-wheel"
                  onScroll={handleWheelScroll}
                >
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                    <button
                      type="button"
                      key={d}
                      className={`auto-open-wheel-item ${day === d ? 'active' : ''}`}
                      onClick={() => {
                        setDay(d);
                        wheelRef.current?.scrollTo({
                          top: (d - 1) * ITEM_HEIGHT,
                          behavior: 'smooth',
                        });
                      }}
                    >
                      每月 {d} 號
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <hr className="schedule-rule-divider" />

        <div className="schedule-rule-block">
          <span className="hours-label">提前預約天數限制</span>

          <div className="advance-days-presets">
            {advancePresets.map((preset) => (
              <button
                type="button"
                key={preset.days}
                className={
                  !useCustomAdvance && minAdvanceDays === preset.days
                    ? 'active'
                    : ''
                }
                onClick={() => {
                  setMinAdvanceDays(preset.days);
                  setUseCustomAdvance(false);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="advance-days-stepper-row">
            <span className="advance-days-stepper-label">自訂天數</span>
            <div className="advance-days-stepper">
              <button
                type="button"
                aria-label="減少天數"
                disabled={minAdvanceDays <= 0}
                onClick={() => {
                  setUseCustomAdvance(true);
                  setMinAdvanceDays((prev) => Math.max(0, prev - 1));
                }}
              >
                −
              </button>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={30}
                value={minAdvanceDays}
                aria-label="提前預約天數"
                onChange={(e) => {
                  setUseCustomAdvance(true);
                  const val = Number(e.target.value);
                  if (Number.isNaN(val)) {
                    setMinAdvanceDays(0);
                  } else {
                    setMinAdvanceDays(Math.min(30, Math.max(0, Math.trunc(val))));
                  }
                }}
              />
              <button
                type="button"
                aria-label="增加天數"
                disabled={minAdvanceDays >= 30}
                onClick={() => {
                  setUseCustomAdvance(true);
                  setMinAdvanceDays((prev) => Math.min(30, prev + 1));
                }}
              >
                ＋
              </button>
            </div>
            <span className="advance-days-unit">天（0～30）</span>
          </div>

          <p className="advance-days-preview">
            {minAdvanceDays === 0 ? (
              <>目前不限制提前天數，當天尚未過去的時段皆可預約。</>
            ) : (
              <>
                以今天（{formatShortMonthDay(todayStr)}）為例，客人最早可預約{' '}
                <strong>{formatShortMonthDay(previewEarliest)}</strong> 起。
              </>
            )}
          </p>
        </div>

        <div className="settings-actions">
          <button type="submit" className="btn primary" disabled={busy}>
            儲存排程開放設定 <Check size={16} />
          </button>
        </div>
      </form>
    </section>
  );
}

function formatBookedSlotSummary(
  slot: Slot,
  services: ServiceItem[],
): { label: string; duration: number } | null {
  const snaps = parseBookedSnapshots(slot.service_ids);
  if (snaps.length > 0) {
    const names = snaps.map((s) =>
      s.pricing_mode === 'quantity' && s.quantity > 0
        ? `${s.name} ×${s.quantity}`
        : s.name,
    );
    const totalDur = snaps.reduce(
      (sum, s) =>
        sum +
        (s.duration_mode === 'per_unit'
          ? s.duration_minutes * s.quantity
          : s.duration_minutes),
      0,
    );
    return { label: names.join('、'), duration: totalDur };
  }
  if (slot.service_id) {
    const svc = services.find((item) => item.id === slot.service_id);
    if (svc) {
      return { label: svc.name, duration: svc.duration_minutes };
    }
  }
  return null;
}

type DayRange = {
  id: string;
  start: number;
  end: number;
};

function mergeMinuteIntervals(
  intervals: Array<[number, number]>,
): Array<[number, number]> {
  const valid = intervals
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  if (!valid.length) return [];
  const merged: Array<[number, number]> = [[valid[0][0], valid[0][1]]];
  for (let i = 1; i < valid.length; i++) {
    const last = merged[merged.length - 1];
    if (valid[i][0] <= last[1]) {
      last[1] = Math.max(last[1], valid[i][1]);
    } else {
      merged.push([valid[i][0], valid[i][1]]);
    }
  }
  return merged;
}

function computeComplementIntervals(
  baseStart: number,
  baseEnd: number,
  openIntervals: Array<[number, number]>,
): Array<[number, number]> {
  if (baseEnd <= baseStart) return [];
  const merged = mergeMinuteIntervals(
    openIntervals.map(([s, e]) => [
      Math.max(baseStart, s),
      Math.min(baseEnd, e),
    ]),
  );
  if (!merged.length) return [[baseStart, baseEnd]];
  const rest: Array<[number, number]> = [];
  let cursor = baseStart;
  for (const [s, e] of merged) {
    if (s > cursor) rest.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < baseEnd) rest.push([cursor, baseEnd]);
  return rest;
}

function formatMinuteRange(start: number, end: number): string {
  const endText = end >= 24 * 60 ? '24:00' : minutesToTime(end);
  return `${minutesToTime(start)}–${endText}`;
}

function buildTimelineTicks(baseStart: number, baseEnd: number): string[] {
  const span = baseEnd - baseStart;
  if (span <= 0) return [minutesToTime(baseStart)];
  const count = 5;
  const ticks: string[] = [];
  for (let i = 0; i < count; i++) {
    if (i === 0) {
      ticks.push(minutesToTime(baseStart));
    } else if (i === count - 1) {
      ticks.push(baseEnd >= 24 * 60 ? '24:00' : minutesToTime(baseEnd));
    } else {
      const raw = baseStart + (span * i) / (count - 1);
      const rounded = Math.round(raw / 30) * 30;
      const clamped = Math.min(Math.max(rounded, baseStart), baseEnd);
      ticks.push(minutesToTime(clamped));
    }
  }
  return ticks;
}

function DayScheduleContent({
  selected,
  selectedSlots,
  categories,
  services,
  categoryRules,
  openTime,
  closeTime,
  slotInterval,
  busy,
  rebookDraft,
  onClearRebookDraft,
  onStartRebook,
  onCopyConfirmMessage,
  onOwnerBook,
  onSaveSchedule,
  onCancelBooking,
  onRegisterGuard,
}: {
  selected: string;
  selectedSlots: Slot[];
  categories: ServiceCategory[];
  services: ServiceItem[];
  categoryRules: CategoryRule[];
  openTime: string;
  closeTime: string;
  slotInterval: number;
  busy: boolean;
  rebookDraft: { name: string; phone: string } | null;
  onClearRebookDraft: () => void;
  onStartRebook: (draft: { name: string; phone: string }) => void;
  onCopyConfirmMessage: (slot: Slot) => void;
  onOwnerBook: (payload: {
    date: string;
    time: string;
    name: string;
    phone: string;
    note: string;
    selectedServices: { id: string; quantity: number }[];
  }) => Promise<boolean>;
  onSaveSchedule: (payload: {
    mode: 'open_all' | 'custom' | 'closed_all';
    ranges: { start: string; end: string }[];
  }) => Promise<boolean | void>;
  onCancelBooking: (slotId: string) => void;
  onRegisterGuard?: (entry: UnsavedGuardEntry | null) => void;
}) {
  const safeInterval = slotInterval > 0 ? slotInterval : 15;
  const baseStart = timeToMinutes(openTime || '09:00');
  const baseEnd = Math.max(
    baseStart + safeInterval,
    timeToMinutes(closeTime || '17:00'),
  );
  const totalSpan = Math.max(safeInterval, baseEnd - baseStart);
  const todayStr = dateNow();
  const isPastDate = selected < todayStr;

  const weekdayLabel = (() => {
    const [y, m, d] = selected.split('-').map(Number);
    const names = [
      '星期日',
      '星期一',
      '星期二',
      '星期三',
      '星期四',
      '星期五',
      '星期六',
    ];
    return names[new Date(y, m - 1, d).getDay()] || '';
  })();

  const bookedSlots = selectedSlots
    .filter((s) => s.status === 'booked')
    .sort((a, b) => a.time.localeCompare(b.time));

  const deriveInitialState = (): {
    mode: 'open_all' | 'custom' | 'closed_all';
    ranges: DayRange[];
  } => {
    const openTimes = selectedSlots
      .filter((s) => s.status === 'open')
      .map((s) => timeToMinutes(s.time))
      .filter((m) => m >= baseStart && m < baseEnd)
      .sort((a, b) => a - b);
    const closedCount = selectedSlots.filter(
      (s) => s.status === 'closed',
    ).length;

    if (!openTimes.length) {
      return {
        mode: 'closed_all',
        ranges: [{ id: 'r-init-0', start: baseStart, end: baseEnd }],
      };
    }

    if (closedCount === 0) {
      return {
        mode: 'open_all',
        ranges: [{ id: 'r-init-0', start: baseStart, end: baseEnd }],
      };
    }

    const mergedOpen = mergeMinuteIntervals(
      openTimes.map((m) => [m, Math.min(baseEnd, m + safeInterval)]),
    );
    if (
      mergedOpen.length === 1 &&
      mergedOpen[0][0] <= baseStart &&
      mergedOpen[0][1] >= baseEnd
    ) {
      return {
        mode: 'open_all',
        ranges: [{ id: 'r-init-0', start: baseStart, end: baseEnd }],
      };
    }

    return {
      mode: 'custom',
      ranges: mergedOpen.map(([s, e], idx) => ({
        id: `r-init-${idx}`,
        start: s,
        end: e,
      })),
    };
  };

  const syncKey = `${selected}__${selectedSlots.map((s) => `${s.time}:${s.status}`).join('|')}__${openTime}:${closeTime}:${safeInterval}`;
  const [panelTab, setPanelTab] = useState<'bookings' | 'schedule'>('bookings');
  const [bookingMode, setBookingMode] = useState(false);
  const [bookSelection, setBookSelection] = useState<Record<string, number>>(
    {},
  );
  const [bookTime, setBookTime] = useState('');
  const [bookName, setBookName] = useState('');
  const [bookPhone, setBookPhone] = useState('');
  const [bookNote, setBookNote] = useState('');
  const [bookError, setBookError] = useState('');
  const [lastSelectedDate, setLastSelectedDate] = useState(selected);
  const [lastSyncKey, setLastSyncKey] = useState(syncKey);
  const [mode, setMode] = useState<'open_all' | 'custom' | 'closed_all'>(
    () => deriveInitialState().mode,
  );
  const [ranges, setRanges] = useState<DayRange[]>(
    () => deriveInitialState().ranges,
  );

  if (selected !== lastSelectedDate) {
    setLastSelectedDate(selected);
    setBookingMode(false);
    setBookTime('');
    setBookError('');
    setPanelTab('bookings');
  }

  if (syncKey !== lastSyncKey) {
    const next = deriveInitialState();
    setLastSyncKey(syncKey);
    setMode(next.mode);
    setRanges(next.ranges);
  }

  const bookEval = useMemo(
    () =>
      evaluateCustomerSelection(
        bookSelection,
        categories,
        services,
        categoryRules,
      ),
    [bookSelection, categories, services, categoryRules],
  );

  const neededBookDuration =
    services.length > 0
      ? Math.max(safeInterval, bookEval.totalDuration)
      : safeInterval;

  const ownerTimeOptions = useMemo(() => {
    if (isPastDate) return [];
    const statusByTime = new Map<string, string>();
    for (const s of selectedSlots) {
      statusByTime.set(s.time, s.status);
    }
    const opts: { time: string; isOpen: boolean }[] = [];
    const lastStart = Math.min(24 * 60 - neededBookDuration, baseEnd - safeInterval);
    for (let m = baseStart; m <= lastStart; m += safeInterval) {
      if (m + neededBookDuration > 24 * 60) continue;
      let hasConflict = false;
      let allOpen = true;
      for (let step = m; step < m + neededBookDuration; step += safeInterval) {
        const st = statusByTime.get(minutesToTime(step));
        if (st === 'booked' || st === 'pending' || st === 'blocked') {
          hasConflict = true;
          break;
        }
        if (st !== 'open') {
          allOpen = false;
        }
      }
      if (!hasConflict) {
        opts.push({ time: minutesToTime(m), isOpen: allOpen });
      }
    }
    return opts;
  }, [isPastDate, selectedSlots, neededBookDuration, baseStart, baseEnd, safeInterval]);

  const canPickBookTime =
    services.length === 0 || bookEval.canProceed;
  const effectiveBookTime = ownerTimeOptions.some((o) => o.time === bookTime)
    ? bookTime
    : '';
  const hasUnopenedOptions = ownerTimeOptions.some((o) => !o.isOpen);

  function openOwnerBookingForm() {
    setBookError('');
    setBookTime('');
    if (rebookDraft) {
      setBookName(rebookDraft.name);
      setBookPhone(rebookDraft.phone);
    } else {
      setBookName('');
      setBookPhone('');
    }
    setBookNote('');
    setBookingMode(true);
  }

  async function submitOwnerBooking(e: React.FormEvent) {
    e.preventDefault();
    setBookError('');
    if (services.length > 0 && !bookEval.canProceed) {
      setBookError(bookEval.missingMessage || '請先選擇預約項目');
      return;
    }
    if (!effectiveBookTime) {
      setBookError('請選擇預約時間');
      return;
    }
    const trimmedName = bookName.trim();
    if (!trimmedName) {
      setBookError('請填寫客人姓名');
      return;
    }
    const normalizedPhone = normalizeTaiwanMobile(bookPhone.trim());
    if (!normalizedPhone) {
      setBookError('請輸入正確的手機號碼（例如 0900107539）');
      return;
    }
    const selectedList = Object.entries(bookSelection)
      .filter(([, qty]) => qty > 0)
      .map(([id, quantity]) => ({ id, quantity }));

    const ok = await onOwnerBook({
      date: selected,
      time: effectiveBookTime,
      name: trimmedName,
      phone: normalizedPhone,
      note: bookNote.trim(),
      selectedServices: selectedList,
    });
    if (ok) {
      setBookSelection({});
      setBookTime('');
      setBookName('');
      setBookPhone('');
      setBookNote('');
      setBookError('');
      setBookingMode(false);
      onClearRebookDraft();
    }
  }

  const timeOptions: number[] = [];
  for (let m = baseStart; m <= baseEnd; m += safeInterval) {
    timeOptions.push(m);
  }
  if (timeOptions[timeOptions.length - 1] !== baseEnd) {
    timeOptions.push(baseEnd);
  }

  const effectiveOpenIntervals: Array<[number, number]> =
    mode === 'open_all'
      ? [[baseStart, baseEnd]]
      : mode === 'closed_all'
        ? []
        : mergeMinuteIntervals(
            ranges.map((r) => [
              Math.max(baseStart, r.start),
              Math.min(baseEnd, r.end),
            ]),
          );

  const effectiveRestIntervals = computeComplementIntervals(
    baseStart,
    baseEnd,
    effectiveOpenIntervals,
  );

  const timelineSegments = [
    ...effectiveOpenIntervals.map(([s, e]) => ({
      kind: 'open' as const,
      start: s,
      end: e,
    })),
    ...effectiveRestIntervals.map(([s, e]) => ({
      kind: 'rest' as const,
      start: s,
      end: e,
    })),
  ].sort((a, b) => a.start - b.start);

  const ticks = buildTimelineTicks(baseStart, baseEnd);

  const guardRef = useRef<UnsavedGuardEntry>({
    isDirty: () => false,
    save: async () => true,
    discard: () => {},
  });
  guardRef.current = {
    isDirty: () => {
      if (isPastDate) return false;
      const init = deriveInitialState();
      if (mode !== init.mode) return true;
      if (mode === 'custom') {
        const initIntervals = mergeMinuteIntervals(
          init.ranges.map((r) => [
            Math.max(baseStart, r.start),
            Math.min(baseEnd, r.end),
          ]),
        );
        if (initIntervals.length !== effectiveOpenIntervals.length) return true;
        return initIntervals.some(
          ([s, e], idx) =>
            effectiveOpenIntervals[idx]?.[0] !== s ||
            effectiveOpenIntervals[idx]?.[1] !== e,
        );
      }
      return false;
    },
    save: async () => {
      if (isPastDate) return true;
      const res = await onSaveSchedule({
        mode,
        ranges: effectiveOpenIntervals.map(([s, e]) => ({
          start: minutesToTime(s),
          end: e >= 24 * 60 ? '23:59' : minutesToTime(e),
        })),
      });
      return res !== false;
    },
    discard: () => {
      const init = deriveInitialState();
      setMode(init.mode);
      setRanges(init.ranges);
    },
  };

  useEffect(() => {
    if (!onRegisterGuard) return;
    onRegisterGuard({
      isDirty: () => guardRef.current.isDirty(),
      save: () => guardRef.current.save(),
      discard: () => guardRef.current.discard(),
    });
    return () => onRegisterGuard(null);
  }, [onRegisterGuard]);

  function addCustomRange() {
    if (ranges.length >= 6) return;
    const restGaps = computeComplementIntervals(
      baseStart,
      baseEnd,
      ranges.map((r) => [r.start, r.end]),
    );
    const bestGap = restGaps.sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
    const nextStart = bestGap ? bestGap[0] : baseStart;
    const nextEnd = bestGap ? bestGap[1] : baseEnd;
    setRanges((prev) => [
      ...prev,
      {
        id: `r-${Date.now()}-${prev.length}`,
        start: nextStart,
        end: Math.max(nextStart + safeInterval, nextEnd),
      },
    ]);
  }

  return (
    <div className="day-schedule-panel">
      <div className="day-panel-date-head">
        <h2>{selected.replace(/-/g, ' / ')}</h2>
        {weekdayLabel && (
          <span className="day-panel-weekday">{weekdayLabel}</span>
        )}
      </div>

      <SlidingPillGroup
        className="day-panel-top-tabs"
        value={panelTab}
        onChange={setPanelTab}
        items={[
          {
            key: 'bookings',
            content:
              bookedSlots.length > 0
                ? `當日預約 (${bookedSlots.length})`
                : '當日預約',
          },
          { key: 'schedule', content: '調整時段' },
        ]}
      />

      {panelTab === 'schedule' ? (
        <div className="day-adjust-wrap">
          <div className="day-hours-banner">
            <span className="day-hours-banner-label">預設營業時間</span>
            <strong className="day-hours-banner-val">
              {openTime} — {closeTime}
            </strong>
          </div>

          <SlidingPillGroup
            className="day-mode-tabs"
            value={mode}
            onChange={(nextMode) => {
              setMode(nextMode);
              if (nextMode === 'custom' && ranges.length === 0) {
                setRanges([
                  { id: `r-${Date.now()}`, start: baseStart, end: baseEnd },
                ]);
              }
            }}
            items={[
              { key: 'open_all', content: '整天開放' },
              { key: 'custom', content: '自訂時段' },
              { key: 'closed_all', content: '整天休息' },
            ]}
          />

          {mode === 'custom' && (
            <div className="day-custom-section">
              <h3 className="day-section-title">當日開放時段</h3>
              <div className="day-range-list">
                {ranges.map((r) => {
                  const startChoices = timeOptions.filter((m) => m < baseEnd);
                  const endChoices = timeOptions.filter((m) => m > r.start);
                  return (
                    <div className="day-range-card" key={r.id}>
                      <div className="day-range-field">
                        <span>開始時間</span>
                        <RevealSelect
                          compact
                          className="day-time-reveal-select"
                          ariaLabel="開始時間"
                          value={r.start}
                          disabled={isPastDate || busy}
                          options={startChoices.map((m) => ({
                            value: m,
                            label: minutesToTime(m),
                          }))}
                          onChange={(nextStart) => {
                            setRanges((prev) =>
                              prev.map((item) =>
                                item.id === r.id
                                  ? {
                                      ...item,
                                      start: nextStart,
                                      end:
                                        item.end <= nextStart
                                          ? Math.min(
                                              baseEnd,
                                              nextStart + safeInterval,
                                            )
                                          : item.end,
                                    }
                                  : item,
                              ),
                            );
                          }}
                        />
                      </div>

                      <span className="day-range-dash" aria-hidden="true">
                        —
                      </span>

                      <div className="day-range-field">
                        <span>結束時間</span>
                        <RevealSelect
                          compact
                          className="day-time-reveal-select"
                          ariaLabel="結束時間"
                          value={r.end}
                          disabled={isPastDate || busy}
                          options={endChoices.map((m) => ({
                            value: m,
                            label: m >= 24 * 60 ? '24:00' : minutesToTime(m),
                          }))}
                          onChange={(nextEnd) => {
                            setRanges((prev) =>
                              prev.map((item) =>
                                item.id === r.id
                                  ? { ...item, end: nextEnd }
                                  : item,
                              ),
                            );
                          }}
                        />
                      </div>

                      <button
                        type="button"
                        className="day-range-del"
                        aria-label="刪除此時段"
                        disabled={ranges.length <= 1 || isPastDate || busy}
                        onClick={() =>
                          setRanges((prev) =>
                            prev.filter((item) => item.id !== r.id),
                          )
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                className="day-add-range-pill"
                disabled={ranges.length >= 6 || isPastDate || busy}
                onClick={addCustomRange}
              >
                <Plus size={15} />
                新增時段
              </button>

              <p className="day-custom-hint">未設定的時段將自動關閉預約。</p>
            </div>
          )}

          <div className="day-preview-section">
            <h3 className="day-section-title">調整結果預覽</h3>
            <div
              className="day-timeline-bar"
              role="img"
              aria-label="當日開放與休息時段預覽長條圖"
            >
              {timelineSegments.map((seg, idx) => (
                <span
                  key={`${seg.kind}-${idx}`}
                  className={`day-timeline-seg day-timeline-seg--${seg.kind}`}
                  style={{
                    width: `${((seg.end - seg.start) / totalSpan) * 100}%`,
                  }}
                />
              ))}
            </div>
            <div className="day-timeline-ticks">
              {ticks.map((tick, idx) => (
                <span key={`${tick}-${idx}`}>{tick}</span>
              ))}
            </div>

            <div className="day-preview-legend">
              <div className="day-legend-row">
                <span className="day-legend-label">
                  <i className="day-legend-dot day-legend-dot--open" />
                  開放時段
                </span>
                <strong className="day-legend-val day-legend-val--open">
                  {effectiveOpenIntervals.length
                    ? effectiveOpenIntervals
                        .map(([s, e]) => formatMinuteRange(s, e))
                        .join('、')
                    : '無'}
                </strong>
              </div>
              <div className="day-legend-row">
                <span className="day-legend-label day-legend-label--rest">
                  <i className="day-legend-dot day-legend-dot--rest" />
                  休息時段
                </span>
                <strong className="day-legend-val day-legend-val--rest">
                  {effectiveRestIntervals.length
                    ? effectiveRestIntervals
                        .map(([s, e]) => formatMinuteRange(s, e))
                        .join('、')
                    : '無'}
                </strong>
              </div>
            </div>
          </div>

          {isPastDate && (
            <p className="day-past-hint">已過去的日期無法調整預約時段。</p>
          )}

          <button
            type="button"
            className="btn primary day-save-btn"
            disabled={busy || isPastDate}
            onClick={() =>
              void onSaveSchedule({
                mode,
                ranges: effectiveOpenIntervals.map(([s, e]) => ({
                  start: minutesToTime(s),
                  end: e >= 24 * 60 ? '23:59' : minutesToTime(e),
                })),
              })
            }
          >
            {busy ? '儲存中…' : '確認並儲存'}
          </button>
        </div>
      ) : bookingMode ? (
        <form className="owner-book-form" onSubmit={submitOwnerBooking}>
          <div className="owner-book-header">
            <button
              type="button"
              className="owner-book-back"
              onClick={() => {
                setBookingMode(false);
                setBookError('');
              }}
            >
              <ChevronLeft size={16} />
              返回當日預約
            </button>
            <strong className="owner-book-title">新增客人預約</strong>
          </div>

          {services.length > 0 && (
            <div className="owner-book-section">
              <h3 className="day-section-title">1. 選擇預約項目</h3>
              <CustomerServicePicker
                categories={categories}
                services={services}
                rules={categoryRules}
                selection={bookSelection}
                showPrice={true}
                showDuration={true}
                onChangeSelection={(next) => {
                  setBookSelection(next);
                  setBookError('');
                }}
              />
            </div>
          )}

          {canPickBookTime && (
            <div className="owner-book-section">
              <div className="owner-book-section-head">
                <h3 className="day-section-title">
                  {services.length > 0 ? '2. 選擇預約時間' : '1. 選擇預約時間'}
                </h3>
                {services.length > 0 && bookEval.totalDuration > 0 && (
                  <span className="owner-book-dur-tag">
                    需 {formatDuration(bookEval.totalDuration)}
                  </span>
                )}
              </div>
              {ownerTimeOptions.length > 0 ? (
                <>
                  <div className="owner-time-grid">
                    {ownerTimeOptions.map((opt) => {
                      const active = effectiveBookTime === opt.time;
                      return (
                        <button
                          key={opt.time}
                          type="button"
                          className={`owner-time-pill ${active ? 'active' : ''} ${!opt.isOpen ? 'is-unopened' : ''}`}
                          onClick={() => {
                            setBookTime(opt.time);
                            setBookError('');
                          }}
                        >
                          {opt.time}
                        </button>
                      );
                    })}
                  </div>
                  {hasUnopenedOptions && (
                    <p className="owner-book-hint">
                      虛線時段為尚未對外開放時間，登記後僅鎖定此筆預約，不會開放其他時段。
                    </p>
                  )}
                </>
              ) : (
                <p className="owner-book-empty-time">
                  當天營業時間內沒有足夠的不撞期空檔。
                </p>
              )}
            </div>
          )}

          {canPickBookTime && effectiveBookTime && (
            <div className="owner-book-section">
              <h3 className="day-section-title">
                {services.length > 0 ? '3. 客人資料' : '2. 客人資料'}
              </h3>
              <div className="owner-book-fields">
                <label className="owner-book-field">
                  <span>客人姓名 *</span>
                  <input
                    type="text"
                    value={bookName}
                    onChange={(e) => setBookName(e.target.value)}
                    placeholder="輸入客人稱呼或姓名"
                    maxLength={40}
                    required
                  />
                </label>
                <label className="owner-book-field">
                  <span>聯絡電話 *</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={bookPhone}
                    onChange={(e) => {
                      setBookPhone(e.target.value);
                      setBookError('');
                    }}
                    placeholder="請輸入手機號碼（如 0900-107-539）"
                    maxLength={20}
                    required
                  />
                </label>
                <label className="owner-book-field">
                  <span>備註（選填）</span>
                  <textarea
                    rows={2}
                    value={bookNote}
                    onChange={(e) => setBookNote(e.target.value)}
                    placeholder="款式需求或備註事項"
                    maxLength={500}
                  />
                </label>
              </div>
            </div>
          )}

          {bookError && <p className="owner-book-error">{bookError}</p>}

          <button
            type="submit"
            className="btn primary day-save-btn"
            disabled={
              busy ||
              !canPickBookTime ||
              !effectiveBookTime ||
              !bookName.trim() ||
              !bookPhone.trim()
            }
          >
            {busy ? '建立中…' : '確認建立預約'}
          </button>
        </form>
      ) : (
        <div className="day-booked-wrap">
          {rebookDraft && !isPastDate && (
            <div className="owner-rebook-banner">
              <span>
                準備幫 <strong>{rebookDraft.name || '這位客人'}</strong> 預約下次
              </span>
              <button
                type="button"
                className="text-btn"
                onClick={onClearRebookDraft}
              >
                清除
              </button>
            </div>
          )}

          {!isPastDate && (
            <button
              type="button"
              className="owner-add-booking-btn"
              disabled={busy}
              onClick={openOwnerBookingForm}
            >
              <Plus size={16} />
              {rebookDraft
                ? `幫 ${rebookDraft.name || '客人'} 預約這天`
                : '新增客人預約'}
            </button>
          )}

          {bookedSlots.length > 0 ? (
            <div className="day-booked-list">
              {bookedSlots.map((s) => {
                const bookedSummary = formatBookedSlotSummary(s, services);
                return (
                  <div className="day-booked-card" key={s.id}>
                    <div className="day-booked-head">
                      <strong>{s.time}</strong>
                      <div className="day-booked-actions">
                        <button
                          type="button"
                          className="text-btn day-booked-action-btn"
                          disabled={busy}
                          onClick={() => onCopyConfirmMessage(s)}
                        >
                          複製訊息
                        </button>
                        <button
                          type="button"
                          className="text-btn day-booked-action-btn"
                          disabled={busy}
                          onClick={() =>
                            onStartRebook({
                              name: s.customer || '',
                              phone: s.phone || '',
                            })
                          }
                        >
                          預約下次
                        </button>
                        <button
                          type="button"
                          className="text-btn"
                          disabled={busy}
                          onClick={() => onCancelBooking(s.id)}
                        >
                          取消預約
                        </button>
                      </div>
                    </div>
                    <div className="day-booked-meta">
                      <b>{s.customer || '貴賓'}</b>
                      {s.phone && <span>{s.phone}</span>}
                      {bookedSummary && (
                        <em>
                          {bookedSummary.label}
                          {bookedSummary.duration > 0
                            ? ` · ${formatDuration(bookedSummary.duration)}`
                            : ''}
                        </em>
                      )}
                      {s.note && (
                        <small className="day-booked-note">{s.note}</small>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty day-booked-empty">
              <CalendarDays size={28} strokeWidth={1.2} />
              <p>尚無已確認預約</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function countInclusiveDays(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const diff =
    new Date(ey, em - 1, ed).getTime() - new Date(sy, sm - 1, sd).getTime();
  return Math.round(diff / 86400000) + 1;
}

function DateRangeSchedulePanel({
  rangeStart,
  rangeEnd,
  openTime,
  closeTime,
  slotInterval,
  busy,
  onClearRange,
  onExitRangeMode,
  onApplyRange,
}: {
  rangeStart: string | null;
  rangeEnd: string | null;
  openTime: string;
  closeTime: string;
  slotInterval: number;
  busy: boolean;
  onClearRange: () => void;
  onExitRangeMode: () => void;
  onApplyRange: (payload: {
    startDate: string;
    endDate: string;
    mode: 'open_all' | 'custom' | 'closed_all';
    ranges: { start: string; end: string }[];
  }) => Promise<boolean>;
}) {
  const safeInterval = slotInterval > 0 ? slotInterval : 15;
  const baseStart = timeToMinutes(openTime || '09:00');
  const baseEnd = Math.max(
    baseStart + safeInterval,
    timeToMinutes(closeTime || '17:00'),
  );
  const totalSpan = Math.max(safeInterval, baseEnd - baseStart);

  const [mode, setMode] = useState<'open_all' | 'custom' | 'closed_all'>(
    'custom',
  );
  const [ranges, setRanges] = useState<DayRange[]>(() => [
    { id: 'rr-0', start: baseStart, end: baseEnd },
  ]);

  const timeOptions: number[] = [];
  for (let m = baseStart; m <= baseEnd; m += safeInterval) {
    timeOptions.push(m);
  }
  if (timeOptions[timeOptions.length - 1] !== baseEnd) {
    timeOptions.push(baseEnd);
  }

  const effectiveOpenIntervals: Array<[number, number]> =
    mode === 'open_all'
      ? [[baseStart, baseEnd]]
      : mode === 'closed_all'
        ? []
        : mergeMinuteIntervals(
            ranges.map((r) => [
              Math.max(baseStart, r.start),
              Math.min(baseEnd, r.end),
            ]),
          );

  const effectiveRestIntervals = computeComplementIntervals(
    baseStart,
    baseEnd,
    effectiveOpenIntervals,
  );

  const timelineSegments = [
    ...effectiveOpenIntervals.map(([s, e]) => ({
      kind: 'open' as const,
      start: s,
      end: e,
    })),
    ...effectiveRestIntervals.map(([s, e]) => ({
      kind: 'rest' as const,
      start: s,
      end: e,
    })),
  ].sort((a, b) => a.start - b.start);

  const ticks = buildTimelineTicks(baseStart, baseEnd);
  const hasFullRange = Boolean(rangeStart && rangeEnd);
  const dayCount =
    rangeStart && rangeEnd ? countInclusiveDays(rangeStart, rangeEnd) : 0;

  function addCustomRange() {
    if (ranges.length >= 6) return;
    const restGaps = computeComplementIntervals(
      baseStart,
      baseEnd,
      ranges.map((r) => [r.start, r.end]),
    );
    const bestGap = restGaps.sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
    const nextStart = bestGap ? bestGap[0] : baseStart;
    const nextEnd = bestGap ? bestGap[1] : baseEnd;
    setRanges((prev) => [
      ...prev,
      {
        id: `rr-${Date.now()}-${prev.length}`,
        start: nextStart,
        end: Math.max(nextStart + safeInterval, nextEnd),
      },
    ]);
  }

  return (
    <div className="day-schedule-panel range-schedule-panel">
      <div className="day-panel-date-head">
        <span className="range-panel-eyebrow">批量設定日期區間</span>
        {hasFullRange && rangeStart && rangeEnd ? (
          <>
            <h2>
              {rangeStart.slice(5).replace('-', '/')} —{' '}
              {rangeEnd.slice(5).replace('-', '/')}
            </h2>
            <span className="day-panel-weekday">共 {dayCount} 天</span>
          </>
        ) : (
          <>
            <h2>
              {rangeStart
                ? `起點 ${rangeStart.slice(5).replace('-', '/')}`
                : '尚未選擇日期'}
            </h2>
            <span className="day-panel-weekday">
              {rangeStart
                ? '請在月曆點選結束日期'
                : '請在月曆依序點選起點與終點'}
            </span>
          </>
        )}
      </div>

      <div className="day-adjust-wrap">
        <div className="day-hours-banner">
          <span className="day-hours-banner-label">預設營業時間</span>
          <strong className="day-hours-banner-val">
            {openTime} — {closeTime}
          </strong>
        </div>

        <SlidingPillGroup
          className="day-mode-tabs"
          value={mode}
          onChange={(nextMode) => {
            setMode(nextMode);
            if (nextMode === 'custom' && ranges.length === 0) {
              setRanges([
                { id: `rr-${Date.now()}`, start: baseStart, end: baseEnd },
              ]);
            }
          }}
          items={[
            { key: 'open_all', content: '整天開放' },
            { key: 'custom', content: '自訂時段' },
            { key: 'closed_all', content: '整天休息' },
          ]}
        />

        {mode === 'custom' && (
          <div className="day-custom-section">
            <h3 className="day-section-title">區間內每日開放時段</h3>
            <div className="day-range-list">
              {ranges.map((r) => {
                const startChoices = timeOptions.filter((m) => m < baseEnd);
                const endChoices = timeOptions.filter((m) => m > r.start);
                return (
                  <div className="day-range-card" key={r.id}>
                    <div className="day-range-field">
                      <span>開始時間</span>
                      <RevealSelect
                        compact
                        className="day-time-reveal-select"
                        ariaLabel="開始時間"
                        value={r.start}
                        disabled={busy}
                        options={startChoices.map((m) => ({
                          value: m,
                          label: minutesToTime(m),
                        }))}
                        onChange={(nextStart) => {
                          setRanges((prev) =>
                            prev.map((item) =>
                              item.id === r.id
                                ? {
                                    ...item,
                                    start: nextStart,
                                    end:
                                      item.end <= nextStart
                                        ? Math.min(
                                            baseEnd,
                                            nextStart + safeInterval,
                                          )
                                        : item.end,
                                  }
                                : item,
                            ),
                          );
                        }}
                      />
                    </div>

                    <span className="day-range-dash" aria-hidden="true">
                      —
                    </span>

                    <div className="day-range-field">
                      <span>結束時間</span>
                      <RevealSelect
                        compact
                        className="day-time-reveal-select"
                        ariaLabel="結束時間"
                        value={r.end}
                        disabled={busy}
                        options={endChoices.map((m) => ({
                          value: m,
                          label: m >= 24 * 60 ? '24:00' : minutesToTime(m),
                        }))}
                        onChange={(nextEnd) => {
                          setRanges((prev) =>
                            prev.map((item) =>
                              item.id === r.id
                                ? { ...item, end: nextEnd }
                                : item,
                            ),
                          );
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      className="day-range-del"
                      aria-label="刪除此時段"
                      disabled={ranges.length <= 1 || busy}
                      onClick={() =>
                        setRanges((prev) =>
                          prev.filter((item) => item.id !== r.id),
                        )
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              className="day-add-range-pill"
              disabled={ranges.length >= 6 || busy}
              onClick={addCustomRange}
            >
              <Plus size={15} />
              新增時段
            </button>

            <p className="day-custom-hint">未設定的時段將自動關閉預約。</p>
          </div>
        )}

        <div className="day-preview-section">
          <h3 className="day-section-title">調整結果預覽</h3>
          <div
            className="day-timeline-bar"
            role="img"
            aria-label="區間每日開放與休息時段預覽長條圖"
          >
            {timelineSegments.map((seg, idx) => (
              <span
                key={`${seg.kind}-${idx}`}
                className={`day-timeline-seg day-timeline-seg--${seg.kind}`}
                style={{
                  width: `${((seg.end - seg.start) / totalSpan) * 100}%`,
                }}
              />
            ))}
          </div>
          <div className="day-timeline-ticks">
            {ticks.map((tick, idx) => (
              <span key={`${tick}-${idx}`}>{tick}</span>
            ))}
          </div>

          <div className="day-preview-legend">
            <div className="day-legend-row">
              <span className="day-legend-label">
                <i className="day-legend-dot day-legend-dot--open" />
                開放時段
              </span>
              <strong className="day-legend-val day-legend-val--open">
                {effectiveOpenIntervals.length
                  ? effectiveOpenIntervals
                      .map(([s, e]) => formatMinuteRange(s, e))
                      .join('、')
                  : '無'}
              </strong>
            </div>
            <div className="day-legend-row">
              <span className="day-legend-label">
                <i className="day-legend-dot day-legend-dot--rest" />
                休息時段
              </span>
              <strong className="day-legend-val day-legend-val--rest">
                {effectiveRestIntervals.length
                  ? effectiveRestIntervals
                      .map(([s, e]) => formatMinuteRange(s, e))
                      .join('、')
                  : '無'}
              </strong>
            </div>
          </div>
        </div>

        <p className="range-safety-note">
          若區間內已有客人的預約，系統會自動保留，不會取消或覆蓋。
        </p>

        <div className="range-panel-actions">
          <button
            type="button"
            className="btn primary day-save-btn"
            disabled={busy || !hasFullRange}
            onClick={() => {
              if (!rangeStart || !rangeEnd) return;
              void onApplyRange({
                startDate: rangeStart,
                endDate: rangeEnd,
                mode,
                ranges: effectiveOpenIntervals.map(([s, e]) => ({
                  start: minutesToTime(s),
                  end: e >= 24 * 60 ? '23:59' : minutesToTime(e),
                })),
              });
            }}
          >
            {busy
              ? '套用中…'
              : hasFullRange
                ? `套用至 ${dayCount} 天`
                : '請先在月曆選取區間'}
          </button>
          <div className="range-panel-sub-actions">
            {rangeStart && (
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                onClick={onClearRange}
              >
                重選日期
              </button>
            )}
            <button
              type="button"
              className="text-btn"
              disabled={busy}
              onClick={onExitRangeMode}
            >
              結束區間設定
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Studio({
  signedIn,
  shopId,
  liffId,
  lineOaId,
}: {
  signedIn: boolean;
  shopId?: string;
  liffId?: string;
  lineOaId?: string;
}) {
  const customer = !!shopId;
  const [month, setMonth] = useState(() => dateNow().slice(0, 7));
  const [selected, setSelected] = useState(() => dateNow());
  const [shop, setShop] = useState<Shop | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [categories, setCategories] = useState<ServiceCategory[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [toastState, setToastState] = useState<{
    id: number;
    message: string;
    leaving: boolean;
  } | null>(null);
  const toastTimersRef = useRef<{
    exit?: ReturnType<typeof setTimeout>;
    clear?: ReturnType<typeof setTimeout>;
  }>({});
  const toastSeqRef = useRef(0);
  const setToast = useCallback((msg: string) => {
    if (toastTimersRef.current.exit) {
      clearTimeout(toastTimersRef.current.exit);
    }
    if (toastTimersRef.current.clear) {
      clearTimeout(toastTimersRef.current.clear);
    }
    const text = msg.trim();
    if (!text) {
      setToastState(null);
      return;
    }
    const id = ++toastSeqRef.current;
    setToastState({ id, message: text, leaving: false });
    toastTimersRef.current.exit = setTimeout(() => {
      setToastState((prev) =>
        prev && prev.id === id ? { ...prev, leaving: true } : prev,
      );
    }, 3200);
    toastTimersRef.current.clear = setTimeout(() => {
      setToastState((prev) => (prev && prev.id === id ? null : prev));
    }, 3520);
  }, []);
  const [tab, setTab] = useState<TabKey>('calendar');
  const [busy, setBusy] = useState(false);
  const [ownerDaySheetOpen, setOwnerDaySheetOpen] = useState(false);
  const [newName, setNewName] = useState('我的美甲工作室');
  const [pick, setPick] = useState<Slot | null>(null);
  const [selectedItems, setSelectedItems] = useState<Record<string, number>>(
    {},
  );
  const [dateSheetOpen, setDateSheetOpen] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [success, setSuccess] = useState<{
    bookingId: string;
    lineSent?: boolean;
    lineFallbackUrl?: string;
    lineError?: string;
  } | null>(null);
  const [confirmModal, setConfirmModal] = useState<{
    slot: Slot;
    text: string;
  } | null>(null);
  const [lastSync, setLastSync] = useState('');
  const [requestFilter, setRequestFilter] = useState('pending');
  const [theme, setTheme] = useState<ThemeColors>(DEFAULT_THEME);

  const requestSeqRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const monthRef = useRef(month);
  const editingThemeRef = useRef(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const timesSectionRef = useRef<HTMLDivElement>(null);
  const formSectionRef = useRef<HTMLFormElement>(null);
  const skipInitialThemeApplyRef = useRef(true);

  const unsavedGuardsRef = useRef<Map<string, UnsavedGuardEntry>>(new Map());
  const pendingLeaveRef = useRef<{
    keys?: string[];
    proceed: () => void | Promise<void>;
  } | null>(null);
  const [unsavedModalOpen, setUnsavedModalOpen] = useState(false);
  const [unsavedSaving, setUnsavedSaving] = useState(false);
  const [rebookDraft, setRebookDraft] = useState<{
    name: string;
    phone: string;
  } | null>(null);
  const [pendingCancelSlotId, setPendingCancelSlotId] = useState<
    string | null
  >(null);
  const [rangeMode, setRangeMode] = useState(false);
  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const [rangeEnd, setRangeEnd] = useState<string | null>(null);
  const [mobileRangeSheetOpen, setMobileRangeSheetOpen] = useState(false);

  const exitRangeMode = useCallback(() => {
    setRangeMode(false);
    setRangeStart(null);
    setRangeEnd(null);
    setMobileRangeSheetOpen(false);
  }, []);

  const handleRangePickDate = useCallback(
    (d: string) => {
      const todayStrLocal = dateNow();
      if (d < todayStrLocal) {
        setToast('已過去的日期無法調整');
        return;
      }
      if (!rangeStart || (rangeStart && rangeEnd)) {
        setRangeStart(d);
        setRangeEnd(null);
        return;
      }
      const s = d < rangeStart ? d : rangeStart;
      const e = d < rangeStart ? rangeStart : d;
      const count = countInclusiveDays(s, e);
      if (count > 31) {
        setToast('單次批量設定最多 31 天，請縮短日期區間');
        return;
      }
      setRangeStart(s);
      setRangeEnd(e);
    },
    [rangeStart, rangeEnd, setToast],
  );

  const registerUnsavedGuard = useCallback(
    (key: string, entry: UnsavedGuardEntry | null) => {
      if (entry) {
        unsavedGuardsRef.current.set(key, entry);
      } else {
        unsavedGuardsRef.current.delete(key);
      }
    },
    [],
  );

  const guardRegistrars = useMemo(
    () => ({
      theme: (entry: UnsavedGuardEntry | null) =>
        registerUnsavedGuard('theme', entry),
      profile: (entry: UnsavedGuardEntry | null) =>
        registerUnsavedGuard('profile', entry),
      hours: (entry: UnsavedGuardEntry | null) =>
        registerUnsavedGuard('hours', entry),
      autoOpen: (entry: UnsavedGuardEntry | null) =>
        registerUnsavedGuard('auto-open', entry),
      services: (entry: UnsavedGuardEntry | null) =>
        registerUnsavedGuard('services', entry),
      dayDesktop: (entry: UnsavedGuardEntry | null) =>
        registerUnsavedGuard('day-schedule-desktop', entry),
      dayMobile: (entry: UnsavedGuardEntry | null) =>
        registerUnsavedGuard('day-schedule-mobile', entry),
    }),
    [registerUnsavedGuard],
  );

  const getDirtyGuards = useCallback((keys?: string[]) => {
    const entries: UnsavedGuardEntry[] = [];
    for (const [k, entry] of unsavedGuardsRef.current.entries()) {
      if (keys && !keys.includes(k)) continue;
      if (entry.isDirty()) entries.push(entry);
    }
    return entries;
  }, []);

  const guardLeave = useCallback(
    (proceed: () => void | Promise<void>, keys?: string[]) => {
      if (getDirtyGuards(keys).length === 0) {
        void proceed();
        return;
      }
      pendingLeaveRef.current = { keys, proceed };
      setUnsavedModalOpen(true);
    },
    [getDirtyGuards],
  );

  const handleUnsavedContinueEditing = useCallback(() => {
    if (unsavedSaving) return;
    setUnsavedModalOpen(false);
    pendingLeaveRef.current = null;
  }, [unsavedSaving]);

  const handleUnsavedDiscardAndLeave = useCallback(() => {
    if (unsavedSaving) return;
    const pending = pendingLeaveRef.current;
    if (pending) {
      for (const entry of getDirtyGuards(pending.keys)) {
        entry.discard();
      }
    }
    setUnsavedModalOpen(false);
    pendingLeaveRef.current = null;
    if (pending) {
      void pending.proceed();
    }
  }, [unsavedSaving, getDirtyGuards]);

  const handleUnsavedSaveAndLeave = useCallback(async () => {
    if (unsavedSaving) return;
    const pending = pendingLeaveRef.current;
    if (!pending) {
      setUnsavedModalOpen(false);
      return;
    }
    const dirtyEntries = getDirtyGuards(pending.keys);
    setUnsavedSaving(true);
    let allSaved = true;
    for (const entry of dirtyEntries) {
      try {
        const ok = await entry.save();
        if (!ok) {
          allSaved = false;
          break;
        }
      } catch {
        allSaved = false;
        break;
      }
    }
    setUnsavedSaving(false);
    setUnsavedModalOpen(false);
    pendingLeaveRef.current = null;
    if (allSaved) {
      await pending.proceed();
    }
  }, [unsavedSaving, getDirtyGuards]);

  useEffect(() => {
    if (customer || !signedIn) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      for (const entry of unsavedGuardsRef.current.values()) {
        if (entry.isDirty()) {
          e.preventDefault();
          e.returnValue = '';
          return;
        }
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [customer, signedIn]);

  useEffect(() => {
    const scope = shopId || 'owner';
    const cacheKey = `goodtime_theme_${scope}`;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = parseShopTheme(cached);
        setTheme(parsed);
        applyThemeToDocument(parsed, scope);
        return;
      }
    } catch {}
    applyThemeToDocument(DEFAULT_THEME);
  }, [shopId]);

  useEffect(() => {
    if (skipInitialThemeApplyRef.current) {
      skipInitialThemeApplyRef.current = false;
      return;
    }
    applyThemeToDocument(theme, shopId || 'owner');
  }, [theme, shopId]);

  useEffect(() => {
    if (customer && liffId) {
      void initLiff(liffId);
    }
  }, [customer, liffId]);

  const refresh = useCallback(async () => {
    if (!signedIn && !customer) return;
    const seq = ++requestSeqRef.current;
    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
    }
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const targetMonth = month;
    try {
      const r = await fetch(
        `/api/studio?month=${targetMonth}${customer ? '&shop=' + encodeURIComponent(shopId!) : ''}`,
        { cache: 'no-store', signal: controller.signal },
      );
      const j = (await r.json()) as {
        error?: string;
        shop: Shop | null;
        slots: Slot[];
        categories?: ServiceCategory[];
        services?: ServiceItem[];
      };
      if (!r.ok) throw Error(j.error || '讀取失敗');
      if (seq !== requestSeqRef.current || monthRef.current !== targetMonth) {
        return;
      }
      setShop(j.shop);
      setSlots(j.slots);
      setCategories(Array.isArray(j.categories) ? j.categories : []);
      const nextServices = Array.isArray(j.services) ? j.services : [];
      setServices(nextServices);
      setSelectedItems((prev) => {
        const validIds = new Set(nextServices.map((s: ServiceItem) => s.id));
        const next: Record<string, number> = {};
        for (const [id, qty] of Object.entries(prev)) {
          if (validIds.has(id) && qty > 0) next[id] = qty;
        }
        return next;
      });
      if (j.shop && !editingThemeRef.current) {
        const nextTheme = parseShopTheme(j.shop.theme);
        setTheme((prev) =>
          prev.primary === nextTheme.primary &&
          prev.accent === nextTheme.accent &&
          prev.bg === nextTheme.bg
            ? prev
            : nextTheme,
        );
        try {
          localStorage.setItem(
            `goodtime_theme_${shopId || 'owner'}`,
            JSON.stringify(nextTheme),
          );
        } catch {}
      }
      setError('');
      setLoaded(true);
      setLastSync(
        new Date().toLocaleTimeString('zh-TW', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Asia/Taipei',
        }),
      );
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      if (seq !== requestSeqRef.current) return;
      setError(e instanceof Error ? e.message : '連線失敗');
    } finally {
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
    }
  }, [month, customer, shopId, signedIn]);

  useEffect(() => {
    monthRef.current = month;
    const initId = setTimeout(() => {
      void refresh();
    }, 0);
    return () => {
      clearTimeout(initId);
    };
  }, [refresh, month]);

  useEffect(() => {
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!customer || dateSheetOpen) return;
    const onForeground = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    window.addEventListener('focus', onForeground);
    document.addEventListener('visibilitychange', onForeground);
    return () => {
      window.removeEventListener('focus', onForeground);
      document.removeEventListener('visibilitychange', onForeground);
    };
  }, [customer, dateSheetOpen, refresh]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      if (timers.exit) clearTimeout(timers.exit);
      if (timers.clear) clearTimeout(timers.clear);
    };
  }, []);

  const scrollAnimRef = useRef<number | null>(null);

  const smoothScrollSheetTo = useCallback((target: HTMLElement | null) => {
    const sheet = sheetRef.current;
    if (!sheet || !target) return;
    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
    }
    const startTop = sheet.scrollTop;
    const maxScroll = Math.max(0, sheet.scrollHeight - sheet.clientHeight);
    const endTop = Math.min(maxScroll, Math.max(0, target.offsetTop - 16));
    const distance = endTop - startTop;
    if (Math.abs(distance) < 2) return;

    const duration = 420;
    const startTime = performance.now();
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

    const step = (nowTs: number) => {
      const elapsed = nowTs - startTime;
      const progress = Math.min(1, elapsed / duration);
      sheet.scrollTop = startTop + distance * easeOutCubic(progress);
      if (progress < 1) {
        scrollAnimRef.current = requestAnimationFrame(step);
      } else {
        scrollAnimRef.current = null;
      }
    };
    scrollAnimRef.current = requestAnimationFrame(step);
  }, []);

  const parsedRules = parseCategoryRules(shop?.category_rules);
  const selectionEval = evaluateCustomerSelection(
    selectedItems,
    categories,
    services,
    parsedRules,
  );
  const canShowTimes = services.length === 0 || selectionEval.canProceed;
  const prevCanShowTimesRef = useRef(false);

  useEffect(() => {
    const prev = prevCanShowTimesRef.current;
    prevCanShowTimesRef.current = dateSheetOpen && canShowTimes;
    if (!dateSheetOpen || !canShowTimes || prev || pick || success) return;
    const id = requestAnimationFrame(() => {
      smoothScrollSheetTo(timesSectionRef.current);
    });
    return () => cancelAnimationFrame(id);
  }, [dateSheetOpen, canShowTimes, pick, success, smoothScrollSheetTo]);

  useEffect(() => {
    if (!dateSheetOpen || !pick || success) return;
    const id = requestAnimationFrame(() => {
      smoothScrollSheetTo(formSectionRef.current);
    });
    return () => cancelAnimationFrame(id);
  }, [dateSheetOpen, pick, success, smoothScrollSheetTo]);

  async function act(body: ApiPayload, msg: string) {
    setBusy(true);
    try {
      const data = await api(body);
      await refresh();
      setToast(msg);
      return data;
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : '操作失敗');
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    const url = location.origin + '/book/' + shop?.id;
    try {
      await navigator.clipboard.writeText(url);
      setToast('專屬預約連結已複製');
    } catch {
      window.prompt('複製專屬預約連結', url);
    }
  }

  function openConfirmMessageModal(slot: Slot) {
    let tpl = DEFAULT_CONFIRM_TEMPLATE;
    try {
      const saved = localStorage.getItem(
        `goodtime_confirm_tpl_${shop?.id || 'owner'}`,
      );
      if (saved && saved.trim()) tpl = saved;
    } catch {}
    setConfirmModal({
      slot,
      text: renderConfirmMessage(tpl, slot),
    });
  }

  function handleBookingConfirmed(slot: Slot, res?: ApiResponse) {
    if (res?.linePushSent) {
      setToast('已接受預約，並已自動發送 LINE 確認卡片');
      return;
    }
    openConfirmMessageModal(slot);
  }

  function editMonth(m: string) {
    monthRef.current = m;
    setMonth(m);
    if (!selected.startsWith(m)) {
      setSelected(m === dateNow().slice(0, 7) ? dateNow() : m + '-01');
    }
  }

  if (!signedIn && !customer) return <Welcome />;

  const now = twNow();
  const slotInterval = shop?.slot_interval || 15;
  const minAdvanceDays =
    typeof shop?.min_advance_days === 'number' && shop.min_advance_days > 0
      ? shop.min_advance_days
      : 0;
  const minBookableDate =
    customer && minAdvanceDays > 0
      ? addDaysToDateStr(dateNow(), minAdvanceDays)
      : undefined;
  const activeServiceDuration =
    selectionEval.totalDuration > 0
      ? selectionEval.totalDuration
      : slotInterval;
  const positiveDurations = services
    .map((s) => s.duration_minutes)
    .filter((d) => d > 0);
  const calendarMinDuration =
    positiveDurations.length > 0 ? Math.min(...positiveDurations) : slotInterval;
  const daySlotsForSelected = slots.filter((s) => s.date === selected);
  const selectedSlots = customer
    ? daySlotsForSelected.filter((s) =>
        canBookStartSlot(
          s,
          activeServiceDuration,
          daySlotsForSelected,
          slotInterval,
          now,
          minBookableDate,
        ),
      )
    : daySlotsForSelected;
  const pending = slots.filter((s) => s.status === 'pending');
  const booked = slots.filter((s) => s.status === 'booked');
  const todayStr = dateNow();
  const todayBooked = booked
    .filter((s) => s.date === todayStr)
    .sort((a, b) => a.time.localeCompare(b.time));
  const nextTodaySlot =
    todayBooked.find((s) => `${s.date}T${s.time}` >= now) || null;
  const todaySubLabel = !todayStr.startsWith(month)
    ? `${Number(month.slice(5))} 月檢視中`
    : nextTodaySlot
      ? `下一位 ${nextTodaySlot.time}`
      : todayBooked.length > 0
        ? '今日排程已完成'
        : '';
  const monthShortTag = `${Number(month.slice(5))} 月`;
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const todayWeekday = weekdays[new Date(ty, tm - 1, td).getDay()] || '';
  const todayDateTag = `${tm}/${td} 週${todayWeekday}`;

  const notice = (
    <>
      {error && (
        <div className="error" role="alert">
          {error}
          <button type="button" onClick={() => void refresh()}>
            重新連線
          </button>
        </div>
      )}
      {toastState && (
        <div
          key={toastState.id}
          className={`toast-viewport ${toastState.leaving ? 'is-leaving' : 'is-entering'}`}
          role="status"
          aria-live="polite"
        >
          <div className="toast">
            <span className="toast-text">{toastState.message}</span>
            <span className="toast-check" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path
                  className="toast-check-path"
                  d="M6.5 12.6L10.3 16.4L17.8 8.4"
                />
              </svg>
            </span>
          </div>
        </div>
      )}
    </>
  );

  if (!loaded) {
    return (
      <div className="loading-page">
        <Brand clickable={!customer} />
        {error ? notice : <LiquidClockLoader />}
      </div>
    );
  }

  if (!shop && !customer) {
    return (
      <div className="onboarding">
        <Brand />
        {notice}
        <div className="setup-card">
          <Flower2 size={52} strokeWidth={1.2} />
          <h1>
            美好的開始，
            <br />
            從你的工作室名字開始。
          </h1>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await act(
                  { action: 'create', name: newName },
                  '工作室已建立',
                );
              } catch {}
            }}
          >
            <label>
              工作室名稱
              <input
                maxLength={50}
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <button type="submit" className="btn primary" disabled={busy}>
              建立工作室 <ArrowRight size={18} />
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!shop) {
    return (
      <div className="loading-page">
        <Brand clickable={false} />
        <h1>找不到這間工作室</h1>
        <p>請確認預約連結是否完整，或向老闆取得新的連結。</p>
      </div>
    );
  }

  if (customer) {
    return (
      <div className="booking-page">
        {notice}
        <header>
          <Brand clickable={false} />
          <span className="booking-label">
            <LockKeyhole size={14} /> 專屬預約頁
          </span>
        </header>
        <div className="booking-hero">
          <div className="booking-hero-inner">
            {shop.avatar && (
              <img
                src={shop.avatar}
                alt={shop.name}
                className="booking-hero-avatar"
              />
            )}
            <h1>{shop.name}</h1>
            <span className="subtle-chip">
              選擇時間 · 留下資料 · 等待店家確認
            </span>
          </div>
        </div>
        <main className="booking-layout booking-layout-single">
          <section className="card booking-calendar">
            <div className="section-top">
              <div>
                <h2>選擇預約日期</h2>
              </div>
              <MonthSwitch month={month} setMonth={editMonth} />
            </div>
            <Calendar
              month={month}
              slots={slots}
              selected={selected}
              onSelect={(d) => {
                setSelected(d);
                setSelectedItems({});
                setPick(null);
                setSuccess(null);
                setDateSheetOpen(true);
                void refresh();
              }}
              customer
              serviceDuration={calendarMinDuration}
              slotInterval={slotInterval}
              minBookableDate={minBookableDate}
            />
          </section>
        </main>
        <footer />
        {dateSheetOpen && (
          <div
            className="bottom-sheet-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setDateSheetOpen(false);
                setSelectedItems({});
                setPick(null);
                setSuccess(null);
              }
            }}
          >
            <div
              ref={sheetRef}
              className="bottom-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="預約時間與資料"
            >
              <div className="bottom-sheet-handle" />
              {success && pick ? (
                <div className="sheet-step sheet-success">
                  <div className="success-head-row">
                    <h3>預約申請已送出</h3>
                    <CheckCircle2 size={26} />
                  </div>
                  <p className="success-meta">
                    {shop.name}
                    <br />
                    {pick.date} · {pick.time}
                    {selectionEval.totalCount > 0 &&
                      (() => {
                        const showDur = shop.show_duration !== 0;
                        const showPrc = shop.show_price !== 0;
                        const namesText = selectionEval.entries
                          .map((e) =>
                            e.service.pricing_mode === 'quantity'
                              ? `${e.service.name} ×${e.quantity}`
                              : e.service.name,
                          )
                          .join('、');
                        const metaParts: string[] = [];
                        if (showDur && selectionEval.totalDuration > 0) {
                          metaParts.push(
                            formatDuration(selectionEval.totalDuration),
                          );
                        }
                        if (showPrc) {
                          metaParts.push(formatEstimatePrice(selectionEval));
                        }
                        return (
                          <>
                            <br />
                            {namesText}
                            {metaParts.length > 0 &&
                              `（${metaParts.join(' · ')}）`}
                          </>
                        );
                      })()}
                  </p>
                  <p className="success-notice">
                    {success.lineSent
                      ? '預約內容已自動傳送到 LINE 聊天室，等待店家確認即可！'
                      : success.lineError
                        ? `預約已記錄，但未能自動傳送至 LINE 聊天室（${success.lineError}），請點擊下方按鈕手動傳送。`
                        : success.lineFallbackUrl
                          ? '預約已記錄！請點擊下方按鈕將預約內容傳送到 LINE 通知店家。'
                          : '送出後仍需等待店家確認，感謝您的預約！'}
                  </p>
                  {success.lineFallbackUrl && !success.lineSent && (
                    <a
                      href={success.lineFallbackUrl}
                      className="btn primary sheet-full-btn"
                      style={{ marginBottom: '10px', textDecoration: 'none' }}
                    >
                      傳送預約到 LINE
                      <ArrowUpRight size={17} />
                    </a>
                  )}
                  <button
                    type="button"
                    className={`btn ${success.lineFallbackUrl && !success.lineSent ? '' : 'primary '}sheet-full-btn`}
                    onClick={() => {
                      setDateSheetOpen(false);
                      setSelectedItems({});
                      setPick(null);
                      setSuccess(null);
                      if (success.lineSent) {
                        closeLiffWindow();
                      }
                    }}
                  >
                    完成
                  </button>
                </div>
              ) : (
                <div className="sheet-step">
                  <div className="sheet-head sheet-head-centered">
                    <h3>
                      {selected.slice(0, 4)}年{Number(selected.slice(5, 7))}月
                      {Number(selected.slice(8))}號
                    </h3>
                    <button
                      type="button"
                      className="icon-btn sheet-close-btn"
                      aria-label="關閉"
                      onClick={() => {
                        setDateSheetOpen(false);
                        setSelectedItems({});
                        setPick(null);
                      }}
                    >
                      <X size={18} />
                    </button>
                  </div>

                  {services.length > 0 && (
                    <div className="sheet-service-field">
                      <CustomerServicePicker
                        categories={categories}
                        services={services}
                        rules={parsedRules}
                        selection={selectedItems}
                        showPrice={shop.show_price !== 0}
                        showDuration={shop.show_duration !== 0}
                        onChangeSelection={(next) => {
                          setSelectedItems(next);
                          if (pick) {
                            const nextEval = evaluateCustomerSelection(
                              next,
                              categories,
                              services,
                              parsedRules,
                            );
                            const nextDur =
                              nextEval.totalDuration > 0
                                ? nextEval.totalDuration
                                : slotInterval;
                            const stillBookable =
                              nextEval.canProceed &&
                              canBookStartSlot(
                                pick,
                                nextDur,
                                daySlotsForSelected,
                                slotInterval,
                                now,
                                minBookableDate,
                              );
                            if (!stillBookable) {
                              setPick(null);
                            }
                          }
                        }}
                      />
                    </div>
                  )}

                  {canShowTimes && (
                    <div
                      ref={timesSectionRef}
                      className="sheet-times-section sheet-reveal"
                    >
                      <span className="sheet-field-label">選擇時間</span>
                      {selectedSlots.length > 0 ? (
                        <div className="sheet-time-grid">
                          {selectedSlots.map((s) => (
                            <button
                              type="button"
                              className={`sheet-time-pill ${pick?.id === s.id ? 'active' : ''}`}
                              key={s.id}
                              onClick={() => {
                                setPick(s);
                                setSuccess(null);
                              }}
                            >
                              {s.time}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="empty sheet-empty">
                          <CalendarDays size={28} />
                          <p>這天目前沒有可預約時段</p>
                        </div>
                      )}
                    </div>
                  )}

                  {pick && (
                    <form
                      ref={formSectionRef}
                      className="sheet-form sheet-reveal"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        const normalized = normalizeTaiwanMobile(phoneInput);
                        if (!normalized) {
                          setPhoneError('請輸入正確的手機號碼（例如 0912345678）');
                          return;
                        }
                        setPhoneError('');
                        setBusy(true);
                        try {
                          const j = await api({
                            action: 'book',
                            shopId: shop.id,
                            slotId: pick.id,
                            serviceId: selectionEval.entries[0]?.service.id || '',
                            selectedServices: selectionEval.entries.map(
                              (e) => ({
                                id: e.service.id,
                                quantity: e.quantity,
                              }),
                            ),
                            name: f.get('name'),
                            phone: normalized,
                          });
                          if (j.bookingId) {
                            const customerName = String(
                              f.get('name') || '',
                            ).trim();
                            const serviceSummaryForLine =
                              selectionEval.entries
                                .map((e) =>
                                  e.service.pricing_mode === 'quantity'
                                    ? `${e.service.name} ×${e.quantity}`
                                    : e.service.name,
                                )
                                .join('、') || undefined;
                            const lineMessage = formatBookingLineMessage({
                              shopName: shop.name,
                              date: pick.date,
                              time: pick.time,
                              customerName,
                              phone: normalized,
                              serviceName: serviceSummaryForLine,
                            });
                            const flexCard = buildBookingFlexCard({
                              mode: 'pending',
                              shopName: shop.name,
                              theme: shop.theme,
                              date: pick.date,
                              time: pick.time,
                              customerName,
                              serviceSummary: serviceSummaryForLine,
                            });
                            const liffMessages: LiffMessagePayload[] = j.lineLinked
                              ? [flexCard]
                              : [
                                  flexCard,
                                  {
                                    type: 'text',
                                    text: formatCompactPairingLineMessage({
                                      shopName: shop.name,
                                      date: pick.date,
                                      time: pick.time,
                                      customerName,
                                    }),
                                  },
                                ];
                            const fallbackUrl = lineOaId
                              ? buildLineOaMessageUrl(lineOaId, lineMessage)
                              : undefined;

                            let lineSent = false;
                            let inLiffClient = false;
                            let lineError: string | undefined;
                            if (liffId) {
                              const res = await sendLiffMessages(
                                liffId,
                                liffMessages,
                              );
                              lineSent = res.ok;
                              inLiffClient = res.inClient;
                              if (!res.ok && res.inClient) {
                                lineError = res.error;
                              }
                            }

                            setSuccess({
                              bookingId: j.bookingId,
                              lineSent,
                              lineFallbackUrl: lineSent
                                ? undefined
                                : fallbackUrl,
                              lineError,
                            });
                            setPhoneInput('');
                            setPhoneError('');
                            setToast('已送出預約申請');

                            if (lineSent) {
                              closeLiffWindow();
                              return;
                            }

                            void refresh();
                            if (fallbackUrl && !inLiffClient) {
                              window.location.href = fallbackUrl;
                            }
                          }
                        } catch (err: unknown) {
                          setToast(
                            err instanceof Error ? err.message : '操作失敗',
                          );
                          await refresh();
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <label>
                        <span className="sheet-label-row">
                          姓名 <em>（必填）</em>
                        </span>
                        <input
                          name="name"
                          required
                          maxLength={40}
                          autoComplete="name"
                          placeholder="請輸入你的姓名"
                        />
                      </label>
                      <label>
                        <span className="sheet-label-row">
                          聯絡電話 <em>（必填）</em>
                        </span>
                        <input
                          name="phone"
                          required
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          maxLength={20}
                          value={phoneInput}
                          className={phoneError ? 'input-invalid' : ''}
                          aria-invalid={!!phoneError}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPhoneInput(val);
                            if (
                              phoneError &&
                              (!val.trim() || normalizeTaiwanMobile(val))
                            ) {
                              setPhoneError('');
                            }
                          }}
                          onBlur={() => {
                            if (
                              phoneInput.trim() &&
                              !normalizeTaiwanMobile(phoneInput)
                            ) {
                              setPhoneError(
                                '請輸入正確的手機號碼（例如 0912345678）',
                              );
                            }
                          }}
                          placeholder="0912345678"
                        />
                        {phoneError && (
                          <span className="sheet-field-error" role="alert">
                            {phoneError}
                          </span>
                        )}
                      </label>
                      <button
                        type="submit"
                        disabled={busy || !phoneInput.trim()}
                        className="btn primary sheet-full-btn"
                      >
                        {busy ? '送出中…' : '送出預約申請'}
                        <ArrowRight size={17} />
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  const navItems: { id: TabKey; name: string; icon: typeof CalendarDays }[] = [
    { id: 'calendar', name: '預約月曆', icon: CalendarDays },
    { id: 'requests', name: '預約管理', icon: Clock3 },
    { id: 'settings', name: '預約設定', icon: Settings2 },
    { id: 'poster', name: '空檔製圖', icon: ImageIcon },
  ];

  const performLogout = async () => {
    await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    });
    location.href = '/';
  };

  const avatarMenuItems: AvatarGooeyMenuItem[] = [
    {
      id: 'brand',
      label: '品牌風格設定',
      icon: Palette,
      active: tab === 'brand',
      onClick: () => {
        if (tab === 'brand') return;
        guardLeave(() => setTab('brand'));
      },
    },
    {
      id: 'profile',
      label: '工作室資訊',
      icon: User,
      active: tab === 'profile',
      onClick: () => {
        if (tab === 'profile') return;
        guardLeave(() => setTab('profile'));
      },
    },
    {
      id: 'booking-link',
      label: '專屬預約連結',
      icon: Link2,
      active: tab === 'booking-link',
      onClick: () => {
        if (tab === 'booking-link') return;
        guardLeave(() => setTab('booking-link'));
      },
    },
    {
      id: 'logout',
      label: '登出帳號',
      icon: LogOut,
      dividerBefore: true,
      danger: true,
      onClick: () => guardLeave(performLogout),
    },
  ];

  return (
    <div className="app-shell">
      {notice}
      <aside className="sidebar">
        <Brand />
        <StudioNav
          items={navItems.map((n) => ({
            ...n,
            badge: n.id === 'requests' ? pending.length : undefined,
          }))}
          activeId={tab}
          onSelect={(nextTab) => {
            if (nextTab === tab) return;
            guardLeave(() => setTab(nextTab));
          }}
        />
        <div className="sidebar-others">
          <button type="button" onClick={copyLink}>
            <Link2 size={17} />
            複製預約連結
          </button>
          <a href={'/book/' + shop.id} target="_blank" rel="noreferrer">
            <ExternalLink size={17} />
            客人預約頁
          </a>
          <button
            type="button"
            onClick={() => guardLeave(performLogout)}
          >
            <LogOut size={17} />
            登出帳號
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <main className="workspace">
          <div className="page-heading">
            <div className="page-heading-mobile-brand">
              <Brand />
            </div>
            <div className="page-heading-copy">
              {tabDescriptions[tab] ? <h1>{tabDescriptions[tab]}</h1> : null}
            </div>
            <div className="page-heading-avatar">
              <AvatarGooeyMenu
                name={shop.name}
                avatar={shop.avatar}
                items={avatarMenuItems}
              />
            </div>
          </div>

          {tab === 'calendar' && (
            <>
              <div className="stats">
                <div className="stat-card">
                  <span className="stat-bar green" aria-hidden="true" />
                  <div className="stat-body">
                    <span className="stat-label">本月已確認</span>
                    <strong className="stat-value">
                      {booked.length}
                      <small>筆</small>
                    </strong>
                  </div>
                  <span className="stat-meta">{monthShortTag}</span>
                </div>
                <button
                  type="button"
                  className="stat-card"
                  onClick={() => {
                    setRequestFilter('pending');
                    guardLeave(() => setTab('requests'));
                  }}
                >
                  <span className="stat-bar pink" aria-hidden="true" />
                  <div className="stat-body">
                    <span className="stat-label">待確認申請</span>
                    <strong className="stat-value">
                      {pending.length}
                      <small>筆</small>
                    </strong>
                  </div>
                  <span
                    className={`stat-action ${pending.length > 0 ? 'active' : ''}`}
                  >
                    {pending.length > 0 ? '去處理' : '查看'}
                  </span>
                </button>
                <button
                  type="button"
                  className="stat-card"
                  onClick={() => {
                    guardLeave(
                      () => {
                        const curMonth = todayStr.slice(0, 7);
                        if (month !== curMonth) {
                          editMonth(curMonth);
                        }
                        setSelected(todayStr);
                      },
                      ['day-schedule-desktop', 'day-schedule-mobile'],
                    );
                  }}
                >
                  <span className="stat-bar green" aria-hidden="true" />
                  <div className="stat-body">
                    <span className="stat-label">今日預約</span>
                    <strong className="stat-value">
                      {todayBooked.length}
                      <small>筆</small>
                    </strong>
                    {todaySubLabel && (
                      <span className="stat-sub">{todaySubLabel}</span>
                    )}
                  </div>
                  <span className="stat-meta">{todayDateTag}</span>
                </button>
                <PosterFlipCard
                  month={month}
                  onOpen={() => guardLeave(() => setTab('poster'))}
                />
              </div>

              <div className="calendar-layout">
                <section className="card calendar-card">
                  <div className="calendar-toolbar">
                    <MonthSwitch
                      month={month}
                      setMonth={(m) => {
                        if (m === month) return;
                        guardLeave(() => editMonth(m), [
                          'day-schedule-desktop',
                          'day-schedule-mobile',
                        ]);
                      }}
                    />
                    <div className="toolbar-end">
                      <button
                        type="button"
                        className={`btn range-mode-btn ${rangeMode ? 'is-active' : ''}`}
                        disabled={busy}
                        onClick={() => {
                          if (rangeMode) {
                            exitRangeMode();
                          } else {
                            guardLeave(() => {
                              setOwnerDaySheetOpen(false);
                              setRangeMode(true);
                              setRangeStart(null);
                              setRangeEnd(null);
                            }, ['day-schedule-desktop', 'day-schedule-mobile']);
                          }
                        }}
                      >
                        {rangeMode ? '結束區間設定' : '設定日期區間'}
                      </button>
                    </div>
                  </div>
                  {rangeMode && (
                    <div className="calendar-range-banner">
                      <span>
                        {!rangeStart
                          ? '請在月曆點選「開始日期」'
                          : !rangeEnd
                            ? `已選起點 ${formatShortMonthDay(rangeStart)}，請再點選「結束日期」（可切換月份跨月選取）`
                            : `已選區間 ${formatShortMonthDay(rangeStart)} ～ ${formatShortMonthDay(rangeEnd)}（共 ${countInclusiveDays(rangeStart, rangeEnd)} 天）`}
                      </span>
                      <div className="calendar-range-banner-actions">
                        {rangeStart && (
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => {
                              setRangeStart(null);
                              setRangeEnd(null);
                            }}
                          >
                            重選
                          </button>
                        )}
                        <button
                          type="button"
                          className="text-btn"
                          onClick={exitRangeMode}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                  <Calendar
                    month={month}
                    slots={slots}
                    selected={selected}
                    slotInterval={slotInterval}
                    rangeMode={rangeMode}
                    rangeStart={rangeStart}
                    rangeEnd={rangeEnd}
                    onSelect={(d) => {
                      if (rangeMode) {
                        handleRangePickDate(d);
                        return;
                      }
                      const openSelected = () => {
                        setSelected(d);
                        if (
                          typeof window !== 'undefined' &&
                          window.innerWidth <= 1000
                        ) {
                          setOwnerDaySheetOpen(true);
                        }
                      };
                      if (d === selected) {
                        openSelected();
                      } else {
                        guardLeave(openSelected, [
                          'day-schedule-desktop',
                          'day-schedule-mobile',
                        ]);
                      }
                    }}
                  />
                </section>

                <aside className="card day-panel">
                  {rangeMode ? (
                    <DateRangeSchedulePanel
                      rangeStart={rangeStart}
                      rangeEnd={rangeEnd}
                      openTime={shop.open_time || '09:00'}
                      closeTime={shop.close_time || '17:00'}
                      slotInterval={slotInterval}
                      busy={busy}
                      onClearRange={() => {
                        setRangeStart(null);
                        setRangeEnd(null);
                      }}
                      onExitRangeMode={exitRangeMode}
                      onApplyRange={async (payload) => {
                        const cnt = countInclusiveDays(
                          payload.startDate,
                          payload.endDate,
                        );
                        try {
                          await act(
                            { action: 'set_date_range_schedule', ...payload },
                            `已批量更新 ${cnt} 天的開放時段`,
                          );
                          exitRangeMode();
                          return true;
                        } catch {
                          return false;
                        }
                      }}
                    />
                  ) : (
                    <DayScheduleContent
                    selected={selected}
                    selectedSlots={selectedSlots}
                    categories={categories}
                    services={services}
                    categoryRules={parseCategoryRules(shop.category_rules)}
                    openTime={shop.open_time || '09:00'}
                    closeTime={shop.close_time || '17:00'}
                    slotInterval={slotInterval}
                    busy={busy}
                    rebookDraft={rebookDraft}
                    onClearRebookDraft={() => setRebookDraft(null)}
                    onStartRebook={(draft) => {
                      setRebookDraft(draft);
                      setToast(
                        `已記住「${draft.name || '客人'}」資料，請在月曆選擇下次日期`,
                      );
                    }}
                    onCopyConfirmMessage={(slot) => openConfirmMessageModal(slot)}
                    onOwnerBook={async (payload) => {
                      try {
                        await act(
                          { action: 'owner_book', ...payload },
                          `已幫 ${payload.name} 建立預約`,
                        );
                        return true;
                      } catch {
                        return false;
                      }
                    }}
                    onRegisterGuard={guardRegistrars.dayDesktop}
                    onSaveSchedule={async ({ mode, ranges }) => {
                      const msg =
                        mode === 'open_all'
                          ? '已設為整天開放'
                          : mode === 'closed_all'
                            ? '已設為整天休息'
                            : '已更新當日開放時段';
                      try {
                        await act(
                          {
                            action: 'set_day_schedule',
                            date: selected,
                            mode,
                            ranges,
                          },
                          msg,
                        );
                        return true;
                      } catch {
                        return false;
                      }
                    }}
                    onCancelBooking={(slotId) => {
                      setPendingCancelSlotId(slotId);
                    }}
                  />
                  )}
                </aside>
              </div>
              {rangeMode && rangeStart && rangeEnd && !mobileRangeSheetOpen && (
                <div className="mobile-range-floating-bar">
                  <div className="mobile-range-floating-copy">
                    <strong>
                      {formatShortMonthDay(rangeStart)} ～{' '}
                      {formatShortMonthDay(rangeEnd)}
                    </strong>
                    <span>共 {countInclusiveDays(rangeStart, rangeEnd)} 天</span>
                  </div>
                  <button
                    type="button"
                    className="btn primary mobile-range-floating-btn"
                    onClick={() => setMobileRangeSheetOpen(true)}
                  >
                    設定時段
                  </button>
                </div>
              )}
              {rangeMode && mobileRangeSheetOpen && (
                <div
                  className="bottom-sheet-backdrop owner-day-sheet"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      setMobileRangeSheetOpen(false);
                    }
                  }}
                >
                  <div
                    className="bottom-sheet"
                    role="dialog"
                    aria-modal="true"
                    aria-label="批量設定日期區間"
                  >
                    <div className="bottom-sheet-handle" />
                    <button
                      type="button"
                      className="icon-btn owner-sheet-close"
                      aria-label="關閉"
                      onClick={() => setMobileRangeSheetOpen(false)}
                    >
                      <X size={18} />
                    </button>
                    <DateRangeSchedulePanel
                      rangeStart={rangeStart}
                      rangeEnd={rangeEnd}
                      openTime={shop.open_time || '09:00'}
                      closeTime={shop.close_time || '17:00'}
                      slotInterval={slotInterval}
                      busy={busy}
                      onClearRange={() => {
                        setRangeStart(null);
                        setRangeEnd(null);
                        setMobileRangeSheetOpen(false);
                      }}
                      onExitRangeMode={exitRangeMode}
                      onApplyRange={async (payload) => {
                        const cnt = countInclusiveDays(
                          payload.startDate,
                          payload.endDate,
                        );
                        try {
                          await act(
                            { action: 'set_date_range_schedule', ...payload },
                            `已批量更新 ${cnt} 天的開放時段`,
                          );
                          exitRangeMode();
                          return true;
                        } catch {
                          return false;
                        }
                      }}
                    />
                  </div>
                </div>
              )}
              {ownerDaySheetOpen && (
                <div
                  className="bottom-sheet-backdrop owner-day-sheet"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      guardLeave(() => setOwnerDaySheetOpen(false), [
                        'day-schedule-mobile',
                      ]);
                    }
                  }}
                >
                  <div
                    className="bottom-sheet"
                    role="dialog"
                    aria-modal="true"
                    aria-label="當日預約與排班"
                  >
                    <div className="bottom-sheet-handle" />
                    <button
                      type="button"
                      className="icon-btn owner-sheet-close"
                      aria-label="關閉"
                      onClick={() =>
                        guardLeave(() => setOwnerDaySheetOpen(false), [
                          'day-schedule-mobile',
                        ])
                      }
                    >
                      <X size={18} />
                    </button>
                    <DayScheduleContent
                      selected={selected}
                      selectedSlots={selectedSlots}
                      categories={categories}
                      services={services}
                      categoryRules={parseCategoryRules(shop.category_rules)}
                      openTime={shop.open_time || '09:00'}
                      closeTime={shop.close_time || '17:00'}
                      slotInterval={slotInterval}
                      busy={busy}
                      rebookDraft={rebookDraft}
                      onClearRebookDraft={() => setRebookDraft(null)}
                      onStartRebook={(draft) => {
                        setRebookDraft(draft);
                        setOwnerDaySheetOpen(false);
                        setToast(
                          `已記住「${draft.name || '客人'}」資料，請在月曆選擇下次日期`,
                        );
                      }}
                      onCopyConfirmMessage={(slot) =>
                        openConfirmMessageModal(slot)
                      }
                      onOwnerBook={async (payload) => {
                        try {
                          await act(
                            { action: 'owner_book', ...payload },
                            `已幫 ${payload.name} 建立預約`,
                          );
                          return true;
                        } catch {
                          return false;
                        }
                      }}
                      onRegisterGuard={guardRegistrars.dayMobile}
                      onSaveSchedule={async ({ mode, ranges }) => {
                        const msg =
                          mode === 'open_all'
                            ? '已設為整天開放'
                            : mode === 'closed_all'
                              ? '已設為整天休息'
                              : '已更新當日開放時段';
                        try {
                          await act(
                            {
                              action: 'set_day_schedule',
                              date: selected,
                              mode,
                              ranges,
                            },
                            msg,
                          );
                          setOwnerDaySheetOpen(false);
                          return true;
                        } catch {
                          return false;
                        }
                      }}
                      onCancelBooking={(slotId) => {
                        setPendingCancelSlotId(slotId);
                      }}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'requests' && (
            <>
              <div className="stats requests-stats">
                <div className="stat-card">
                  <span className="stat-bar pink" aria-hidden="true" />
                  <div className="stat-body">
                    <span className="stat-label">待確認申請</span>
                    <strong className="stat-value">
                      {pending.length}
                      <small>筆</small>
                    </strong>
                  </div>
                  <span className="stat-meta">{monthShortTag}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-bar green" aria-hidden="true" />
                  <div className="stat-body">
                    <span className="stat-label">本月已確認</span>
                    <strong className="stat-value">
                      {booked.length}
                      <small>筆</small>
                    </strong>
                  </div>
                  <span className="stat-meta">{monthShortTag}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-bar green" aria-hidden="true" />
                  <div className="stat-body">
                    <span className="stat-label">今日預約</span>
                    <strong className="stat-value">
                      {todayBooked.length}
                      <small>筆</small>
                    </strong>
                    {todaySubLabel && (
                      <span className="stat-sub">{todaySubLabel}</span>
                    )}
                  </div>
                  <span className="stat-meta">{todayDateTag}</span>
                </div>
              </div>

              <section className="card requests">
                <div className="requests-top">
                  <div className="requests-heading">
                    <h2>預約列表</h2>
                  </div>
                  <MonthSwitch month={month} setMonth={editMonth} />
                  <SlidingPillGroup
                    className="filters"
                    value={requestFilter}
                    onChange={setRequestFilter}
                    items={(['pending', 'booked', 'all'] as const).map(
                      (s) => ({
                        key: s,
                        content: s === 'all' ? '全部預約' : statuses[s],
                      }),
                    )}
                  />
                </div>
                {(() => {
                  const bookingRows = slots.filter(
                    (s) =>
                      (s.status === 'pending' || s.status === 'booked') &&
                      (requestFilter === 'all' || s.status === requestFilter),
                  );
                  return (
                    <>
                      <div className="requests-table-scroll">
                        <div className="requests-table-inner">
                          <div className="table-header">
                            <span>日期與時間</span>
                            <span>客人 / 時段說明</span>
                            <span>聯絡電話</span>
                            <span>審核</span>
                          </div>
                          {bookingRows.length > 0 && (
                            <div className="request-list">
                              {bookingRows.map((s) => (
                                <div className="request-item" key={s.id}>
                                  <span className="request-date">{s.date}</span>
                                  <SlotRow
                                    slot={s}
                                    services={services}
                                    busy={busy}
                                    act={act}
                                    onConfirmed={handleBookingConfirmed}
                                    onRequestCancel={(slotId) =>
                                      setPendingCancelSlotId(slotId)
                                    }
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      {!bookingRows.length && (
                        <div className="empty requests-empty">
                          <CheckCircle2 size={36} strokeWidth={1.2} />
                          <h3>
                            目前沒有
                            {requestFilter === 'all'
                              ? '預約'
                              : statuses[requestFilter] + '預約'}
                          </h3>
                        </div>
                      )}
                    </>
                  );
                })()}
              </section>
            </>
          )}

          {tab === 'poster' && (
            <Poster
              shop={shop}
              month={month}
              setMonth={editMonth}
              slots={slots}
              theme={theme}
              notify={setToast}
            />
          )}

          {tab === 'brand' && (
            <div className="settings-single settings-single-wide">
              <ThemeStudioCard
                theme={theme}
                savedTheme={parseShopTheme(shop.theme)}
                setTheme={setTheme}
                shopName={shop.name}
                shopAvatar={shop.avatar}
                busy={busy}
                onRegisterGuard={guardRegistrars.theme}
                onEditingChange={(editing) => {
                  editingThemeRef.current = editing;
                }}
                onSave={async (nextTheme) => {
                  editingThemeRef.current = false;
                  try {
                    await act(
                      { action: 'theme', theme: nextTheme },
                      '品牌風格已儲存',
                    );
                    try {
                      localStorage.setItem(
                        `goodtime_theme_${shopId || 'owner'}`,
                        JSON.stringify(nextTheme),
                      );
                    } catch {}
                    return true;
                  } catch {
                    editingThemeRef.current = true;
                    return false;
                  }
                }}
              />
            </div>
          )}

          {tab === 'profile' && (
            <div className="settings-single">
              <StudioProfileCard
                key={`${shop.name}|${shop.avatar || ''}`}
                shop={shop}
                busy={busy}
                onRegisterGuard={guardRegistrars.profile}
                onNotify={setToast}
                onSave={async (name, avatar) => {
                  if (!name.trim()) {
                    setToast('請填寫工作室名稱');
                    return false;
                  }
                  try {
                    await act(
                      { action: 'settings', name: name.trim(), avatar },
                      '工作室資訊已儲存',
                    );
                    return true;
                  } catch {
                    return false;
                  }
                }}
              />
            </div>
          )}

          {tab === 'booking-link' && (
            <div className="settings-single">
              <section className="card settings-card">
                <h2>你的專屬預約連結</h2>
                <p className="muted">
                  把連結放在 IG 個人簡介，或直接傳給客人。所有預約都會進入這間工作室。
                </p>
                <div className="link-preview">
                  {typeof window !== 'undefined' ? location.origin : ''}/book/
                  {shop.id}
                </div>
                <div className="settings-actions settings-actions-pair">
                  <button type="button" className="btn primary" onClick={copyLink}>
                    <Copy size={16} />
                    複製連結
                  </button>
                  <a
                    className="btn pink-btn"
                    href={'/book/' + shop.id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    開啟預約頁 <ExternalLink size={16} />
                  </a>
                </div>
                <div className="panel-note">
                  <LockKeyhole size={18} />
                  <p>
                    只有目前登入的老闆帳號可管理此工作室。客人只能看到時段狀態。
                  </p>
                </div>
              </section>
            </div>
          )}

          {tab === 'settings' && (
            <div className="settings-grid">

              <BusinessHoursCard
                key={`${shop.open_days || ''}|${shop.open_time || ''}|${shop.close_time || ''}|${shop.slot_interval || 15}`}
                shop={shop}
                busy={busy}
                onRegisterGuard={guardRegistrars.hours}
                onSave={async (payload) => {
                  if (!payload.open_days.length) {
                    setToast('請至少選擇一個固定營業日');
                    return false;
                  }
                  try {
                    await act(
                      { action: 'save_hours', ...payload },
                      '營業時間已儲存',
                    );
                    return true;
                  } catch {
                    return false;
                  }
                }}
              />

              <AutoOpenCard
                key={`${shop.auto_open_enabled || 0}|${shop.auto_open_day || 20}|${shop.min_advance_days || 0}`}
                shop={shop}
                busy={busy}
                onRegisterGuard={guardRegistrars.autoOpen}
                onSave={async (payload) => {
                  try {
                    await act(
                      { action: 'save_auto_open', ...payload },
                      '排程開放設定已儲存',
                    );
                    return true;
                  } catch {
                    return false;
                  }
                }}
              />

              <ServicesSettingsCard
                key={`${shop.show_price ?? 1}:${shop.show_duration ?? 1}:${shop.category_rules ?? ''}__${categories.map((c) => `${c.id}:${c.name}:${c.selection_mode ?? ''}:${c.is_required ?? 0}:${c.note ?? ''}:${c.note_public ?? 1}:${c.requires_category_ids ?? ''}`).join('|')}__${services.map((s) => `${s.id}:${s.category_id}:${s.name}:${s.duration_minutes}:${s.price ?? ''}:${s.pricing_mode ?? ''}:${s.price_unit ?? ''}:${s.max_quantity ?? ''}:${s.duration_mode ?? ''}:${s.note ?? ''}:${s.note_public ?? 1}`).join('|')}`}
                categories={categories}
                services={services}
                categoryRules={parseCategoryRules(shop.category_rules)}
                showPrice={shop.show_price !== 0}
                showDuration={shop.show_duration !== 0}
                busy={busy}
                onRegisterGuard={guardRegistrars.services}
                onSave={async (payload) => {
                  try {
                    await act(
                      { action: 'save_services', ...payload },
                      '類別與項目設定已儲存',
                    );
                    return true;
                  } catch {
                    return false;
                  }
                }}
              />
            </div>
          )}
        </main>
      </div>

      {confirmModal && (
        <Modal
          title="預約確認訊息"
          onClose={() => setConfirmModal(null)}
        >
          <div className="confirm-msg-modal">
            <textarea
              rows={8}
              value={confirmModal.text}
              onChange={(e) =>
                setConfirmModal((prev) =>
                  prev ? { ...prev, text: e.target.value } : null,
                )
              }
            />
            <button
              type="button"
              className="btn primary confirm-msg-copy"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(confirmModal.text);
                  setToast('已複製預約確認訊息');
                  setConfirmModal(null);
                } catch {
                  window.prompt('複製預約確認訊息', confirmModal.text);
                }
              }}
            >
              <Copy size={16} />
              一鍵複製訊息
            </button>
            <button
              type="button"
              className="btn ghost confirm-msg-save-tpl"
              onClick={() => {
                const nextTpl = extractConfirmTemplate(
                  confirmModal.text,
                  confirmModal.slot,
                );
                try {
                  localStorage.setItem(
                    `goodtime_confirm_tpl_${shop.id}`,
                    nextTpl,
                  );
                } catch {}
                setToast('已儲存為預設範本');
              }}
            >
              設為預設範本
            </button>
          </div>
        </Modal>
      )}

      <ConfirmModal
        open={Boolean(pendingCancelSlotId)}
        title="確定取消這筆已確認預約？"
        description="取消後將重新開放該時段，請記得另行通知客人。"
        confirmLabel="確認取消"
        cancelLabel="先保留"
        tone="danger"
        onCancel={() => setPendingCancelSlotId(null)}
        onConfirm={() => {
          const targetId = pendingCancelSlotId;
          setPendingCancelSlotId(null);
          if (!targetId) return;
          void act(
            { action: 'cancel', slotId: targetId },
            actionMessages.cancel || '已取消預約',
          );
        }}
      />

      <UnsavedChangesModal
        open={unsavedModalOpen}
        saving={unsavedSaving}
        onSaveAndLeave={() => {
          void handleUnsavedSaveAndLeave();
        }}
        onContinueEditing={handleUnsavedContinueEditing}
        onDiscardAndLeave={handleUnsavedDiscardAndLeave}
      />
    </div>
  );
}

function StudioProfileCard({
  shop,
  busy,
  onSave,
  onRegisterGuard,
  onNotify,
}: {
  shop: Shop;
  busy: boolean;
  onSave: (name: string, avatar: string | null) => Promise<boolean | void>;
  onRegisterGuard?: (entry: UnsavedGuardEntry | null) => void;
  onNotify?: (msg: string) => void;
}) {
  const [name, setName] = useState(shop.name);
  const [avatar, setAvatar] = useState<string | null>(shop.avatar || null);
  const [compressing, setCompressing] = useState(false);

  const guardRef = useRef<UnsavedGuardEntry>({
    isDirty: () => false,
    save: async () => true,
    discard: () => {},
  });
  guardRef.current = {
    isDirty: () =>
      name !== shop.name || (avatar || null) !== (shop.avatar || null),
    save: async () => {
      const res = await onSave(name.trim(), avatar);
      return res !== false;
    },
    discard: () => {
      setName(shop.name);
      setAvatar(shop.avatar || null);
    },
  };

  useEffect(() => {
    if (!onRegisterGuard) return;
    onRegisterGuard({
      isDirty: () => guardRef.current.isDirty(),
      save: () => guardRef.current.save(),
      discard: () => guardRef.current.discard(),
    });
    return () => onRegisterGuard(null);
  }, [onRegisterGuard]);

  return (
    <section className="card settings-card">
      <h2>工作室資訊</h2>
      <p className="muted">頭貼與名稱會同步顯示在後台與客人的專屬預約頁。</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await onSave(name, avatar);
        }}
      >
        <div className="avatar-upload-box">
          <div className="avatar-preview-wrap">
            {avatar ? (
              <img src={avatar} alt={name} className="avatar-preview-img" />
            ) : (
              <span className="avatar-preview-fallback">
                {(name || shop.name).slice(0, 1)}
              </span>
            )}
          </div>
          <div className="avatar-upload-actions">
            <strong>工作室頭貼</strong>
            <small>自動裁切為正方形小圖（建議 1:1 照片）</small>
            <div className="avatar-btn-row">
              <label className="btn small avatar-file-btn">
                <Upload size={14} />
                {compressing ? '處理中...' : avatar ? '更換頭貼' : '上傳頭貼'}
                <input
                  type="file"
                  accept="image/*"
                  disabled={busy || compressing}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setCompressing(true);
                    try {
                      const compressed = await compressAvatarImage(file);
                      setAvatar(compressed);
                    } catch {
                      onNotify?.('圖片處理失敗，請換一張圖片再試');
                    } finally {
                      setCompressing(false);
                    }
                  }}
                />
              </label>
              {avatar && (
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => setAvatar(null)}
                >
                  移除頭貼
                </button>
              )}
            </div>
          </div>
        </div>
        <label>
          工作室名稱
          <input
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={50}
            required
          />
        </label>
        <div className="settings-actions">
          <button type="submit" className="btn primary" disabled={busy || compressing}>
            儲存變更 <Check size={16} />
          </button>
        </div>
      </form>
    </section>
  );
}

function ThemeStudioCard({
  theme,
  savedTheme,
  setTheme,
  shopName,
  shopAvatar,
  busy,
  onEditingChange,
  onSave,
  onRegisterGuard,
}: {
  theme: ThemeColors;
  savedTheme: ThemeColors;
  setTheme: (t: ThemeColors) => void;
  shopName: string;
  shopAvatar?: string | null;
  busy: boolean;
  onEditingChange: (editing: boolean) => void;
  onSave: (t: ThemeColors) => Promise<boolean | void>;
  onRegisterGuard?: (entry: UnsavedGuardEntry | null) => void;
}) {
  const [activeSlot, setActiveSlot] = useState<ThemeSlotKey>('primary');
  const currentHex = theme[activeSlot];
  const [hsv, setHsv] = useState<[number, number, number]>(() =>
    hexToHsv(currentHex),
  );
  const [hexDraft, setHexDraft] = useState(currentHex);
  const [previewOpen, setPreviewOpen] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const guardRef = useRef<UnsavedGuardEntry>({
    isDirty: () => false,
    save: async () => true,
    discard: () => {},
  });
  guardRef.current = {
    isDirty: () =>
      theme.primary.toLowerCase() !== savedTheme.primary.toLowerCase() ||
      theme.accent.toLowerCase() !== savedTheme.accent.toLowerCase() ||
      theme.bg.toLowerCase() !== savedTheme.bg.toLowerCase() ||
      theme.font !== savedTheme.font,
    save: async () => {
      const res = await onSave(theme);
      return res !== false;
    },
    discard: () => {
      onEditingChange(false);
      setTheme(savedTheme);
      setHsv(hexToHsv(savedTheme[activeSlot]));
      setHexDraft(savedTheme[activeSlot]);
    },
  };

  useEffect(() => {
    ensureAllBrandFontsLoaded();
  }, []);

  useEffect(() => {
    if (!onRegisterGuard) return;
    onRegisterGuard({
      isDirty: () => guardRef.current.isDirty(),
      save: () => guardRef.current.save(),
      discard: () => guardRef.current.discard(),
    });
    return () => onRegisterGuard(null);
  }, [onRegisterGuard]);

  function selectSlot(slot: ThemeSlotKey) {
    setActiveSlot(slot);
    setHsv(hexToHsv(theme[slot]));
    setHexDraft(theme[slot]);
  }

  function updateActiveColor(nextHex: string, nextHsv?: [number, number, number]) {
    onEditingChange(true);
    const normalized = nextHex.toLowerCase();
    const updated = { ...theme, [activeSlot]: normalized };
    setTheme(updated);
    setHexDraft(normalized);
    if (nextHsv) setHsv(nextHsv);
  }

  function updateFromBoardEvent(clientX: number, clientY: number) {
    const el = boardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    const v = clamp(100 - ((clientY - rect.top) / rect.height) * 100, 0, 100);
    const nextHsv: [number, number, number] = [
      hsv[0],
      Math.round(s),
      Math.round(v),
    ];
    const nextHex = hsvToHex(nextHsv[0], nextHsv[1], nextHsv[2]);
    updateActiveColor(nextHex, nextHsv);
  }

  function applyWholeTheme(next: ThemeColors) {
    onEditingChange(true);
    setTheme(next);
    setHsv(hexToHsv(next[activeSlot]));
    setHexDraft(next[activeSlot]);
  }

  function updateBrandFont(font: BrandFontId) {
    onEditingChange(true);
    ensureBrandFontLoaded(font);
    setTheme({ ...theme, font });
  }

  const slotLabels: { key: ThemeSlotKey; label: string; desc: string }[] = [
    { key: 'primary', label: '① 主色調', desc: '主按鈕・選單・表頭' },
    { key: 'accent', label: '② 點綴色', desc: '標籤・徽章・條紋' },
    { key: 'bg', label: '③ 背景底色', desc: '工作區・預約頁底色' },
  ];

  const derived = derivePalette(theme);

  return (
    <section className="card settings-card theme-studio-card">
      <div className="theme-studio-header">
        <div>
          <h2>品牌風格設定</h2>
          <p className="muted">
            自訂工作室的專屬配色與品牌字體，儲存後將同步套用至管理後台、客人專屬預約頁與 IG 空檔時刻表。
          </p>
        </div>
        <button
          type="button"
          className="btn pink-btn theme-preview-btn"
          onClick={() => setPreviewOpen(true)}
        >
          <Eye size={15} />
          預覽客人預約頁
        </button>
      </div>

      <div className="theme-studio-layout">
        <div>
          <div className="theme-slots">
            {slotLabels.map((s) => (
              <button
                type="button"
                key={s.key}
                className={`theme-slot-btn ${activeSlot === s.key ? 'active' : ''}`}
                onClick={() => selectSlot(s.key)}
              >
                <span
                  className="theme-slot-swatch"
                  style={{ background: theme[s.key] }}
                />
                <span className="theme-slot-meta">
                  <strong>{s.label}</strong>
                  <small>{theme[s.key]}</small>
                </span>
              </button>
            ))}
          </div>

          <div className="palette-box-wrap">
            <div
              ref={boardRef}
              className="sv-board"
              style={{
                background: `linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, hsl(${hsv[0]}, 100%, 50%))`,
              }}
              onPointerDown={(e) => {
                draggingRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                updateFromBoardEvent(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (!draggingRef.current) return;
                updateFromBoardEvent(e.clientX, e.clientY);
              }}
              onPointerUp={() => {
                draggingRef.current = false;
              }}
            >
              <span
                className="sv-thumb"
                style={{
                  left: `${hsv[1]}%`,
                  top: `${100 - hsv[2]}%`,
                  background: currentHex,
                }}
              />
            </div>

            <div className="hue-slider-row">
              <Palette size={16} />
              <input
                type="range"
                className="hue-slider"
                min="0"
                max="360"
                value={hsv[0]}
                aria-label="色相滑桿"
                onChange={(e) => {
                  const nextHue = +e.target.value;
                  const nextHsv: [number, number, number] = [
                    nextHue,
                    hsv[1],
                    hsv[2],
                  ];
                  const nextHex = hsvToHex(nextHue, hsv[1], hsv[2]);
                  updateActiveColor(nextHex, nextHsv);
                }}
              />
            </div>

            <div className="hex-input-row">
              <span>HEX 色碼</span>
              <input
                type="text"
                maxLength={7}
                value={hexDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setHexDraft(val);
                  if (/^#[0-9a-fA-F]{6}$/.test(val.trim())) {
                    const clean = val.trim().toLowerCase();
                    updateActiveColor(clean, hexToHsv(clean));
                  }
                }}
              />
            </div>
          </div>
        </div>

        <div className="preset-section">
          <h4>官方精選主題包（一鍵套用）</h4>
          <div className="preset-list">
            {THEME_PRESETS.map((p) => (
              <button
                type="button"
                key={p.name}
                className="preset-pill"
                onClick={() =>
                  applyWholeTheme({ ...p.colors, font: theme.font })
                }
              >
                <span className="preset-dots">
                  <i style={{ background: p.colors.primary }} />
                  <i style={{ background: p.colors.accent }} />
                  <i style={{ background: p.colors.bg }} />
                </span>
                <span>{p.name}</span>
              </button>
            ))}
          </div>

          <div className="derived-preview-box">
            <small>配色預覽</small>
            <div className="derived-chips">
              <span
                style={{
                  background: derived['--green'],
                  color: '#ffffff',
                }}
              >
                主按鈕 / 已預約
              </span>
              <span
                style={{
                  background: derived['--green-soft'],
                  color: derived['--green'],
                }}
              >
                可預約空檔
              </span>
              <span
                style={{
                  background: derived['--pink'],
                  color: derived['--green'],
                }}
              >
                點綴徽章 / 次按鈕
              </span>
              <span
                style={{
                  background: derived['--pink-soft'],
                  color: derived['--pink-deep'],
                  border: `1px solid ${derived['--pink']}`,
                }}
              >
                待確認申請
              </span>
                <span
                  style={{
                    background: derived['--green-darkest'],
                    color: '#ffffff',
                  }}
                >
                  列表深色表頭
                </span>
              </div>
            </div>
        </div>
      </div>

      <div className="brand-font-section">
        <div className="brand-font-head">
          <h4>品牌字體</h4>
          <span className="muted">
            套用於管理後台、客人預約頁與 IG 空檔時刻表
          </span>
        </div>
        <div className="brand-font-grid" role="radiogroup" aria-label="品牌字體">
          {BRAND_FONTS.map((f) => {
            const active = theme.font === f.id;
            return (
              <button
                type="button"
                key={f.id}
                role="radio"
                aria-checked={active}
                className={`brand-font-option ${active ? 'active' : ''}`}
                onClick={() => updateBrandFont(f.id)}
              >
                <span
                  className="brand-font-sample"
                  style={{ fontFamily: f.family }}
                >
                  {shopName || 'Goodtime'}
                </span>
                <span
                  className="brand-font-name"
                  style={{ fontFamily: f.family }}
                >
                  {f.name}
                </span>
                <small className="brand-font-tagline">{f.tagline}</small>
              </button>
            );
          })}
        </div>
      </div>

      <div className="theme-actions settings-actions settings-actions-pair">
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => void onSave(theme)}
        >
          儲存品牌風格 <Check size={16} />
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => applyWholeTheme(DEFAULT_THEME)}
        >
          <RotateCcw size={15} />
          重置為預設
        </button>
      </div>

      {previewOpen && (
        <Modal
          title="客人預約頁即時預覽"
          wide
          onClose={() => setPreviewOpen(false)}
        >
          <div className="booking-live-preview-wrap">
            <small>以下為客人打開專屬預約連結時看到的實際配色與字體效果，記得儲存風格設定才會正式生效。</small>
            <div
              className="booking-live-preview"
              style={{
                background: derived['--cream'],
                borderColor: derived['--green'],
                fontFamily: derived['--font-sans'],
              }}
            >
              <div
                className="blp-header"
                style={{
                  background: derived['--cream'],
                  borderBottomColor: derived['--green'],
                }}
              >
                <span className="blp-brand" style={{ color: derived['--ink'] }}>
                  <i
                    className="blp-brand-mark"
                    style={{
                      background: derived['--green'],
                      boxShadow: `inset 0 -3px 0 ${derived['--pink']}`,
                    }}
                  />
                  GOODTIME
                </span>
                <span
                  className="blp-badge"
                  style={{
                    background: derived['--pink'],
                    color: derived['--green'],
                  }}
                >
                  專屬預約頁
                </span>
              </div>
              <div
                className="blp-hero-stripes"
                style={{
                  backgroundColor: derived['--pink'],
                  backgroundImage: `linear-gradient(90deg, ${derived['--green']} 0px, ${derived['--green']} 18px, ${derived['--pink']} 18px, ${derived['--pink']} 36px)`,
                  backgroundSize: '36px 100%',
                  backgroundPosition: 'calc(50% - 9px) top',
                }}
              >
                <div
                  className="blp-hero-inner"
                  style={{
                    background: derived['--cream'],
                    borderColor: derived['--green'],
                  }}
                >
                  {shopAvatar && (
                    <img src={shopAvatar} alt={shopName} className="blp-avatar" />
                  )}
                  <strong style={{ color: derived['--green'] }}>
                    {shopName}
                  </strong>
                  <span
                    className="blp-chip"
                    style={{
                      background: derived['--pink'],
                      color: derived['--green'],
                    }}
                  >
                    選擇時間 · 留下資料 · 等待店家確認
                  </span>
                </div>
              </div>
              <div className="blp-body">
                <div
                  className="blp-cal-card"
                  style={{ borderColor: derived['--border'] }}
                >
                  <div className="blp-cal-head">
                    <span style={{ color: derived['--ink'] }}>2026 年 12 月</span>
                    <em
                      style={{
                        background: derived['--green-soft'],
                        color: derived['--green'],
                      }}
                    >
                      回到今天
                    </em>
                  </div>
                  <div
                    className="blp-weekdays"
                    style={{
                      background: derived['--cream'],
                      color: derived['--green'],
                      borderColor: derived['--border'],
                    }}
                  >
                    {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
                      <span key={w}>{w}</span>
                    ))}
                  </div>
                  <div className="blp-cal-days">
                    {Array.from({ length: 21 }, (_, i) => i + 6).map((day, idx) => {
                      const isSelected = day === 14;
                      const hasSlots =
                        day === 10 || day === 14 || day === 18 || day === 22;
                      return (
                        <div
                          key={day}
                          className={`blp-day-cell ${idx >= 14 ? 'blp-day-extra' : ''}`}
                          style={{
                            background: isSelected
                              ? derived['--pink-soft']
                              : '#ffffff',
                            borderColor: isSelected
                              ? derived['--green']
                              : derived['--border'],
                          }}
                        >
                          <b style={{ color: derived['--ink'] }}>{day}</b>
                          {hasSlots && (
                            <span
                              style={{
                                background: derived['--green-soft'],
                                color: derived['--green'],
                              }}
                            >
                              {day === 10
                                ? '11:00'
                                : day === 14
                                  ? '14:00'
                                  : day === 18
                                    ? '15:00'
                                    : '13:00'}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div
                  className="blp-times-card"
                  style={{ borderColor: derived['--border'] }}
                >
                  <small style={{ color: derived['--green'] }}>12 月 14 日</small>
                  <div
                    className="blp-slot-btn"
                    style={{
                      background: derived['--cream'],
                      borderColor: derived['--green'],
                      color: derived['--green'],
                    }}
                  >
                    <b>10:00</b>
                    <span
                      style={{
                        background: derived['--pink'],
                        color: derived['--green'],
                      }}
                    >
                      可預約
                    </span>
                  </div>
                  <div
                    className="blp-slot-btn blp-slot-extra"
                    style={{
                      background: derived['--cream'],
                      borderColor: derived['--green'],
                      color: derived['--green'],
                    }}
                  >
                    <b>12:00</b>
                    <span
                      style={{
                        background: derived['--pink'],
                        color: derived['--green'],
                      }}
                    >
                      可預約
                    </span>
                  </div>
                  <div
                    className="blp-slot-btn"
                    style={{
                      background: derived['--cream'],
                      borderColor: derived['--green'],
                      color: derived['--green'],
                    }}
                  >
                    <b>14:00</b>
                    <span
                      style={{
                        background: derived['--pink'],
                        color: derived['--green'],
                      }}
                    >
                      可預約
                    </span>
                  </div>
                  <div
                    className="blp-slot-btn blp-slot-btn-hover"
                    style={{
                      background: derived['--green'],
                      borderColor: derived['--green'],
                      color: '#ffffff',
                    }}
                  >
                    <b>16:00</b>
                    <span
                      style={{
                        background: derived['--pink'],
                        color: derived['--green'],
                      }}
                    >
                      可預約
                    </span>
                  </div>
                  <p className="blp-tip" style={{ color: derived['--muted'] }}>
                    送出後會先保留時段，待店家確認後才正式成立。
                  </p>
                </div>
              </div>
              <div className="blp-footer-space" />
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

function SlotRow({
  slot: s,
  services = [],
  busy,
  act,
  onConfirmed,
  onRequestCancel,
}: {
  slot: Slot;
  services?: ServiceItem[];
  busy: boolean;
  act: (b: ApiPayload, m: string) => Promise<ApiResponse>;
  onConfirmed?: (slot: Slot, res?: ApiResponse) => void;
  onRequestCancel?: (slotId: string) => void;
}) {
  const bookedSummary = formatBookedSlotSummary(s, services);

  async function go(action: string) {
    if (action === 'cancel' && onRequestCancel) {
      onRequestCancel(s.id);
      return;
    }
    try {
      const res = await act(
        { action, slotId: s.id },
        actionMessages[action] || '已更新',
      );
      if (action === 'confirm') {
        onConfirmed?.(s, res);
      }
    } catch {}
  }

  return (
    <div className={'slot-row ' + s.status}>
      <div className="slot-top">
        <div className="slot-time-badge">
          <div>
            <small className="slot-date-inline">{formatSlotDate(s.date)}</small>
            <strong>{s.time}</strong>
          </div>
        </div>
        <span className={'status ' + s.status}>{statuses[s.status]}</span>
      </div>
      <div className="slot-main-info">
        {s.customer ? (
          <>
            <div className="customer-name-row">
              <h3>{s.customer}</h3>
              {bookedSummary && (
                <span className="slot-service-badge">
                  {bookedSummary.label}
                  {bookedSummary.duration > 0
                    ? ` · ${formatDuration(bookedSummary.duration)}`
                    : ''}
                </span>
              )}
            </div>
            <a className="phone" href={'tel:' + s.phone}>
              {s.phone}
            </a>
          </>
        ) : (
          <>
            <p className="slot-description">
              {s.status === 'open'
                ? '等待下一個美好的預約'
                : '這個時段暫不接受預約'}
            </p>
            <span className="phone">—</span>
          </>
        )}
      </div>
      <div className="slot-actions">
        {s.status === 'pending' ? (
          <>
            <button
              type="button"
              disabled={busy}
              className="confirm-btn"
              onClick={() => void go('confirm')}
            >
              <Check size={14} />
              接受預約
            </button>
            <button
              type="button"
              disabled={busy}
              className="reject-btn"
              onClick={() => void go('reject')}
            >
              婉拒
            </button>
          </>
        ) : s.status === 'open' ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void go('remove')}
          >
            移除時段
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void go('cancel')}
          >
            取消預約
          </button>
        )}
      </div>
    </div>
  );
}

function Modal({
  title,
  wide = false,
  onClose,
  children,
}: {
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => {
      d?.close();
    };
  }, []);
  return (
    <dialog
      className={`modal ${wide ? 'wide' : ''}`}
      ref={ref}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-inner">
        <div className="modal-heading">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="關閉"
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

type PosterStepKey = 'size' | 'month' | 'photo' | 'tone' | 'text';

const POSTER_STEPS: { key: PosterStepKey; num: string; label: string }[] = [
  { key: 'size', num: '01', label: '尺寸' },
  { key: 'month', num: '02', label: '月份' },
  { key: 'photo', num: '03', label: '照片' },
  { key: 'tone', num: '04', label: '配色' },
  { key: 'text', num: '05', label: '文字' },
];

type PosterFormatKey = 'square' | 'portrait' | 'story';

const POSTER_FORMATS: Record<
  PosterFormatKey,
  {
    label: string;
    ratio: string;
    width: number;
    height: number;
    badge: string;
    exportNote: string;
  }
> = {
  square: {
    label: '方形貼文',
    ratio: '1:1',
    width: 1080,
    height: 1080,
    badge: 'INSTAGRAM POST · 1:1',
    exportNote: 'PNG · 1080 × 1080 px · 1:1 方形',
  },
  portrait: {
    label: '直式貼文',
    ratio: '4:5',
    width: 1080,
    height: 1350,
    badge: 'INSTAGRAM POST · 4:5',
    exportNote: 'PNG · 1080 × 1350 px · 4:5 直式',
  },
  story: {
    label: '限時動態',
    ratio: '9:16',
    width: 1080,
    height: 1920,
    badge: 'INSTAGRAM STORY · 9:16',
    exportNote: 'PNG · 1080 × 1920 px · 9:16 限動',
  },
};

function Poster({
  shop,
  month,
  setMonth,
  slots,
  theme,
  notify,
}: {
  shop: Shop;
  month: string;
  setMonth: (m: string) => void;
  slots: Slot[];
  theme: ThemeColors;
  notify: (s: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mobileStep, setMobileStep] = useState<PosterStepKey>('size');
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPosX: number;
    startPosY: number;
  } | null>(null);
  const [format, setFormat] = useState<PosterFormatKey>('portrait');
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [opacity, setOpacity] = useState(84);
  const [zoom, setZoom] = useState(100);
  const [posX, setPosX] = useState(50);
  const [posY, setPosY] = useState(50);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map(),
  );
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(
    null,
  );
  const [tone, setTone] = useState('cream');
  const [topEyebrow, setTopEyebrow] = useState(
    'M A K E   R O O M   F O R   B E A U T I F U L   T H I N G S',
  );
  const [showTopEyebrow, setShowTopEyebrow] = useState(true);
  const [studioTitle, setStudioTitle] = useState(shop.name);
  const [showStudioTitle, setShowStudioTitle] = useState(true);
  const [footerHeadline, setFooterHeadline] = useState(
    '為喜歡的自己，留一點時間。',
  );
  const [showFooterHeadline, setShowFooterHeadline] = useState(true);
  const [footerSubtext, setFooterSubtext] = useState(
    '最新空檔請至工作室專屬連結查看・預約需經店家確認',
  );
  const [showFooterSubtext, setShowFooterSubtext] = useState(true);
  const [fontReadyTick, setFontReadyTick] = useState(0);

  const brandFont = resolveBrandFont(theme.font);
  useEffect(() => {
    ensureBrandFontLoaded(brandFont.id);
    if (typeof document === 'undefined' || !('fonts' in document)) return;
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled) setFontReadyTick((t) => t + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [brandFont.id]);

  const now = twNow();
  const minAdvanceDays =
    typeof shop.min_advance_days === 'number' && shop.min_advance_days > 0
      ? shop.min_advance_days
      : 0;
  const minBookableDate =
    minAdvanceDays > 0 ? addDaysToDateStr(dateNow(), minAdvanceDays) : undefined;
  const available = slots.filter(
    (s) =>
      s.status === 'open' &&
      s.date + 'T' + s.time > now &&
      (!minBookableDate || s.date >= minBookableDate),
  );

  const activeFormat = POSTER_FORMATS[format];

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const W = activeFormat.width;
    const H = activeFormat.height;

    const currentNow = twNow();
    const currentMinDate =
      minAdvanceDays > 0
        ? addDaysToDateStr(dateNow(), minAdvanceDays)
        : undefined;
    const openSlots = slots.filter(
      (s) =>
        s.status === 'open' &&
        s.date + 'T' + s.time > currentNow &&
        (!currentMinDate || s.date >= currentMinDate),
    );
    const derived = derivePalette(theme);
    const dark = tone === 'cocoa';
    const ink = dark ? theme.bg : theme.primary;
    const accent = dark ? theme.accent : derived['--pink-deep'];
    const [pr, pg, pb] = hexToRgb(theme.primary);
    const [br, bgG, bb] = hexToRgb(theme.bg);
    const [ar, ag, ab] = hexToRgb(theme.accent);

    ctx.fillStyle = dark ? theme.primary : theme.bg;
    ctx.fillRect(0, 0, W, H);

    if (photo) {
      const baseScale = Math.max(W / photo.width, H / photo.height);
      const scale = baseScale * (zoom / 100);
      const drawW = photo.width * scale;
      const drawH = photo.height * scale;
      ctx.drawImage(
        photo,
        ((W - drawW) * posX) / 100,
        ((H - drawH) * posY) / 100,
        drawW,
        drawH,
      );
    } else {
      ctx.fillStyle = dark ? derived['--green-mid'] : theme.accent;
      for (let i = 0; i < 27; i += 2) {
        ctx.globalAlpha = dark ? 0.22 : 0.28;
        ctx.fillRect(i * 40, 0, 40, H);
      }
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = dark
      ? `rgba(${pr},${pg},${pb},${opacity / 100})`
      : `rgba(${br},${bgG},${bb},${opacity / 100})`;
    ctx.fillRect(42, 42, W - 84, H - 84);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.strokeRect(58, 58, W - 116, H - 116);

    const layout =
      format === 'square'
        ? {
            eyebrowY: 96,
            eyebrowFont: 18,
            titleY: 142,
            titleYNoEyebrow: 118,
            titleFont: 34,
            monthY: 216,
            monthFont: 74,
            dateLineY: 256,
            dateFont: 20,
            weekdayY: 298,
            weekdayFont: 19,
            gridY: 318,
            gridH: 540,
            footerHeadlineY: 916,
            footerHeadlineFont: 22,
            footerSubtextY: 954,
            footerSubtextYNoHead: 928,
            footerSubtextFont: 17,
            watermarkY: 1006,
          }
        : format === 'story'
          ? {
              eyebrowY: 185,
              eyebrowFont: 22,
              titleY: 255,
              titleYNoEyebrow: 220,
              titleFont: 44,
              monthY: 385,
              monthFont: 120,
              dateLineY: 445,
              dateFont: 24,
              weekdayY: 520,
              weekdayFont: 22,
              gridY: 550,
              gridH: 980,
              footerHeadlineY: 1640,
              footerHeadlineFont: 28,
              footerSubtextY: 1694,
              footerSubtextYNoHead: 1656,
              footerSubtextFont: 21,
              watermarkY: 1836,
            }
          : {
              eyebrowY: 105,
              eyebrowFont: 20,
              titleY: 165,
              titleYNoEyebrow: 135,
              titleFont: 38,
              monthY: 265,
              monthFont: 96,
              dateLineY: 315,
              dateFont: 22,
              weekdayY: 364,
              weekdayFont: 21,
              gridY: 390,
              gridH: 700,
              footerHeadlineY: 1158,
              footerHeadlineFont: 24,
              footerSubtextY: 1204,
              footerSubtextYNoHead: 1172,
              footerSubtextFont: 19,
              watermarkY: 1272,
            };

    const canvasFont = brandFont.canvasFamily;
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    const hasTopEyebrow = showTopEyebrow && topEyebrow.trim().length > 0;
    if (hasTopEyebrow) {
      ctx.font = `600 ${layout.eyebrowFont}px ${canvasFont}`;
      ctx.fillText(topEyebrow.trim(), 540, layout.eyebrowY);
    }

    if (showStudioTitle && studioTitle.trim().length > 0) {
      ctx.font = `600 ${layout.titleFont}px ${canvasFont}`;
      let title = studioTitle.trim();
      while (ctx.measureText(title).width > 860 && title.length > 1) {
        title = title.slice(0, -2) + '…';
      }
      ctx.fillText(
        title,
        540,
        hasTopEyebrow ? layout.titleY : layout.titleYNoEyebrow,
      );
    }

    ctx.font = `italic ${layout.monthFont}px ${canvasFont}`;
    ctx.fillStyle = accent;
    ctx.fillText(month.slice(5), 540, layout.monthY);

    ctx.fillStyle = ink;
    ctx.font = `500 ${layout.dateFont}px ${canvasFont}`;
    ctx.fillText(
      `${month.slice(0, 4)} · ${Number(month.slice(5))} 月可預約時段｜更新於 ${dateNow()}`,
      540,
      layout.dateLineY,
    );

    const cells = days(month);
    const rows = cells.length / 7;
    const x = 84;
    const y = layout.gridY;
    const w = 912 / 7;
    const h = layout.gridH / rows;

    ctx.font = `600 ${layout.weekdayFont}px ${canvasFont}`;
    weekdays.forEach((v, i) =>
      ctx.fillText(v, x + w * (i + 0.5), layout.weekdayY),
    );
    ctx.strokeStyle = dark
      ? `rgba(${ar},${ag},${ab},.32)`
      : `rgba(${pr},${pg},${pb},.2)`;
    ctx.lineWidth = 1.5;

    const dateLabelOffset = h < 115 ? 24 : 28;
    const slotStartOffset = h < 115 ? 44 : 52;

    cells.forEach((date, i) => {
      const cx = x + (i % 7) * w;
      const cy = y + Math.floor(i / 7) * h;
      ctx.strokeRect(cx, cy, w, h);
      if (!date) return;
      ctx.fillStyle = ink;
      ctx.textAlign = 'left';
      ctx.font = `600 ${h < 115 ? 19 : 22}px ${canvasFont}`;
      ctx.fillText(
        String(Number(date.slice(8))),
        cx + 12,
        cy + dateLabelOffset,
      );
      const a = openSlots.filter((s) => s.date === date);
      const ranges = mergeOpenRanges(
        a.map((s) => s.time),
        shop.slot_interval || 15,
      );
      if (ranges.length) {
        const font =
          h < 115
            ? ranges.length > 3
              ? 11
              : 13
            : h > 155
              ? ranges.length > 4
                ? 13
                : 15
              : ranges.length > 3
                ? 12
                : 14;
        const lineH = Math.min(
          h > 155 ? 26 : 22,
          (h - slotStartOffset + 6) / Math.max(ranges.length, 1),
        );
        ctx.font = `600 ${font}px ${canvasFont}`;
        ctx.textAlign = 'center';
        ranges.forEach((rangeStr, j) =>
          ctx.fillText(
            rangeStr,
            cx + w / 2,
            cy + slotStartOffset + j * lineH,
          ),
        );
      } else {
        ctx.globalAlpha = 0.45;
        ctx.font = `${h < 115 ? 15 : 17}px ${canvasFont}`;
        ctx.textAlign = 'center';
        ctx.fillText('—', cx + w / 2, cy + h / 2 + 10);
        ctx.globalAlpha = 1;
      }
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = ink;
    const hasFooterHeadline =
      showFooterHeadline && footerHeadline.trim().length > 0;
    if (hasFooterHeadline) {
      ctx.font = `600 ${layout.footerHeadlineFont}px ${canvasFont}`;
      ctx.fillText(footerHeadline.trim(), 540, layout.footerHeadlineY);
    }
    if (showFooterSubtext && footerSubtext.trim().length > 0) {
      ctx.font = `${layout.footerSubtextFont}px ${canvasFont}`;
      ctx.fillText(
        footerSubtext.trim(),
        540,
        hasFooterHeadline
          ? layout.footerSubtextY
          : layout.footerSubtextYNoHead,
      );
    }

    ctx.save();
    ctx.textAlign = 'right';
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.42;
    ctx.font = `500 14px ${canvasFont}`;
    ctx.fillText('使用 Good Time 製圖', 1002, layout.watermarkY);
    ctx.restore();
  }, [
    format,
    activeFormat,
    photo,
    opacity,
    zoom,
    posX,
    posY,
    tone,
    month,
    slots,
    shop.name,
    shop.slot_interval,
    minAdvanceDays,
    theme,
    brandFont.canvasFamily,
    fontReadyTick,
    topEyebrow,
    showTopEyebrow,
    studioTitle,
    showStudioTitle,
    footerHeadline,
    showFooterHeadline,
    footerSubtext,
    showFooterSubtext,
  ]);

  async function upload(file?: File) {
    if (!file) return;
    if (!file.type.startsWith('image/')) return notify('請選擇圖片檔案');
    if (file.size > 15 * 1024 * 1024) return notify('請選擇 15 MB 以下的圖片');
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      setPhoto(img);
      setZoom(100);
      setPosX(50);
      setPosY(50);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      notify('圖片格式不支援');
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  function onCanvasPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!photo) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchRef.current = { startDist: dist, startZoom: zoom };
      dragRef.current = null;
      setDragging(true);
      return;
    }

    setDragging(true);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPosX: posX,
      startPosY: posY,
    };
  }

  function onCanvasPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!photo) return;
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
    }

    if (activePointersRef.current.size >= 2 && pinchRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchRef.current.startDist > 4) {
        const nextZoom = Math.round(
          clamp(
            pinchRef.current.startZoom * (dist / pinchRef.current.startDist),
            100,
            250,
          ),
        );
        setZoom(nextZoom);
      }
      return;
    }

    const drag = dragRef.current;
    const c = canvas.current;
    if (!drag || !c || drag.pointerId !== e.pointerId) return;
    const rect = c.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scale =
      Math.max(
        activeFormat.width / photo.width,
        activeFormat.height / photo.height,
      ) *
      (zoom / 100);
    const overflowX = activeFormat.width - photo.width * scale;
    const overflowY = activeFormat.height - photo.height * scale;
    const canvasDx =
      ((e.clientX - drag.startX) / rect.width) * activeFormat.width;
    const canvasDy =
      ((e.clientY - drag.startY) / rect.height) * activeFormat.height;

    if (overflowX < -1) {
      setPosX(
        Math.round(clamp(drag.startPosX + (canvasDx / overflowX) * 100, 0, 100)),
      );
    }
    if (overflowY < -1) {
      setPosY(
        Math.round(clamp(drag.startPosY + (canvasDy / overflowY) * 100, 0, 100)),
      );
    }
  }

  function endCanvasDrag(e: React.PointerEvent<HTMLCanvasElement>) {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (activePointersRef.current.size === 1) {
      const [remId, remPt] = Array.from(activePointersRef.current.entries())[0];
      dragRef.current = {
        pointerId: remId,
        startX: remPt.x,
        startY: remPt.y,
        startPosX: posX,
        startPosY: posY,
      };
      return;
    }
    if (activePointersRef.current.size === 0) {
      dragRef.current = null;
      setDragging(false);
    }
  }

  function download() {
    canvas.current?.toBlob((blob) => {
      if (!blob) return notify('圖片產生失敗，請重試');
      const a = document.createElement('a');
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = `${shop.name}-${month}-可預約時刻表.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      notify('時刻表已下載');
    }, 'image/png');
  }

  return (
    <div className="poster-layout">
      <section className="card poster-controls">
        <h2>設計你的時刻表</h2>
        <div className="poster-mobile-tabs" role="tablist" aria-label="製圖步驟">
          {POSTER_STEPS.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={mobileStep === s.key}
              className={mobileStep === s.key ? 'active' : ''}
              onClick={() => setMobileStep(s.key)}
            >
              <span>{s.label}</span>
            </button>
          ))}
        </div>

        <div className="poster-step" data-active={mobileStep === 'size'}>
          <label>選擇圖片尺寸</label>
          <div className="poster-format-options">
            {(Object.keys(POSTER_FORMATS) as PosterFormatKey[]).map((key) => {
              const item = POSTER_FORMATS[key];
              const active = format === key;
              return (
                <button
                  key={key}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  onClick={() => setFormat(key)}
                >
                  <b>{item.ratio}</b>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="poster-step" data-active={mobileStep === 'month'}>
          <label>選擇月份</label>
          <MonthSwitch month={month} setMonth={setMonth} />
        </div>

        <div className="poster-step" data-active={mobileStep === 'photo'}>
          <label>放入喜歡的背景照片</label>
          <label className="upload">
            <Upload size={24} />
            <b>{photo ? '更換背景照片' : '上傳背景照片'}</b>
            <span>JPG、PNG、WebP · 最大 15 MB</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => void upload(e.target.files?.[0])}
            />
          </label>
          {photo && (
            <>
              <div className="poster-photo-actions">
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    setZoom(100);
                    setPosX(50);
                    setPosY(50);
                  }}
                >
                  重設大小與位置
                </button>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => {
                    setPhoto(null);
                    setZoom(100);
                    setPosX(50);
                    setPosY(50);
                  }}
                >
                  移除照片
                </button>
              </div>
              <p className="poster-drag-tip">
                可直接用手指或滑鼠在預覽圖上拖曳位置（手機支援雙指縮放）
              </p>
              <label>
                <span className="poster-range-label">
                  縮放比例 <b>{zoom}%</b>
                </span>
                <input
                  type="range"
                  min="100"
                  max="250"
                  step="1"
                  value={zoom}
                  onChange={(e) => setZoom(+e.target.value)}
                />
              </label>
              <label>
                左右位置{' '}
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={posX}
                  onChange={(e) => setPosX(+e.target.value)}
                />
              </label>
              <label>
                上下位置{' '}
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={posY}
                  onChange={(e) => setPosY(+e.target.value)}
                />
              </label>
            </>
          )}
        </div>

        <div className="poster-step" data-active={mobileStep === 'tone'}>
          <label>配色與背景明暗</label>
          <div className="tone-options">
            <button
              type="button"
              className={tone === 'cream' ? 'active' : ''}
              aria-pressed={tone === 'cream'}
              onClick={() => setTone('cream')}
            >
              <i />
              淺底奶油
            </button>
            <button
              type="button"
              className={tone === 'cocoa' ? 'active' : ''}
              aria-pressed={tone === 'cocoa'}
              onClick={() => setTone('cocoa')}
            >
              <i />
              深底主題
            </button>
          </div>
          <label className="range-label">
            文字底色遮罩 <span>{opacity}%</span>
            <input
              type="range"
              min="30"
              max="95"
              value={opacity}
              onChange={(e) => setOpacity(+e.target.value)}
            />
          </label>
        </div>

        <div className="poster-step" data-active={mobileStep === 'text'}>
          <label>圖片文字與顯示</label>
          <div className="poster-text-fields">
            <div className="poster-text-item">
              <div className="poster-text-head">
                <span>上方英文標語</span>
                <label className="poster-toggle">
                  <input
                    type="checkbox"
                    checked={showTopEyebrow}
                    onChange={(e) => setShowTopEyebrow(e.target.checked)}
                  />
                  顯示
                </label>
              </div>
              <input
                type="text"
                value={topEyebrow}
                disabled={!showTopEyebrow}
                onChange={(e) => setTopEyebrow(e.target.value)}
                placeholder="輸入上方英文標語"
              />
            </div>
            <div className="poster-text-item">
              <div className="poster-text-head">
                <span>工作室名稱</span>
                <label className="poster-toggle">
                  <input
                    type="checkbox"
                    checked={showStudioTitle}
                    onChange={(e) => setShowStudioTitle(e.target.checked)}
                  />
                  顯示
                </label>
              </div>
              <input
                type="text"
                value={studioTitle}
                disabled={!showStudioTitle}
                onChange={(e) => setStudioTitle(e.target.value)}
                placeholder="輸入工作室名稱"
              />
            </div>
            <div className="poster-text-item">
              <div className="poster-text-head">
                <span>底部主標語</span>
                <label className="poster-toggle">
                  <input
                    type="checkbox"
                    checked={showFooterHeadline}
                    onChange={(e) => setShowFooterHeadline(e.target.checked)}
                  />
                  顯示
                </label>
              </div>
              <input
                type="text"
                value={footerHeadline}
                disabled={!showFooterHeadline}
                onChange={(e) => setFooterHeadline(e.target.value)}
                placeholder="輸入底部主標語"
              />
            </div>
            <div className="poster-text-item">
              <div className="poster-text-head">
                <span>底部說明文字</span>
                <label className="poster-toggle">
                  <input
                    type="checkbox"
                    checked={showFooterSubtext}
                    onChange={(e) => setShowFooterSubtext(e.target.checked)}
                  />
                  顯示
                </label>
              </div>
              <input
                type="text"
                value={footerSubtext}
                disabled={!showFooterSubtext}
                onChange={(e) => setFooterSubtext(e.target.value)}
                placeholder="輸入底部說明文字"
              />
            </div>
          </div>
        </div>

        <button type="button" className="btn primary" onClick={download}>
          <Download size={17} />
          下載 IG 貼文圖片
        </button>
        <small className="export-note">{activeFormat.exportNote}</small>
        <div className="panel-note">
          <CircleHelp size={17} />
          <p>
            下載的是當下空檔。預約有變動時，記得重新產圖。背景照片僅在這次編輯使用，不會上傳雲端。
          </p>
        </div>
      </section>
      <section className="poster-stage">
        <div className="preview-heading">
          <span>
            <span className="green-dot" />
            即時預覽
          </span>
          <div className="preview-heading-right">
            {photo && (
              <span className="poster-drag-badge">可拖曳・縮放</span>
            )}
            <small>{activeFormat.badge}</small>
          </div>
        </div>
        <canvas
          ref={canvas}
          width={activeFormat.width}
          height={activeFormat.height}
          style={{
            touchAction: photo ? 'none' : 'auto',
            cursor: photo ? (dragging ? 'grabbing' : 'grab') : 'default',
          }}
          onPointerDown={onCanvasPointerDown}
          onPointerMove={onCanvasPointerMove}
          onPointerUp={endCanvasDrag}
          onPointerCancel={endCanvasDrag}
          aria-label={`${month} 可預約時刻表預覽`}
        />
        <p>讓每一個空檔，都帶著你的風格。</p>
      </section>
    </div>
  );
}

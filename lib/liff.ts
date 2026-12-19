'use client';

import type { LineFlexMessage } from './line-flex';

export type LiffMessagePayload =
  | { type: 'text'; text: string }
  | LineFlexMessage;

export interface LiffClient {
  init: (config: { liffId: string }) => Promise<void>;
  isInClient: () => boolean;
  isLoggedIn: () => boolean;
  getContext?: () => { type?: string } | null;
  permission?: {
    query: (
      permission: string,
    ) => Promise<{ state: 'granted' | 'prompt' | 'unavailable' }>;
    requestAll: () => Promise<void>;
  };
  sendMessages: (messages: LiffMessagePayload[]) => Promise<void>;
  closeWindow: () => void;
}

export interface LiffSendResult {
  ok: boolean;
  inClient: boolean;
  error?: string;
}

declare global {
  interface Window {
    liff?: LiffClient;
  }
}

const LIFF_SDK_URL = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];

let sdkLoadPromise: Promise<LiffClient | null> | null = null;
const initPromises = new Map<
  string,
  Promise<{ liff: LiffClient | null; error?: string }>
>();

export function loadLiffSdk(): Promise<LiffClient | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.liff) return Promise.resolve(window.liff);
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${LIFF_SDK_URL}"]`,
    );
    if (existing) {
      if (window.liff) {
        resolve(window.liff);
        return;
      }
      existing.addEventListener('load', () => resolve(window.liff ?? null), {
        once: true,
      });
      existing.addEventListener(
        'error',
        () => {
          sdkLoadPromise = null;
          resolve(null);
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = LIFF_SDK_URL;
    script.async = true;
    script.onload = () => resolve(window.liff ?? null);
    script.onerror = () => {
      sdkLoadPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });

  return sdkLoadPromise;
}

export function initLiff(
  liffId: string,
): Promise<{ liff: LiffClient | null; error?: string }> {
  const trimmed = liffId.trim();
  if (!trimmed || typeof window === 'undefined') {
    return Promise.resolve({ liff: null, error: '未設定 LIFF ID' });
  }

  const cached = initPromises.get(trimmed);
  if (cached) return cached;

  const promise = (async () => {
    const liff = await loadLiffSdk();
    if (!liff) {
      initPromises.delete(trimmed);
      return { liff: null, error: '無法載入 LINE LIFF SDK' };
    }
    try {
      await liff.init({ liffId: trimmed });
      return { liff };
    } catch (e: unknown) {
      initPromises.delete(trimmed);
      const msg = e instanceof Error ? e.message : String(e || 'LIFF 初始化失敗');
      return { liff: null, error: msg };
    }
  })();

  initPromises.set(trimmed, promise);
  return promise;
}

export function formatBookingDateLabel(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return dateStr;
  }
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  const weekday = WEEKDAY_ZH[dt.getDay()] ?? '';
  return weekday ? `${m}/${d}（${weekday}）` : `${m}/${d}`;
}

export function formatBookingLineMessage(params: {
  shopName: string;
  date: string;
  time: string;
  customerName: string;
  phone: string;
  serviceName?: string | null;
}): string {
  const dateLabel = formatBookingDateLabel(params.date);
  const serviceLabel = params.serviceName?.trim() || '一般預約';
  return [
    `【${params.shopName}｜預約申請】`,
    `預約日期：${dateLabel}`,
    `預約時間：${params.time}`,
    `施作項目：${serviceLabel}`,
    `姓名：${params.customerName}`,
    `電話：${params.phone}`,
  ].join('\n');
}

export function buildLineOaMessageUrl(oaId: string, text: string): string {
  const trimmed = oaId.trim();
  if (!trimmed) return '';
  const normalized = trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
  return `https://line.me/R/oaMessage/${normalized}/?${encodeURIComponent(text)}`;
}

export async function sendLiffMessages(
  liffId: string,
  messages: LiffMessagePayload[],
): Promise<LiffSendResult> {
  if (!messages.length) {
    return { ok: false, inClient: false, error: '沒有可傳送的訊息內容' };
  }
  const { liff, error: initError } = await initLiff(liffId);
  if (!liff) {
    return { ok: false, inClient: false, error: initError || 'LIFF 初始化失敗' };
  }
  const inClient = liff.isInClient();
  if (!inClient) {
    return { ok: false, inClient: false, error: '目前非 LINE 內建瀏覽器環境' };
  }
  const ctxType = liff.getContext?.()?.type;
  if (ctxType === 'none' || ctxType === 'external') {
    return {
      ok: false,
      inClient: true,
      error: `目前非由 LINE 聊天室開啟（context: ${ctxType}）`,
    };
  }
  try {
    if (liff.permission?.query) {
      const perm = await liff.permission.query('chat_message.write');
      if (perm.state === 'prompt' && liff.permission.requestAll) {
        await liff.permission.requestAll();
      } else if (perm.state === 'unavailable') {
        return {
          ok: false,
          inClient: true,
          error: '尚未開啟 chat_message.write 權限',
        };
      }
    }
  } catch {
    // Some older LINE clients may not support liff.permission; proceed to sendMessages
  }
  try {
    await liff.sendMessages(messages);
    return { ok: true, inClient: true };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e || '自動傳送訊息失敗');
    return { ok: false, inClient: true, error: msg };
  }
}

export async function sendLiffBookingMessage(
  liffId: string,
  text: string,
): Promise<LiffSendResult> {
  return sendLiffMessages(liffId, [{ type: 'text', text }]);
}

export function closeLiffWindow(): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.liff?.isInClient()) {
      window.liff.closeWindow();
    }
  } catch {}
}

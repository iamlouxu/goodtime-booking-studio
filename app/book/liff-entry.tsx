'use client';

import { useEffect, useState } from 'react';
import { initLiff } from '@/lib/liff';

function extractShopIdFromLiffState(search: string): string | null {
  const params = new URLSearchParams(search);
  const state = params.get('liff.state')?.trim();
  if (!state) return null;
  const cleaned = state.replace(/^\/+/, '').split(/[/?#]/)[0];
  if (!cleaned || !/^[A-Za-z0-9_-]+$/.test(cleaned)) return null;
  return cleaned;
}

export default function LiffEntry({ liffId }: { liffId?: string }) {
  const [missingShop, setMissingShop] = useState(false);

  useEffect(() => {
    let active = true;

    async function redirectIfNeeded() {
      const shopId = extractShopIdFromLiffState(window.location.search);

      if (liffId) {
        await initLiff(liffId);
      }

      if (!active) return;

      if (shopId) {
        window.location.replace(`/book/${encodeURIComponent(shopId)}`);
        return;
      }

      setMissingShop(true);
    }

    void redirectIfNeeded();
    return () => {
      active = false;
    };
  }, [liffId]);

  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: '24px',
        textAlign: 'center',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <div>
        <p style={{ fontSize: '15px', opacity: 0.78 }}>
          {missingShop
            ? '請透過店家提供的專屬預約連結開啟此頁面。'
            : '正在前往預約頁面…'}
        </p>
      </div>
    </main>
  );
}

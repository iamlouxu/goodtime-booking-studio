'use client';

import { useEffect, useState } from 'react';
import Studio from '../studio';
import { initLiff } from '@/lib/liff';

function extractShopIdFromString(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^\/+/, '').split(/[/?#]/)[0];
  if (!cleaned || !/^[A-Za-z0-9_-]+$/.test(cleaned)) return null;
  return cleaned;
}

function resolveShopIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;

  const searchParams = new URLSearchParams(window.location.search);
  const fromSearch = extractShopIdFromString(searchParams.get('liff.state'));
  if (fromSearch) return fromSearch;

  if (window.location.hash.includes('liff.state=')) {
    const hashQuery = window.location.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(hashQuery);
    const fromHash = extractShopIdFromString(hashParams.get('liff.state'));
    if (fromHash) return fromHash;
  }

  const pathMatch = window.location.pathname.match(/^\/book\/([A-Za-z0-9_-]+)/);
  if (pathMatch?.[1]) return pathMatch[1];

  return null;
}

export default function LiffEntry({
  initialShopId,
  liffId,
  lineOaId,
}: {
  initialShopId?: string;
  liffId?: string;
  lineOaId?: string;
}) {
  const [shopId, setShopId] = useState<string | null>(initialShopId || null);
  const [missingShop, setMissingShop] = useState(false);

  useEffect(() => {
    if (shopId) return;
    let active = true;

    async function resolveInPlace() {
      const immediate = resolveShopIdFromLocation();
      if (immediate) {
        if (active) setShopId(immediate);
        return;
      }

      if (liffId) {
        await initLiff(liffId);
      }

      if (!active) return;

      const afterInit = resolveShopIdFromLocation();
      if (afterInit) {
        setShopId(afterInit);
        return;
      }

      setMissingShop(true);
    }

    void resolveInPlace();
    return () => {
      active = false;
    };
  }, [shopId, liffId]);

  if (shopId) {
    return (
      <Studio
        shopId={shopId}
        signedIn={false}
        liffId={liffId}
        lineOaId={lineOaId}
      />
    );
  }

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

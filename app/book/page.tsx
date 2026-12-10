import { env } from 'cloudflare:workers';
import LiffEntry from './liff-entry';

export const dynamic = 'force-dynamic';

function extractShopId(rawState?: string | string[]): string | undefined {
  const state = Array.isArray(rawState) ? rawState[0] : rawState;
  if (!state) return undefined;
  const cleaned = state.trim().replace(/^\/+/, '').split(/[/?#]/)[0];
  if (!cleaned || !/^[A-Za-z0-9_-]+$/.test(cleaned)) return undefined;
  return cleaned;
}

export default async function BookEntryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const initialShopId = extractShopId(params['liff.state']);
  const liffId = env.LINE_LIFF_ID?.trim() || undefined;
  const lineOaId = env.LINE_OA_ID?.trim() || undefined;

  return (
    <LiffEntry
      initialShopId={initialShopId}
      liffId={liffId}
      lineOaId={lineOaId}
    />
  );
}

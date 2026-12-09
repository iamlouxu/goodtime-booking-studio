import { env } from 'cloudflare:workers';
import LiffEntry from './liff-entry';

export const dynamic = 'force-dynamic';

export default function BookEntryPage() {
  const liffId = env.LINE_LIFF_ID?.trim() || undefined;
  return <LiffEntry liffId={liffId} />;
}

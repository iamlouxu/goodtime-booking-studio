import { env } from 'cloudflare:workers';
import Studio from '../../studio';

export const dynamic = 'force-dynamic';

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const liffId = env.LINE_LIFF_ID?.trim() || undefined;
  const lineOaId = env.LINE_OA_ID?.trim() || undefined;
  return (
    <Studio
      shopId={id}
      signedIn={false}
      liffId={liffId}
      lineOaId={lineOaId}
    />
  );
}

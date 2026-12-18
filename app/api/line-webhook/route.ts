import { env } from 'cloudflare:workers';
import {
  linkCustomerLineFromMessage,
  verifyLineSignature,
} from '@/lib/line-reminder';

export const dynamic = 'force-dynamic';

type LineWebhookEvent = {
  type?: string;
  source?: {
    type?: string;
    userId?: string;
  };
  message?: {
    type?: string;
    text?: string;
  };
};

export async function POST(request: Request) {
  const channelSecret = env.LINE_CHANNEL_SECRET?.trim();
  if (!channelSecret) {
    return Response.json(
      { ok: false, error: 'LINE_CHANNEL_SECRET not configured' },
      { status: 500 },
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get('x-line-signature');
  const valid = await verifyLineSignature(rawBody, signature, channelSecret);
  if (!valid) {
    return Response.json(
      { ok: false, error: 'Invalid signature' },
      { status: 401 },
    );
  }

  let payload: { events?: LineWebhookEvent[] } = {};
  try {
    payload = rawBody ? (JSON.parse(rawBody) as { events?: LineWebhookEvent[] }) : {};
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const events = Array.isArray(payload.events) ? payload.events : [];
  if (events.length === 0) {
    // LINE Developers / OA Manager "Verify" button sends an empty events array
    return Response.json({ ok: true });
  }

  const database = env.DB;
  if (!database) {
    return Response.json({ ok: true });
  }

  for (const event of events) {
    if (
      event.type === 'message' &&
      event.message?.type === 'text' &&
      typeof event.message.text === 'string' &&
      typeof event.source?.userId === 'string' &&
      event.source.userId.trim()
    ) {
      try {
        await linkCustomerLineFromMessage(
          database,
          event.source.userId,
          event.message.text,
        );
      } catch (err) {
        console.error('Failed to process LINE webhook event:', err);
      }
    }
  }

  return Response.json({ ok: true });
}

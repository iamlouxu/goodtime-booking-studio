import { buildBookingFlexCard } from './line-flex';

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];

let schemaReadyPromise: Promise<void> | null = null;

export function normalizeTaiwanMobileStrict(raw: string): string | null {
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

export function normalizePhoneKey(raw?: string | null): string {
  if (!raw) return '';
  let cleaned = raw.replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+8860')) {
    cleaned = '0' + cleaned.slice(5);
  } else if (cleaned.startsWith('+886')) {
    cleaned = '0' + cleaned.slice(4);
  }
  return cleaned.trim();
}

export async function ensureLineReminderSchema(
  database: D1Database,
): Promise<void> {
  if (schemaReadyPromise) return schemaReadyPromise;
  schemaReadyPromise = (async () => {
    const colsRes = await database
      .prepare('PRAGMA table_info(slots)')
      .all<{ name: string }>();
    const existingCols = new Set(colsRes.results.map((r) => r.name));
    if (!existingCols.has('line_user_id')) {
      await database
        .prepare('ALTER TABLE slots ADD COLUMN line_user_id text')
        .run();
    }
    if (!existingCols.has('reminded_at')) {
      await database
        .prepare('ALTER TABLE slots ADD COLUMN reminded_at integer')
        .run();
    }
    await database
      .prepare(
        `CREATE TABLE IF NOT EXISTS customer_line_links (
          id text PRIMARY KEY,
          shop_id text NOT NULL,
          phone text NOT NULL,
          customer_name text,
          line_user_id text NOT NULL,
          updated_at integer NOT NULL,
          UNIQUE(shop_id, phone)
        )`,
      )
      .run();
  })().catch((err) => {
    schemaReadyPromise = null;
    throw err;
  });
  return schemaReadyPromise;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyLineSignature(
  rawBody: string,
  signature: string | null,
  channelSecret: string,
): Promise<boolean> {
  if (!signature || !channelSecret) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(channelSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const bytes = new Uint8Array(mac);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const expected = btoa(binary);
  return constantTimeEqual(expected, signature.trim());
}

export type ParsedBookingLineMessage = {
  shopName: string;
  month: number;
  day: number;
  time: string;
  customerName: string;
  phone: string;
};

export function parseBookingLineMessage(
  text: string,
): ParsedBookingLineMessage | null {
  const normalized = text.replace(/\r\n/g, '\n').trim();

  // New compact 1-line pairing message sent below Card 1 for first-time customers:
  // "已送出 and.nail 預約申請（01/09 14:00 林小姐）"
  const compactMatch = normalized.match(
    /^已送出\s+(.+?)\s+預約申請[（(]\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})\s+(.+?)\s*[）)]$/,
  );
  if (compactMatch) {
    const shopName = compactMatch[1].trim();
    const month = Number(compactMatch[2]);
    const day = Number(compactMatch[3]);
    const hour = Number(compactMatch[4]);
    const minute = Number(compactMatch[5]);
    const customerName = compactMatch[6].trim();
    if (
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      hour >= 0 &&
      hour <= 23 &&
      minute >= 0 &&
      minute <= 59 &&
      customerName
    ) {
      return {
        shopName,
        month,
        day,
        time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
        customerName,
        phone: '',
      };
    }
    return null;
  }

  // Legacy multi-line booking message (still used by external browser oaMessage fallback)
  const headerMatch = normalized.match(/^【(.+?)[｜|]預約申請】/m);
  if (!headerMatch) return null;

  const dateMatch = normalized.match(
    /預約日期[：:]\s*(\d{1,2})\/(\d{1,2})/m,
  );
  const timeMatch = normalized.match(/預約時間[：:]\s*(\d{1,2}):(\d{2})/m);
  const nameMatch = normalized.match(/姓名[：:]\s*(.+)/m);
  const phoneMatch = normalized.match(/電話[：:]\s*(.+)/m);

  if (!dateMatch || !timeMatch) return null;
  const month = Number(dateMatch[1]);
  const day = Number(dateMatch[2]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }

  return {
    shopName: headerMatch[1].trim(),
    month,
    day,
    time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    customerName: nameMatch ? nameMatch[1].trim() : '',
    phone: phoneMatch ? normalizePhoneKey(phoneMatch[1]) : '',
  };
}

function taipeiDateNow(): { year: number; month: number; day: number } {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function getTomorrowTaipeiDateStr(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  shifted.setUTCDate(shifted.getUTCDate() + 1);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatReminderDateLabel(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return dateStr;
  }
  const [y, m, d] = parts;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = WEEKDAY_ZH[dt.getUTCDay()] ?? '';
  return weekday ? `${m}/${d}（${weekday}）` : `${m}/${d}`;
}

export function formatReminderMessage(params: {
  customerName: string;
  date: string;
  time: string;
  serviceSummary: string;
}): string {
  const name = params.customerName.trim() || '貴賓';
  const dateLabel = formatReminderDateLabel(params.date);
  const service = params.serviceSummary.trim() || '一般預約';
  return [
    '【預約提醒】',
    '',
    `${name} 您好！提醒您明天有預約：`,
    '',
    `預約日期｜${dateLabel}`,
    `預約時間｜${params.time}`,
    `施作項目｜${service}`,
    '',
    '再請您準時抵達，謝謝您的配合！',
  ].join('\n');
}

export async function linkCustomerLineFromMessage(
  database: D1Database,
  lineUserId: string,
  text: string,
): Promise<{ matched: boolean; slotId?: string; shopId?: string }> {
  const uid = lineUserId.trim();
  if (!uid) return { matched: false };
  const parsed = parseBookingLineMessage(text);
  if (!parsed) return { matched: false };

  await ensureLineReminderSchema(database);

  const { year } = taipeiDateNow();
  const mm = String(parsed.month).padStart(2, '0');
  const dd = String(parsed.day).padStart(2, '0');
  const dateCandidates = [
    `${year}-${mm}-${dd}`,
    `${year + 1}-${mm}-${dd}`,
    `${year - 1}-${mm}-${dd}`,
  ];

  const rowsRes = await database
    .prepare(
      `SELECT s.id, s.shop_id, s.date, s.time, s.customer, s.phone, s.updated, sh.name AS shop_name
       FROM slots s
       JOIN shops sh ON sh.id = s.shop_id
       WHERE s.status IN ('pending', 'booked')
         AND s.date IN (?, ?, ?)
         AND s.time = ?
       ORDER BY s.updated DESC
       LIMIT 20`,
    )
    .bind(dateCandidates[0], dateCandidates[1], dateCandidates[2], parsed.time)
    .all<{
      id: string;
      shop_id: string;
      date: string;
      time: string;
      customer: string | null;
      phone: string | null;
      updated: number;
      shop_name: string;
    }>();

  let candidates = rowsRes.results;
  if (parsed.shopName) {
    const byShop = candidates.filter(
      (r) => r.shop_name.trim() === parsed.shopName,
    );
    if (byShop.length > 0) {
      candidates = byShop;
    }
  }

  if (parsed.phone) {
    const byPhone = candidates.filter(
      (r) => normalizePhoneKey(r.phone) === parsed.phone,
    );
    if (byPhone.length > 0) {
      candidates = byPhone;
    } else {
      return { matched: false };
    }
  } else if (parsed.customerName) {
    const byName = candidates.filter(
      (r) => (r.customer || '').trim() === parsed.customerName,
    );
    if (byName.length === 1) {
      candidates = byName;
    } else {
      return { matched: false };
    }
  } else {
    return { matched: false };
  }

  const matched = candidates[0];
  if (!matched) return { matched: false };

  const nowTs = Date.now();
  const normalizedPhone =
    parsed.phone || normalizePhoneKey(matched.phone);
  const effectiveName =
    parsed.customerName || (matched.customer || '').trim() || null;

  const stmts: D1PreparedStatement[] = [
    database
      .prepare('UPDATE slots SET line_user_id = ? WHERE id = ?')
      .bind(uid, matched.id),
  ];

  if (normalizedPhone) {
    stmts.push(
      database
        .prepare(
          `INSERT INTO customer_line_links (id, shop_id, phone, customer_name, line_user_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(shop_id, phone) DO UPDATE SET
             customer_name = COALESCE(excluded.customer_name, customer_line_links.customer_name),
             line_user_id = excluded.line_user_id,
             updated_at = excluded.updated_at`,
        )
        .bind(
          crypto.randomUUID(),
          matched.shop_id,
          normalizedPhone,
          effectiveName,
          uid,
          nowTs,
        ),
    );
    stmts.push(
      database
        .prepare(
          `UPDATE slots
           SET line_user_id = ?
           WHERE shop_id = ?
             AND status IN ('pending', 'booked')
             AND line_user_id IS NULL
             AND phone = ?`,
        )
        .bind(uid, matched.shop_id, normalizedPhone),
    );
  }

  await database.batch(stmts);
  return { matched: true, slotId: matched.id, shopId: matched.shop_id };
}

export async function lookupCustomerLineUserId(
  database: D1Database,
  shopId: string,
  phone?: string | null,
  customerName?: string | null,
): Promise<string | null> {
  await ensureLineReminderSchema(database);
  const normalizedPhone = normalizePhoneKey(phone);

  if (normalizedPhone) {
    const byPhone = await database
      .prepare(
        'SELECT line_user_id FROM customer_line_links WHERE shop_id = ? AND phone = ? LIMIT 1',
      )
      .bind(shopId, normalizedPhone)
      .first<{ line_user_id: string }>();
    if (byPhone?.line_user_id) return byPhone.line_user_id;
  }

  const trimmedName = (customerName || '').trim();
  if (!normalizedPhone && trimmedName) {
    const byName = await database
      .prepare(
        'SELECT DISTINCT line_user_id FROM customer_line_links WHERE shop_id = ? AND LOWER(TRIM(customer_name)) = LOWER(TRIM(?)) LIMIT 2',
      )
      .bind(shopId, trimmedName)
      .all<{ line_user_id: string }>();
    if (byName.results.length === 1 && byName.results[0]?.line_user_id) {
      return byName.results[0].line_user_id;
    }
  }

  return null;
}

export async function getStatelessChannelAccessToken(
  channelId: string,
  channelSecret: string,
): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: channelId.trim(),
    client_secret: channelSecret.trim(),
  });
  const res = await fetch('https://api.line.me/oauth2/v3/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `LINE token exchange failed (${res.status}): ${errText.slice(0, 200)}`,
    );
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('LINE token response missing access_token');
  }
  return data.access_token;
}

export function summarizeBookedServices(
  serviceIdsJson: string | null,
  fallbackName: string | null,
): string {
  if (serviceIdsJson) {
    try {
      const parsed = JSON.parse(serviceIdsJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const labels = parsed
          .filter(
            (item) =>
              item &&
              typeof item === 'object' &&
              typeof item.name === 'string' &&
              item.name.trim(),
          )
          .map((item) => {
            const qty = Number(item.quantity ?? 1);
            const name = String(item.name).trim();
            return item.pricing_mode === 'quantity' && qty > 1
              ? `${name} ×${qty}`
              : qty > 1
                ? `${name} ×${qty}`
                : name;
          });
        if (labels.length > 0) return labels.join('、');
      }
    } catch {}
  }
  return fallbackName?.trim() || '一般預約';
}

export async function sendBookingConfirmedCard(
  env: Cloudflare.Env,
  params: {
    slotId: string;
    shopId: string;
    shopName: string;
    shopTheme?: string | null;
  },
): Promise<{
  sent: boolean;
  reason?: 'not_configured' | 'slot_not_found' | 'not_linked' | 'push_failed';
}> {
  const database = env.DB;
  const channelId = env.LINE_CHANNEL_ID?.trim();
  const channelSecret = env.LINE_CHANNEL_SECRET?.trim();
  if (!database || !channelId || !channelSecret) {
    return { sent: false, reason: 'not_configured' };
  }

  await ensureLineReminderSchema(database);

  const row = await database
    .prepare(
      `SELECT s.id, s.date, s.time, s.customer, s.phone, s.service_ids, s.line_user_id,
              sv.name AS fallback_service_name
       FROM slots s
       LEFT JOIN services sv ON sv.id = s.service_id
       WHERE s.id = ? AND s.shop_id = ? AND s.status = 'booked'
       LIMIT 1`,
    )
    .bind(params.slotId, params.shopId)
    .first<{
      id: string;
      date: string;
      time: string;
      customer: string | null;
      phone: string | null;
      service_ids: string | null;
      line_user_id: string | null;
      fallback_service_name: string | null;
    }>();

  if (!row) {
    return { sent: false, reason: 'slot_not_found' };
  }

  const targetUserId =
    row.line_user_id ||
    (await lookupCustomerLineUserId(
      database,
      params.shopId,
      row.phone,
      row.customer,
    ));

  if (!targetUserId) {
    return { sent: false, reason: 'not_linked' };
  }

  if (!row.line_user_id) {
    await database
      .prepare('UPDATE slots SET line_user_id = ? WHERE id = ? AND line_user_id IS NULL')
      .bind(targetUserId, row.id)
      .run()
      .catch(() => {});
  }

  try {
    const accessToken = await getStatelessChannelAccessToken(
      channelId,
      channelSecret,
    );
    const flexCard = buildBookingFlexCard({
      mode: 'confirmed',
      shopName: params.shopName,
      theme: params.shopTheme,
      date: row.date,
      time: row.time,
      customerName: row.customer || '貴賓',
      serviceSummary: summarizeBookedServices(
        row.service_ids,
        row.fallback_service_name,
      ),
    });

    const pushRes = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        to: targetUserId,
        messages: [flexCard],
      }),
    });

    if (!pushRes.ok) {
      const errText = await pushRes.text().catch(() => '');
      console.error(
        'LINE confirmed card push failed:',
        pushRes.status,
        errText.slice(0, 200),
      );
      return { sent: false, reason: 'push_failed' };
    }
    return { sent: true };
  } catch (err) {
    console.error('LINE confirmed card push error:', err);
    return { sent: false, reason: 'push_failed' };
  }
}

export async function sendTomorrowReminders(env: Cloudflare.Env): Promise<{
  date: string;
  sent: number;
  failed: number;
  skipped: number;
}> {
  const tomorrow = getTomorrowTaipeiDateStr();
  const database = env.DB;
  const channelId = env.LINE_CHANNEL_ID?.trim();
  const channelSecret = env.LINE_CHANNEL_SECRET?.trim();

  if (!database || !channelId || !channelSecret) {
    return { date: tomorrow, sent: 0, failed: 0, skipped: 0 };
  }

  await ensureLineReminderSchema(database);

  const rowsRes = await database
    .prepare(
      `SELECT s.id, s.shop_id, s.date, s.time, s.customer, s.phone, s.service_ids, s.line_user_id,
              sv.name AS fallback_service_name,
              sh.name AS shop_name, sh.theme AS shop_theme
       FROM slots s
       LEFT JOIN services sv ON sv.id = s.service_id
       JOIN shops sh ON sh.id = s.shop_id
       WHERE s.date = ?
         AND s.status = 'booked'
         AND s.reminded_at IS NULL
       ORDER BY s.time ASC`,
    )
    .bind(tomorrow)
    .all<{
      id: string;
      shop_id: string;
      date: string;
      time: string;
      customer: string | null;
      phone: string | null;
      service_ids: string | null;
      line_user_id: string | null;
      fallback_service_name: string | null;
      shop_name: string;
      shop_theme: string | null;
    }>();

  let accessToken: string | null = null;
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rowsRes.results) {
    const targetUserId =
      row.line_user_id ||
      (await lookupCustomerLineUserId(
        database,
        row.shop_id,
        row.phone,
        row.customer,
      ));
    if (!targetUserId) {
      skipped += 1;
      continue;
    }

    // Atomically claim the slot before calling LINE API to prevent duplicate pushes
    const claimTs = Date.now();
    const claimRes = await database
      .prepare(
        `UPDATE slots
         SET reminded_at = ?, line_user_id = COALESCE(line_user_id, ?)
         WHERE id = ? AND status = 'booked' AND reminded_at IS NULL`,
      )
      .bind(claimTs, targetUserId, row.id)
      .run();
    if (!claimRes.meta.changes) {
      skipped += 1;
      continue;
    }

    try {
      if (!accessToken) {
        accessToken = await getStatelessChannelAccessToken(
          channelId,
          channelSecret,
        );
      }

      const flexCard = buildBookingFlexCard({
        mode: 'reminder',
        shopName: row.shop_name,
        theme: row.shop_theme,
        date: row.date,
        time: row.time,
        customerName: row.customer || '貴賓',
        serviceSummary: summarizeBookedServices(
          row.service_ids,
          row.fallback_service_name,
        ),
      });

      const pushRes = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          to: targetUserId,
          messages: [flexCard],
        }),
      });

      if (!pushRes.ok) {
        const errText = await pushRes.text().catch(() => '');
        throw new Error(
          `LINE push failed (${pushRes.status}): ${errText.slice(0, 200)}`,
        );
      }
      sent += 1;
    } catch (err) {
      console.error('Reminder push failed for slot', row.id, err);
      // Roll back reminded_at so a failed push is not falsely marked as sent
      await database
        .prepare(
          'UPDATE slots SET reminded_at = NULL WHERE id = ? AND reminded_at = ?',
        )
        .bind(row.id, claimTs)
        .run()
        .catch(() => {});
      failed += 1;
    }
  }

  return { date: tomorrow, sent, failed, skipped };
}

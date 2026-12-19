import { env } from "cloudflare:workers";
import { getSessionUser } from "@/lib/auth";
import {
  DEFAULT_BRAND_FONT_ID,
  isValidBrandFontId,
} from "@/lib/brand-fonts";
import {
  ensureLineReminderSchema,
  lookupCustomerLineUserId,
  sendBookingConfirmedCard,
} from "@/lib/line-reminder";

type ShopRow = {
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

const DEFAULT_OPEN_DAYS = [2, 3, 4, 5, 6, 0];
const DEFAULT_OPEN_TIME = "09:00";
const DEFAULT_CLOSE_TIME = "17:00";
const DEFAULT_SLOT_INTERVAL = 15;

const fail = (message: string, status = 400) =>
  Response.json({ error: message }, { status });

const db = () => {
  if (!env.DB) throw new Error("資料庫尚未準備完成");
  return env.DB;
};

const SCHEMA_VERSION = "v9.1";
async function ensureSchema() {
  const g = globalThis as Record<string, unknown>;
  if (g.__goodtimeSchemaVersion === SCHEMA_VERSION) return;

  await db()
    .prepare(
      "CREATE TABLE IF NOT EXISTS service_categories (id text PRIMARY KEY NOT NULL, shop_id text NOT NULL, name text NOT NULL, sort_order integer DEFAULT 0 NOT NULL)",
    )
    .run();

  const [shopsInfo, catsInfo, svcsInfo, slotsInfo] = await db().batch([
    db().prepare("PRAGMA table_info(shops)"),
    db().prepare("PRAGMA table_info(service_categories)"),
    db().prepare("PRAGMA table_info(services)"),
    db().prepare("PRAGMA table_info(slots)"),
  ]);

  const colSet = (res: { results?: unknown[] }) =>
    new Set(
      (res.results || []).map((r) => String((r as { name?: string }).name || "")),
    );

  const shopsCols = colSet(shopsInfo);
  const catsCols = colSet(catsInfo);
  const svcsCols = colSet(svcsInfo);
  const slotsCols = colSet(slotsInfo);

  const missing: string[] = [];
  const ensureCol = (
    existing: Set<string>,
    table: string,
    col: string,
    def: string,
  ) => {
    if (!existing.has(col)) {
      missing.push(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    }
  };

  ensureCol(shopsCols, "shops", "theme", "text");
  ensureCol(shopsCols, "shops", "avatar", "text");
  ensureCol(shopsCols, "shops", "open_days", "text");
  ensureCol(shopsCols, "shops", "open_time", "text");
  ensureCol(shopsCols, "shops", "close_time", "text");
  ensureCol(shopsCols, "shops", "slot_interval", "integer");
  ensureCol(shopsCols, "shops", "auto_open_enabled", "integer DEFAULT 0");
  ensureCol(shopsCols, "shops", "auto_open_day", "integer");
  ensureCol(shopsCols, "shops", "auto_open_last_month", "text");
  ensureCol(shopsCols, "shops", "min_advance_days", "integer DEFAULT 0");
  ensureCol(shopsCols, "shops", "show_price", "integer DEFAULT 1");
  ensureCol(shopsCols, "shops", "show_duration", "integer DEFAULT 1");
  ensureCol(shopsCols, "shops", "category_rules", "text");

  ensureCol(catsCols, "service_categories", "selection_mode", "text DEFAULT 'single'");
  ensureCol(catsCols, "service_categories", "is_required", "integer DEFAULT 0");
  ensureCol(catsCols, "service_categories", "note", "text");
  ensureCol(catsCols, "service_categories", "note_public", "integer DEFAULT 1");
  ensureCol(catsCols, "service_categories", "requires_category_ids", "text");
  ensureCol(catsCols, "service_categories", "deleted_at", "integer");

  ensureCol(svcsCols, "services", "category_id", "text");
  ensureCol(svcsCols, "services", "price", "integer");
  ensureCol(svcsCols, "services", "pricing_mode", "text DEFAULT 'fixed'");
  ensureCol(svcsCols, "services", "price_unit", "text");
  ensureCol(svcsCols, "services", "max_quantity", "integer DEFAULT 10");
  ensureCol(svcsCols, "services", "duration_mode", "text DEFAULT 'fixed'");
  ensureCol(svcsCols, "services", "note", "text");
  ensureCol(svcsCols, "services", "note_public", "integer DEFAULT 1");
  ensureCol(svcsCols, "services", "deleted_at", "integer");

  ensureCol(slotsCols, "slots", "manual", "integer DEFAULT 0");
  ensureCol(slotsCols, "slots", "service_ids", "text");

  for (const sql of missing) {
    try {
      await db().prepare(sql).run();
    } catch {
      // Column already exists
    }
  }
  g.__goodtimeSchemaVersion = SCHEMA_VERSION;
}

const nowLocal = () =>
  new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16);

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const validDate = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;

const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

const validHex = (c: unknown): c is string =>
  typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c.trim());

function normalizeTaiwanMobile(raw: string): string | null {
  let cleaned = raw.replace(/[\s\-()]/g, "");
  if (cleaned.startsWith("+8860")) {
    cleaned = "0" + cleaned.slice(5);
  } else if (cleaned.startsWith("+886")) {
    cleaned = "0" + cleaned.slice(4);
  }
  if (!/^09\d{8}$/.test(cleaned)) return null;
  if (/^09(\d)\1{7}$/.test(cleaned)) return null;
  if (cleaned === "0912345678" || cleaned === "0987654321") return null;
  return cleaned;
}

function timeToMinutes(t: string): number {
  const [hh, mm] = t.split(":").map(Number);
  return hh * 60 + mm;
}

function minutesToTime(mins: number): string {
  const clamped = Math.min(mins, 23 * 60 + 59);
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function parseOpenDays(raw?: string | null): number[] {
  if (!raw) return DEFAULT_OPEN_DAYS;
  try {
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return arr
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    }
  } catch {}
  return DEFAULT_OPEN_DAYS;
}

function normalizeShop(shop: ShopRow) {
  return {
    ...shop,
    open_days: shop.open_days || JSON.stringify(DEFAULT_OPEN_DAYS),
    open_time: shop.open_time || DEFAULT_OPEN_TIME,
    close_time: shop.close_time || DEFAULT_CLOSE_TIME,
    slot_interval:
      shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
        ? shop.slot_interval
        : DEFAULT_SLOT_INTERVAL,
    auto_open_enabled: shop.auto_open_enabled ? 1 : 0,
    auto_open_day:
      shop.auto_open_day && shop.auto_open_day >= 1 && shop.auto_open_day <= 31
        ? shop.auto_open_day
        : 20,
    auto_open_last_month: shop.auto_open_last_month || null,
    min_advance_days:
      typeof shop.min_advance_days === "number" &&
      Number.isInteger(shop.min_advance_days) &&
      shop.min_advance_days >= 0 &&
      shop.min_advance_days <= 30
        ? shop.min_advance_days
        : 0,
    show_price:
      shop.show_price === 0 || shop.show_price === null
        ? shop.show_price === 0
          ? 0
          : 1
        : 1,
    show_duration:
      shop.show_duration === 0 || shop.show_duration === null
        ? shop.show_duration === 0
          ? 0
          : 1
        : 1,
    category_rules: shop.category_rules || "[]",
  };
}

type ShopHoursConfig = {
  id: string;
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

async function applyMonthHoursForShop(
  shop: ShopHoursConfig,
  month: string,
  previousConfig?: {
    open_time?: string | null;
    close_time?: string | null;
    slot_interval?: number | null;
  },
): Promise<number> {
  const openDays = parseOpenDays(shop.open_days);
  const openTime = shop.open_time || DEFAULT_OPEN_TIME;
  const closeTime = shop.close_time || DEFAULT_CLOSE_TIME;
  const interval =
    shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
      ? shop.slot_interval
      : DEFAULT_SLOT_INTERVAL;
  const prevInterval =
    previousConfig?.slot_interval &&
    [15, 30, 60].includes(previousConfig.slot_interval)
      ? previousConfig.slot_interval
      : interval;
  const prevOpenTime = previousConfig?.open_time || openTime;
  const prevCloseTime = previousConfig?.close_time || closeTime;
  const prevStartMins = timeToMinutes(prevOpenTime);
  const prevEndMins = timeToMinutes(prevCloseTime);
  const prevExpectedCount =
    prevEndMins > prevStartMins
      ? Math.ceil((prevEndMins - prevStartMins) / prevInterval)
      : 0;

  const startMins = timeToMinutes(openTime);
  const endMins = timeToMinutes(closeTime);
  if (startMins >= endMins) return 0;

  const [year, mon] = month.split("-").map(Number);
  const daysInMonth = new Date(year, mon, 0).getDate();
  const nowStr = nowLocal();
  const nowTs = Date.now();

  const existingAll = await db()
    .prepare(
      "SELECT id, date, time, status, manual FROM slots WHERE shop_id = ? AND date LIKE ?",
    )
    .bind(shop.id, month + "-%")
    .all<{
      id: string;
      date: string;
      time: string;
      status: string;
      manual?: number | null;
    }>();

  const dayStats = new Map<
    string,
    {
      hasOpen: boolean;
      hasClosed: boolean;
      closedCount: number;
      occupiedCount: number;
    }
  >();
  const closedRangesByDate = new Map<string, Array<[number, number]>>();
  const existingMutable: Array<{
    id: string;
    date: string;
    time: string;
    status: string;
    manual?: number | null;
  }> = [];

  for (const row of existingAll.results) {
    const stat = dayStats.get(row.date) || {
      hasOpen: false,
      hasClosed: false,
      closedCount: 0,
      occupiedCount: 0,
    };
    if (row.status === "open") {
      stat.hasOpen = true;
      existingMutable.push(row);
    } else if (row.status === "closed") {
      stat.hasClosed = true;
      stat.closedCount += 1;
      existingMutable.push(row);
      const cStart = timeToMinutes(row.time);
      const alignedToPrev =
        (((cStart - prevStartMins) % prevInterval) + prevInterval) %
          prevInterval ===
        0;
      const alignedToNew =
        (((cStart - startMins) % interval) + interval) % interval === 0;
      if (alignedToPrev || alignedToNew) {
        const span =
          alignedToNew && prevInterval === interval ? interval : prevInterval;
        const list = closedRangesByDate.get(row.date) || [];
        list.push([cStart, cStart + span]);
        closedRangesByDate.set(row.date, list);
      }
    } else {
      stat.occupiedCount += 1;
    }
    dayStats.set(row.date, stat);
  }

  const times: string[] = [];
  for (let m = startMins; m < endMins; m += interval) {
    times.push(minutesToTime(m));
  }

  const minFullClosedCount = Math.min(
    times.length,
    prevExpectedCount || times.length,
  );
  const fullClosedDays = new Set<string>();
  for (const [dateStr, stat] of dayStats.entries()) {
    if (
      stat.hasClosed &&
      !stat.hasOpen &&
      stat.closedCount + stat.occupiedCount >= minFullClosedCount
    ) {
      fullClosedDays.add(dateStr);
    }
  }

  const stmts = [];

  // Remove stale open/closed slots that are now off-day, outside hours, or off-grid.
  // Preserves manual open slots (overtime / special off-day openings) as long as they align with the interval,
  // and never touches booked, pending, or blocked slots.
  for (const row of existingMutable) {
    const [ry, rm, rd] = row.date.split("-").map(Number);
    const dayOfWeek = new Date(ry, rm - 1, rd).getDay();
    const tMins = timeToMinutes(row.time);
    const outsideHours = tMins < startMins || tMins >= endMins;
    const offGrid =
      (((tMins - startMins) % interval) + interval) % interval !== 0;
    const isManualOpen = row.manual === 1 && row.status === "open";
    if (
      offGrid ||
      (!isManualOpen && (!openDays.includes(dayOfWeek) || outsideHours))
    ) {
      stmts.push(
        db()
          .prepare(
            "DELETE FROM slots WHERE id = ? AND shop_id = ? AND status IN ('open', 'closed')",
          )
          .bind(row.id, shop.id),
      );
    }
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(year, mon - 1, day);
    if (!openDays.includes(dt.getDay())) continue;
    const dateStr = `${month}-${String(day).padStart(2, "0")}`;
    if (fullClosedDays.has(dateStr)) continue;
    const closedRanges = closedRangesByDate.get(dateStr) || [];

    for (const t of times) {
      if (`${dateStr}T${t}` <= nowStr) continue;
      const tMins = timeToMinutes(t);
      const inClosedRange = closedRanges.some(
        ([cStart, cEnd]) => tMins >= cStart && tMins < cEnd,
      );
      if (inClosedRange) continue;

      stmts.push(
        db()
          .prepare(
            "INSERT OR IGNORE INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'open', 0, ?)",
          )
          .bind(crypto.randomUUID(), shop.id, dateStr, t, nowTs),
      );
    }
  }

  const CHUNK_SIZE = 80;
  for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
    await db().batch(stmts.slice(i, i + CHUNK_SIZE));
  }
  return stmts.length;
}

async function maybeAutoOpenNextMonth(shop: ShopHoursConfig): Promise<string | null> {
  if (!shop.auto_open_enabled) return shop.auto_open_last_month || null;
  const configuredDay =
    shop.auto_open_day && shop.auto_open_day >= 1 && shop.auto_open_day <= 31
      ? shop.auto_open_day
      : 20;

  const today = nowLocal().slice(0, 10);
  const [curYear, curMon, curDay] = today.split("-").map(Number);
  const daysInCurMonth = new Date(curYear, curMon, 0).getDate();
  const triggerDay = Math.min(configuredDay, daysInCurMonth);

  if (curDay < triggerDay) return shop.auto_open_last_month || null;

  const nextDt = new Date(curYear, curMon, 1);
  const nextMonth = `${nextDt.getFullYear()}-${String(nextDt.getMonth() + 1).padStart(2, "0")}`;

  if (shop.auto_open_last_month === nextMonth) {
    return nextMonth;
  }

  await applyMonthHoursForShop(shop, nextMonth);
  await db()
    .prepare("UPDATE shops SET auto_open_last_month = ? WHERE id = ?")
    .bind(nextMonth, shop.id)
    .run();
  return nextMonth;
}

export async function GET(req: Request) {
  try {
    await ensureSchema();
    const u = new URL(req.url);
    const id = u.searchParams.get("shop");
    const month = u.searchParams.get("month");

    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return fail("月份格式不正確");
    }

    let shop: ShopRow | null = null;
    let owner = false;

    const shopCols =
      "id, name, description, theme, avatar, open_days, open_time, close_time, slot_interval, auto_open_enabled, auto_open_day, auto_open_last_month, min_advance_days, show_price, show_duration, category_rules";

    if (id) {
      shop = await db()
        .prepare(`SELECT ${shopCols} FROM shops WHERE id = ?`)
        .bind(id)
        .first<ShopRow>();
    } else {
      const user = await getSessionUser();
      if (!user) return fail("請先登入", 401);

      shop = await db()
        .prepare(`SELECT ${shopCols} FROM shops WHERE owner = ?`)
        .bind(user.userId)
        .first<ShopRow>();
      owner = true;
    }

    if (!shop) {
      return Response.json(
        { shop: null, slots: [], categories: [], services: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const nextLastMonth = await maybeAutoOpenNextMonth(shop);
    if (nextLastMonth) {
      shop.auto_open_last_month = nextLastMonth;
    }

    const columns = owner ? "*" : "id, shop_id, date, time, status";
    const statusFilter = owner ? "status != 'blocked'" : "status = 'open'";
    const rows = await db()
      .prepare(
        `SELECT ${columns} FROM slots WHERE shop_id = ? AND date LIKE ? AND ${statusFilter} ORDER BY date, time`,
      )
      .bind(shop.id, month + "-%")
      .all();

    const categoryRows = await db()
      .prepare(
        "SELECT id, shop_id, name, sort_order, selection_mode, is_required, note, note_public, requires_category_ids FROM service_categories WHERE shop_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, id ASC",
      )
      .bind(shop.id)
      .all<Record<string, unknown>>();

    const serviceRows = await db()
      .prepare(
        "SELECT id, shop_id, category_id, name, duration_minutes, price, sort_order, pricing_mode, price_unit, max_quantity, duration_mode, note, note_public FROM services WHERE shop_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, id ASC",
      )
      .bind(shop.id)
      .all<Record<string, unknown>>();

    const safeCategories = categoryRows.results.map((c) => ({
      ...c,
      selection_mode: c.selection_mode === "multiple" ? "multiple" : "single",
      is_required: c.is_required ? 1 : 0,
      note_public: c.note_public === 0 ? 0 : 1,
      note: !owner && c.note_public === 0 ? null : (c.note ?? null),
      requires_category_ids: c.requires_category_ids ?? "[]",
    }));

    const safeServices = serviceRows.results.map((s) => ({
      ...s,
      pricing_mode: s.pricing_mode === "quantity" ? "quantity" : "fixed",
      price_unit: s.price_unit ?? null,
      max_quantity:
        typeof s.max_quantity === "number" && s.max_quantity >= 1
          ? s.max_quantity
          : 10,
      duration_mode: s.duration_mode === "per_unit" ? "per_unit" : "fixed",
      note_public: s.note_public === 0 ? 0 : 1,
      note: !owner && s.note_public === 0 ? null : (s.note ?? null),
    }));

    return Response.json(
      {
        shop: normalizeShop(shop),
        slots: rows.results,
        categories: safeCategories,
        services: safeServices,
        serverTime: nowLocal(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    console.error(e);
    return fail("讀取失敗，請稍後重試", 500);
  }
}

export async function POST(req: Request) {
  try {
    await ensureSchema();
    const origin = req.headers.get("origin");
    if (origin && origin !== new URL(req.url).origin) {
      return fail("來源不符", 403);
    }

    if (!req.headers.get("content-type")?.includes("application/json")) {
      return fail("請使用 JSON");
    }

    const raw = await req.text();
    if (raw.length > 250000) return fail("資料過長，請選擇較小的圖片");
    const b = JSON.parse(raw);

    // Customer booking action (no login required)
    if (b.action === "book") {
      const name = String(b.name || "").trim();
      const rawPhone = String(b.phone || "").trim();
      const note = String(b.note || "").trim();
      const serviceId = b.serviceId ? String(b.serviceId).trim() : "";

      if (!name || name.length > 40) {
        return fail("請填寫您的名字或稱呼（限 40 字內）");
      }
      const phone = normalizeTaiwanMobile(rawPhone);
      if (!phone) {
        return fail("請輸入正確的手機號碼（例如 0912345678）");
      }
      if (note.length > 500) {
        return fail("備註限 500 字內");
      }

      const shopId = String(b.shopId || "");
      const slotId = String(b.slotId || "");

      const shopRow = await db()
        .prepare(
          "SELECT id, slot_interval, min_advance_days, category_rules FROM shops WHERE id = ?",
        )
        .bind(shopId)
        .first<{
          id: string;
          slot_interval?: number | null;
          min_advance_days?: number | null;
          category_rules?: string | null;
        }>();
      if (!shopRow) {
        return fail("找不到這間工作室", 404);
      }
      const interval =
        shopRow.slot_interval && [15, 30, 60].includes(shopRow.slot_interval)
          ? shopRow.slot_interval
          : DEFAULT_SLOT_INTERVAL;
      const minAdvanceDays =
        typeof shopRow.min_advance_days === "number" &&
        Number.isInteger(shopRow.min_advance_days) &&
        shopRow.min_advance_days > 0 &&
        shopRow.min_advance_days <= 30
          ? shopRow.min_advance_days
          : 0;

      const activeCatsRes = await db()
        .prepare(
          "SELECT id, name, selection_mode, is_required, requires_category_ids FROM service_categories WHERE shop_id = ? AND deleted_at IS NULL",
        )
        .bind(shopId)
        .all<{
          id: string;
          name: string;
          selection_mode?: string | null;
          is_required?: number | null;
          requires_category_ids?: string | null;
        }>();
      const activeServicesRes = await db()
        .prepare(
          "SELECT id, category_id, name, duration_minutes, price, pricing_mode, price_unit, max_quantity, duration_mode FROM services WHERE shop_id = ? AND deleted_at IS NULL",
        )
        .bind(shopId)
        .all<{
          id: string;
          category_id?: string | null;
          name: string;
          duration_minutes: number;
          price?: number | null;
          pricing_mode?: string | null;
          price_unit?: string | null;
          max_quantity?: number | null;
          duration_mode?: string | null;
        }>();

      const activeCats = activeCatsRes.results;
      const activeServices = activeServicesRes.results;
      const svcMap = new Map(activeServices.map((s) => [s.id, s]));
      const catMap = new Map(activeCats.map((c) => [c.id, c]));

      const rawSelected = Array.isArray(b.selectedServices)
        ? b.selectedServices
        : serviceId
          ? [{ id: serviceId, quantity: 1 }]
          : [];

      const dedupedQty = new Map<string, number>();
      for (const entry of rawSelected) {
        if (!entry || typeof entry !== "object") continue;
        const sid = typeof entry.id === "string" ? entry.id.trim() : "";
        const qty = Number(entry.quantity ?? 1);
        if (!sid || !Number.isInteger(qty) || qty < 1) continue;
        if (!dedupedQty.has(sid)) {
          dedupedQty.set(sid, qty);
        }
      }

      type BookedServiceSnapshot = {
        id: string;
        category_id: string | null;
        name: string;
        quantity: number;
        price: number | null;
        pricing_mode: "fixed" | "quantity";
        price_unit: string | null;
        duration_minutes: number;
        duration_mode: "fixed" | "per_unit";
      };

      const bookedSnapshots: BookedServiceSnapshot[] = [];
      let durationMinutes = 0;

      if (activeServices.length > 0) {
        if (dedupedQty.size === 0) {
          return fail("請至少選擇一個預約服務項目");
        }

        const countByCat = new Map<string, number>();
        for (const [sid, qty] of dedupedQty.entries()) {
          const svc = svcMap.get(sid);
          if (!svc) {
            return fail("所選的預約項目不存在或已下架，請重新整理頁面");
          }
          const pricingMode =
            svc.pricing_mode === "quantity" ? "quantity" : "fixed";
          const maxQty =
            svc.max_quantity && svc.max_quantity >= 1 ? svc.max_quantity : 10;
          if (pricingMode === "fixed" && qty !== 1) {
            return fail(`「${svc.name}」為單次計價項目，不可重複計費`);
          }
          if (pricingMode === "quantity" && qty > maxQty) {
            return fail(`「${svc.name}」最多可選擇 ${maxQty} ${svc.price_unit || "個"}`);
          }
          const durationMode =
            pricingMode === "quantity" && svc.duration_mode === "per_unit"
              ? "per_unit"
              : "fixed";
          const itemDuration =
            durationMode === "per_unit"
              ? svc.duration_minutes * qty
              : svc.duration_minutes;
          durationMinutes += itemDuration;

          const cid = svc.category_id || "";
          if (cid) {
            countByCat.set(cid, (countByCat.get(cid) || 0) + 1);
          }

          bookedSnapshots.push({
            id: svc.id,
            category_id: svc.category_id ?? null,
            name: svc.name,
            quantity: qty,
            price: svc.price ?? null,
            pricing_mode: pricingMode,
            price_unit: svc.price_unit ?? null,
            duration_minutes: svc.duration_minutes,
            duration_mode: durationMode,
          });
        }

        // Parse & validate cross-category rules
        let parsedRules: {
          id: string;
          name: string;
          category_ids: string[];
          required: boolean;
        }[] = [];
        try {
          const rawRules = JSON.parse(shopRow.category_rules || "[]");
          if (Array.isArray(rawRules)) {
            parsedRules = rawRules.filter(
              (r) =>
                r &&
                typeof r === "object" &&
                Array.isArray(r.category_ids) &&
                r.category_ids.length >= 2,
            );
          }
        } catch {}

        const ruledCatIds = new Set<string>();
        for (const rule of parsedRules) {
          let groupTotal = 0;
          for (const cid of rule.category_ids) {
            if (!catMap.has(cid)) continue;
            ruledCatIds.add(cid);
            groupTotal += countByCat.get(cid) || 0;
          }
          if (groupTotal > 1) {
            return fail(`「${rule.name || "跨類別限制"}」合計最多只能選擇一個項目`);
          }
          if (rule.required && groupTotal === 0) {
            return fail(`請從「${rule.name || "必選群組"}」中選擇一項服務`);
          }
        }

        // Validate independent categories
        for (const cat of activeCats) {
          if (ruledCatIds.has(cat.id)) continue;
          const cnt = countByCat.get(cat.id) || 0;
          if (cat.selection_mode !== "multiple" && cnt > 1) {
            return fail(`「${cat.name}」最多只能選擇一個項目`);
          }
          if (cat.is_required && cnt === 0) {
            return fail(`請先選擇「${cat.name}」的服務項目`);
          }
        }

        // Validate category compatibility (requires_category_ids)
        for (const snap of bookedSnapshots) {
          if (!snap.category_id) continue;
          const cat = catMap.get(snap.category_id);
          if (!cat || !cat.requires_category_ids) continue;
          try {
            const reqIds = JSON.parse(cat.requires_category_ids);
            if (Array.isArray(reqIds) && reqIds.length > 0) {
              const validReqIds = reqIds.filter(
                (id: unknown): id is string =>
                  typeof id === "string" && catMap.has(id),
              );
              if (
                validReqIds.length > 0 &&
                !validReqIds.some((rid) => (countByCat.get(rid) || 0) > 0)
              ) {
                return fail(`「${snap.name}」須先選擇適用的主要服務項目`);
              }
            }
          } catch {}
        }

        if (durationMinutes <= 0) {
          return fail("所選項目總時長尚未設定，無法計算預約空檔，請加選主要服務");
        }
      }

      const primaryServiceId = bookedSnapshots[0]?.id || serviceId || null;
      const serviceIdsJson = bookedSnapshots.length
        ? JSON.stringify(bookedSnapshots)
        : null;

      const targetSlot = await db()
        .prepare(
          "SELECT id, date, time FROM slots WHERE id = ? AND shop_id = ? AND status = 'open'",
        )
        .bind(slotId, shopId)
        .first<{ id: string; date: string; time: string }>();

      if (!targetSlot) {
        return fail("這個時段剛被預約、已關閉或已過期，請選其他時間", 409);
      }

      if (minAdvanceDays > 0) {
        const minBookableDate = addDaysToDateStr(
          nowLocal().slice(0, 10),
          minAdvanceDays,
        );
        if (targetSlot.date < minBookableDate) {
          const shortDate = `${Number(minBookableDate.slice(5, 7))}/${Number(minBookableDate.slice(8))}`;
          return fail(
            `此工作室需提前 ${minAdvanceDays} 天預約，最早可預約 ${shortDate} 起`,
            409,
          );
        }
      }

      const startMins = timeToMinutes(targetSlot.time);
      const endMins = startMins + durationMinutes;
      if (durationMinutes > 0 && endMins > 24 * 60) {
        return fail("這個時段會超過當日營業時間，請選擇較早的時間", 409);
      }
      const endTime =
        endMins === 24 * 60 ? "24:00" : minutesToTime(endMins);

      // Verify every required interval step in [startMins, endMins) is open and no non-open slot overlaps
      if (durationMinutes > interval) {
        const daySlots = await db()
          .prepare(
            "SELECT time, status FROM slots WHERE shop_id = ? AND date = ? AND time >= ? AND time < ?",
          )
          .bind(shopId, targetSlot.date, targetSlot.time, endTime)
          .all<{ time: string; status: string }>();

        const slotMap = new Map(
          daySlots.results.map((row) => [row.time, row.status]),
        );

        for (const row of daySlots.results) {
          if (row.status !== "open") {
            return fail("此時段與其他預約或未開放時段重疊，請改選其他時間", 409);
          }
        }

        for (let m = startMins; m < endMins; m += interval) {
          const t = minutesToTime(m);
          if (slotMap.get(t) !== "open") {
            return fail("此服務所需時間超過可預約範圍，請改選其他時間", 409);
          }
        }
      }

      await ensureLineReminderSchema(db());
      const matchedLineUserId = await lookupCustomerLineUserId(
        db(),
        shopId,
        phone,
        name,
      );

      const booking = crypto.randomUUID();
      const nowTs = Date.now();
      const r = await db()
        .prepare(
          "UPDATE slots SET status = 'pending', customer = ?, phone = ?, note = ?, booking_id = ?, service_id = ?, service_ids = ?, line_user_id = ?, reminded_at = NULL, updated = ? WHERE id = ? AND shop_id = ? AND status = 'open' AND date || 'T' || time > ?",
        )
        .bind(
          name,
          phone || null,
          note || null,
          booking,
          primaryServiceId,
          serviceIdsJson,
          matchedLineUserId,
          nowTs,
          slotId,
          shopId,
          nowLocal(),
        )
        .run();

      if (!r.meta.changes) {
        return fail("這個時段剛被預約、已關閉或已過期，請選其他時間", 409);
      }

      if (durationMinutes > 0) {
        await db()
          .prepare(
            "UPDATE slots SET status = 'blocked', blocked_by_slot_id = ?, updated = ? WHERE shop_id = ? AND date = ? AND status = 'open' AND time > ? AND time < ?",
          )
          .bind(slotId, nowTs, shopId, targetSlot.date, targetSlot.time, endTime)
          .run();
      }

      return Response.json({
        ok: true,
        bookingId: booking,
        lineLinked: Boolean(matchedLineUserId),
      });
    }

    // Studio owner actions (requires admin login)
    const user = await getSessionUser();
    if (!user) return fail("請先登入管理員帳號", 401);

    if (b.action === "create") {
      const name = String(b.name || "").trim();
      if (!name || name.length > 50) return fail("店名限 1–50 字");

      await db()
        .prepare(
          "INSERT OR IGNORE INTO shops (id, owner, name, description, open_days, open_time, close_time, slot_interval) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          crypto.randomUUID(),
          user.userId,
          name,
          "讓每一次相遇，都有剛剛好的時間。",
          JSON.stringify(DEFAULT_OPEN_DAYS),
          DEFAULT_OPEN_TIME,
          DEFAULT_CLOSE_TIME,
          DEFAULT_SLOT_INTERVAL,
        )
        .run();

      return Response.json({ ok: true });
    }

    const shop = await db()
      .prepare(
        "SELECT id, name, theme, open_days, open_time, close_time, slot_interval, auto_open_enabled, auto_open_day, auto_open_last_month, min_advance_days FROM shops WHERE owner = ?",
      )
      .bind(user.userId)
      .first<ShopHoursConfig & { name?: string | null; theme?: string | null }>();

    if (!shop) return fail("請先建立工作室", 404);

    if (b.action === "settings") {
      const name = String(b.name || "").trim();
      if (!name || name.length > 50) {
        return fail("店名限 1–50 字");
      }
      const hasAvatarField = Object.prototype.hasOwnProperty.call(b, "avatar");
      if (hasAvatarField) {
        let nextAvatar: string | null = null;
        if (b.avatar !== null && b.avatar !== "") {
          if (
            typeof b.avatar !== "string" ||
            !/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(
              b.avatar,
            ) ||
            b.avatar.length > 160000
          ) {
            return fail("頭貼圖片格式不符或檔案過大");
          }
          nextAvatar = b.avatar;
        }
        await db()
          .prepare("UPDATE shops SET name = ?, avatar = ? WHERE id = ?")
          .bind(name, nextAvatar, shop.id)
          .run();
      } else {
        await db()
          .prepare("UPDATE shops SET name = ? WHERE id = ?")
          .bind(name, shop.id)
          .run();
      }
      return Response.json({ ok: true });
    }

    if (b.action === "save_hours") {
      const rawDays = Array.isArray(b.open_days) ? b.open_days : [];
      const openDays = [
        ...new Set(
          rawDays
            .map(Number)
            .filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6),
        ),
      ];
      if (!openDays.length) {
        return fail("請至少勾選一天營業日");
      }

      const openTime = String(b.open_time || "");
      const closeTime = String(b.close_time || "");
      if (!validTime(openTime) || !validTime(closeTime)) {
        return fail("營業時間格式不正確");
      }
      if (timeToMinutes(openTime) >= timeToMinutes(closeTime)) {
        return fail("打烊時間必須晚於開始時間");
      }

      const interval = Number(b.slot_interval);
      if (![15, 30, 60].includes(interval)) {
        return fail("時段間隔僅支援 15、30 或 60 分鐘");
      }

      const previousConfig = {
        open_time: shop.open_time,
        close_time: shop.close_time,
        slot_interval: shop.slot_interval,
      };
      const openDaysJson = JSON.stringify(openDays);

      await db()
        .prepare(
          "UPDATE shops SET open_days = ?, open_time = ?, close_time = ?, slot_interval = ? WHERE id = ?",
        )
        .bind(openDaysJson, openTime, closeTime, interval, shop.id)
        .run();

      const currentMonth = nowLocal().slice(0, 7);
      const openedMonths = await db()
        .prepare(
          "SELECT DISTINCT substr(date, 1, 7) AS m FROM slots WHERE shop_id = ? AND date >= ?",
        )
        .bind(shop.id, `${currentMonth}-01`)
        .all<{ m: string }>();

      const updatedShop: ShopHoursConfig = {
        ...shop,
        open_days: openDaysJson,
        open_time: openTime,
        close_time: closeTime,
        slot_interval: interval,
      };

      for (const row of openedMonths.results) {
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(row.m)) {
          await applyMonthHoursForShop(updatedShop, row.m, previousConfig);
        }
      }

      return Response.json({ ok: true });
    }

    if (b.action === "save_auto_open") {
      const enabled = !!b.auto_open_enabled;
      const day = Number(b.auto_open_day);
      if (!Number.isInteger(day) || day < 1 || day > 31) {
        return fail("自動開放日期需介於 1～31 號之間");
      }

      const hasMinAdvance = Object.prototype.hasOwnProperty.call(
        b,
        "min_advance_days",
      );
      const minAdvanceDays = hasMinAdvance
        ? Number(b.min_advance_days)
        : shop.min_advance_days || 0;
      if (
        !Number.isInteger(minAdvanceDays) ||
        minAdvanceDays < 0 ||
        minAdvanceDays > 30
      ) {
        return fail("提前預約天數需介於 0～30 天之間");
      }

      await db()
        .prepare(
          "UPDATE shops SET auto_open_enabled = ?, auto_open_day = ?, min_advance_days = ? WHERE id = ?",
        )
        .bind(enabled ? 1 : 0, day, minAdvanceDays, shop.id)
        .run();

      if (enabled) {
        await maybeAutoOpenNextMonth({
          ...shop,
          auto_open_enabled: 1,
          auto_open_day: day,
          min_advance_days: minAdvanceDays,
        });
      }

      return Response.json({ ok: true });
    }

    if (b.action === "apply_month_hours") {
      const month = String(b.month || "");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        return fail("月份格式不正確");
      }

      const openTime = shop.open_time || DEFAULT_OPEN_TIME;
      const closeTime = shop.close_time || DEFAULT_CLOSE_TIME;
      if (timeToMinutes(openTime) >= timeToMinutes(closeTime)) {
        return fail("請先設定正確的營業時間");
      }

      const count = await applyMonthHoursForShop(shop, month);
      return Response.json({ ok: true, count });
    }

    if (b.action === "save_services") {
      const ownedCatRows = await db()
        .prepare("SELECT id FROM service_categories WHERE shop_id = ?")
        .bind(shop.id)
        .all<{ id: string }>();
      const ownedCatIds = new Set(ownedCatRows.results.map((r) => r.id));

      const ownedServiceRows = await db()
        .prepare("SELECT id FROM services WHERE shop_id = ?")
        .bind(shop.id)
        .all<{ id: string }>();
      const ownedServiceIds = new Set(ownedServiceRows.results.map((r) => r.id));

      const rawCats = Array.isArray(b.categories) ? b.categories : [];
      const cleanedCats: {
        id: string;
        name: string;
        selection_mode: "single" | "multiple";
        is_required: number;
        note: string | null;
        note_public: number;
        raw_requires: string[];
        requires_category_ids: string;
      }[] = [];
      const catIdSet = new Set<string>();
      const catIdMap = new Map<string, string>();

      for (const c of rawCats) {
        if (!c || typeof c !== "object") continue;
        const name = String(c.name || "").trim();
        if (!name) continue;
        if (name.length > 40) return fail("類別名稱限 40 字內");
        const rawNote = typeof c.note === "string" ? c.note.trim() : "";
        if (rawNote.length > 500) return fail("類別備註限 500 字內");
        const rawId = typeof c.id === "string" ? c.id.trim() : "";
        const id =
          rawId && ownedCatIds.has(rawId) && !catIdSet.has(rawId)
            ? rawId
            : crypto.randomUUID();
        catIdSet.add(id);
        if (rawId && !catIdMap.has(rawId)) {
          catIdMap.set(rawId, id);
        }
        cleanedCats.push({
          id,
          name,
          selection_mode:
            c.selection_mode === "multiple" ? "multiple" : "single",
          is_required: c.is_required ? 1 : 0,
          note: rawNote || null,
          note_public: c.note_public === false || c.note_public === 0 ? 0 : 1,
          raw_requires: Array.isArray(c.requires_category_ids)
            ? c.requires_category_ids.filter(
                (x: unknown): x is string => typeof x === "string",
              )
            : [],
          requires_category_ids: "[]",
        });
      }

      for (const c of cleanedCats) {
        const mappedReqs = [
          ...new Set(
            c.raw_requires
              .map((rid) => catIdMap.get(rid.trim()) || "")
              .filter((rid) => rid && rid !== c.id),
          ),
        ];
        c.requires_category_ids = JSON.stringify(mappedReqs);
      }

      if (!cleanedCats.length) {
        return fail("請至少建立一個服務類別");
      }
      if (cleanedCats.length > 20) {
        return fail("類別數量上限為 20 個");
      }

      const rawRules = Array.isArray(b.category_rules) ? b.category_rules : [];
      const cleanedRules: {
        id: string;
        name: string;
        category_ids: string[];
        required: boolean;
      }[] = [];
      const usedRuleCatIds = new Set<string>();

      for (const r of rawRules) {
        if (!r || typeof r !== "object") continue;
        const ruleName = String(r.name || "").trim();
        if (!ruleName) {
          return fail("請填寫跨類別選擇限制的名稱");
        }
        if (ruleName.length > 30) {
          return fail("限制名稱限 30 字內");
        }
        const rawCatIds = Array.isArray(r.category_ids) ? r.category_ids : [];
        const mappedIds: string[] = [];
        for (const cid of rawCatIds) {
          const str = typeof cid === "string" ? cid.trim() : "";
          const resolved = (str && catIdMap.get(str)) || "";
          if (resolved && !mappedIds.includes(resolved)) {
            if (usedRuleCatIds.has(resolved)) {
              return fail("每個服務類別最多只能加入一組跨類別選擇限制");
            }
            usedRuleCatIds.add(resolved);
            mappedIds.push(resolved);
          }
        }
        if (mappedIds.length < 2) {
          return fail(`「${ruleName}」至少須包含兩個服務類別`);
        }
        const rawRuleId = typeof r.id === "string" ? r.id.trim() : "";
        cleanedRules.push({
          id: rawRuleId || crypto.randomUUID(),
          name: ruleName,
          category_ids: mappedIds,
          required: Boolean(r.required),
        });
      }

      const rawList = Array.isArray(b.services) ? b.services : [];
      const cleanedServices: {
        id: string;
        category_id: string;
        name: string;
        duration_minutes: number;
        price: number | null;
        pricing_mode: "fixed" | "quantity";
        price_unit: string | null;
        max_quantity: number;
        duration_mode: "fixed" | "per_unit";
        note: string | null;
        note_public: number;
      }[] = [];
      const svcIdSet = new Set<string>();

      for (const item of rawList) {
        if (!item || typeof item !== "object") continue;
        const name = String(item.name || "").trim();
        const duration = Number(item.duration_minutes);
        if (!name) continue;
        if (name.length > 50) return fail("項目名稱限 50 字內");
        if (
          !Number.isInteger(duration) ||
          duration < 0 ||
          duration > 720
        ) {
          return fail("項目時間需為 0～720 分鐘的整數");
        }
        const rawCatId =
          typeof item.category_id === "string" ? item.category_id.trim() : "";
        const categoryId =
          (rawCatId && catIdMap.get(rawCatId)) || cleanedCats[0].id;

        let price: number | null = null;
        if (
          item.price !== null &&
          item.price !== undefined &&
          String(item.price).trim() !== ""
        ) {
          const parsedPrice = Number(item.price);
          if (
            !Number.isInteger(parsedPrice) ||
            parsedPrice < 0 ||
            parsedPrice > 999999
          ) {
            return fail("價格需為 0～999,999 的整數");
          }
          price = parsedPrice;
        }

        const pricingMode =
          item.pricing_mode === "quantity" ? "quantity" : "fixed";
        const priceUnit =
          typeof item.price_unit === "string" ? item.price_unit.trim() : "";
        if (pricingMode === "quantity") {
          if (!priceUnit) {
            return fail(`「${name}」選擇依數量計價時，請填寫計價單位`);
          }
          if (priceUnit.length > 12) {
            return fail("計價單位限 12 字內");
          }
        }
        const parsedMaxQty =
          item.max_quantity !== undefined && item.max_quantity !== null
            ? Number(item.max_quantity)
            : 10;
        if (
          pricingMode === "quantity" &&
          (!Number.isInteger(parsedMaxQty) ||
            parsedMaxQty < 1 ||
            parsedMaxQty > 99)
        ) {
          return fail(`「${name}」的數量上限需為 1～99 的整數`);
        }
        const maxQuantity =
          pricingMode === "quantity" ? parsedMaxQty : 10;
        const durationMode =
          pricingMode === "quantity" && item.duration_mode === "per_unit"
            ? "per_unit"
            : "fixed";

        const rawSvcNote = typeof item.note === "string" ? item.note.trim() : "";
        if (rawSvcNote.length > 500) {
          return fail("項目備註限 500 字內");
        }

        const rawSvcId = typeof item.id === "string" ? item.id.trim() : "";
        const svcId =
          rawSvcId && ownedServiceIds.has(rawSvcId) && !svcIdSet.has(rawSvcId)
            ? rawSvcId
            : crypto.randomUUID();
        svcIdSet.add(svcId);

        cleanedServices.push({
          id: svcId,
          category_id: categoryId,
          name,
          duration_minutes: duration,
          price,
          pricing_mode: pricingMode,
          price_unit: pricingMode === "quantity" ? priceUnit : null,
          max_quantity: maxQuantity,
          duration_mode: durationMode,
          note: rawSvcNote || null,
          note_public:
            item.note_public === false || item.note_public === 0 ? 0 : 1,
        });
      }

      if (!cleanedServices.length) {
        return fail("請至少新增一個服務項目");
      }
      if (cleanedServices.length > 60) {
        return fail("項目數量上限為 60 個");
      }

      const showPrice =
        b.show_price === false || b.show_price === 0 ? 0 : 1;
      const showDuration =
        b.show_duration === false || b.show_duration === 0 ? 0 : 1;
      const nowTs = Date.now();

      const keptCatIds = new Set(cleanedCats.map((c) => c.id));
      const removedCatIds = [...ownedCatIds].filter((id) => !keptCatIds.has(id));
      const keptSvcIds = new Set(cleanedServices.map((s) => s.id));
      const removedSvcIds = [...ownedServiceIds].filter(
        (id) => !keptSvcIds.has(id),
      );

      const batchStmts = [
        db()
          .prepare(
            "UPDATE shops SET show_price = ?, show_duration = ?, category_rules = ? WHERE id = ?",
          )
          .bind(
            showPrice,
            showDuration,
            JSON.stringify(cleanedRules),
            shop.id,
          ),
        ...removedCatIds.map((id) =>
          db()
            .prepare(
              "UPDATE service_categories SET deleted_at = ? WHERE id = ? AND shop_id = ? AND deleted_at IS NULL",
            )
            .bind(nowTs, id, shop.id),
        ),
        ...cleanedCats.map((c, idx) =>
          db()
            .prepare(
              "INSERT INTO service_categories (id, shop_id, name, sort_order, selection_mode, is_required, note, note_public, requires_category_ids, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order, selection_mode = excluded.selection_mode, is_required = excluded.is_required, note = excluded.note, note_public = excluded.note_public, requires_category_ids = excluded.requires_category_ids, deleted_at = NULL",
            )
            .bind(
              c.id,
              shop.id,
              c.name,
              idx,
              c.selection_mode,
              c.is_required,
              c.note,
              c.note_public,
              c.requires_category_ids,
            ),
        ),
        ...removedSvcIds.map((id) =>
          db()
            .prepare(
              "UPDATE services SET deleted_at = ? WHERE id = ? AND shop_id = ? AND deleted_at IS NULL",
            )
            .bind(nowTs, id, shop.id),
        ),
        ...cleanedServices.map((s, idx) =>
          db()
            .prepare(
              "INSERT INTO services (id, shop_id, category_id, name, duration_minutes, price, sort_order, pricing_mode, price_unit, max_quantity, duration_mode, note, note_public, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO UPDATE SET category_id = excluded.category_id, name = excluded.name, duration_minutes = excluded.duration_minutes, price = excluded.price, sort_order = excluded.sort_order, pricing_mode = excluded.pricing_mode, price_unit = excluded.price_unit, max_quantity = excluded.max_quantity, duration_mode = excluded.duration_mode, note = excluded.note, note_public = excluded.note_public, deleted_at = NULL",
            )
            .bind(
              s.id,
              shop.id,
              s.category_id,
              s.name,
              s.duration_minutes,
              s.price,
              idx,
              s.pricing_mode,
              s.price_unit,
              s.max_quantity,
              s.duration_mode,
              s.note,
              s.note_public,
            ),
        ),
      ];

      const CHUNK_SIZE = 80;
      for (let i = 0; i < batchStmts.length; i += CHUNK_SIZE) {
        await db().batch(batchStmts.slice(i, i + CHUNK_SIZE));
      }

      return Response.json({ ok: true });
    }

    if (b.action === "theme") {
      const t = b.theme;
      if (
        !t ||
        typeof t !== "object" ||
        !validHex(t.primary) ||
        !validHex(t.accent) ||
        !validHex(t.bg)
      ) {
        return fail("請提供有效的 HEX 顏色格式（#RRGGBB）");
      }
      if (t.font !== undefined && !isValidBrandFontId(t.font)) {
        return fail("不支援的字體選項");
      }
      const themeJson = JSON.stringify({
        primary: t.primary.toLowerCase(),
        accent: t.accent.toLowerCase(),
        bg: t.bg.toLowerCase(),
        font: isValidBrandFontId(t.font) ? t.font : DEFAULT_BRAND_FONT_ID,
      });
      await db()
        .prepare("UPDATE shops SET theme = ? WHERE id = ?")
        .bind(themeJson, shop.id)
        .run();
      return Response.json({ ok: true, theme: themeJson });
    }

    if (b.action === "add") {
      const date = String(b.date || "");
      if (!validDate(date)) return fail("日期不正確");

      const times = [
        ...new Set<string>(Array.isArray(b.times) ? b.times : []),
      ];
      if (!times.length || times.length > 48) {
        return fail("請輸入 1–48 個時間");
      }
      if (
        times.some(
          (t) => !validTime(t) || date + "T" + t <= nowLocal(),
        )
      ) {
        return fail("請選擇未來的有效時間");
      }

      const nowTs = Date.now();
      await db().batch(
        times.map((t) =>
          db()
            .prepare(
              "INSERT INTO slots (id, shop_id, date, time, status, updated) VALUES (?, ?, ?, ?, 'open', ?) ON CONFLICT(shop_id, date, time) DO UPDATE SET status = 'open', updated = excluded.updated WHERE slots.status = 'closed'",
            )
            .bind(crypto.randomUUID(), shop.id, date, t, nowTs),
        ),
      );
      return Response.json({ ok: true });
    }

    if (b.action === "toggle_slot") {
      const slotId = String(b.slotId || "");
      const r = await db()
        .prepare(
          "UPDATE slots SET status = CASE WHEN status = 'open' THEN 'closed' ELSE 'open' END, updated = ? WHERE id = ? AND shop_id = ? AND status IN ('open', 'closed')",
        )
        .bind(Date.now(), slotId, shop.id)
        .run();

      if (!r.meta.changes) {
        return fail("時段狀態已更新，請重新整理", 409);
      }
      return Response.json({ ok: true });
    }

    if (b.action === "close_day") {
      const date = String(b.date || "");
      if (!validDate(date)) return fail("日期不正確");

      await db()
        .prepare(
          "UPDATE slots SET status = 'closed', updated = ? WHERE shop_id = ? AND date = ? AND status = 'open'",
        )
        .bind(Date.now(), shop.id, date)
        .run();

      return Response.json({ ok: true });
    }

    if (b.action === "set_day_schedule") {
      const date = String(b.date || "");
      if (!validDate(date)) return fail("日期不正確");
      const nowStr = nowLocal();
      const todayStr = nowStr.slice(0, 10);
      if (date < todayStr) {
        return fail("無法調整已過去的日期");
      }

      const mode = String(b.mode || "");
      if (!["open_all", "custom", "closed_all"].includes(mode)) {
        return fail("模式不正確");
      }

      const openTime = shop.open_time || DEFAULT_OPEN_TIME;
      const closeTime = shop.close_time || DEFAULT_CLOSE_TIME;
      const interval =
        shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
          ? shop.slot_interval
          : DEFAULT_SLOT_INTERVAL;
      const baseStartMins = timeToMinutes(openTime);
      const baseEndMins = timeToMinutes(closeTime);
      if (baseStartMins >= baseEndMins) {
        return fail("請先設定正確的預設營業時間");
      }

      const openDays = parseOpenDays(shop.open_days);
      const [dy, dm, dd] = date.split("-").map(Number);
      const isOpenDay = openDays.includes(new Date(dy, dm - 1, dd).getDay());
      const nowTs = Date.now();

      let openRanges: Array<[number, number]> = [];
      if (mode === "open_all") {
        openRanges = [[baseStartMins, baseEndMins]];
      } else if (mode === "custom") {
        const rawRanges = Array.isArray(b.ranges) ? b.ranges : [];
        if (!rawRanges.length) {
          return fail("請至少設定一個開放時段，或改選「整天休息」");
        }
        for (const r of rawRanges) {
          if (!r || typeof r !== "object") continue;
          const startStr = String(r.start || "");
          const endStr = String(r.end || "");
          if (!validTime(startStr) || !validTime(endStr)) {
            return fail("時間格式不正確");
          }
          const sMins = timeToMinutes(startStr);
          const eMins = timeToMinutes(endStr);
          if (sMins >= eMins) {
            return fail("結束時間必須晚於開始時間");
          }
          const clampedStart = Math.max(baseStartMins, sMins);
          const clampedEnd = Math.min(baseEndMins, eMins);
          if (clampedStart < clampedEnd) {
            openRanges.push([clampedStart, clampedEnd]);
          }
        }
        if (!openRanges.length) {
          return fail("請在預設營業時間內設定有效的開放時段");
        }
      }

      const stmts = [
        db()
          .prepare(
            "UPDATE slots SET status = 'closed', manual = 0, updated = ? WHERE shop_id = ? AND date = ? AND status = 'open' AND (time < ? OR time >= ?)",
          )
          .bind(nowTs, shop.id, date, openTime, closeTime),
      ];

      let futureOpenCount = 0;
      for (let m = baseStartMins; m < baseEndMins; m += interval) {
        const t = minutesToTime(m);
        const shouldBeOpen = openRanges.some(
          ([rStart, rEnd]) => m >= rStart && m < rEnd,
        );
        if (shouldBeOpen) {
          if (`${date}T${t}` <= nowStr) {
            continue;
          }
          futureOpenCount += 1;
          const manualFlag = isOpenDay ? 0 : 1;
          stmts.push(
            db()
              .prepare(
                "INSERT INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'open', ?, ?) ON CONFLICT(shop_id, date, time) DO UPDATE SET status = 'open', manual = excluded.manual, updated = excluded.updated WHERE slots.status = 'closed'",
              )
              .bind(crypto.randomUUID(), shop.id, date, t, manualFlag, nowTs),
          );
        } else {
          stmts.push(
            db()
              .prepare(
                "INSERT INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'closed', 0, ?) ON CONFLICT(shop_id, date, time) DO UPDATE SET status = 'closed', manual = 0, updated = excluded.updated WHERE slots.status = 'open'",
              )
              .bind(crypto.randomUUID(), shop.id, date, t, nowTs),
          );
        }
      }

      if (mode !== "closed_all" && futureOpenCount === 0 && date === todayStr) {
        return fail("今日所選的開放時段皆已過去，無可開放的未來時段");
      }

      const CHUNK_SIZE = 80;
      for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
        await db().batch(stmts.slice(i, i + CHUNK_SIZE));
      }

      return Response.json({ ok: true });
    }

    if (b.action === "set_date_range_schedule") {
      const rawStart = String(b.startDate || "").trim();
      const rawEnd = String(b.endDate || "").trim();
      if (!validDate(rawStart) || !validDate(rawEnd)) {
        return fail("日期區間格式不正確");
      }
      const startDate = rawStart <= rawEnd ? rawStart : rawEnd;
      const endDate = rawStart <= rawEnd ? rawEnd : rawStart;

      const nowStr = nowLocal();
      const todayStr = nowStr.slice(0, 10);
      if (endDate < todayStr) {
        return fail("無法調整已過去的日期");
      }

      const mode = String(b.mode || "");
      if (!["open_all", "custom", "closed_all"].includes(mode)) {
        return fail("模式不正確");
      }

      const openTime = shop.open_time || DEFAULT_OPEN_TIME;
      const closeTime = shop.close_time || DEFAULT_CLOSE_TIME;
      const interval =
        shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
          ? shop.slot_interval
          : DEFAULT_SLOT_INTERVAL;
      const baseStartMins = timeToMinutes(openTime);
      const baseEndMins = timeToMinutes(closeTime);
      if (baseStartMins >= baseEndMins) {
        return fail("請先設定正確的預設營業時間");
      }

      let openRanges: Array<[number, number]> = [];
      if (mode === "open_all") {
        openRanges = [[baseStartMins, baseEndMins]];
      } else if (mode === "custom") {
        const rawRanges = Array.isArray(b.ranges) ? b.ranges : [];
        if (!rawRanges.length) {
          return fail("請至少設定一個開放時段，或改選「整天休息」");
        }
        for (const r of rawRanges) {
          if (!r || typeof r !== "object") continue;
          const startStr = String(r.start || "");
          const endStr = String(r.end || "");
          if (!validTime(startStr) || !validTime(endStr)) {
            return fail("時間格式不正確");
          }
          const sMins = timeToMinutes(startStr);
          const eMins = timeToMinutes(endStr);
          if (sMins >= eMins) {
            return fail("結束時間必須晚於開始時間");
          }
          const clampedStart = Math.max(baseStartMins, sMins);
          const clampedEnd = Math.min(baseEndMins, eMins);
          if (clampedStart < clampedEnd) {
            openRanges.push([clampedStart, clampedEnd]);
          }
        }
        if (!openRanges.length) {
          return fail("請在預設營業時間內設定有效的開放時段");
        }
      }

      const effectiveStart = startDate < todayStr ? todayStr : startDate;
      const targetDates: string[] = [];
      let cursor = effectiveStart;
      while (cursor <= endDate && targetDates.length <= 32) {
        targetDates.push(cursor);
        cursor = addDaysToDateStr(cursor, 1);
      }
      if (!targetDates.length) {
        return fail("選取區間內沒有可調整的日期");
      }
      if (targetDates.length > 31) {
        return fail("單次批量設定最多 31 天，請縮短日期區間");
      }

      const openDays = parseOpenDays(shop.open_days);
      const nowTs = Date.now();
      const stmts = [];

      for (const date of targetDates) {
        const [dy, dm, dd] = date.split("-").map(Number);
        const isOpenDay = openDays.includes(new Date(dy, dm - 1, dd).getDay());

        stmts.push(
          db()
            .prepare(
              "UPDATE slots SET status = 'closed', manual = 0, updated = ? WHERE shop_id = ? AND date = ? AND status = 'open' AND (time < ? OR time >= ?)",
            )
            .bind(nowTs, shop.id, date, openTime, closeTime),
        );

        for (let m = baseStartMins; m < baseEndMins; m += interval) {
          const t = minutesToTime(m);
          const shouldBeOpen = openRanges.some(
            ([rStart, rEnd]) => m >= rStart && m < rEnd,
          );
          if (shouldBeOpen) {
            if (`${date}T${t}` <= nowStr) {
              continue;
            }
            const manualFlag = isOpenDay ? 0 : 1;
            stmts.push(
              db()
                .prepare(
                  "INSERT INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'open', ?, ?) ON CONFLICT(shop_id, date, time) DO UPDATE SET status = 'open', manual = excluded.manual, updated = excluded.updated WHERE slots.status = 'closed'",
                )
                .bind(crypto.randomUUID(), shop.id, date, t, manualFlag, nowTs),
            );
          } else {
            stmts.push(
              db()
                .prepare(
                  "INSERT INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'closed', 0, ?) ON CONFLICT(shop_id, date, time) DO UPDATE SET status = 'closed', manual = 0, updated = excluded.updated WHERE slots.status = 'open'",
                )
                .bind(crypto.randomUUID(), shop.id, date, t, nowTs),
            );
          }
        }
      }

      const CHUNK_SIZE = 80;
      for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
        await db().batch(stmts.slice(i, i + CHUNK_SIZE));
      }

      return Response.json({ ok: true, updatedDays: targetDates.length });
    }

    if (b.action === "owner_book") {
      const date = String(b.date || "").trim();
      const time = String(b.time || "").trim();
      const name = String(b.name || "").trim();
      const rawPhone = String(b.phone || "").trim();
      const note = String(b.note || "").trim();
      const serviceId = b.serviceId ? String(b.serviceId).trim() : "";

      if (!validDate(date)) {
        return fail("日期格式不正確");
      }
      if (!/^\d{2}:\d{2}$/.test(time)) {
        return fail("時間格式不正確");
      }
      if (!name || name.length > 40) {
        return fail("請填寫客人姓名（限 40 字內）");
      }
      const phone = normalizeTaiwanMobile(rawPhone);
      if (!phone) {
        return fail("請輸入正確的手機號碼（例如 0900107539）");
      }
      if (note.length > 500) {
        return fail("備註限 500 字內");
      }

      const todayStr = nowLocal().slice(0, 10);
      if (date < todayStr) {
        return fail("已過去的日期無法建立預約");
      }

      const interval =
        shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
          ? shop.slot_interval
          : DEFAULT_SLOT_INTERVAL;

      const activeCatsRes = await db()
        .prepare(
          "SELECT id, name, selection_mode, is_required, requires_category_ids FROM service_categories WHERE shop_id = ? AND deleted_at IS NULL",
        )
        .bind(shop.id)
        .all<{
          id: string;
          name: string;
          selection_mode?: string | null;
          is_required?: number | null;
          requires_category_ids?: string | null;
        }>();
      const activeServicesRes = await db()
        .prepare(
          "SELECT id, category_id, name, duration_minutes, price, pricing_mode, price_unit, max_quantity, duration_mode FROM services WHERE shop_id = ? AND deleted_at IS NULL",
        )
        .bind(shop.id)
        .all<{
          id: string;
          category_id?: string | null;
          name: string;
          duration_minutes: number;
          price?: number | null;
          pricing_mode?: string | null;
          price_unit?: string | null;
          max_quantity?: number | null;
          duration_mode?: string | null;
        }>();

      const activeCats = activeCatsRes.results;
      const activeServices = activeServicesRes.results;
      const svcMap = new Map(activeServices.map((s) => [s.id, s]));
      const catMap = new Map(activeCats.map((c) => [c.id, c]));

      const rawSelected = Array.isArray(b.selectedServices)
        ? b.selectedServices
        : serviceId
          ? [{ id: serviceId, quantity: 1 }]
          : [];

      const dedupedQty = new Map<string, number>();
      for (const entry of rawSelected) {
        if (!entry || typeof entry !== "object") continue;
        const sid = typeof entry.id === "string" ? entry.id.trim() : "";
        const qty = Number(entry.quantity ?? 1);
        if (!sid || !Number.isInteger(qty) || qty < 1) continue;
        if (!dedupedQty.has(sid)) {
          dedupedQty.set(sid, qty);
        }
      }

      type OwnerBookedSnapshot = {
        id: string;
        category_id: string | null;
        name: string;
        quantity: number;
        price: number | null;
        pricing_mode: "fixed" | "quantity";
        price_unit: string | null;
        duration_minutes: number;
        duration_mode: "fixed" | "per_unit";
      };

      const bookedSnapshots: OwnerBookedSnapshot[] = [];
      let durationMinutes = 0;

      if (activeServices.length > 0) {
        if (dedupedQty.size === 0) {
          return fail("請至少選擇一個預約服務項目");
        }

        const countByCat = new Map<string, number>();
        for (const [sid, qty] of dedupedQty.entries()) {
          const svc = svcMap.get(sid);
          if (!svc) {
            return fail("所選的預約項目不存在或已下架，請重新整理頁面");
          }
          const pricingMode =
            svc.pricing_mode === "quantity" ? "quantity" : "fixed";
          const maxQty =
            svc.max_quantity && svc.max_quantity >= 1 ? svc.max_quantity : 10;
          if (pricingMode === "fixed" && qty !== 1) {
            return fail(`「${svc.name}」為單次計價項目，不可重複計費`);
          }
          if (pricingMode === "quantity" && qty > maxQty) {
            return fail(
              `「${svc.name}」最多可選擇 ${maxQty} ${svc.price_unit || "個"}`,
            );
          }
          const durationMode =
            pricingMode === "quantity" && svc.duration_mode === "per_unit"
              ? "per_unit"
              : "fixed";
          const itemDuration =
            durationMode === "per_unit"
              ? svc.duration_minutes * qty
              : svc.duration_minutes;
          durationMinutes += itemDuration;

          const cid = svc.category_id || "";
          if (cid) {
            countByCat.set(cid, (countByCat.get(cid) || 0) + 1);
          }

          bookedSnapshots.push({
            id: svc.id,
            category_id: svc.category_id ?? null,
            name: svc.name,
            quantity: qty,
            price: svc.price ?? null,
            pricing_mode: pricingMode,
            price_unit: svc.price_unit ?? null,
            duration_minutes: svc.duration_minutes,
            duration_mode: durationMode,
          });
        }

        let parsedRules: {
          id: string;
          name: string;
          category_ids: string[];
          required: boolean;
        }[] = [];
        try {
          const rawRules = JSON.parse(shop.category_rules || "[]");
          if (Array.isArray(rawRules)) {
            parsedRules = rawRules.filter(
              (r) =>
                r &&
                typeof r === "object" &&
                Array.isArray(r.category_ids) &&
                r.category_ids.length >= 2,
            );
          }
        } catch {}

        const ruledCatIds = new Set<string>();
        for (const rule of parsedRules) {
          let groupTotal = 0;
          for (const cid of rule.category_ids) {
            if (!catMap.has(cid)) continue;
            ruledCatIds.add(cid);
            groupTotal += countByCat.get(cid) || 0;
          }
          if (groupTotal > 1) {
            return fail(
              `「${rule.name || "跨類別限制"}」合計最多只能選擇一個項目`,
            );
          }
          if (rule.required && groupTotal === 0) {
            return fail(`請從「${rule.name || "必選群組"}」中選擇一項服務`);
          }
        }

        for (const cat of activeCats) {
          if (ruledCatIds.has(cat.id)) continue;
          const cnt = countByCat.get(cat.id) || 0;
          if (cat.selection_mode !== "multiple" && cnt > 1) {
            return fail(`「${cat.name}」最多只能選擇一個項目`);
          }
          if (cat.is_required && cnt === 0) {
            return fail(`請先選擇「${cat.name}」的服務項目`);
          }
        }

        for (const snap of bookedSnapshots) {
          if (!snap.category_id) continue;
          const cat = catMap.get(snap.category_id);
          if (!cat || !cat.requires_category_ids) continue;
          try {
            const reqIds = JSON.parse(cat.requires_category_ids);
            if (Array.isArray(reqIds) && reqIds.length > 0) {
              const validReqIds = reqIds.filter(
                (id: unknown): id is string =>
                  typeof id === "string" && catMap.has(id),
              );
              if (
                validReqIds.length > 0 &&
                !validReqIds.some((rid) => (countByCat.get(rid) || 0) > 0)
              ) {
                return fail(`「${snap.name}」須先選擇適用的主要服務項目`);
              }
            }
          } catch {}
        }

        if (durationMinutes <= 0) {
          return fail(
            "所選項目總時長尚未設定，無法計算預約空檔，請加選主要服務",
          );
        }
      } else {
        durationMinutes = interval;
      }

      const startMins = timeToMinutes(time);
      const effectiveDuration = Math.max(interval, durationMinutes);
      const endMins = startMins + effectiveDuration;
      if (endMins > 24 * 60) {
        return fail("此時段會超過當日範圍，請選擇較早的時間", 409);
      }
      const endTime = endMins === 24 * 60 ? "24:00" : minutesToTime(endMins);

      const existingInRange = await db()
        .prepare(
          "SELECT id, time, status FROM slots WHERE shop_id = ? AND date = ? AND time >= ? AND time < ?",
        )
        .bind(shop.id, date, time, endTime)
        .all<{ id: string; time: string; status: string }>();

      const existingByTime = new Map<string, { id: string; status: string }>();
      for (const row of existingInRange.results) {
        if (
          row.status === "booked" ||
          row.status === "pending" ||
          row.status === "blocked"
        ) {
          return fail("此時段與其他預約重疊，請改選其他時間", 409);
        }
        existingByTime.set(row.time, { id: row.id, status: row.status });
      }

      const primaryServiceId = bookedSnapshots[0]?.id || serviceId || null;
      const serviceIdsJson = bookedSnapshots.length
        ? JSON.stringify(bookedSnapshots)
        : null;
      await ensureLineReminderSchema(db());
      const matchedLineUserId = await lookupCustomerLineUserId(
        db(),
        shop.id,
        phone,
        name,
      );

      const bookingId = crypto.randomUUID();
      const nowTs = Date.now();
      const existingStart = existingByTime.get(time);
      const mainSlotId = existingStart ? existingStart.id : crypto.randomUUID();

      const stmts = [];
      if (existingStart) {
        stmts.push(
          db()
            .prepare(
              "UPDATE slots SET status = 'booked', customer = ?, phone = ?, note = ?, booking_id = ?, service_id = ?, service_ids = ?, blocked_by_slot_id = NULL, line_user_id = ?, reminded_at = NULL, updated = ? WHERE id = ? AND shop_id = ?",
            )
            .bind(
              name,
              phone,
              note || null,
              bookingId,
              primaryServiceId,
              serviceIdsJson,
              matchedLineUserId,
              nowTs,
              mainSlotId,
              shop.id,
            ),
        );
      } else {
        stmts.push(
          db()
            .prepare(
              "INSERT INTO slots (id, shop_id, date, time, status, customer, phone, note, booking_id, service_id, service_ids, manual, line_user_id, reminded_at, updated) VALUES (?, ?, ?, ?, 'booked', ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)",
            )
            .bind(
              mainSlotId,
              shop.id,
              date,
              time,
              name,
              phone,
              note || null,
              bookingId,
              primaryServiceId,
              serviceIdsJson,
              matchedLineUserId,
              nowTs,
            ),
        );
      }

      for (let m = startMins + interval; m < endMins; m += interval) {
        const t = minutesToTime(m);
        const existingChild = existingByTime.get(t);
        if (existingChild) {
          stmts.push(
            db()
              .prepare(
                "UPDATE slots SET status = 'blocked', blocked_by_slot_id = ?, updated = ? WHERE id = ? AND shop_id = ?",
              )
              .bind(mainSlotId, nowTs, existingChild.id, shop.id),
          );
        } else {
          stmts.push(
            db()
              .prepare(
                "INSERT INTO slots (id, shop_id, date, time, status, blocked_by_slot_id, manual, updated) VALUES (?, ?, ?, ?, 'blocked', ?, 0, ?)",
              )
              .bind(
                crypto.randomUUID(),
                shop.id,
                date,
                t,
                mainSlotId,
                nowTs,
              ),
          );
        }
      }

      await db().batch(stmts);
      return Response.json({ ok: true, slotId: mainSlotId, bookingId });
    }

    if (b.action === "close_range") {
      const date = String(b.date || "");
      if (!validDate(date)) return fail("日期不正確");
      const nowStr = nowLocal();
      const todayStr = nowStr.slice(0, 10);
      if (date < todayStr) {
        return fail("無法關閉已過去的日期");
      }

      const allDay = !!b.allDay;
      const nowTs = Date.now();
      const openTime = shop.open_time || DEFAULT_OPEN_TIME;
      const closeTime = shop.close_time || DEFAULT_CLOSE_TIME;
      const interval =
        shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
          ? shop.slot_interval
          : DEFAULT_SLOT_INTERVAL;

      const stmts = [];

      if (allDay) {
        stmts.push(
          db()
            .prepare(
              "UPDATE slots SET status = 'closed', manual = 0, updated = ? WHERE shop_id = ? AND date = ? AND status = 'open'",
            )
            .bind(nowTs, shop.id, date),
        );
        const baseStartMins = timeToMinutes(openTime);
        const baseEndMins = timeToMinutes(closeTime);
        for (let m = baseStartMins; m < baseEndMins; m += interval) {
          const t = minutesToTime(m);
          stmts.push(
            db()
              .prepare(
                "INSERT OR IGNORE INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'closed', 0, ?)",
              )
              .bind(crypto.randomUUID(), shop.id, date, t, nowTs),
          );
        }
      } else {
        const startTime = String(b.startTime || "");
        const endTime = String(b.endTime || "");
        if (!validTime(startTime) || !validTime(endTime)) {
          return fail("時間格式不正確");
        }
        const startMins = timeToMinutes(startTime);
        const endMins = timeToMinutes(endTime);
        if (startMins >= endMins) {
          return fail("結束時間必須晚於開始時間");
        }
        if (`${date}T${endTime}` <= nowStr) {
          return fail("無法關閉已過去的時段");
        }

        stmts.push(
          db()
            .prepare(
              "UPDATE slots SET status = 'closed', manual = 0, updated = ? WHERE shop_id = ? AND date = ? AND status = 'open' AND time >= ? AND time < ?",
            )
            .bind(nowTs, shop.id, date, startTime, endTime),
        );
        for (let m = startMins; m < endMins; m += interval) {
          const t = minutesToTime(m);
          if (`${date}T${t}` <= nowStr) continue;
          stmts.push(
            db()
              .prepare(
                "INSERT OR IGNORE INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'closed', 0, ?)",
              )
              .bind(crypto.randomUUID(), shop.id, date, t, nowTs),
          );
        }
      }

      const CHUNK_SIZE = 80;
      for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
        await db().batch(stmts.slice(i, i + CHUNK_SIZE));
      }

      return Response.json({ ok: true });
    }

    if (b.action === "open_range") {
      const date = String(b.date || "");
      if (!validDate(date)) return fail("日期不正確");
      const nowStr = nowLocal();
      const todayStr = nowStr.slice(0, 10);
      if (date < todayStr) {
        return fail("無法開啟已過去的日期");
      }

      const allDay = !!b.allDay;
      const interval =
        shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
          ? shop.slot_interval
          : DEFAULT_SLOT_INTERVAL;
      const nowTs = Date.now();

      const openTime = shop.open_time || DEFAULT_OPEN_TIME;
      const closeTime = shop.close_time || DEFAULT_CLOSE_TIME;
      const baseOpenMins = timeToMinutes(openTime);
      const baseCloseMins = timeToMinutes(closeTime);
      const openDays = parseOpenDays(shop.open_days);
      const [dy, dm, dd] = date.split("-").map(Number);
      const isOpenDay = openDays.includes(new Date(dy, dm - 1, dd).getDay());

      let startMins = baseOpenMins;
      let endMins = baseCloseMins;

      if (!allDay) {
        const startTime = String(b.startTime || "");
        const endTime = String(b.endTime || "");
        if (!validTime(startTime) || !validTime(endTime)) {
          return fail("時間格式不正確");
        }
        startMins = timeToMinutes(startTime);
        endMins = timeToMinutes(endTime);
      }

      if (startMins >= endMins) {
        return fail("結束時間必須晚於開始時間");
      }
      if (!allDay && `${date}T${minutesToTime(endMins)}` <= nowStr) {
        return fail("無法開啟已過去的時段");
      }

      const futureTimes: string[] = [];
      for (let m = startMins; m < endMins; m += interval) {
        const t = minutesToTime(m);
        if (`${date}T${t}` <= nowStr) continue;
        futureTimes.push(t);
      }

      if (!futureTimes.length) {
        return fail(
          allDay
            ? "當日營業時間已結束，無可開啟的未來時段"
            : "所選區間已過去，無可開啟的未來時段",
        );
      }

      const stmts = futureTimes.map((t) => {
        const tMins = timeToMinutes(t);
        const isManual =
          !isOpenDay || tMins < baseOpenMins || tMins >= baseCloseMins ? 1 : 0;
        return db()
          .prepare(
            "INSERT INTO slots (id, shop_id, date, time, status, manual, updated) VALUES (?, ?, ?, ?, 'open', ?, ?) ON CONFLICT(shop_id, date, time) DO UPDATE SET status = 'open', manual = excluded.manual, updated = excluded.updated WHERE slots.status = 'closed'",
          )
          .bind(crypto.randomUUID(), shop.id, date, t, isManual, nowTs);
      });

      const CHUNK_SIZE = 80;
      for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
        await db().batch(stmts.slice(i, i + CHUNK_SIZE));
      }

      return Response.json({ ok: true });
    }

    if (b.action === "close" || b.action === "remove") {
      const r = await db()
        .prepare(
          "DELETE FROM slots WHERE id = ? AND shop_id = ? AND status IN ('open', 'closed')",
        )
        .bind(String(b.slotId), shop.id)
        .run();

      if (!r.meta.changes) {
        return fail("時段狀態已更新，請重新整理", 409);
      }
      return Response.json({ ok: true });
    }

    const map: Record<string, [string, string[]]> = {
      confirm: ["booked", ["pending"]],
      reject: ["open", ["pending"]],
      reopen: ["open", ["closed"]],
      cancel: ["open", ["booked"]],
    };

    if (!map[b.action]) return fail("不支援的操作");

    const [next, from] = map[b.action];
    const nowTs = Date.now();
    const slotId = String(b.slotId);

    if (b.action === "cancel" || b.action === "reject") {
      await ensureLineReminderSchema(db());
      const target = await db()
        .prepare(
          "SELECT id, date, time, status, manual FROM slots WHERE id = ? AND shop_id = ? AND status = ?",
        )
        .bind(slotId, shop.id, from[0])
        .first<{
          id: string;
          date: string;
          time: string;
          status: string;
          manual?: number | null;
        }>();

      if (!target) {
        return fail("時段狀態已更新，請重新整理", 409);
      }

      const openDays = parseOpenDays(shop.open_days);
      const baseOpenMins = timeToMinutes(shop.open_time || DEFAULT_OPEN_TIME);
      const baseCloseMins = timeToMinutes(shop.close_time || DEFAULT_CLOSE_TIME);
      const interval =
        shop.slot_interval && [15, 30, 60].includes(shop.slot_interval)
          ? shop.slot_interval
          : DEFAULT_SLOT_INTERVAL;
      const [ty, tm, td] = target.date.split("-").map(Number);
      const isOpenDay = openDays.includes(new Date(ty, tm - 1, td).getDay());
      const isSlotValidOpen = (t: string, manualFlag?: number | null) => {
        const m = timeToMinutes(t);
        const offGrid =
          (((m - baseOpenMins) % interval) + interval) % interval !== 0;
        if (offGrid) return false;
        if (manualFlag === 1) return true;
        return isOpenDay && m >= baseOpenMins && m < baseCloseMins;
      };

      const blockedChildren = await db()
        .prepare(
          "SELECT id, time, manual FROM slots WHERE shop_id = ? AND status = 'blocked' AND blocked_by_slot_id = ?",
        )
        .bind(shop.id, slotId)
        .all<{ id: string; time: string; manual?: number | null }>();

      const stmts = [];
      if (!isSlotValidOpen(target.time, target.manual)) {
        stmts.push(
          db()
            .prepare(
              "DELETE FROM slots WHERE id = ? AND shop_id = ? AND status = ?",
            )
            .bind(slotId, shop.id, from[0]),
        );
      } else {
        stmts.push(
          db()
            .prepare(
              "UPDATE slots SET status = 'open', customer = NULL, phone = NULL, note = NULL, booking_id = NULL, service_id = NULL, service_ids = NULL, line_user_id = NULL, reminded_at = NULL, updated = ? WHERE id = ? AND shop_id = ? AND status = ?",
            )
            .bind(nowTs, slotId, shop.id, from[0]),
        );
      }

      for (const child of blockedChildren.results) {
        if (!isSlotValidOpen(child.time, child.manual)) {
          stmts.push(
            db()
              .prepare("DELETE FROM slots WHERE id = ? AND shop_id = ?")
              .bind(child.id, shop.id),
          );
        } else {
          stmts.push(
            db()
              .prepare(
                "UPDATE slots SET status = 'open', blocked_by_slot_id = NULL, updated = ? WHERE id = ? AND shop_id = ?",
              )
              .bind(nowTs, child.id, shop.id),
          );
        }
      }

      await db().batch(stmts);
      return Response.json({ ok: true });
    }

    if (next === "open") {
      await ensureLineReminderSchema(db());
    }
    const clear =
      next === "open"
        ? ", customer = NULL, phone = NULL, note = NULL, booking_id = NULL, service_id = NULL, service_ids = NULL, line_user_id = NULL, reminded_at = NULL"
        : "";

    const r = await db()
      .prepare(
        `UPDATE slots SET status = ?, updated = ?${clear} WHERE id = ? AND shop_id = ? AND status = ?`,
      )
      .bind(next, nowTs, slotId, shop.id, from[0])
      .run();

    if (!r.meta.changes) {
      return fail("時段狀態已更新，請重新整理", 409);
    }

    if (next === "open") {
      await db()
        .prepare(
          "UPDATE slots SET status = 'open', blocked_by_slot_id = NULL, updated = ? WHERE shop_id = ? AND status = 'blocked' AND blocked_by_slot_id = ?",
        )
        .bind(nowTs, shop.id, slotId)
        .run();
    }

    if (b.action === "confirm") {
      const pushResult = await sendBookingConfirmedCard(env, {
        slotId,
        shopId: shop.id,
        shopName: shop.name || "Goodtime Studio",
        shopTheme: shop.theme ?? null,
      });
      return Response.json({
        ok: true,
        linePushSent: pushResult.sent,
        linePushReason: pushResult.reason,
      });
    }

    return Response.json({ ok: true });
  } catch (e) {
    console.error(e);
    return fail("操作失敗，請稍後重試", 500);
  }
}

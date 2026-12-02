import { env } from "cloudflare:workers";
import { getSessionUser } from "@/lib/auth";

type ShopRow = {
  id: string;
  name: string;
  description: string;
  theme?: string | null;
  avatar?: string | null;
};

const fail = (message: string, status = 400) =>
  Response.json({ error: message }, { status });

const db = () => {
  if (!env.DB) throw new Error("資料庫尚未準備完成");
  return env.DB;
};

let themeColEnsured = false;
async function ensureThemeColumn() {
  if (themeColEnsured) return;
  try {
    await db().prepare("ALTER TABLE shops ADD COLUMN theme text").run();
  } catch {
    // Column already exists
  }
  themeColEnsured = true;
}

let avatarColEnsured = false;
async function ensureAvatarColumn() {
  if (avatarColEnsured) return;
  try {
    await db().prepare("ALTER TABLE shops ADD COLUMN avatar text").run();
  } catch {
    // Column already exists
  }
  avatarColEnsured = true;
}

const nowLocal = () =>
  new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16);

const validDate = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;

const validHex = (c: unknown): c is string =>
  typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c.trim());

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

export async function GET(req: Request) {
  try {
    await ensureThemeColumn();
    await ensureAvatarColumn();
    const u = new URL(req.url);
    const id = u.searchParams.get("shop");
    const month = u.searchParams.get("month");

    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return fail("月份格式不正確");
    }

    let shop: ShopRow | null = null;
    let owner = false;

    if (id) {
      shop = await db()
        .prepare("SELECT id, name, description, theme, avatar FROM shops WHERE id = ?")
        .bind(id)
        .first<ShopRow>();
    } else {
      const user = await getSessionUser();
      if (!user) return fail("請先登入", 401);

      shop = await db()
        .prepare("SELECT id, name, description, theme, avatar FROM shops WHERE owner = ?")
        .bind(user.userId)
        .first<ShopRow>();
      owner = true;
    }

    if (!shop) {
      return Response.json(
        { shop: null, slots: [] },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const columns = owner ? "*" : "id, shop_id, date, time, status";
    const statusFilter = owner ? "status != 'blocked'" : "status = 'open'";
    const rows = await db()
      .prepare(
        `SELECT ${columns} FROM slots WHERE shop_id = ? AND date LIKE ? AND ${statusFilter} ORDER BY date, time`,
      )
      .bind(shop.id, month + "-%")
      .all();

    const serviceRows = await db()
      .prepare(
        "SELECT id, shop_id, name, duration_minutes, sort_order FROM services WHERE shop_id = ? ORDER BY sort_order ASC, id ASC",
      )
      .bind(shop.id)
      .all();

    return Response.json(
      {
        shop,
        slots: rows.results,
        services: serviceRows.results,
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
    await ensureThemeColumn();
    await ensureAvatarColumn();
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
      const phone = String(b.phone || "").trim();
      const note = String(b.note || "").trim();
      const serviceId = b.serviceId ? String(b.serviceId).trim() : "";

      if (!name || name.length > 40) {
        return fail("請填寫您的名字或稱呼（限 40 字內）");
      }
      if (phone.length > 40) {
        return fail("聯絡方式限 40 字內");
      }
      if (note.length > 500) {
        return fail("備註限 500 字內");
      }

      const shopId = String(b.shopId || "");
      const slotId = String(b.slotId || "");

      let durationMinutes = 0;
      if (serviceId) {
        const svc = await db()
          .prepare(
            "SELECT id, duration_minutes FROM services WHERE id = ? AND shop_id = ?",
          )
          .bind(serviceId, shopId)
          .first<{ id: string; duration_minutes: number }>();
        if (!svc) {
          return fail("所選的預約項目不存在，請重新整理頁面");
        }
        durationMinutes = svc.duration_minutes;
      }

      const targetSlot = await db()
        .prepare(
          "SELECT id, date, time FROM slots WHERE id = ? AND shop_id = ? AND status = 'open'",
        )
        .bind(slotId, shopId)
        .first<{ id: string; date: string; time: string }>();

      if (!targetSlot) {
        return fail("這個時段剛被預約、已關閉或已過期，請選其他時間", 409);
      }

      const booking = crypto.randomUUID();
      const nowTs = Date.now();
      const r = await db()
        .prepare(
          "UPDATE slots SET status = 'pending', customer = ?, phone = ?, note = ?, booking_id = ?, service_id = ?, updated = ? WHERE id = ? AND shop_id = ? AND status = 'open' AND date || 'T' || time > ?",
        )
        .bind(
          name,
          phone || null,
          note || null,
          booking,
          serviceId || null,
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
        const startMins = timeToMinutes(targetSlot.time);
        const endTime = minutesToTime(startMins + durationMinutes);
        await db()
          .prepare(
            "UPDATE slots SET status = 'blocked', blocked_by_slot_id = ?, updated = ? WHERE shop_id = ? AND date = ? AND status = 'open' AND time > ? AND time < ?",
          )
          .bind(slotId, nowTs, shopId, targetSlot.date, targetSlot.time, endTime)
          .run();
      }

      return Response.json({ ok: true, bookingId: booking });
    }

    // Studio owner actions (requires admin login)
    const user = await getSessionUser();
    if (!user) return fail("請先登入管理員帳號", 401);

    if (b.action === "create") {
      const name = String(b.name || "").trim();
      if (!name || name.length > 50) return fail("店名限 1–50 字");

      await db()
        .prepare(
          "INSERT OR IGNORE INTO shops (id, owner, name, description) VALUES (?, ?, ?, ?)",
        )
        .bind(
          crypto.randomUUID(),
          user.userId,
          name,
          "讓每一次相遇，都有剛剛好的時間。",
        )
        .run();

      return Response.json({ ok: true });
    }

    const shop = await db()
      .prepare("SELECT id FROM shops WHERE owner = ?")
      .bind(user.userId)
      .first<{ id: string }>();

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

    if (b.action === "save_services") {
      const rawList = Array.isArray(b.services) ? b.services : [];
      const cleaned: { id: string; name: string; duration_minutes: number }[] = [];

      for (const item of rawList) {
        if (!item || typeof item !== "object") continue;
        const name = String(item.name || "").trim();
        const duration = Number(item.duration_minutes);
        if (!name) continue;
        if (name.length > 50) return fail("項目名稱限 50 字內");
        if (!Number.isInteger(duration) || duration < 60 || duration > 480) {
          return fail("項目時間需介於 1 小時至 8 小時之間（60～480 分鐘）");
        }
        cleaned.push({
          id:
            typeof item.id === "string" && item.id.trim()
              ? item.id.trim()
              : crypto.randomUUID(),
          name,
          duration_minutes: duration,
        });
      }

      if (!cleaned.length) {
        return fail("請至少新增一個項目");
      }
      if (cleaned.length > 30) {
        return fail("項目數量上限為 30 個");
      }

      await db().batch([
        db().prepare("DELETE FROM services WHERE shop_id = ?").bind(shop.id),
        ...cleaned.map((s, idx) =>
          db()
            .prepare(
              "INSERT INTO services (id, shop_id, name, duration_minutes, sort_order) VALUES (?, ?, ?, ?, ?)",
            )
            .bind(s.id, shop.id, s.name, s.duration_minutes, idx),
        ),
      ]);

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
      const themeJson = JSON.stringify({
        primary: t.primary.toLowerCase(),
        accent: t.accent.toLowerCase(),
        bg: t.bg.toLowerCase(),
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
      if (!times.length || times.length > 24) {
        return fail("請輸入 1–24 個時間");
      }
      if (
        times.some(
          (t) =>
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(t) ||
            date + "T" + t <= nowLocal(),
        )
      ) {
        return fail("請選擇未來的有效時間");
      }

      await db().batch(
        times.map((t) =>
          db()
            .prepare(
              "INSERT OR IGNORE INTO slots (id, shop_id, date, time, status, updated) VALUES (?, ?, ?, ?, 'open', ?)",
            )
            .bind(crypto.randomUUID(), shop.id, date, t, Date.now()),
        ),
      );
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
    const clear =
      next === "open"
        ? ", customer = NULL, phone = NULL, note = NULL, booking_id = NULL, service_id = NULL"
        : "";

    const nowTs = Date.now();
    const slotId = String(b.slotId);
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

    return Response.json({ ok: true });
  } catch (e) {
    console.error(e);
    return fail("操作失敗，請稍後重試", 500);
  }
}

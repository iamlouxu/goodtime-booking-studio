export type LineCardMode = 'pending' | 'confirmed' | 'reminder';

export type StudioThemeColors = {
  primary: string;
  accent: string;
  bg: string;
};

export type LineFlexMessage = {
  type: 'flex';
  altText: string;
  contents: Record<string, unknown>;
};

export type BuildBookingFlexCardParams = {
  mode: LineCardMode;
  shopName: string;
  theme?: string | StudioThemeColors | null;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  customerName: string;
  serviceSummary?: string | null;
};

const DEFAULT_STUDIO_THEME: StudioThemeColors = {
  primary: '#1f4d3a',
  accent: '#f2bac9',
  bg: '#faf6ee',
};

const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function mixHex(hexA: string, hexB: string, weightA: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightA));
  return rgbToHex(
    r1 * w + r2 * (1 - w),
    g1 * w + g2 * (1 - w),
    b1 * w + b2 * (1 - w),
  );
}

function getLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function resolveStudioThemeColors(
  raw?: string | StudioThemeColors | null,
): StudioThemeColors {
  if (!raw) return DEFAULT_STUDIO_THEME;
  let obj: Partial<StudioThemeColors> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        obj = parsed as Partial<StudioThemeColors>;
      }
    } catch {
      return DEFAULT_STUDIO_THEME;
    }
  } else if (typeof raw === 'object') {
    obj = raw;
  }
  if (!obj) return DEFAULT_STUDIO_THEME;
  return {
    primary:
      typeof obj.primary === 'string' && HEX_RE.test(obj.primary)
        ? obj.primary
        : DEFAULT_STUDIO_THEME.primary,
    accent:
      typeof obj.accent === 'string' && HEX_RE.test(obj.accent)
        ? obj.accent
        : DEFAULT_STUDIO_THEME.accent,
    bg:
      typeof obj.bg === 'string' && HEX_RE.test(obj.bg)
        ? obj.bg
        : DEFAULT_STUDIO_THEME.bg,
  };
}

function formatFlexDateDot(dateStr: string): {
  full: string;
  short: string;
} {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return { full: dateStr, short: dateStr };
  }
  const [y, m, d] = parts;
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = WEEKDAY_ZH[dt.getUTCDay()] ?? '';
  return {
    full: weekday ? `${y}.${mm}.${dd}（${weekday}）` : `${y}.${mm}.${dd}`,
    short: `${mm}/${dd}`,
  };
}

const MODE_COPY: Record<
  LineCardMode,
  {
    title: string;
    badge: string;
    highlightLabel: string;
    bodyText: string;
    footerText: string;
  }
> = {
  pending: {
    title: '預約等待確認',
    badge: '···',
    highlightLabel: '預約時段',
    bodyText:
      '已收到您的預約申請，確認後將另行通知您，謝謝您的耐心等候。',
    footerText: '目前狀態 · 等待店家確認',
  },
  confirmed: {
    title: '預約成功！',
    badge: '✓',
    highlightLabel: '預約時段',
    bodyText:
      '您的預約已確認完成，請於預約當日準時抵達，期待與您見面。',
    footerText: '目前狀態 · 已確認預約',
  },
  reminder: {
    title: '明日預約提醒',
    badge: '!',
    highlightLabel: '明天的預約',
    bodyText:
      '提醒您明日有預約，請依預約時間抵達，期待與您見面。',
    footerText: '預約前一天提醒',
  },
};

export function buildBookingFlexCard(
  params: BuildBookingFlexCardParams,
): LineFlexMessage {
  const theme = resolveStudioThemeColors(params.theme);
  const copy = MODE_COPY[params.mode];
  const shopName = params.shopName.trim() || 'Goodtime Studio';
  const customerName = params.customerName.trim() || '貴賓';
  const serviceSummary = params.serviceSummary?.trim() || '一般預約';
  const safeTime = params.time?.trim() || '--:--';
  const { full: dateFull, short: dateShort } = formatFlexDateDot(
    params.date?.trim() || '-',
  );

  const primaryLum = getLuminance(theme.primary);
  const accentLum = getLuminance(theme.accent);

  const headerBg = theme.primary;
  const headerInk = primaryLum > 0.55 ? '#1f2924' : '#ffffff';
  const highlightBg = mixHex(theme.accent, '#ffffff', 0.82);
  const highlightLum = getLuminance(highlightBg);
  const highlightInk =
    highlightLum < 0.35
      ? '#ffffff'
      : primaryLum < 0.45
        ? theme.primary
        : '#1f2924';
  const highlightSubInk =
    highlightLum < 0.35 ? '#f3f4f6' : mixHex(highlightInk, '#555555', 0.65);

  const badgeBg = theme.accent;
  const badgeInk =
    accentLum < 0.35
      ? '#ffffff'
      : primaryLum < 0.45
        ? theme.primary
        : '#1f2924';

  const cardBg = mixHex(theme.accent, '#ffffff', 0.14);
  const bodyInk = '#2b302d';
  const mutedInk = '#6e7571';
  const dividerColor = mixHex(theme.accent, '#dcdfe0', 0.32);

  // Top alternating stripe bar matching the studio theme
  const stripeSegments = Array.from({ length: 15 }, (_, idx) => ({
    type: 'box',
    layout: 'vertical',
    flex: 1,
    height: '10px',
    backgroundColor: idx % 2 === 0 ? headerBg : badgeBg,
    contents: [],
  }));

  const altText = `【${shopName}】${copy.title}｜${dateShort} ${safeTime}`.slice(
    0,
    400,
  );

  return {
    type: 'flex',
    altText,
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '0px',
        backgroundColor: headerBg,
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: stripeSegments,
          },
          {
            type: 'box',
            layout: 'horizontal',
            paddingTop: '14px',
            paddingBottom: '20px',
            paddingStart: '20px',
            paddingEnd: '20px',
            alignItems: 'center',
            contents: [
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                spacing: 'xs',
                contents: [
                  {
                    type: 'text',
                    text: shopName,
                    color: headerInk,
                    size: 'md',
                    weight: 'bold',
                    wrap: true,
                  },
                  {
                    type: 'text',
                    text: copy.title,
                    color: headerInk,
                    size: 'xl',
                    weight: 'bold',
                    margin: 'xs',
                    wrap: true,
                  },
                ],
              },
              {
                type: 'box',
                layout: 'vertical',
                width: '40px',
                height: '40px',
                cornerRadius: '20px',
                backgroundColor: badgeBg,
                justifyContent: 'center',
                alignItems: 'center',
                flex: 0,
                contents: [
                  {
                    type: 'text',
                    text: copy.badge,
                    color: badgeInk,
                    size: 'lg',
                    weight: 'bold',
                    align: 'center',
                  },
                ],
              },
            ],
          },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: cardBg,
        paddingAll: '20px',
        spacing: 'md',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            backgroundColor: highlightBg,
            cornerRadius: '12px',
            paddingAll: '16px',
            spacing: 'xs',
            contents: [
              {
                type: 'text',
                text: copy.highlightLabel,
                size: 'xs',
                color: highlightSubInk,
              },
              {
                type: 'text',
                text: dateFull,
                size: 'lg',
                weight: 'bold',
                color: highlightInk,
                margin: 'xs',
              },
              {
                type: 'text',
                text: safeTime,
                size: '3xl',
                weight: 'bold',
                color: highlightInk,
                margin: 'none',
              },
            ],
          },
          {
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            spacing: 'sm',
            contents: [
              {
                type: 'box',
                layout: 'horizontal',
                spacing: 'md',
                contents: [
                  {
                    type: 'box',
                    layout: 'vertical',
                    width: '68px',
                    flex: 0,
                    contents: [
                      {
                        type: 'text',
                        text: '顧客姓名',
                        size: 'sm',
                        color: mutedInk,
                      },
                    ],
                  },
                  {
                    type: 'text',
                    text: customerName,
                    size: 'sm',
                    weight: 'bold',
                    color: bodyInk,
                    flex: 1,
                    wrap: true,
                  },
                ],
              },
              {
                type: 'box',
                layout: 'horizontal',
                spacing: 'md',
                contents: [
                  {
                    type: 'box',
                    layout: 'vertical',
                    width: '68px',
                    flex: 0,
                    contents: [
                      {
                        type: 'text',
                        text: '施作項目',
                        size: 'sm',
                        color: mutedInk,
                      },
                    ],
                  },
                  {
                    type: 'text',
                    text: serviceSummary,
                    size: 'sm',
                    weight: 'bold',
                    color: bodyInk,
                    flex: 1,
                    wrap: true,
                  },
                ],
              },
            ],
          },
          {
            type: 'separator',
            margin: 'lg',
            color: dividerColor,
          },
          {
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            spacing: 'xs',
            contents: [
              {
                type: 'text',
                text: `${customerName}，您好！`,
                size: 'sm',
                color: bodyInk,
                wrap: true,
              },
              {
                type: 'text',
                text: copy.bodyText,
                size: 'sm',
                color: bodyInk,
                wrap: true,
                lineSpacing: '4px',
              },
            ],
          },
          {
            type: 'text',
            text: copy.footerText,
            size: 'xs',
            color: mutedInk,
            align: 'center',
            margin: 'lg',
          },
        ],
      },
    },
  };
}

export function formatCompactPairingLineMessage(params: {
  shopName: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  customerName: string;
}): string {
  const { short } = formatFlexDateDot(params.date);
  const shop = params.shopName.trim() || '工作室';
  const name = params.customerName.trim() || '貴賓';
  return `已送出 ${shop} 預約申請（${short} ${params.time} ${name}）`;
}

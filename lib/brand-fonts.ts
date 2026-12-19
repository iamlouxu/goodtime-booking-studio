export type BrandFontId =
  | 'sans'
  | 'serif'
  | 'rounded'
  | 'mincho'
  | 'handwriting';

export type BrandFontOption = {
  id: BrandFontId;
  name: string;
  tagline: string;
  family: string;
  canvasFamily: string;
  googleHref: string | null;
};

export const DEFAULT_BRAND_FONT_ID: BrandFontId = 'sans';

export const BRAND_FONTS: readonly BrandFontOption[] = [
  {
    id: 'sans',
    name: '現代黑體',
    tagline: '乾淨俐落・預設',
    family:
      "'Inter', 'Noto Sans TC', -apple-system, BlinkMacSystemFont, 'PingFang TC', sans-serif",
    canvasFamily: '"Inter", "Noto Sans TC", sans-serif',
    googleHref: null,
  },
  {
    id: 'serif',
    name: '精品明體',
    tagline: '優雅法式雜誌感',
    family:
      "'Cormorant Garamond', 'Noto Serif TC', 'Songti TC', Georgia, serif",
    canvasFamily: '"Cormorant Garamond", "Noto Serif TC", serif',
    googleHref:
      'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Noto+Serif+TC:wght@400;500;600;700&display=swap',
  },
  {
    id: 'rounded',
    name: '日系圓體',
    tagline: '溫柔圓潤・親切感',
    family:
      "'Quicksand', 'Zen Maru Gothic', 'Noto Sans TC', 'PingFang TC', sans-serif",
    canvasFamily: '"Quicksand", "Zen Maru Gothic", "Noto Sans TC", sans-serif',
    googleHref:
      'https://fonts.googleapis.com/css2?family=Quicksand:wght@500;600;700&family=Zen+Maru+Gothic:wght@400;500;700&display=swap',
  },
  {
    id: 'mincho',
    name: '文青細明',
    tagline: '日雜手帳・輕盈細緻',
    family: "'Shippori Mincho', 'Noto Serif TC', 'Songti TC', serif",
    canvasFamily: '"Shippori Mincho", "Noto Serif TC", serif',
    googleHref:
      'https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@400;500;600;700&display=swap',
  },
  {
    id: 'handwriting',
    name: '手寫楷韻',
    tagline: '溫潤手寫筆觸',
    family: "'Klee One', 'Noto Sans TC', 'PingFang TC', sans-serif",
    canvasFamily: '"Klee One", "Noto Sans TC", sans-serif',
    googleHref:
      'https://fonts.googleapis.com/css2?family=Klee+One:wght@400;600&display=swap',
  },
] as const;

const FONT_MAP = new Map<BrandFontId, BrandFontOption>(
  BRAND_FONTS.map((f) => [f.id, f]),
);

export function isValidBrandFontId(val: unknown): val is BrandFontId {
  return typeof val === 'string' && FONT_MAP.has(val as BrandFontId);
}

export function resolveBrandFont(id?: unknown): BrandFontOption {
  if (isValidBrandFontId(id)) {
    return FONT_MAP.get(id)!;
  }
  return FONT_MAP.get(DEFAULT_BRAND_FONT_ID)!;
}

export function ensureBrandFontLoaded(id?: unknown): void {
  if (typeof document === 'undefined') return;
  const font = resolveBrandFont(id);
  if (!font.googleHref) return;
  const selector = `link[data-brand-font="${font.id}"]`;
  if (document.head.querySelector(selector)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = font.googleHref;
  link.setAttribute('data-brand-font', font.id);
  document.head.appendChild(link);
}

export function ensureAllBrandFontsLoaded(): void {
  if (typeof document === 'undefined') return;
  for (const font of BRAND_FONTS) {
    ensureBrandFontLoaded(font.id);
  }
}

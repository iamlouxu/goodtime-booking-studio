'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  ChevronDown,
  FileText,
  Link2,
  LockKeyhole,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { ReorderList } from '@/components/reorder-list';
import { ConfirmModal } from '@/components/confirm-modal';
import { SlidingPillGroup } from '@/components/sliding-pill-group';
import type { UnsavedGuardEntry } from '@/components/unsaved-changes-modal';

export type CategoryRule = {
  id: string;
  name: string;
  category_ids: string[];
  required: boolean;
};

export type StudioCategoryRecord = {
  id: string;
  shop_id?: string;
  name: string;
  sort_order?: number;
  selection_mode?: 'single' | 'multiple';
  is_required?: number;
  note?: string | null;
  note_public?: number;
  requires_category_ids?: string | null;
};

export type StudioServiceRecord = {
  id: string;
  shop_id?: string;
  category_id?: string | null;
  name: string;
  duration_minutes: number;
  price?: number | null;
  sort_order?: number;
  pricing_mode?: 'fixed' | 'quantity';
  price_unit?: string | null;
  max_quantity?: number | null;
  duration_mode?: 'fixed' | 'per_unit';
  note?: string | null;
  note_public?: number;
  requires_category_ids?: string | null;
};

export type SaveServicesPayload = {
  show_price: boolean;
  show_duration: boolean;
  category_rules: CategoryRule[];
  categories: {
    id: string;
    name: string;
    selection_mode: 'single' | 'multiple';
    is_required: boolean;
    note: string;
    note_public: boolean;
    requires_category_ids: string[];
  }[];
  services: {
    id: string;
    category_id: string;
    name: string;
    duration_minutes: number;
    price: number | null;
    pricing_mode: 'fixed' | 'quantity';
    price_unit: string;
    max_quantity: number;
    duration_mode: 'fixed' | 'per_unit';
    note: string;
    note_public: boolean;
  }[];
};

type LocalCategory = {
  id: string;
  name: string;
  selection_mode: 'single' | 'multiple';
  is_required: boolean;
  note: string;
  note_public: boolean;
  requires_category_ids: string[];
};

type LocalServiceRow = {
  id: string;
  category_id: string;
  name: string;
  duration_minutes: number;
  price: string;
  pricing_mode: 'fixed' | 'quantity';
  price_unit: string;
  max_quantity: string;
  duration_mode: 'fixed' | 'per_unit';
  note: string;
  note_public: boolean;
};

const MAX_DURATION_MINUTES = 720;

function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h} 小時 ${m} 分鐘`;
  if (h > 0) return `${h} 小時`;
  return `${m} 分鐘`;
}

function formatPrice(price: number): string {
  return `NT$ ${price.toLocaleString()}`;
}

export function parseCategoryRules(raw?: string | null): CategoryRule[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r === 'object')
      .map((r, idx) => ({
        id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `rule-${idx}`,
        name: typeof r.name === 'string' ? r.name.trim() : '',
        category_ids: Array.isArray(r.category_ids)
          ? r.category_ids.filter((id: unknown): id is string => typeof id === 'string')
          : [],
        required: Boolean(r.required),
      }))
      .filter((r) => r.name && r.category_ids.length >= 2);
  } catch {
    return [];
  }
}

export function parseRequiresCategoryIds(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
  } catch {
    return [];
  }
}

export function ServicesSettingsCard({
  categories,
  services,
  categoryRules,
  showPrice,
  showDuration,
  busy,
  onSave,
  onRegisterGuard,
}: {
  categories: StudioCategoryRecord[];
  services: StudioServiceRecord[];
  categoryRules: CategoryRule[];
  showPrice: boolean;
  showDuration: boolean;
  busy: boolean;
  onSave: (payload: SaveServicesPayload) => Promise<boolean | void>;
  onRegisterGuard?: (entry: UnsavedGuardEntry | null) => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const rulesSectionRef = useRef<HTMLDivElement | null>(null);

  const buildInitialCats = (): LocalCategory[] =>
    categories.length
      ? categories.map((c) => ({
          id: c.id,
          name: c.name,
          selection_mode:
            c.selection_mode === 'multiple' ? 'multiple' : 'single',
          is_required: Boolean(c.is_required),
          note: c.note ?? '',
          note_public: c.note_public !== 0,
          requires_category_ids: parseRequiresCategoryIds(
            c.requires_category_ids,
          ),
        }))
      : [
          {
            id:
              typeof crypto !== 'undefined' && 'randomUUID' in crypto
                ? crypto.randomUUID()
                : `cat-${Date.now()}`,
            name: '一般項目',
            selection_mode: 'single',
            is_required: false,
            note: '',
            note_public: true,
            requires_category_ids: [],
          },
        ];

  const [cats, setCats] = useState<LocalCategory[]>(buildInitialCats);

  const buildInitialRows = (initialCats: LocalCategory[]): LocalServiceRow[] => {
    const fallbackCatId = initialCats[0]?.id || 'cat-default';
    return services.length
      ? services.map((s) => ({
          id: s.id,
          category_id:
            s.category_id && categories.some((c) => c.id === s.category_id)
              ? s.category_id
              : fallbackCatId,
          name: s.name,
          duration_minutes: Math.min(
            MAX_DURATION_MINUTES,
            Math.max(0, s.duration_minutes),
          ),
          price:
            s.price !== null && s.price !== undefined ? String(s.price) : '',
          pricing_mode: s.pricing_mode === 'quantity' ? 'quantity' : 'fixed',
          price_unit: s.price_unit ?? '',
          max_quantity: String(
            s.max_quantity && s.max_quantity >= 1 ? s.max_quantity : 10,
          ),
          duration_mode:
            s.duration_mode === 'per_unit' ? 'per_unit' : 'fixed',
          note: s.note ?? '',
          note_public: s.note_public !== 0,
        }))
      : [
          {
            id:
              typeof crypto !== 'undefined' && 'randomUUID' in crypto
                ? crypto.randomUUID()
                : `svc-${Date.now()}`,
            category_id: fallbackCatId,
            name: '',
            duration_minutes: 60,
            price: '',
            pricing_mode: 'fixed',
            price_unit: '',
            max_quantity: '10',
            duration_mode: 'fixed',
            note: '',
            note_public: true,
          },
        ];
  };

  const [rows, setRows] = useState<LocalServiceRow[]>(() =>
    buildInitialRows(cats),
  );

  const [rules, setRules] = useState<CategoryRule[]>(() => categoryRules);
  const [rulesPanelOpen, setRulesPanelOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleDraft, setRuleDraft] = useState<CategoryRule | null>(null);
  const [isNewRuleDraft, setIsNewRuleDraft] = useState(false);

  const [localShowPrice, setLocalShowPrice] = useState(showPrice);
  const [localShowDuration, setLocalShowDuration] = useState(showDuration);
  const [newCatName, setNewCatName] = useState('');
  const [openCatIds, setOpenCatIds] = useState<Set<string>>(() => new Set());
  const [openCatNoteIds, setOpenCatNoteIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [openCatCompatIds, setOpenCatCompatIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [editingDurationId, setEditingDurationId] = useState<string | null>(
    null,
  );
  const [durationDraft, setDurationDraft] = useState('');
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [isSortingCats, setIsSortingCats] = useState(false);
  const [sortingItemsCatId, setSortingItemsCatId] = useState<string | null>(
    null,
  );
  const [formError, setFormError] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<
    | {
        type: 'category';
        id: string;
        name: string;
        itemCount: number;
        breakingRuleName: string | null;
      }
    | { type: 'item'; id: string; name: string }
    | { type: 'rule'; id: string; name: string }
    | null
  >(null);

  const catRuleMap = useMemo(() => {
    const map = new Map<string, CategoryRule>();
    for (const r of rules) {
      for (const cid of r.category_ids) {
        map.set(cid, r);
      }
    }
    return map;
  }, [rules]);

  const unassignedCatCount = useMemo(
    () => cats.filter((c) => !catRuleMap.has(c.id)).length,
    [cats, catRuleMap],
  );

  const hasAnyPublicNote = useMemo(() => {
    return (
      cats.some((c) => c.note.trim() && c.note_public) ||
      rows.some((r) => r.note.trim() && r.note_public)
    );
  }, [cats, rows]);

  function startNewRule() {
    if (unassignedCatCount < 2) return;
    const id = 'rule-' + Date.now();
    setRulesPanelOpen(true);
    setEditingRuleId(id);
    setIsNewRuleDraft(true);
    setRuleDraft({
      id,
      name: '',
      category_ids: [],
      required: false,
    });
    setFormError('');
  }

  function startEditRule(rule: CategoryRule) {
    setRulesPanelOpen(true);
    setEditingRuleId(rule.id);
    setIsNewRuleDraft(false);
    setRuleDraft({
      ...rule,
      category_ids: [...rule.category_ids],
    });
    setFormError('');
  }

  function cancelEditRule() {
    setEditingRuleId(null);
    setRuleDraft(null);
    setIsNewRuleDraft(false);
  }

  function commitRuleDraft() {
    if (!ruleDraft) return;
    const trimmedName = ruleDraft.name.trim();
    if (!trimmedName || ruleDraft.category_ids.length < 2) return;
    const nextRule: CategoryRule = {
      ...ruleDraft,
      name: trimmedName,
    };
    setRules((prev) =>
      isNewRuleDraft
        ? [...prev, nextRule]
        : prev.map((r) => (r.id === nextRule.id ? nextRule : r)),
    );
    setEditingRuleId(null);
    setRuleDraft(null);
    setIsNewRuleDraft(false);
    setFormError('');
  }

  function toggleDraftCategory(catId: string) {
    if (!ruleDraft) return;
    setRuleDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.category_ids.includes(catId);
      return {
        ...prev,
        category_ids: exists
          ? prev.category_ids.filter((id) => id !== catId)
          : [...prev.category_ids, catId],
      };
    });
  }

  function jumpToRule(rule: CategoryRule) {
    startEditRule(rule);
    window.requestAnimationFrame(() => {
      rulesSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  }

  function toggleCat(catId: string) {
    setOpenCatIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) {
        next.delete(catId);
        if (sortingItemsCatId === catId) setSortingItemsCatId(null);
      } else {
        next.add(catId);
      }
      return next;
    });
  }

  function toggleCatNote(catId: string) {
    setOpenCatNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  }

  function toggleCatCompat(catId: string) {
    setOpenCatCompatIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  }

  function expandAllCats() {
    setOpenCatIds(new Set(cats.map((c) => c.id)));
  }

  function collapseAllCats() {
    setOpenCatIds(new Set());
    setOpenCatNoteIds(new Set());
    setOpenCatCompatIds(new Set());
    setOpenItemId(null);
    setSortingItemsCatId(null);
  }

  function addCategory() {
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    const id = 'cat-' + Date.now();
    setCats((prev) => [
      ...prev,
      {
        id,
        name: trimmed,
        selection_mode: 'single',
        is_required: false,
        note: '',
        note_public: true,
        requires_category_ids: [],
      },
    ]);
    setIsSortingCats(false);
    setOpenCatIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setNewCatName('');
    setFormError('');
  }

  function executeRemoveCategory(catId: string) {
    if (cats.length <= 1) return;
    const nextCats = cats
      .filter((c) => c.id !== catId)
      .map((c) => ({
        ...c,
        requires_category_ids: c.requires_category_ids.filter(
          (id) => id !== catId,
        ),
      }));
    const removedItemIds = new Set(
      rows.filter((r) => r.category_id === catId).map((r) => r.id),
    );
    setCats(nextCats);
    setRows((prev) => prev.filter((r) => r.category_id !== catId));
    setRules((prev) =>
      prev
        .map((r) => ({
          ...r,
          category_ids: r.category_ids.filter((id) => id !== catId),
        }))
        .filter((r) => r.category_ids.length >= 2),
    );
    if (ruleDraft) {
      const filtered = ruleDraft.category_ids.filter((id) => id !== catId);
      setRuleDraft({ ...ruleDraft, category_ids: filtered });
    }
    setOpenCatIds((prev) => {
      const next = new Set(prev);
      next.delete(catId);
      return next;
    });
    setOpenCatNoteIds((prev) => {
      const next = new Set(prev);
      next.delete(catId);
      return next;
    });
    if (openItemId && removedItemIds.has(openItemId)) {
      setOpenItemId(null);
    }
    if (sortingItemsCatId === catId) {
      setSortingItemsCatId(null);
    }
  }

  function executeRemoveItem(itemId: string) {
    if (rows.length <= 1) return;
    setRows((prev) => prev.filter((r) => r.id !== itemId));
    if (openItemId === itemId) setOpenItemId(null);
  }

  function executeRemoveRule(ruleId: string) {
    setRules((prev) => prev.filter((r) => r.id !== ruleId));
    if (editingRuleId === ruleId) {
      cancelEditRule();
    }
  }

  function addMinutes(id: string, delta: number) {
    setRows((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              duration_minutes: Math.min(
                MAX_DURATION_MINUTES,
                Math.max(0, r.duration_minutes + delta),
              ),
            }
          : r,
      ),
    );
  }

  function reorderCategoryItems(catId: string, reordered: LocalServiceRow[]) {
    setRows((prev) => {
      let cursor = 0;
      return prev.map((r) =>
        r.category_id === catId ? reordered[cursor++] : r,
      );
    });
  }

  function buildAdminItemSummary(item: LocalServiceRow): string {
    const unitSuffix =
      item.pricing_mode === 'quantity' && item.price_unit.trim()
        ? ` / ${item.price_unit.trim()}`
        : '';

    let pricePart = '待報價';
    if (item.price.trim() !== '') {
      const num = Number(item.price);
      if (!Number.isNaN(num) && num >= 0) {
        pricePart = num === 0 ? '免費' : `${formatPrice(num)}${unitSuffix}`;
      }
    }

    let durationPart = '尚未設定';
    if (item.duration_minutes > 0) {
      const durBase = formatDuration(item.duration_minutes);
      durationPart =
        item.pricing_mode === 'quantity' &&
        item.duration_mode === 'per_unit' &&
        item.price_unit.trim()
          ? `${durBase} / ${item.price_unit.trim()}`
          : durBase;
    }

    return `${pricePart} · ${durationPart}`;
  }

  function getCategoryNoteStatus(cat: LocalCategory): string {
    if (!cat.note.trim()) return '未設定';
    return cat.note_public ? '公開' : '僅後台';
  }

  function serializeState(
    nextCats: LocalCategory[],
    nextRows: LocalServiceRow[],
    nextRules: CategoryRule[],
    nextShowPrice: boolean,
    nextShowDuration: boolean,
  ) {
    return JSON.stringify({
      showPrice: nextShowPrice,
      showDuration: nextShowDuration,
      rules: nextRules,
      cats: nextCats,
      rows: nextRows,
    });
  }

  const initialStateRef = useRef<{
    cats: LocalCategory[];
    rows: LocalServiceRow[];
    rules: CategoryRule[];
    showPrice: boolean;
    showDuration: boolean;
    snapshot: string;
  } | null>(null);
  if (initialStateRef.current === null) {
    initialStateRef.current = {
      cats,
      rows,
      rules,
      showPrice: localShowPrice,
      showDuration: localShowDuration,
      snapshot: serializeState(cats, rows, rules, localShowPrice, localShowDuration),
    };
  }

  async function submitSave(): Promise<boolean> {
    setFormError('');

    if (ruleDraft) {
      setFormError('尚有編輯中的跨類別選擇限制，請先點擊「完成設定」或「取消編輯」');
      setRulesPanelOpen(true);
      rulesSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
      return false;
    }

    const validCats = cats
      .map((c) => ({ ...c, name: c.name.trim(), note: c.note.trim() }))
      .filter((c) => c.name);
    if (!validCats.length) {
      setFormError('請至少保留一個有效的服務類別');
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return false;
    }

    const validCatIds = new Set(validCats.map((c) => c.id));
    const orderedRows: LocalServiceRow[] = [];
    for (const c of validCats) {
      for (const r of rows) {
        if (r.category_id === c.id) orderedRows.push(r);
      }
    }

    const validRows: SaveServicesPayload['services'] = [];
    for (const r of orderedRows) {
      const name = r.name.trim();
      if (!name) continue;
      const pricingMode = r.pricing_mode;
      const unit = r.price_unit.trim();
      const maxQty = Number(r.max_quantity);
      if (pricingMode === 'quantity') {
        if (!unit) {
          setFormError(`「${name}」已設為依數量計價，請填寫計價單位`);
          setOpenCatIds((prev) => new Set(prev).add(r.category_id));
          setOpenItemId(r.id);
          cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return false;
        }
        if (!Number.isInteger(maxQty) || maxQty < 1 || maxQty > 99) {
          setFormError(`「${name}」的數量上限需為 1～99 的整數`);
          setOpenCatIds((prev) => new Set(prev).add(r.category_id));
          setOpenItemId(r.id);
          cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return false;
        }
      }
      validRows.push({
        id: r.id,
        category_id: validCatIds.has(r.category_id)
          ? r.category_id
          : validCats[0].id,
        name,
        duration_minutes: r.duration_minutes,
        price: r.price.trim() === '' ? null : Number(r.price),
        pricing_mode: pricingMode,
        price_unit: pricingMode === 'quantity' ? unit : '',
        max_quantity: pricingMode === 'quantity' ? maxQty : 10,
        duration_mode:
          pricingMode === 'quantity' ? r.duration_mode : 'fixed',
        note: r.note.trim(),
        note_public: r.note_public,
      });
    }

    if (!validRows.length) {
      setFormError('請至少新增並填寫一個服務細項名稱');
      cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return false;
    }

    const validRules = rules
      .map((r) => ({
        ...r,
        name: r.name.trim(),
        category_ids: r.category_ids.filter((id) => validCatIds.has(id)),
      }))
      .filter((r) => r.name && r.category_ids.length >= 2);

    setIsSortingCats(false);
    setSortingItemsCatId(null);

    const saved = await onSave({
      show_price: localShowPrice,
      show_duration: localShowDuration,
      category_rules: validRules,
      categories: validCats,
      services: validRows,
    });
    return saved !== false;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submitSave();
  }

  const guardRef = useRef<UnsavedGuardEntry>({
    isDirty: () => false,
    save: async () => true,
    discard: () => {},
  });
  guardRef.current = {
    isDirty: () => {
      if (ruleDraft !== null || newCatName.trim().length > 0) return true;
      const cur = serializeState(
        cats,
        rows,
        rules,
        localShowPrice,
        localShowDuration,
      );
      return cur !== initialStateRef.current?.snapshot;
    },
    save: () => submitSave(),
    discard: () => {
      const init = initialStateRef.current;
      if (!init) return;
      setCats(init.cats);
      setRows(init.rows);
      setRules(init.rules);
      setLocalShowPrice(init.showPrice);
      setLocalShowDuration(init.showDuration);
      setRuleDraft(null);
      setEditingRuleId(null);
      setIsNewRuleDraft(false);
      setNewCatName('');
      setFormError('');
      setIsSortingCats(false);
      setSortingItemsCatId(null);
    },
  };

  useEffect(() => {
    if (!onRegisterGuard) return;
    onRegisterGuard({
      isDirty: () => guardRef.current.isDirty(),
      save: () => guardRef.current.save(),
      discard: () => guardRef.current.discard(),
    });
    return () => onRegisterGuard(null);
  }, [onRegisterGuard]);

  const allExpanded = cats.length > 0 && openCatIds.size === cats.length;

  return (
    <section
      ref={cardRef}
      className="card settings-card services-settings-card"
    >
      <h2>類別與項目設定</h2>

      {/* 01 顧客端顯示設定 */}
      <div className="svc-display-card">
        <div className="svc-display-head">
          <span>顧客端顯示設定</span>
        </div>
        <div className="svc-display-rows">
          <label className="svc-display-row">
            <span>顯示價格</span>
            <button
              type="button"
              role="switch"
              aria-checked={localShowPrice}
              aria-label="顯示價格"
              className={`svc-switch ${localShowPrice ? 'is-on' : ''}`}
              onClick={() => setLocalShowPrice((v) => !v)}
            >
              <span className="svc-switch-thumb" />
            </button>
          </label>
          <label className="svc-display-row">
            <span>顯示所需時長</span>
            <button
              type="button"
              role="switch"
              aria-checked={localShowDuration}
              aria-label="顯示所需時長"
              className={`svc-switch ${localShowDuration ? 'is-on' : ''}`}
              onClick={() => setLocalShowDuration((v) => !v)}
            >
              <span className="svc-switch-thumb" />
            </button>
          </label>
        </div>
        <p className="svc-display-hint">
          僅影響顧客端顯示，不影響後台資料及預約計算。
        </p>
        {(!localShowPrice || !localShowDuration) && hasAnyPublicNote && (
          <div className="svc-note-warn-banner" role="status">
            <AlertCircle size={15} aria-hidden="true" />
            <span>
              已關閉部分顧客端顯示，請確認已填寫的公開備註是否仍包含金額或時長資訊。
            </span>
          </div>
        )}
      </div>

      {/* 02 跨類別選擇限制（預設收合） */}
      <div className="svc-rules-card" ref={rulesSectionRef}>
        <button
          type="button"
          className="svc-rules-trigger"
          aria-expanded={rulesPanelOpen}
          onClick={() => setRulesPanelOpen((v) => !v)}
        >
          <span className="svc-rules-trigger-left">
            <span className="svc-rules-ico" aria-hidden="true">
              <SlidersHorizontal size={16} />
            </span>
            <span className="svc-rules-trigger-text">
              <strong>跨類別選擇限制</strong>
              <span>設定哪些類別不能同時選擇</span>
            </span>
          </span>
          <span className="svc-rules-trigger-right">
            <em>{rules.length} 組</em>
            <ChevronDown
              size={16}
              className={`category-accordion-chevron ${rulesPanelOpen ? 'rotated' : ''}`}
            />
          </span>
        </button>

        <div
          className={`accordion-collapse ${rulesPanelOpen ? 'is-open' : ''}`}
          aria-hidden={!rulesPanelOpen}
        >
          <div className="accordion-collapse-inner">
            {rulesPanelOpen && (
            <div className="svc-rules-body">
              {rules.map((rule) => {
                const isEditing = editingRuleId === rule.id && !isNewRuleDraft;
                const memberNames = rule.category_ids
                  .map((id) => cats.find((c) => c.id === id)?.name)
                  .filter(Boolean);

                if (isEditing && ruleDraft) {
                  return (
                    <RuleEditorBox
                      key={rule.id}
                      draft={ruleDraft}
                      cats={cats}
                      otherRules={rules.filter((r) => r.id !== rule.id)}
                      onChange={setRuleDraft}
                      onToggleCat={toggleDraftCategory}
                      onCancel={cancelEditRule}
                      onCommit={commitRuleDraft}
                    />
                  );
                }

                return (
                  <div className="svc-rule-summary-card" key={rule.id}>
                    <button
                      type="button"
                      className="svc-rule-summary-main"
                      onClick={() => startEditRule(rule)}
                    >
                      <div className="svc-rule-summary-title">
                        <strong>{rule.name}</strong>
                        <span
                          className={`svc-rule-badge ${rule.required ? 'is-required' : ''}`}
                        >
                          {rule.required ? '必選一項' : '可不選'}
                        </span>
                      </div>
                      <span className="svc-rule-summary-cats">
                        {memberNames.length
                          ? memberNames.join('、')
                          : `${rule.category_ids.length} 個類別`}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="svc-trash-btn"
                      aria-label={`刪除選擇限制 ${rule.name}`}
                      onClick={() =>
                        setConfirmTarget({
                          type: 'rule',
                          id: rule.id,
                          name: rule.name,
                        })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}

              {isNewRuleDraft && ruleDraft && (
                <RuleEditorBox
                  draft={ruleDraft}
                  cats={cats}
                  otherRules={rules}
                  onChange={setRuleDraft}
                  onToggleCat={toggleDraftCategory}
                  onCancel={cancelEditRule}
                  onCommit={commitRuleDraft}
                />
              )}

              {!rules.length && !isNewRuleDraft && (
                <p className="svc-rules-empty">
                  尚未建立跨類別選擇限制。例如可將「基本款式、自由發揮款、指定造型款」設為同一組，讓顧客合計最多選一項。
                </p>
              )}

              {!isNewRuleDraft && (
                <>
                  <button
                    type="button"
                    className="svc-add-item-pill svc-add-rule-btn"
                    disabled={unassignedCatCount < 2 || Boolean(ruleDraft)}
                    onClick={startNewRule}
                  >
                    <Plus size={15} />
                    新增選擇限制
                  </button>
                  {unassignedCatCount < 2 && (
                    <p className="svc-rules-lock-hint">
                      剩餘未分組類別不足 2 個，無法再新增選擇限制。
                    </p>
                  )}
                </>
              )}
            </div>
            )}
          </div>
        </div>
      </div>

      <div className="svc-section-divider" />

      {/* 03 服務類別管理 */}
      <h3 className="svc-sub-heading">服務類別管理</h3>

      <div className="category-add-row">
        <input
          type="text"
          maxLength={40}
          placeholder="輸入新類別名稱"
          value={newCatName}
          onChange={(e) => setNewCatName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCategory();
            }
          }}
        />
        <button
          type="button"
          className="btn ghost category-add-pill-btn"
          onClick={addCategory}
          disabled={!newCatName.trim()}
        >
          <Plus size={15} />
          新增
        </button>
      </div>

      <div className="svc-toolbar-row svc-toolbar-row--compact">
        <span className="svc-overview-inline">
          {cats.length} 個類別 · {rows.length} 個細項
        </span>

        <div className="svc-toolbar-right">
          <button
            type="button"
            className={`svc-sort-pill svc-sort-pill--sm ${isSortingCats ? 'is-active' : ''}`}
            disabled={cats.length < 2 && !isSortingCats}
            onClick={() => {
              setIsSortingCats((prev) => {
                const next = !prev;
                if (next) {
                  setSortingItemsCatId(null);
                  setOpenItemId(null);
                }
                return next;
              });
            }}
          >
            {isSortingCats ? (
              <>
                <Check size={13} />
                完成排序
              </>
            ) : (
              <>
                <ArrowUpDown size={13} />
                類別排序
              </>
            )}
          </button>

          {!isSortingCats && (
            <button
              type="button"
              className="svc-link-action"
              onClick={allExpanded ? collapseAllCats : expandAllCats}
            >
              {allExpanded ? '全部收合' : '全部展開'}
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        {isSortingCats ? (
          <div className="svc-sort-stage">
            <p className="svc-sort-tip">長按拖曳即可調整類別順序</p>
            <ReorderList
              items={cats}
              variant="category"
              onReorder={(nextCats) => setCats(nextCats)}
              renderContent={(cat) => {
                const count = rows.filter(
                  (r) => r.category_id === cat.id,
                ).length;
                return (
                  <div className="reorder-cat-meta">
                    <strong>{cat.name || '未命名類別'}</strong>
                    <span>{count} 個細項</span>
                  </div>
                );
              }}
            />
          </div>
        ) : (
          <div className="category-sections">
            {cats.map((cat) => {
              const catItems = rows.filter((r) => r.category_id === cat.id);
              const isOpen = openCatIds.has(cat.id);
              const isSortingThisCat = sortingItemsCatId === cat.id;
              const linkedRule = catRuleMap.get(cat.id) || null;
              const noteOpen = openCatNoteIds.has(cat.id);
              const compatOpen = openCatCompatIds.has(cat.id);
              const validReqs = cat.requires_category_ids.filter((rid) =>
                cats.some((c) => c.id === rid && c.id !== cat.id),
              );
              const noteStatus = getCategoryNoteStatus(cat);
              const selectionSummary = linkedRule
                ? `屬於「${linkedRule.name}」`
                : `${cat.selection_mode === 'multiple' ? '可複選' : '單選'}・${cat.is_required ? '必選' : '選填'}`;

              return (
                <div
                  className={`category-section ${isOpen ? 'is-open' : ''}`}
                  key={cat.id}
                >
                  <div className="category-accordion-head">
                    <button
                      type="button"
                      className="category-accordion-trigger"
                      aria-expanded={isOpen}
                      onClick={() => toggleCat(cat.id)}
                    >
                      <span className="category-accordion-title">
                        <strong>{cat.name || '未命名類別'}</strong>
                        <span className="category-subcount">
                          {catItems.length} 項 · {selectionSummary}
                        </span>
                      </span>
                      <ChevronDown
                        size={17}
                        className={`category-accordion-chevron ${isOpen ? 'rotated' : ''}`}
                      />
                    </button>
                    {cats.length > 1 && (
                      <button
                        type="button"
                        className="svc-trash-btn"
                        aria-label={`刪除類別 ${cat.name || '未命名類別'}`}
                        onClick={() => {
                          const breakingRuleName =
                            linkedRule && linkedRule.category_ids.length <= 2
                              ? linkedRule.name
                              : null;
                          setConfirmTarget({
                            type: 'category',
                            id: cat.id,
                            name: cat.name || '未命名類別',
                            itemCount: catItems.length,
                            breakingRuleName,
                          });
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>

                  <div
                    className={`accordion-collapse ${isOpen ? 'is-open' : ''}`}
                    aria-hidden={!isOpen}
                  >
                    <div className="accordion-collapse-inner">
                      {isOpen && (
                      <div className="category-accordion-body">
                        <label className="svc-field svc-cat-name-field">
                          <span>類別名稱</span>
                          <input
                            type="text"
                            maxLength={40}
                            value={cat.name}
                            placeholder="類別名稱"
                            onChange={(e) => {
                              const val = e.target.value;
                              setCats((prev) =>
                                prev.map((item) =>
                                  item.id === cat.id
                                    ? { ...item, name: val }
                                    : item,
                                ),
                              );
                            }}
                          />
                        </label>

                        {/* 05 類別預約選擇設定 */}
                        {linkedRule ? (
                          <div className="svc-linked-rule-box">
                            <div className="svc-linked-rule-title">
                              <Link2 size={14} aria-hidden="true" />
                              <strong>已加入「{linkedRule.name}」</strong>
                            </div>
                            <p>選擇方式由跨類別選擇限制統一管理。</p>
                            <button
                              type="button"
                              className="svc-linked-rule-btn"
                              onClick={() => jumpToRule(linkedRule)}
                            >
                              編輯所屬限制
                            </button>
                          </div>
                        ) : (
                          <div className="svc-cat-selection-box">
                            <span className="svc-field-label">
                              此類別可以選擇幾個項目？
                            </span>
                            <SlidingPillGroup
                              className="svc-seg-pills"
                              value={cat.selection_mode}
                              onChange={(val) =>
                                setCats((prev) =>
                                  prev.map((item) =>
                                    item.id === cat.id
                                      ? { ...item, selection_mode: val }
                                      : item,
                                  ),
                                )
                              }
                              items={[
                                { key: 'single', content: '最多選擇一項' },
                                { key: 'multiple', content: '可以選擇多項' },
                              ]}
                            />
                            <label className="svc-display-row svc-inline-switch-row">
                              <span className="svc-inline-switch-text">
                                <strong>必須選擇此類別</strong>
                                <small>開啟後，顧客不可略過此類別。</small>
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={cat.is_required}
                                aria-label="必須選擇此類別"
                                className={`svc-switch ${cat.is_required ? 'is-on' : ''}`}
                                onClick={() =>
                                  setCats((prev) =>
                                    prev.map((item) =>
                                      item.id === cat.id
                                        ? {
                                            ...item,
                                            is_required: !item.is_required,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                              >
                                <span className="svc-switch-thumb" />
                              </button>
                            </label>
                          </div>
                        )}

                        {/* 10 類別備註（獨立折疊） */}
                        <div
                          className={`svc-cat-note-box ${noteOpen ? 'is-open' : ''}`}
                        >
                          <button
                            type="button"
                            className="svc-cat-note-trigger"
                            aria-expanded={noteOpen}
                            onClick={() => toggleCatNote(cat.id)}
                          >
                            <span className="svc-cat-note-label">
                              <FileText size={14} aria-hidden="true" />
                              <strong>類別備註</strong>
                            </span>
                            <span className="svc-cat-note-status">
                              <em
                                className={
                                  noteStatus === '公開' ? 'is-public' : ''
                                }
                              >
                                {noteStatus}
                              </em>
                              <ChevronDown
                                size={15}
                                className={`category-accordion-chevron ${noteOpen ? 'rotated' : ''}`}
                              />
                            </span>
                          </button>

                          <div
                            className={`accordion-collapse ${noteOpen ? 'is-open' : ''}`}
                            aria-hidden={!noteOpen}
                          >
                            <div className="accordion-collapse-inner">
                              {noteOpen && (
                              <div className="svc-cat-note-body">
                                <p className="svc-note-sub">
                                  選填・適用於整個服務類別。
                                </p>
                                <textarea
                                  rows={3}
                                  maxLength={500}
                                  placeholder="輸入此類別共用的服務說明、收費規則或注意事項"
                                  value={cat.note}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setCats((prev) =>
                                      prev.map((item) =>
                                        item.id === cat.id
                                          ? { ...item, note: val }
                                          : item,
                                      ),
                                    );
                                  }}
                                />
                                <label className="svc-display-row svc-note-switch-row">
                                  <span>顯示於顧客端</span>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={cat.note_public}
                                    aria-label="類別備註顯示於顧客端"
                                    className={`svc-switch ${cat.note_public ? 'is-on' : ''}`}
                                    onClick={() =>
                                      setCats((prev) =>
                                        prev.map((item) =>
                                          item.id === cat.id
                                            ? {
                                                ...item,
                                                note_public: !item.note_public,
                                              }
                                            : item,
                                        ),
                                      )
                                    }
                                  >
                                    <span className="svc-switch-thumb" />
                                  </button>
                                </label>
                                {cat.note.trim() && cat.note_public && (
                                  <div className="svc-note-preview">
                                    <span>顧客端備註預覽</span>
                                    <p>{cat.note}</p>
                                  </div>
                                )}
                              </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* 16 適用條件（選填，預設收合且展開才掛載） */}
                        {cats.length > 1 && (
                          <div
                            className={`svc-cat-note-box ${compatOpen ? 'is-open' : ''}`}
                          >
                            <button
                              type="button"
                              className="svc-cat-note-trigger"
                              aria-expanded={compatOpen}
                              onClick={() => toggleCatCompat(cat.id)}
                            >
                              <span className="svc-cat-note-label">
                                <Link2 size={14} aria-hidden="true" />
                                <strong>適用條件</strong>
                              </span>
                              <span className="svc-cat-note-status">
                                <em
                                  className={
                                    validReqs.length > 0 ? 'is-public' : ''
                                  }
                                >
                                  {validReqs.length > 0
                                    ? `限搭配 ${validReqs.length} 個類別`
                                    : '無限制'}
                                </em>
                                <ChevronDown
                                  size={15}
                                  className={`category-accordion-chevron ${compatOpen ? 'rotated' : ''}`}
                                />
                              </span>
                            </button>

                            <div
                              className={`accordion-collapse ${compatOpen ? 'is-open' : ''}`}
                              aria-hidden={!compatOpen}
                            >
                              <div className="accordion-collapse-inner">
                                {compatOpen && (
                                  <div className="svc-cat-note-body">
                                    <p className="svc-note-sub">
                                      選填・勾選後，顧客須先選擇以下任一類別的項目才可加選此類別；不勾選則所有情況皆可選。
                                    </p>
                                    <div className="svc-rule-cat-list">
                                      {cats
                                        .filter((other) => other.id !== cat.id)
                                        .map((other) => {
                                          const checked = validReqs.includes(
                                            other.id,
                                          );
                                          return (
                                            <button
                                              type="button"
                                              key={other.id}
                                              className={`svc-rule-cat-option ${checked ? 'is-checked' : ''}`}
                                              aria-pressed={checked}
                                              onClick={() =>
                                                setCats((prev) =>
                                                  prev.map((item) => {
                                                    if (item.id !== cat.id)
                                                      return item;
                                                    const has =
                                                      item.requires_category_ids.includes(
                                                        other.id,
                                                      );
                                                    return {
                                                      ...item,
                                                      requires_category_ids: has
                                                        ? item.requires_category_ids.filter(
                                                            (id) =>
                                                              id !== other.id,
                                                          )
                                                        : [
                                                            ...item.requires_category_ids,
                                                            other.id,
                                                          ],
                                                    };
                                                  }),
                                                )
                                              }
                                            >
                                              <span
                                                className="svc-rule-check-circle"
                                                aria-hidden="true"
                                              >
                                                {checked && (
                                                  <Check
                                                    size={12}
                                                    strokeWidth={3}
                                                  />
                                                )}
                                              </span>
                                              <span className="svc-rule-cat-texts">
                                                <strong>
                                                  {other.name || '未命名類別'}
                                                </strong>
                                              </span>
                                            </button>
                                          );
                                        })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* 細項清單 + 細項排序 */}
                        <div className="category-section-head">
                          <span className="category-items-label">細項清單</span>
                          <button
                            type="button"
                            className={`svc-sort-pill svc-sort-pill--sm ${isSortingThisCat ? 'is-active' : ''}`}
                            disabled={catItems.length < 2 && !isSortingThisCat}
                            onClick={() => {
                              setOpenItemId(null);
                              setSortingItemsCatId((prev) =>
                                prev === cat.id ? null : cat.id,
                              );
                            }}
                          >
                            {isSortingThisCat ? (
                              <>
                                <Check size={13} />
                                完成排序
                              </>
                            ) : (
                              <>
                                <ArrowUpDown size={13} />
                                細項排序
                              </>
                            )}
                          </button>
                        </div>

                        {isSortingThisCat ? (
                          <div className="svc-sort-stage svc-sort-stage--inner">
                            <p className="svc-sort-tip">
                              長按拖曳即可調整細項順序
                            </p>
                            <ReorderList
                              items={catItems}
                              variant="service"
                              onReorder={(reordered) =>
                                reorderCategoryItems(cat.id, reordered)
                              }
                              renderContent={(item) => (
                                <strong className="reorder-svc-name">
                                  {item.name || '未命名細項'}
                                </strong>
                              )}
                            />
                          </div>
                        ) : (
                          <>
                            <div className="service-cards-list">
                              {catItems.map((item) => {
                                const itemOpen = openItemId === item.id;
                                const summary = buildAdminItemSummary(item);
                                const hasNote = Boolean(item.note.trim());
                                return (
                                  <div
                                    className={`svc-item-accordion ${itemOpen ? 'is-open' : ''}`}
                                    key={item.id}
                                  >
                                    <div className="svc-item-head">
                                      <button
                                        type="button"
                                        className="svc-item-trigger"
                                        aria-expanded={itemOpen}
                                        onClick={() =>
                                          setOpenItemId((prev) =>
                                            prev === item.id ? null : item.id,
                                          )
                                        }
                                      >
                                        <span className="svc-item-summary">
                                          <strong>
                                            {item.name || '未命名細項'}
                                          </strong>
                                          <span className="svc-item-summary-meta">
                                            {summary}
                                          </span>
                                          {hasNote && (
                                            <span className="svc-item-note-tag">
                                              <FileText
                                                size={12}
                                                aria-hidden="true"
                                              />
                                              {item.note_public
                                                ? '公開備註'
                                                : '僅後台備註'}
                                            </span>
                                          )}
                                        </span>
                                        <ChevronDown
                                          size={16}
                                          className={`category-accordion-chevron ${itemOpen ? 'rotated' : ''}`}
                                        />
                                      </button>
                                      {rows.length > 1 && (
                                        <button
                                          type="button"
                                          className="svc-trash-btn"
                                          aria-label={`刪除細項 ${item.name || '未命名細項'}`}
                                          onClick={() =>
                                            setConfirmTarget({
                                              type: 'item',
                                              id: item.id,
                                              name: item.name || '未命名細項',
                                            })
                                          }
                                        >
                                          <Trash2 size={15} />
                                        </button>
                                      )}
                                    </div>

                                    <div
                                      className={`accordion-collapse ${itemOpen ? 'is-open' : ''}`}
                                      aria-hidden={!itemOpen}
                                    >
                                      <div className="accordion-collapse-inner">
                                        {itemOpen && (
                                        <div className="svc-item-editor">
                                          <label className="svc-field">
                                            <span>項目名稱</span>
                                            <input
                                              type="text"
                                              maxLength={50}
                                              placeholder="例如：單色凝膠"
                                              value={item.name}
                                              onChange={(e) => {
                                                const val = e.target.value;
                                                setRows((prev) =>
                                                  prev.map((r) =>
                                                    r.id === item.id
                                                      ? { ...r, name: val }
                                                      : r,
                                                  ),
                                                );
                                              }}
                                            />
                                          </label>

                                          <label className="svc-field">
                                            <span>價目（選填）</span>
                                            <input
                                              type="number"
                                              min={0}
                                              max={999999}
                                              step={1}
                                              placeholder="留空為待報價，0 為免費"
                                              value={item.price}
                                              onChange={(e) => {
                                                const val = e.target.value;
                                                setRows((prev) =>
                                                  prev.map((r) =>
                                                    r.id === item.id
                                                      ? { ...r, price: val }
                                                      : r,
                                                  ),
                                                );
                                              }}
                                            />
                                          </label>

                                          {/* 08 計價方式 */}
                                          <div className="svc-pricing-block">
                                            <span className="svc-field-label">
                                              計價方式
                                            </span>
                                            <SlidingPillGroup
                                              className="svc-seg-pills"
                                              value={item.pricing_mode}
                                              onChange={(val) =>
                                                setRows((prev) =>
                                                  prev.map((r) =>
                                                    r.id === item.id
                                                      ? {
                                                          ...r,
                                                          pricing_mode: val,
                                                        }
                                                      : r,
                                                  ),
                                                )
                                              }
                                              items={[
                                                {
                                                  key: 'fixed',
                                                  content: '單次計價',
                                                },
                                                {
                                                  key: 'quantity',
                                                  content: '依數量計價',
                                                },
                                              ]}
                                            />

                                            {item.pricing_mode ===
                                              'quantity' && (
                                              <div className="svc-qty-config">
                                                <div className="svc-qty-row">
                                                  <label className="svc-field">
                                                    <span>計價單位</span>
                                                    <input
                                                      type="text"
                                                      maxLength={12}
                                                      placeholder="如：指、色、人"
                                                      value={item.price_unit}
                                                      onChange={(e) => {
                                                        const val =
                                                          e.target.value;
                                                        setRows((prev) =>
                                                          prev.map((r) =>
                                                            r.id === item.id
                                                              ? {
                                                                  ...r,
                                                                  price_unit:
                                                                    val,
                                                                }
                                                              : r,
                                                          ),
                                                        );
                                                      }}
                                                    />
                                                  </label>
                                                  <label className="svc-field">
                                                    <span>數量上限</span>
                                                    <input
                                                      type="number"
                                                      min={1}
                                                      max={99}
                                                      step={1}
                                                      value={item.max_quantity}
                                                      onChange={(e) => {
                                                        const val =
                                                          e.target.value;
                                                        setRows((prev) =>
                                                          prev.map((r) =>
                                                            r.id === item.id
                                                              ? {
                                                                  ...r,
                                                                  max_quantity:
                                                                    val,
                                                                }
                                                              : r,
                                                          ),
                                                        );
                                                      }}
                                                    />
                                                  </label>
                                                </div>

                                                <div className="svc-qty-dur-mode">
                                                  <span className="svc-field-label">
                                                    數量時長計算
                                                  </span>
                                                  <SlidingPillGroup
                                                    className="svc-seg-pills"
                                                    value={item.duration_mode}
                                                    onChange={(val) =>
                                                      setRows((prev) =>
                                                        prev.map((r) =>
                                                          r.id === item.id
                                                            ? {
                                                                ...r,
                                                                duration_mode:
                                                                  val,
                                                              }
                                                            : r,
                                                        ),
                                                      )
                                                    }
                                                    items={[
                                                      {
                                                        key: 'fixed',
                                                        content: '固定時長',
                                                      },
                                                      {
                                                        key: 'per_unit',
                                                        content: '依數量累計',
                                                      },
                                                    ]}
                                                  />
                                                </div>
                                              </div>
                                            )}
                                          </div>

                                          {/* 09 所需時長（0～720 分鐘） */}
                                          <div className="svc-duration-editor">
                                            <span className="svc-field-label">
                                              所需時長
                                            </span>
                                            {editingDurationId === item.id ? (
                                              <div className="svc-duration-display is-editing">
                                                <div className="svc-duration-input-row">
                                                  <input
                                                    type="number"
                                                    inputMode="numeric"
                                                    min={0}
                                                    max={MAX_DURATION_MINUTES}
                                                    autoFocus
                                                    aria-label="直接輸入所需時長（分鐘）"
                                                    value={durationDraft}
                                                    onChange={(e) =>
                                                      setDurationDraft(
                                                        e.target.value,
                                                      )
                                                    }
                                                    onBlur={() => {
                                                      const parsed = Number(
                                                        durationDraft.trim(),
                                                      );
                                                      if (
                                                        durationDraft.trim() !==
                                                          '' &&
                                                        Number.isFinite(parsed)
                                                      ) {
                                                        const clamped = Math.min(
                                                          MAX_DURATION_MINUTES,
                                                          Math.max(
                                                            0,
                                                            Math.round(parsed),
                                                          ),
                                                        );
                                                        setRows((prev) =>
                                                          prev.map((r) =>
                                                            r.id === item.id
                                                              ? {
                                                                  ...r,
                                                                  duration_minutes:
                                                                    clamped,
                                                                }
                                                              : r,
                                                          ),
                                                        );
                                                      }
                                                      setEditingDurationId(null);
                                                    }}
                                                    onKeyDown={(e) => {
                                                      if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        e.currentTarget.blur();
                                                      } else if (
                                                        e.key === 'Escape'
                                                      ) {
                                                        e.preventDefault();
                                                        setEditingDurationId(
                                                          null,
                                                        );
                                                      }
                                                    }}
                                                  />
                                                  <b>分鐘</b>
                                                </div>
                                                <span>
                                                  輸入 0～{MAX_DURATION_MINUTES}{' '}
                                                  分鐘後按 Enter 套用
                                                </span>
                                              </div>
                                            ) : (
                                              <button
                                                type="button"
                                                className="svc-duration-display is-interactive"
                                                onClick={() => {
                                                  setEditingDurationId(item.id);
                                                  setDurationDraft(
                                                    String(
                                                      item.duration_minutes,
                                                    ),
                                                  );
                                                }}
                                              >
                                                <strong className="svc-duration-display-main">
                                                  {item.duration_minutes > 0
                                                    ? formatDuration(
                                                        item.duration_minutes,
                                                      )
                                                    : '0 分鐘'}
                                                  <Pencil
                                                    size={14}
                                                    className="svc-duration-edit-icon"
                                                  />
                                                </strong>
                                                <span>
                                                  {item.duration_minutes > 0
                                                    ? `共 ${item.duration_minutes} 分鐘・可直接輸入`
                                                    : '0 分鐘（不增加施作時間）・可直接輸入'}
                                                </span>
                                              </button>
                                            )}
                                            <div className="svc-duration-grid">
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes <= 0
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, -5)
                                                }
                                              >
                                                −5 分
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes <= 0
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, -15)
                                                }
                                              >
                                                −15 分
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes <= 0
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, -30)
                                                }
                                              >
                                                −30 分
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes <= 0
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, -60)
                                                }
                                              >
                                                −60 分
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes >=
                                                  MAX_DURATION_MINUTES
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, 5)
                                                }
                                              >
                                                +5 分
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes >=
                                                  MAX_DURATION_MINUTES
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, 15)
                                                }
                                              >
                                                +15 分
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes >=
                                                  MAX_DURATION_MINUTES
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, 30)
                                                }
                                              >
                                                +30 分
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  item.duration_minutes >=
                                                  MAX_DURATION_MINUTES
                                                }
                                                onClick={() =>
                                                  addMinutes(item.id, 60)
                                                }
                                              >
                                                +60 分
                                              </button>
                                            </div>
                                            <div className="svc-duration-quick-row">
                                              <button
                                                type="button"
                                                className="svc-duration-reset"
                                                disabled={
                                                  item.duration_minutes === 0
                                                }
                                                onClick={() =>
                                                  setRows((prev) =>
                                                    prev.map((r) =>
                                                      r.id === item.id
                                                        ? {
                                                            ...r,
                                                            duration_minutes: 0,
                                                          }
                                                        : r,
                                                    ),
                                                  )
                                                }
                                              >
                                                歸零
                                              </button>
                                              <button
                                                type="button"
                                                className="svc-duration-reset"
                                                disabled={
                                                  item.duration_minutes === 60
                                                }
                                                onClick={() =>
                                                  setRows((prev) =>
                                                    prev.map((r) =>
                                                      r.id === item.id
                                                        ? {
                                                            ...r,
                                                            duration_minutes: 60,
                                                          }
                                                        : r,
                                                    ),
                                                  )
                                                }
                                              >
                                                <RotateCcw size={13} />
                                                設為 1 小時
                                              </button>
                                            </div>
                                          </div>

                                          {/* 11 項目備註 */}
                                          <div className="svc-item-note-editor">
                                            <div className="svc-item-note-head">
                                              <span className="svc-field-label">
                                                項目備註
                                              </span>
                                              <em>選填</em>
                                            </div>
                                            <textarea
                                              rows={3}
                                              maxLength={500}
                                              placeholder="輸入此項目的補充說明"
                                              value={item.note}
                                              onChange={(e) => {
                                                const val = e.target.value;
                                                setRows((prev) =>
                                                  prev.map((r) =>
                                                    r.id === item.id
                                                      ? { ...r, note: val }
                                                      : r,
                                                  ),
                                                );
                                              }}
                                            />
                                            <label className="svc-display-row svc-note-switch-row">
                                              <span>顯示於顧客端</span>
                                              <button
                                                type="button"
                                                role="switch"
                                                aria-checked={item.note_public}
                                                aria-label="項目備註顯示於顧客端"
                                                className={`svc-switch ${item.note_public ? 'is-on' : ''}`}
                                                onClick={() =>
                                                  setRows((prev) =>
                                                    prev.map((r) =>
                                                      r.id === item.id
                                                        ? {
                                                            ...r,
                                                            note_public:
                                                              !r.note_public,
                                                          }
                                                        : r,
                                                    ),
                                                  )
                                                }
                                              >
                                                <span className="svc-switch-thumb" />
                                              </button>
                                            </label>
                                          </div>

                                          <button
                                            type="button"
                                            className="svc-done-edit-btn svc-done-edit-btn--solid"
                                            onClick={() => setOpenItemId(null)}
                                          >
                                            完成編輯
                                          </button>
                                        </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                              {!catItems.length && (
                                <p className="category-empty-hint">
                                  此類別尚未新增細項
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              className="svc-add-item-pill"
                              onClick={() => {
                                const newId =
                                  'new-' + Date.now() + '-' + rows.length;
                                setRows((prev) => [
                                  ...prev,
                                  {
                                    id: newId,
                                    category_id: cat.id,
                                    name: '',
                                    duration_minutes: 60,
                                    price: '',
                                    pricing_mode: 'fixed',
                                    price_unit: '',
                                    max_quantity: '10',
                                    duration_mode: 'fixed',
                                    note: '',
                                    note_public: true,
                                  },
                                ]);
                                setOpenItemId(newId);
                              }}
                            >
                              <Plus size={15} />
                              新增細項
                            </button>
                          </>
                        )}
                      </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {formError && (
          <p className="svc-form-error" role="alert">
            {formError}
          </p>
        )}

        <div className="settings-actions">
          <button type="submit" className="btn primary" disabled={busy}>
            儲存類別與項目 <Check size={16} />
          </button>
        </div>
      </form>

      <ConfirmModal
        open={confirmTarget !== null}
        title={
          confirmTarget?.type === 'rule'
            ? `確定要刪除限制「${confirmTarget.name}」嗎？`
            : `確定要刪除「${confirmTarget?.name ?? ''}」嗎？`
        }
        description={
          confirmTarget?.type === 'category'
            ? [
                confirmTarget.itemCount > 0
                  ? `刪除此類別將一併移除底下的 ${confirmTarget.itemCount} 個細項（已成立的歷史預約紀錄不受影響）。`
                  : '刪除此類別後，已成立的歷史預約紀錄不受影響。',
                confirmTarget.breakingRuleName
                  ? `因所屬限制「${confirmTarget.breakingRuleName}」將不足兩個類別，系統會自動解除該組限制。`
                  : '',
              ]
                .filter(Boolean)
                .join(' ')
            : confirmTarget?.type === 'rule'
              ? '刪除選擇限制不會影響原本的服務類別、細項及備註，解除後各類別會自動恢復原有的單選／複選設定。'
              : '刪除此細項後，已成立的歷史預約紀錄不受影響，按下儲存後即生效。'
        }
        confirmLabel="確認刪除"
        cancelLabel="取消"
        tone="danger"
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => {
          if (!confirmTarget) return;
          if (confirmTarget.type === 'category') {
            executeRemoveCategory(confirmTarget.id);
          } else if (confirmTarget.type === 'rule') {
            executeRemoveRule(confirmTarget.id);
          } else {
            executeRemoveItem(confirmTarget.id);
          }
          setConfirmTarget(null);
        }}
      />
    </section>
  );
}

function RuleEditorBox({
  draft,
  cats,
  otherRules,
  onChange,
  onToggleCat,
  onCancel,
  onCommit,
}: {
  draft: CategoryRule;
  cats: LocalCategory[];
  otherRules: CategoryRule[];
  onChange: (next: CategoryRule) => void;
  onToggleCat: (catId: string) => void;
  onCancel: () => void;
  onCommit: () => void;
}) {
  const lockedMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of otherRules) {
      for (const cid of r.category_ids) {
        map.set(cid, r.name);
      }
    }
    return map;
  }, [otherRules]);

  const canCommit =
    draft.name.trim().length > 0 && draft.category_ids.length >= 2;

  return (
    <div className="svc-rule-editor">
      <label className="svc-field">
        <span>限制名稱</span>
        <input
          type="text"
          maxLength={30}
          placeholder="例如：款式選擇、卸除服務"
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </label>

      <div className="svc-rule-cats-block">
        <strong className="svc-rule-q">哪些類別不能同時選擇？</strong>
        <p className="svc-rule-q-sub">勾選的類別合計最多只能選擇一個項目。</p>

        <div className="svc-rule-cat-list">
          {cats.map((cat) => {
            const lockedByName = lockedMap.get(cat.id);
            const checked = draft.category_ids.includes(cat.id);

            if (lockedByName) {
              return (
                <div
                  key={cat.id}
                  className="svc-rule-cat-option is-locked"
                  aria-disabled="true"
                >
                  <span className="svc-rule-check-circle" aria-hidden="true" />
                  <span className="svc-rule-cat-texts">
                    <strong>{cat.name || '未命名類別'}</strong>
                    <small>
                      <LockKeyhole size={12} aria-hidden="true" />
                      已加入「{lockedByName}」
                    </small>
                  </span>
                </div>
              );
            }

            return (
              <button
                type="button"
                key={cat.id}
                className={`svc-rule-cat-option ${checked ? 'is-checked' : ''}`}
                aria-pressed={checked}
                onClick={() => onToggleCat(cat.id)}
              >
                <span className="svc-rule-check-circle" aria-hidden="true">
                  {checked && <Check size={12} strokeWidth={3} />}
                </span>
                <span className="svc-rule-cat-texts">
                  <strong>{cat.name || '未命名類別'}</strong>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <label className="svc-display-row svc-inline-switch-row">
        <span className="svc-inline-switch-text">
          <strong>必須從上述類別選擇一項</strong>
          <small>關閉則允許全部不選。</small>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={draft.required}
          aria-label="必須從上述類別選擇一項"
          className={`svc-switch ${draft.required ? 'is-on' : ''}`}
          onClick={() => onChange({ ...draft, required: !draft.required })}
        >
          <span className="svc-switch-thumb" />
        </button>
      </label>

      {!canCommit && (
        <p className="svc-rule-validation-hint">
          請填寫限制名稱，並至少勾選 2 個服務類別。
        </p>
      )}

      <div className="svc-rule-editor-actions">
        <button
          type="button"
          className="svc-rule-cancel-btn"
          onClick={onCancel}
        >
          取消編輯
        </button>
        <button
          type="button"
          className="svc-rule-commit-btn"
          disabled={!canCommit}
          onClick={onCommit}
        >
          完成設定
        </button>
      </div>
    </div>
  );
}

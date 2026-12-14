'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Clock3,
  Info,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import {
  parseRequiresCategoryIds,
  type CategoryRule,
  type StudioCategoryRecord,
  type StudioServiceRecord,
} from '@/components/services-settings-card';

export type SelectedServiceEntry = {
  service: StudioServiceRecord;
  quantity: number;
  subtotalPrice: number | null;
  subtotalDuration: number;
};

export type SelectionEvaluation = {
  entries: SelectedServiceEntry[];
  totalCount: number;
  totalDuration: number;
  knownPriceTotal: number;
  hasUnpriced: boolean;
  allFree: boolean;
  canProceed: boolean;
  missingMessage: string | null;
};

export type BookedServiceSnapshot = {
  id: string;
  category_id?: string | null;
  name: string;
  quantity: number;
  price: number | null;
  pricing_mode?: 'fixed' | 'quantity';
  price_unit?: string | null;
  duration_minutes: number;
  duration_mode?: 'fixed' | 'per_unit';
};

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

export function formatEstimatePrice(evalResult: SelectionEvaluation): string {
  if (evalResult.totalCount === 0) return 'NT$ 0';
  if (evalResult.hasUnpriced && evalResult.knownPriceTotal > 0) {
    return `${formatPrice(evalResult.knownPriceTotal)} + 待報價`;
  }
  if (evalResult.hasUnpriced) {
    return '私訊報價';
  }
  if (evalResult.allFree) {
    return 'NT$ 0（免費）';
  }
  return formatPrice(evalResult.knownPriceTotal);
}

export function parseBookedSnapshots(
  raw?: string | null,
): BookedServiceSnapshot[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BookedServiceSnapshot =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.name === 'string',
    );
  } catch {
    return [];
  }
}

export function pruneIncompatibleSelection(
  selection: Record<string, number>,
  categories: StudioCategoryRecord[],
  services: StudioServiceRecord[],
): Record<string, number> {
  const next: Record<string, number> = {};
  const svcMap = new Map(services.map((s) => [s.id, s]));
  const catReqMap = new Map<string, string[]>();
  const catIdSet = new Set(categories.map((c) => c.id));

  for (const c of categories) {
    const reqs = parseRequiresCategoryIds(c.requires_category_ids).filter(
      (rid) => catIdSet.has(rid) && rid !== c.id,
    );
    if (reqs.length) catReqMap.set(c.id, reqs);
  }

  for (const [sid, qty] of Object.entries(selection)) {
    if (qty > 0 && svcMap.has(sid)) {
      next[sid] = qty;
    }
  }

  // Iteratively prune any selected service whose category prerequisites are no longer satisfied
  let changed = true;
  while (changed) {
    changed = false;
    const activeCatIds = new Set<string>();
    for (const sid of Object.keys(next)) {
      const svc = svcMap.get(sid);
      if (svc?.category_id) activeCatIds.add(svc.category_id);
    }
    for (const sid of Object.keys(next)) {
      const svc = svcMap.get(sid);
      if (!svc?.category_id) continue;
      const reqs = catReqMap.get(svc.category_id);
      if (reqs && reqs.length > 0 && !reqs.some((rid) => activeCatIds.has(rid))) {
        delete next[sid];
        changed = true;
      }
    }
  }

  return next;
}

export function evaluateCustomerSelection(
  selection: Record<string, number>,
  categories: StudioCategoryRecord[],
  services: StudioServiceRecord[],
  rules: CategoryRule[],
): SelectionEvaluation {
  const entries: SelectedServiceEntry[] = [];
  const countByCat = new Map<string, number>();
  let totalDuration = 0;
  let knownPriceTotal = 0;
  let hasUnpriced = false;
  let hasNonZeroPrice = false;

  for (const svc of services) {
    const qty = selection[svc.id] || 0;
    if (qty <= 0) continue;
    const isQty = svc.pricing_mode === 'quantity';
    const effectiveQty = isQty ? qty : 1;
    const subtotalPrice =
      svc.price === null || svc.price === undefined
        ? null
        : svc.price * effectiveQty;
    if (subtotalPrice === null) {
      hasUnpriced = true;
    } else {
      knownPriceTotal += subtotalPrice;
      if (subtotalPrice > 0) hasNonZeroPrice = true;
    }
    const subtotalDuration =
      isQty && svc.duration_mode === 'per_unit'
        ? svc.duration_minutes * effectiveQty
        : svc.duration_minutes;
    totalDuration += subtotalDuration;

    if (svc.category_id) {
      countByCat.set(
        svc.category_id,
        (countByCat.get(svc.category_id) || 0) + 1,
      );
    }
    entries.push({
      service: svc,
      quantity: effectiveQty,
      subtotalPrice,
      subtotalDuration,
    });
  }

  const totalCount = entries.length;
  const allFree = totalCount > 0 && !hasUnpriced && !hasNonZeroPrice;

  const catIdsWithServices = new Set(
    services.map((s) => s.category_id).filter(Boolean),
  );
  const ruledCatIds = new Set<string>();
  let missingMessage: string | null = null;

  for (const rule of rules) {
    const validRuleCats = rule.category_ids.filter((cid) =>
      catIdsWithServices.has(cid),
    );
    if (!validRuleCats.length) continue;
    validRuleCats.forEach((cid) => ruledCatIds.add(cid));
    if (rule.required) {
      const groupCount = validRuleCats.reduce(
        (sum, cid) => sum + (countByCat.get(cid) || 0),
        0,
      );
      if (groupCount === 0 && !missingMessage) {
        missingMessage = `請從「${rule.name}」選擇一項服務`;
      }
    }
  }

  if (!missingMessage) {
    for (const cat of categories) {
      if (ruledCatIds.has(cat.id)) continue;
      if (!catIdsWithServices.has(cat.id)) continue;
      if (cat.is_required && (countByCat.get(cat.id) || 0) === 0) {
        missingMessage = `請先選擇「${cat.name}」的服務項目`;
        break;
      }
    }
  }

  if (!missingMessage && totalCount === 0) {
    missingMessage = null;
  } else if (!missingMessage && totalCount > 0 && totalDuration <= 0) {
    missingMessage = '所選項目尚未設定時長，請加選主要預約服務';
  }

  const canProceed =
    services.length === 0 ||
    (totalCount > 0 && totalDuration > 0 && !missingMessage);

  return {
    entries,
    totalCount,
    totalDuration,
    knownPriceTotal,
    hasUnpriced,
    allFree,
    canProceed,
    missingMessage,
  };
}

export function CustomerServicePicker({
  categories,
  services,
  rules,
  selection,
  showPrice,
  showDuration,
  onChangeSelection,
}: {
  categories: StudioCategoryRecord[];
  services: StudioServiceRecord[];
  rules: CategoryRule[];
  selection: Record<string, number>;
  showPrice: boolean;
  showDuration: boolean;
  onChangeSelection: (next: Record<string, number>) => void;
}) {
  const [expandedCats, setExpandedCats] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(
    () => new Set(),
  );
  const [summaryExpanded, setSummaryExpanded] = useState(true);

  const servicesByCat = useMemo(() => {
    const map = new Map<string, StudioServiceRecord[]>();
    const catIdSet = new Set(categories.map((c) => c.id));
    for (const s of services) {
      const cid =
        s.category_id && catIdSet.has(s.category_id)
          ? s.category_id
          : '__other';
      const arr = map.get(cid) || [];
      arr.push(s);
      map.set(cid, arr);
    }
    return map;
  }, [categories, services]);

  const ruleByCatId = useMemo(() => {
    const map = new Map<string, CategoryRule>();
    for (const r of rules) {
      for (const cid of r.category_ids) {
        map.set(cid, r);
      }
    }
    return map;
  }, [rules]);

  // Build ordered visual blocks: cross-category rule groups & independent categories
  const blocks = useMemo(() => {
    const out: Array<
      | { kind: 'rule'; rule: CategoryRule; cats: StudioCategoryRecord[] }
      | { kind: 'cat'; cat: StudioCategoryRecord }
    > = [];
    const emittedRules = new Set<string>();
    const catMap = new Map(categories.map((c) => [c.id, c]));

    for (const cat of categories) {
      const catServices = servicesByCat.get(cat.id) || [];
      if (!catServices.length) continue;

      const rule = ruleByCatId.get(cat.id);
      if (rule) {
        if (emittedRules.has(rule.id)) continue;
        emittedRules.add(rule.id);
        const memberCats = rule.category_ids
          .map((cid) => catMap.get(cid))
          .filter(
            (c): c is StudioCategoryRecord =>
              c !== undefined && (servicesByCat.get(c.id)?.length || 0) > 0,
          );
        if (memberCats.length >= 2) {
          out.push({ kind: 'rule', rule, cats: memberCats });
        } else if (memberCats.length === 1) {
          out.push({ kind: 'cat', cat: memberCats[0] });
        }
      } else {
        out.push({ kind: 'cat', cat });
      }
    }

    const uncategorized = servicesByCat.get('__other') || [];
    if (uncategorized.length) {
      out.push({
        kind: 'cat',
        cat: {
          id: '__other',
          name: '其他項目',
          selection_mode: 'multiple',
          is_required: 0,
        },
      });
    }

    return out;
  }, [categories, servicesByCat, ruleByCatId]);

  const evalResult = useMemo(
    () => evaluateCustomerSelection(selection, categories, services, rules),
    [selection, categories, services, rules],
  );

  const activeCatIds = useMemo(() => {
    const set = new Set<string>();
    for (const e of evalResult.entries) {
      if (e.service.category_id) set.add(e.service.category_id);
    }
    return set;
  }, [evalResult.entries]);

  function toggleCatOpen(catId: string) {
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  }

  function toggleNoteOpen(catId: string) {
    setExpandedNotes((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  }

  function applySelection(nextRaw: Record<string, number>) {
    const pruned = pruneIncompatibleSelection(nextRaw, categories, services);
    onChangeSelection(pruned);
  }

  function handleSelectFixed(
    svc: StudioServiceRecord,
    cat: StudioCategoryRecord,
    parentRule: CategoryRule | null,
  ) {
    const currentlySelected = (selection[svc.id] || 0) > 0;
    const next = { ...selection };

    if (currentlySelected) {
      delete next[svc.id];
      applySelection(next);
      return;
    }

    if (parentRule) {
      const groupCatSet = new Set(parentRule.category_ids);
      for (const s of services) {
        if (s.category_id && groupCatSet.has(s.category_id)) {
          delete next[s.id];
        }
      }
    } else if (cat.selection_mode !== 'multiple') {
      for (const s of servicesByCat.get(cat.id) || []) {
        delete next[s.id];
      }
    }

    next[svc.id] = 1;
    applySelection(next);
  }

  function handleChangeQty(
    svc: StudioServiceRecord,
    cat: StudioCategoryRecord,
    parentRule: CategoryRule | null,
    delta: number,
  ) {
    const maxQty =
      svc.max_quantity && svc.max_quantity >= 1 ? svc.max_quantity : 10;
    const current = selection[svc.id] || 0;
    const nextQty = Math.min(maxQty, Math.max(0, current + delta));
    const next = { ...selection };

    if (nextQty === 0) {
      delete next[svc.id];
      applySelection(next);
      return;
    }

    if (current === 0) {
      if (parentRule) {
        const groupCatSet = new Set(parentRule.category_ids);
        for (const s of services) {
          if (s.category_id && groupCatSet.has(s.category_id)) {
            delete next[s.id];
          }
        }
      } else if (cat.selection_mode !== 'multiple') {
        for (const s of servicesByCat.get(cat.id) || []) {
          delete next[s.id];
        }
      }
    }

    next[svc.id] = nextQty;
    applySelection(next);
  }

  function removeOne(serviceId: string) {
    const next = { ...selection };
    delete next[serviceId];
    applySelection(next);
  }

  function renderCategoryBlock(
    cat: StudioCategoryRecord,
    parentRule: CategoryRule | null,
  ) {
    const items = servicesByCat.get(cat.id) || [];
    const isOpen = expandedCats.has(cat.id);
    const noteOpen = expandedNotes.has(cat.id);
    const hasPublicNote = Boolean(cat.note?.trim() && cat.note_public !== 0);
    const isSingleMode =
      Boolean(parentRule) || cat.selection_mode !== 'multiple';

    const reqIds = parseRequiresCategoryIds(cat.requires_category_ids).filter(
      (rid) => rid !== cat.id && categories.some((c) => c.id === rid),
    );
    const isCompatible =
      reqIds.length === 0 || reqIds.some((rid) => activeCatIds.has(rid));

    const selectedInCat = items
      .filter((s) => (selection[s.id] || 0) > 0)
      .map((s) => {
        const q = selection[s.id] || 1;
        return s.pricing_mode === 'quantity' && q > 0
          ? `${s.name} ×${q}`
          : s.name;
      });

    const independentHint = !parentRule
      ? `${cat.is_required ? '必選' : '選填'}・${cat.selection_mode === 'multiple' ? '可複選' : '單選'}`
      : null;

    return (
      <div
        className={`cust-cat-section ${parentRule ? 'is-grouped' : 'is-standalone'} ${isOpen ? 'is-open' : ''}`}
        key={cat.id}
      >
        <button
          type="button"
          className="cust-cat-trigger"
          aria-expanded={isOpen}
          onClick={() => toggleCatOpen(cat.id)}
        >
          <span className="cust-cat-trigger-left">
            <strong>{cat.name}</strong>
            {!isOpen && selectedInCat.length > 0 && (
              <span className="cust-cat-picked-summary">
                已選：{selectedInCat.join('、')}
              </span>
            )}
          </span>
          <span className="cust-cat-trigger-right">
            {independentHint && (
              <em className={cat.is_required ? 'is-required' : ''}>
                {independentHint}
              </em>
            )}
            <ChevronDown
              size={16}
              className={`service-accordion-arrow ${isOpen ? 'open' : ''}`}
            />
          </span>
        </button>

        {isOpen && (
          <div className="cust-cat-body">
            {!isCompatible ? (
              <p className="cust-compat-hint">請先選擇適用的服務項目。</p>
            ) : (
              <div className="cust-svc-list">
                {items.map((svc) => {
                  const qty = selection[svc.id] || 0;
                  const active = qty > 0;
                  const isQtyMode = svc.pricing_mode === 'quantity';
                  const maxQty =
                    svc.max_quantity && svc.max_quantity >= 1
                      ? svc.max_quantity
                      : 10;
                  const unitLabel = svc.price_unit?.trim() || '';

                  const durationText =
                    showDuration && svc.duration_minutes > 0
                      ? isQtyMode && svc.duration_mode === 'per_unit' && unitLabel
                        ? `${formatDuration(svc.duration_minutes)} / ${unitLabel}`
                        : formatDuration(svc.duration_minutes)
                      : '';

                  const priceText = showPrice
                    ? svc.price === null || svc.price === undefined
                      ? '私訊報價'
                      : svc.price === 0
                        ? '免費'
                        : isQtyMode && unitLabel
                          ? `${formatPrice(svc.price)} / ${unitLabel}`
                          : formatPrice(svc.price)
                    : '';

                  const hasMeta = Boolean(durationText || priceText);
                  const hasItemNote = Boolean(
                    svc.note?.trim() && svc.note_public !== 0,
                  );

                  if (isQtyMode) {
                    return (
                      <div
                        key={svc.id}
                        className={`cust-svc-card ${active ? 'active' : ''}`}
                      >
                        <div className="cust-svc-main">
                          <strong>{svc.name}</strong>
                          {hasMeta && (
                            <span className="cust-svc-meta">
                              {durationText && (
                                <span className="cust-svc-dur">
                                  <Clock3 size={13} />
                                  {durationText}
                                </span>
                              )}
                              {priceText && (
                                <em className="cust-svc-price">{priceText}</em>
                              )}
                            </span>
                          )}
                          {hasItemNote && (
                            <p className="cust-svc-note">{svc.note}</p>
                          )}
                        </div>
                        <div className="cust-qty-stepper">
                          <button
                            type="button"
                            className="cust-qty-btn"
                            aria-label={`減少 ${svc.name} 數量`}
                            disabled={qty <= 0}
                            onClick={() =>
                              handleChangeQty(svc, cat, parentRule, -1)
                            }
                          >
                            <Minus size={14} />
                          </button>
                          <span className="cust-qty-val">{qty}</span>
                          <button
                            type="button"
                            className="cust-qty-btn"
                            aria-label={`增加 ${svc.name} 數量`}
                            disabled={qty >= maxQty}
                            onClick={() =>
                              handleChangeQty(svc, cat, parentRule, 1)
                            }
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <button
                      type="button"
                      key={svc.id}
                      className={`cust-svc-card cust-svc-card--btn ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      onClick={() => handleSelectFixed(svc, cat, parentRule)}
                    >
                      <div className="cust-svc-main">
                        <strong>{svc.name}</strong>
                        {hasMeta && (
                          <span className="cust-svc-meta">
                            {durationText && (
                              <span className="cust-svc-dur">
                                <Clock3 size={13} />
                                {durationText}
                              </span>
                            )}
                            {priceText && (
                              <em className="cust-svc-price">{priceText}</em>
                            )}
                          </span>
                        )}
                        {hasItemNote && (
                          <p className="cust-svc-note">{svc.note}</p>
                        )}
                      </div>
                      <span
                        className={
                          isSingleMode
                            ? `cust-radio ${active ? 'is-checked' : ''}`
                            : `cust-checkbox ${active ? 'is-checked' : ''}`
                        }
                        aria-hidden="true"
                      >
                        {!isSingleMode && active && (
                          <Check size={12} strokeWidth={3} />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {hasPublicNote && (
              <div className="cust-cat-note-wrap">
                <button
                  type="button"
                  className="cust-cat-note-btn"
                  aria-expanded={noteOpen}
                  onClick={() => toggleNoteOpen(cat.id)}
                >
                  <span>
                    <Info size={14} aria-hidden="true" />
                    服務說明
                  </span>
                  <ChevronDown
                    size={15}
                    className={`service-accordion-arrow ${noteOpen ? 'open' : ''}`}
                  />
                </button>
                {noteOpen && (
                  <div className="cust-cat-note-content">{cat.note}</div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const showEstimateCard = showPrice || showDuration;

  return (
    <div className="cust-picker-root">
      <div className="cust-picker-top">
        <span className="sheet-field-label">預約項目</span>
        <span className="cust-picked-count">
          已選 {evalResult.totalCount} 項
        </span>
      </div>

      <div className="cust-blocks-list">
        {blocks.map((block) => {
          if (block.kind === 'rule') {
            return (
              <div className="cust-rule-group" key={block.rule.id}>
                <div className="cust-rule-group-head">
                  <div className="cust-rule-group-title">
                    <strong>{block.rule.name}</strong>
                    <span>
                      {block.rule.required
                        ? '請從以下項目選擇一項'
                        : '以下項目最多選一項'}
                    </span>
                  </div>
                  <em className={block.rule.required ? 'is-required' : ''}>
                    {block.rule.required ? '必選' : '選填'}
                  </em>
                </div>
                <div className="cust-rule-group-cats">
                  {block.cats.map((c) => renderCategoryBlock(c, block.rule))}
                </div>
              </div>
            );
          }
          return renderCategoryBlock(block.cat, null);
        })}
      </div>

      {/* 10 & 11 已選項目與預估資訊 */}
      <div className="cust-summary-section">
        <div className="cust-summary-head">
          <strong>已選項目</strong>
          {evalResult.totalCount > 0 && (
            <div className="cust-summary-actions">
              {evalResult.totalCount > 3 && (
                <button
                  type="button"
                  className="cust-summary-link"
                  onClick={() => setSummaryExpanded((v) => !v)}
                >
                  {summaryExpanded ? '收合清單' : '展開清單'}
                </button>
              )}
              <button
                type="button"
                className="cust-summary-link"
                onClick={() => onChangeSelection({})}
              >
                清除選擇
              </button>
            </div>
          )}
        </div>

        {evalResult.totalCount === 0 ? (
          <p className="cust-summary-empty">尚未選擇預約項目</p>
        ) : (
          (summaryExpanded || evalResult.totalCount <= 3) && (
            <div className="cust-selected-list">
              {evalResult.entries.map((entry) => {
                const { service, quantity, subtotalPrice } = entry;
                const unit = service.price_unit?.trim() || '';
                const qtyLabel =
                  service.pricing_mode === 'quantity'
                    ? ` × ${quantity}${unit ? ` ${unit}` : ''}`
                    : '';
                const priceLabel = showPrice
                  ? subtotalPrice === null
                    ? '私訊報價'
                    : subtotalPrice === 0
                      ? '免費'
                      : formatPrice(subtotalPrice)
                  : '';

                return (
                  <div className="cust-selected-row" key={service.id}>
                    <span className="cust-selected-name">
                      {service.name}
                      {qtyLabel && <em>{qtyLabel}</em>}
                    </span>
                    <span className="cust-selected-right">
                      {priceLabel && <b>{priceLabel}</b>}
                      <button
                        type="button"
                        className="cust-selected-remove"
                        aria-label={`移除 ${service.name}`}
                        onClick={() => removeOne(service.id)}
                      >
                        <X size={14} />
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          )
        )}

        {showEstimateCard && (
          <div className="cust-estimate-card">
            {showPrice && (
              <div className="cust-estimate-row">
                <span>預估金額</span>
                <strong className="cust-estimate-price">
                  {formatEstimatePrice(evalResult)}
                </strong>
              </div>
            )}
            {showDuration && (
              <div className="cust-estimate-row">
                <span>預估所需時長</span>
                <strong className="cust-estimate-dur">
                  {evalResult.totalCount === 0
                    ? '—'
                    : evalResult.totalDuration > 0
                      ? formatDuration(evalResult.totalDuration)
                      : '待確認'}
                </strong>
              </div>
            )}
          </div>
        )}

        {evalResult.missingMessage && (
          <p className="cust-validation-msg" role="status">
            {evalResult.missingMessage}
          </p>
        )}
      </div>
    </div>
  );
}

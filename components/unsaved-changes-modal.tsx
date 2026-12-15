'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type UnsavedGuardEntry = {
  isDirty: () => boolean;
  save: () => Promise<boolean>;
  discard: () => void;
};

type UnsavedChangesModalProps = {
  open: boolean;
  saving?: boolean;
  onSaveAndLeave: () => void;
  onContinueEditing: () => void;
  onDiscardAndLeave: () => void;
};

export function UnsavedChangesModal({
  open,
  saving = false,
  onSaveAndLeave,
  onContinueEditing,
  onDiscardAndLeave,
}: UnsavedChangesModalProps) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPaddingRight = body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - html.clientWidth;

    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${scrollbarWidth}px`;
    }

    const preventScroll = (e: Event) => {
      e.preventDefault();
    };
    const el = backdropRef.current;
    el?.addEventListener('wheel', preventScroll, { passive: false });
    el?.addEventListener('touchmove', preventScroll, { passive: false });

    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.paddingRight = prevBodyPaddingRight;
      el?.removeEventListener('wheel', preventScroll);
      el?.removeEventListener('touchmove', preventScroll);
    };
  }, [open, mounted]);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf1 = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => window.cancelAnimationFrame(raf1);
    }
    setVisible(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || saving) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onContinueEditing();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onContinueEditing]);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={backdropRef}
      className={`unsaved-modal-backdrop ${visible ? 'is-visible' : ''}`}
      role="presentation"
      onClick={(e) => {
        if (!saving && e.target === e.currentTarget) {
          onContinueEditing();
        }
      }}
    >
      <div
        className={`unsaved-modal-dialog ${visible ? 'is-visible' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-modal-title"
        aria-describedby="unsaved-modal-desc"
      >
        <div className="unsaved-modal-icon" aria-hidden="true">
          <span>!</span>
        </div>

        <h3 id="unsaved-modal-title" className="unsaved-modal-title">
          尚未儲存變更
        </h3>

        <p id="unsaved-modal-desc" className="unsaved-modal-desc">
          修改尚未儲存，要儲存後再離開嗎？
        </p>

        <div className="unsaved-modal-actions">
          <button
            type="button"
            className="unsaved-modal-btn unsaved-modal-btn--primary"
            disabled={saving}
            onClick={onSaveAndLeave}
          >
            {saving ? '儲存中…' : '儲存並離開'}
          </button>

          <button
            type="button"
            className="unsaved-modal-btn unsaved-modal-btn--secondary"
            disabled={saving}
            onClick={onContinueEditing}
          >
            繼續編輯
          </button>

          <button
            type="button"
            className="unsaved-modal-btn unsaved-modal-btn--ghost"
            disabled={saving}
            onClick={onDiscardAndLeave}
          >
            不儲存並離開
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

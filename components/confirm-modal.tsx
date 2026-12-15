'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';

type ConfirmModalProps = {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = '確認刪除',
  cancelLabel = '取消',
  tone = 'danger',
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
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
      const raf = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => window.cancelAnimationFrame(raf);
    }
    setVisible(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={backdropRef}
      className={`fx-modal-backdrop ${visible ? 'is-visible' : ''}`}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className={`fx-modal-dialog ${visible ? 'is-visible' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="fx-modal-title"
        aria-describedby={description ? 'fx-modal-desc' : undefined}
      >
        {tone === 'danger' && (
          <div className="fx-modal-icon" aria-hidden="true">
            <Trash2 size={20} />
          </div>
        )}
        <h3 id="fx-modal-title" className="fx-modal-title">
          {title}
        </h3>
        {description && (
          <p id="fx-modal-desc" className="fx-modal-desc">
            {description}
          </p>
        )}
        <div className="fx-modal-actions">
          <button
            type="button"
            className="fx-modal-btn fx-modal-btn--cancel"
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`fx-modal-btn ${tone === 'danger' ? 'fx-modal-btn--danger' : 'fx-modal-btn--primary'}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

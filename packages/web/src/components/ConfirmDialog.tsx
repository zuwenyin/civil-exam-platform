import { useEffect, useRef, useState } from 'react';

/**
 * 自定义二次确认对话框（替代浏览器原生 confirm）：
 * - 主题变量驱动，四种界面风格下均可读；
 * - 点击遮罩或按 Esc 取消，点确定才执行；
 * - 挂载后自动聚焦取消按钮，键盘可用。
 */
export interface ConfirmDialogProps {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  /** 确认按钮是否为危险色（退出等场景） */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  title,
  message,
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [open, setOpen] = useState(true);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Enter') onConfirm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel, onConfirm]);

  if (!open) return null;

  return (
    <div
      className="dialog-backdrop"
      onClick={onCancel}
      role="presentation"
    >
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`dialog-icon${danger ? ' danger' : ''}`}>
          {danger ? '⚠' : '?'}
        </div>
        <h3 className="dialog-title">{title}</h3>
        {message && <p className="dialog-message">{message}</p>}
        <div className="dialog-actions">
          <button ref={cancelBtnRef} className="btn secondary" type="button" onClick={onCancel}>
            {cancelText}
          </button>
          <button
            className={danger ? 'btn danger' : 'btn'}
            type="button"
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

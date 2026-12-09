import * as DialogPrimitive from '@radix-ui/react-dialog';
import { type ReactNode } from 'react';

export interface AiDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** 中间滚动区内容 */
  children: ReactNode;
  /** 底部操作区（固定，不随内容滚动） */
  actions?: ReactNode;
}

export default function AiDialog({
  open,
  onOpenChange,
  title,
  children,
  actions,
}: AiDialogProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="ai-dialog-overlay" />
        <DialogPrimitive.Content className="ai-dialog-content" aria-describedby={undefined}>
          <DialogPrimitive.Title className="ai-dialog-title">{title}</DialogPrimitive.Title>
          <div className="ai-dialog-body">{children}</div>
          {actions && <div className="ai-dialog-footer">{actions}</div>}
          <DialogPrimitive.Close className="ai-dialog-close" aria-label="关闭">
            ✕
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

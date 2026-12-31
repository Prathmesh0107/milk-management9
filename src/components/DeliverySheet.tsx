import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

export default function DeliverySheet({
  title,
  close,
  busy,
  children,
  footer,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (el.showModal) el.showModal();
    else el.setAttribute('open', '');
    return () => {
      el.close?.();
      document.body.style.overflow = old;
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="!m-auto w-[calc(100%-1.5rem)] max-w-lg overflow-hidden rounded-2xl bg-white p-0 shadow-xl backdrop:bg-neutral-950/50"
      style={{ maxHeight: '94%' }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="flex max-h-[90vh] flex-col supports-[height:100dvh]:max-h-[90dvh]">
        <header className="flex items-center justify-between gap-2 border-b px-4 py-1">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button aria-label={t('ui.close')} className="btn h-12 w-12 shrink-0 p-0" disabled={busy} onClick={close}>
            <X size={21} />
          </button>
        </header>
        <div className="space-y-4 overflow-y-auto overscroll-contain p-4">{children}</div>
        {footer && <footer className="shrink-0 space-y-2 border-t p-4">{footer}</footer>}
      </div>
    </dialog>
  );
}

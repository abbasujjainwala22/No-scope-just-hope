import { ChevronLeft } from 'lucide-react';
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { cx } from '../lib/util';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-300',
  secondary: 'bg-white text-slate-900 ring-1 ring-slate-200 hover:bg-slate-50 disabled:text-slate-400',
  ghost: 'text-slate-600 hover:bg-slate-200/60',
  danger: 'bg-white text-red-600 ring-1 ring-red-200 hover:bg-red-50',
};

const buttonClass = (variant: Variant, block?: boolean, className?: string) =>
  cx(
    'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed',
    VARIANTS[variant],
    block && 'w-full',
    className,
  );

export function Button({ variant = 'primary', block, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; block?: boolean }) {
  return <button {...props} className={buttonClass(variant, block, className)} />;
}

/** A navigation link styled as a button (never nest a <button> inside a link). */
export function LinkButton({ variant = 'primary', block, className, ...props }: LinkProps & { variant?: Variant; block?: boolean }) {
  return <Link {...props} className={buttonClass(variant, block, className)} />;
}

export function Screen({
  title,
  subtitle,
  back,
  right,
  children,
  footer,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: string;
  right?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-slate-50 shadow-sm">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-slate-200 bg-white/90 px-3 py-3 backdrop-blur">
        {back && (
          <Link to={back} className="-ml-1 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100" aria-label="Back">
            <ChevronLeft size={22} />
          </Link>
        )}
        <div className="min-w-0 flex-1 px-1">
          <h1 className="truncate text-base font-semibold">{title}</h1>
          {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
        </div>
        {right}
      </header>
      <main className="flex-1 px-4 py-4">{children}</main>
      {footer && <footer className="pb-safe sticky bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 pt-3 backdrop-blur">{footer}</footer>}
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-2xl bg-white p-4 ring-1 ring-slate-200', className)}>{children}</div>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-xl border-0 bg-white px-3.5 py-3 text-base ring-1 ring-slate-200 focus:ring-2 focus:ring-slate-900 focus:outline-none';

export function Chip({ active, onClick, children, className }: { active: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        'rounded-full px-3.5 py-2 text-sm font-medium transition',
        active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between first:mt-0">
      <h2 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{children}</h2>
      {right}
    </div>
  );
}

export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button className="absolute inset-0 bg-slate-900/40" aria-label="Close" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className="animate-sheet-in pb-safe relative max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white px-5 pt-3"
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" />
        {children}
      </div>
    </div>
  );
}

import { AlertTriangle, Check } from 'lucide-react';
import type { ToastTone } from '../types';

interface ToastProps {
  message: string | null;
  tone?: ToastTone;
}

export function Toast({ message, tone = 'info' }: ToastProps) {
  if (!message) return null;
  return (
    <div
      className={`dv-toast ${tone === 'warn' ? 'dv-toast--warn' : ''}`}
      role={tone === 'warn' ? 'alert' : 'status'}
      aria-live={tone === 'warn' ? 'assertive' : 'polite'}
    >
      {tone === 'warn' ? <AlertTriangle size={14} /> : <Check size={14} />}
      <span>{message}</span>
    </div>
  );
}

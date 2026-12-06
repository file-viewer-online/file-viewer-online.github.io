import { Check } from 'lucide-react';

interface ToastProps {
  message: string | null;
}

export function Toast({ message }: ToastProps) {
  if (!message) return null;
  return (
    <div className="dv-toast" role="status" aria-live="polite">
      <Check size={14} />
      <span>{message}</span>
    </div>
  );
}

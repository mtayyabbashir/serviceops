'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

interface ToastItem {
  id: number;
  message: string;
  error: boolean;
}

const ToastContext = createContext<(message: string, error?: boolean) => void>(() => {});

/** Prototype `toast()`: stacked bottom-right messages that disappear after 3.6 s, announced politely. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);
  const show = useCallback((message: string, error = false) => {
    const id = Date.now() + Math.random();
    setItems((list) => [...list, { id, message, error }]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setItems((list) => list.filter((t) => t.id !== id));
    }, 3600);
    timers.current.add(timer);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div id="toast-root" aria-live="polite" role="status">
        {items.map((t) => (
          <div className="toast-area" key={t.id}>
            <div className={`toast ${t.error ? 'error' : ''}`}>
              <Icon name={t.error ? 'alert' : 'check'} size={18} />
              <span>{t.message}</span>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

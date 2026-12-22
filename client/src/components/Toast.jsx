import { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { X, CheckCircle2, AlertTriangle, Info } from 'lucide-react';

const ToastContext = createContext(null);

let toastIdCounter = 0;

/**
 * ToastProvider — Sonner-inspired physics & micro-interactions for PROSE.
 * Features:
 * - Fluid 3D physical card deck stacking with natural depth and scale
 * - Interactive hover expansion into a legible vertical tray
 * - Pause-on-hover timer discipline
 * - Touch swipe-to-dismiss inertia
 * - Silky 200ms exit choreography (zero abrupt unmounting)
 * - Academic Mathematical Modernism styling (hairlines, Newsreader/Plex typography)
 */
export const ToastProvider = ({ children }) => {
  const [toasts, setToasts] = useState([]);
  const [isHovered, setIsHovered] = useState(false);
  const timeoutsRef = useRef(new Map());
  const heightsRef = useRef(new Map());
  const touchStartRef = useRef(new Map());
  const [touchOffsets, setTouchOffsets] = useState({});

  // Smoothly exit and remove a toast
  const removeToast = useCallback((id) => {
    // Clear auto-dismiss timer
    if (timeoutsRef.current.has(id)) {
      clearTimeout(timeoutsRef.current.get(id));
      timeoutsRef.current.delete(id);
    }
    // Mark as exiting to trigger exit animation
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, isExiting: true } : t))
    );
    // Remove from DOM after exit animation completes
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      heightsRef.current.delete(id);
      setTouchOffsets((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 220);
  }, []);

  const scheduleDismiss = useCallback(
    (id, duration) => {
      if (timeoutsRef.current.has(id)) {
        clearTimeout(timeoutsRef.current.get(id));
      }
      if (duration > 0) {
        const timer = setTimeout(() => {
          removeToast(id);
        }, duration);
        timeoutsRef.current.set(id, timer);
      }
    },
    [removeToast]
  );

  const addToast = useCallback(
    (message, type = 'success', duration = 4000) => {
      const id = ++toastIdCounter;
      const newToast = {
        id,
        message,
        type,
        duration,
        createdAt: Date.now(),
        isExiting: false,
      };

      setToasts((prev) => [...prev, newToast]);

      if (!isHovered) {
        scheduleDismiss(id, duration);
      }
      return id;
    },
    [isHovered, scheduleDismiss]
  );

  // Expose ergonomic helper methods on addToast
  addToast.success = useCallback((msg, dur) => addToast(msg, 'success', dur), [addToast]);
  addToast.error = useCallback((msg, dur) => addToast(msg, 'error', dur), [addToast]);
  addToast.info = useCallback((msg, dur) => addToast(msg, 'info', dur), [addToast]);

  useEffect(() => {
    let current = null;
    const onRateLimit = (e) => {
      const sec = Math.ceil(e.detail?.retryAfterSeconds);
      if (!(sec > 0)) return;
      if (current) removeToast(current);
      current = addToast(`Too many requests. Try again in ${sec}s.`, 'info', sec * 1000);
    };
    window.addEventListener('prose:rate-limit-countdown', onRateLimit);
    return () => window.removeEventListener('prose:rate-limit-countdown', onRateLimit);
  }, [addToast, removeToast]);

  // Pause timers on hover, resume on leave
  useEffect(() => {
    if (isHovered) {
      timeoutsRef.current.forEach((timer) => clearTimeout(timer));
      timeoutsRef.current.clear();
    } else {
      toasts.forEach((t) => {
        if (!t.isExiting) {
          scheduleDismiss(t.id, Math.max(1500, t.duration));
        }
      });
    }
  }, [isHovered, toasts, scheduleDismiss]);

  useEffect(() => {
    const warn = () =>
      addToast(
        'Signed out on this device only. Server revocation failed; other sessions may still be active.',
        'error',
        10000
      );
    window.addEventListener('prose:session-revocation-failed', warn);
    return () => window.removeEventListener('prose:session-revocation-failed', warn);
  }, [addToast]);

  // Calculate cumulative height offset for expanded state
  const getExpandedOffset = useCallback(
    (depth) => {
      let offset = 0;
      for (let d = 0; d < depth; d++) {
        const item = toasts[toasts.length - 1 - d];
        const h = (item && heightsRef.current.get(item.id)) || 52;
        offset += h + 8;
      }
      return offset;
    },
    [toasts]
  );

  // Touch handlers for mobile swipe-to-dismiss
  const handleTouchStart = (id, e) => {
    touchStartRef.current.set(id, e.touches[0].clientX);
  };

  const handleTouchMove = (id, e) => {
    const startX = touchStartRef.current.get(id);
    if (startX !== undefined) {
      const deltaX = Math.max(0, e.touches[0].clientX - startX);
      setTouchOffsets((prev) => ({ ...prev, [id]: deltaX }));
    }
  };

  const handleTouchEnd = (id) => {
    const offset = touchOffsets[id] || 0;
    touchStartRef.current.delete(id);
    if (offset > 60) {
      removeToast(id);
    } else {
      setTouchOffsets((prev) => ({ ...prev, [id]: 0 }));
    }
  };

  return (
    <ToastContext.Provider value={addToast}>
      {children}
      <div
        className={`toast-container${isHovered ? ' toast-container--expanded' : ''}`}
        role="region"
        aria-live="polite"
        aria-label="Notifications"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {toasts.map((toast, index) => {
          // depth: 0 is the newest toast (top of stack)
          const depth = toasts.length - 1 - index;
          const touchX = touchOffsets[toast.id] || 0;

          // Compute transform styles. Every branch assigns transform/opacity;
          // only pointerEvents needs a default for the hover branch.
          let transformStyle;
          let opacity;
          let pointerEvents = 'auto';

          if (toast.isExiting) {
            transformStyle = `translateX(${touchX > 0 ? touchX + 24 : 24}px)`;
            opacity = 0;
            pointerEvents = 'none';
          } else if (isHovered) {
            const yOffset = getExpandedOffset(depth);
            transformStyle = `translateY(-${yOffset}px) translateX(${touchX}px)`;
            opacity = 1;
          } else {
            // Stacked mode: calm, grounded depth without rubbery distortion
            if (depth === 0) {
              transformStyle = `translateY(0px) translateX(${touchX}px)`;
              opacity = 1;
            } else if (depth === 1) {
              transformStyle = `translateY(-8px) scale(0.985)`;
              opacity = 0.92;
            } else if (depth === 2) {
              transformStyle = `translateY(-16px) scale(0.97)`;
              opacity = 0.72;
            } else {
              transformStyle = `translateY(-24px) scale(0.95)`;
              opacity = 0;
              pointerEvents = 'none';
            }
          }

          return (
            <div
              key={toast.id}
              ref={(el) => {
                if (el) heightsRef.current.set(toast.id, el.offsetHeight);
              }}
              className={`toast toast--${toast.type}${toast.isExiting ? ' is-exiting' : ''}`}
              role={toast.type === 'error' ? 'alert' : 'status'}
              style={{
                transform: transformStyle,
                opacity,
                zIndex: 50 - depth,
                pointerEvents,
              }}
              onTouchStart={(e) => handleTouchStart(toast.id, e)}
              onTouchMove={(e) => handleTouchMove(toast.id, e)}
              onTouchEnd={() => handleTouchEnd(toast.id)}
            >
              <span className="toast__icon">
                {toast.type === 'success' && <CheckCircle2 size={16} />}
                {toast.type === 'error' && <AlertTriangle size={16} />}
                {toast.type === 'info' && <Info size={16} />}
              </span>
              <span className="toast__message">{toast.message}</span>
              <button
                type="button"
                className="toast__close"
                onClick={() => removeToast(toast.id)}
                aria-label="Dismiss notification"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

/**
 * useToast — returns a function to show toasts.
 * @returns {(message: string, type?: 'success' | 'error' | 'info', duration?: number) => void}
 */
export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};

export default ToastProvider;

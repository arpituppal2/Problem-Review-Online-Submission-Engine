import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Track which action copied successfully and reset the check after a delay.
 * Repeated clicks restart the timer instead of stacking timeouts.
 */
export function useCopyFeedback(resetMs = 2000) {
  const [copied, setCopied] = useState(null);
  const timerRef = useRef(null);
  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  useEffect(() => clearTimer, [clearTimer]);
  const markCopied = useCallback((key = true) => {
    clearTimer();
    setCopied(key);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(null);
    }, resetMs);
  }, [clearTimer, resetMs]);
  const reset = useCallback(() => {
    clearTimer();
    setCopied(null);
  }, [clearTimer]);
  return { copied, markCopied, reset, clearTimer };
}

export default useCopyFeedback;

import { useState, useEffect } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { useDemo } from '../utils/DemoContext';
import { Button } from './ui/Button';

export default function CookieBanner() {
  const { isDemo } = useDemo();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isDemo) {
      setVisible(false);
      return undefined;
    }
    try {
      const consent = localStorage.getItem('prose_cookie_consent');
      if (!consent) {
        const timer = setTimeout(() => setVisible(true), 800);
        return () => clearTimeout(timer);
      }
    } catch {}
    return undefined;
  }, [isDemo]);

  const handleChoice = (level) => {
    try {
      localStorage.setItem('prose_cookie_consent', level);
    } catch {}
    setVisible(false);
  };

  if (!visible || isDemo) return null;

  return (
    <aside role="region" aria-label="Cookie and Privacy Consent" className="cookie-toast">
      <div className="cookie-toast__panel">
        <div className="cookie-toast__icon" aria-hidden>
          <ShieldCheck size={14} />
        </div>
        <div className="cookie-toast__body">
          <div className="cookie-toast__header">
            <h3 className="cookie-toast__title">Privacy & session security</h3>
            <button
              type="button"
              className="cookie-toast__dismiss"
              onClick={() => handleChoice('dismissed')}
              aria-label="Dismiss cookie notice"
            >
              <X size={14} />
            </button>
          </div>
          <p className="cookie-toast__copy">
            P.R.O.S.E. uses essential cookies for authenticated sessions. No third-party tracking.
          </p>            <div className="cookie-toast__actions">
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="cookie-toast__btn cookie-toast__btn--primary"
                onClick={() => handleChoice('all')}
              >
                Accept all
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="cookie-toast__btn cookie-toast__btn--secondary"
                onClick={() => handleChoice('essential')}
              >
                Essential only
              </Button>
            </div>
        </div>
      </div>
    </aside>
  );
}

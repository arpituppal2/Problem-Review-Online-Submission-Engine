import { useEffect, useState } from 'react';

const PHONE_QUERY = '(max-width: 600px)';

/** Track the shell's phone breakpoint so header and floater actions agree. */
export function usePhoneViewport() {
  const [phone, setPhone] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(PHONE_QUERY).matches
      : false
  ));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  return phone;
}

export default usePhoneViewport;

/* Only same-origin app paths may be used as a post-sign-in destination.
   Reject protocol-relative URLs, backslashes and the login page itself so a
   crafted ?next= value cannot send a member to another site or loop forever. */
export const safeAuthNext = (raw) => {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '';
  try {
    const parsed = new URL(value, 'https://prose.local');
    if (parsed.origin !== 'https://prose.local') return '';
    if (parsed.pathname === '/login' || parsed.pathname === '/login/') return '';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '';
  }
};

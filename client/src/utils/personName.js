const isPlaceholder = (value) => {
  const v = String(value || '').trim();
  return !v || v === '__encrypted__' || /^(?:anonymous(?:\s+reviewer)?|anon)$/i.test(v);
};

/** Never render "Anonymous" — always a real name, email, or Unknown. */
export const personName = (person) => {
  if (!person) return 'Unknown';
  const combined = `${person.firstName || ''} ${person.lastName || ''}`.trim();
  if (combined && !isPlaceholder(combined)) return combined;
  const name = String(person.name || '').trim();
  if (name && !isPlaceholder(name)) return name;
  const email = String(person.email || '').trim();
  if (email && !isPlaceholder(email) && !email.endsWith('@prose.local')) return email;
  const initials = String(person.initials || '').trim();
  if (initials && !isPlaceholder(initials)) return initials;
  return 'Unknown';
};

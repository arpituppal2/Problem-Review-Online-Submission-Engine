/**
 * Exam leads are a small ordered team (usually two to five people), not a
 * single owner. `leadIds` is authoritative; `leadId` stays as the legacy
 * primary lead for older clients and for the existing `lead` relation.
 */
export const normalizeLeadIds = (value) => {
  const list = Array.isArray(value) ? value : value == null || value === '' ? [] : [value];
  return [
    ...new Set(
      list
        .map((entry) => (entry == null ? '' : String(entry).trim()))
        .filter(Boolean)
    ),
  ];
};

export const examLeadIds = (exam) => {
  if (Array.isArray(exam?.leadIds)) return normalizeLeadIds(exam.leadIds);
  return normalizeLeadIds(exam?.leadId ?? exam?.lead?.id);
};

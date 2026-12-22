/*
  Where a notification points.

  This lived inside AppShell's bell, and the Inbox needs the same answer — two
  copies would be two opinions about what "Feedback on I-0008" opens, and the
  divergence would only show up on the notifications that fall through to the
  heuristics below rather than carrying an explicit actionPath.

  Order matters and is deliberate: an explicit path recorded by whoever created
  the notification wins, because that code knew what it was linking to; the
  type/id heuristics are the fallback for rows written before actionPath
  existed.
*/
const notificationTarget = (n) => {
  const explicit = n?.actionPath || n?.link || n?.href;
  if (explicit && typeof explicit === 'string' && explicit.startsWith('/')) return explicit;

  const type = String(n?.type || '').toLowerCase();
  const problemId = n?.problemId || n?.problem?.id || n?.problem?.displayId;
  const discussionId = n?.discussionId || n?.postId;
  const examId = n?.examId || n?.testId;
  const entityId = n?.entityId;

  if (discussionId || type.includes('discussion')) {
    const id = discussionId || entityId;
    return id ? `/discussions/${id}` : '/discussions';
  }
  if (examId) return `/exams/${examId}`;
  if (problemId) return `/problem/${problemId}`;
  if (
    entityId &&
    (type.includes('feedback') ||
      type.includes('endors') ||
      type.includes('placement') ||
      type.includes('review'))
  ) {
    return `/problem/${entityId}`;
  }

  const blob = `${n?.title || ''} ${n?.message || ''}`;
  const idMatch = blob.match(/\b([A-Z]{1,5}-\d{3,})\b/);
  if (idMatch) return `/problem/${idMatch[1]}`;
  return '/dashboard';
};

export default notificationTarget;

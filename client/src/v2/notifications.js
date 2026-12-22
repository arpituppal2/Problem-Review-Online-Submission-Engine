/*
  How an Inbox row reads.

  Notifications arrive from several writers. Some carry a structured actor and a
  precise title; older ones carry only a sentence in `message`, and the demo
  seeds generic titles like "Endorsement received". A row should say who did what
  to which problem, so the title is composed here from the structured fields and
  the writer's own title is kept when it already names the thing.

  Icons come from the same type key, so an endorsement and a review request never
  share a glyph.
*/
import {
  AlertCircle,
  AtSign,
  BadgeCheck,
  Bell,
  ClipboardCheck,
  FileCheck,
  MessageSquare,
  PartyPopper,
  Reply,
  Sparkles,
  UserPlus,
} from 'lucide-react';

/* Older writers name the person only inside the sentence. Read it back when it
   fits "Name did something", and never invent one from a title. */
const actorFromMessage = (item) => {
  const message = String(item?.message || '');
  const match = message.match(
    /^([\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+){1,2})\s+(?:endorsed|left|replied|mentioned|invited)\b/u,
  );
  return match ? match[1] : '';
};

export const notificationActor = (item) => {
  const name =
    item?.actorName ||
    item?.actor?.name ||
    item?.senderName ||
    item?.sender?.name ||
    actorFromMessage(item);
  return String(name).trim();
};

/* Writers put the human-readable code in different places; an internal id or a
   uuid is not a code and must never be printed as one. */
const refOf = (item) => {
  const structured = item?.problem?.displayId || item?.problemId || '';
  const clean = String(structured).replace(/^\[|\]$/g, '').trim();
  if (/^[A-Z]{1,5}-\d{3,}$/.test(clean)) return clean;
  const blob = `${item?.title || ''} ${item?.message || ''}`;
  const match = blob.match(/\b([A-Z]{1,5}-\d{3,})\b/);
  return match ? match[1] : '';
};

const examOf = (item) => {
  const structured = String(item?.examName || item?.exam?.name || item?.testName || '').trim();
  if (structured) return structured;
  const message = String(item?.message || '');
  const placed = message.match(/\bplaced in\s+(.+?)\.?$/i);
  if (placed) return placed[1].trim();
  const drafted = message.match(/^(.+?)\s+has\s+/i);
  return drafted ? drafted[1].trim() : '';
};

const threadOf = (item) =>
  String(item?.discussionTitle || item?.threadTitle || '').trim() ||
  (String(item?.message || '').match(/\breplied in\s+[“"](.+?)[”"]/i) || [])[1] ||
  '';

/* Titles the writers ship as placeholders; a composed line is better. */
const GENERIC = new Set([
  'endorsement received',
  'feedback received',
  'new discussion reply',
  'notification',
  'placed on exam',
  'readiness review is drafted',
]);

export const notificationKind = (item) => {
  const type = String(item?.type || '').toLowerCase();
  if (type.includes('welcome')) return { key: 'welcome', Icon: Sparkles, label: 'Welcome' };
  if (type.includes('testsolve') || type.includes('test-solve')) {
    return { key: 'testsolve', Icon: ClipboardCheck, label: 'Test-solve' };
  }
  if (type.includes('endors')) return { key: 'endorse', Icon: PartyPopper, label: 'Endorsement' };
  if (type.includes('stale_review') || type.includes('needs_review') || type.includes('review_request')) {
    return { key: 'review-needed', Icon: AlertCircle, label: 'Needs review' };
  }
  if (type.includes('mention')) return { key: 'mention', Icon: AtSign, label: 'Mention' };
  if (type.includes('feedback') || type.includes('review')) {
    return { key: 'review', Icon: MessageSquare, label: 'Review' };
  }
  if (type.includes('discussion') || type.includes('comment') || type.includes('reply')) {
    return { key: 'reply', Icon: Reply, label: 'Reply' };
  }
  if (type.includes('placement') || type.includes('published')) {
    return { key: 'placement', Icon: ClipboardCheck, label: 'Placement' };
  }
  if (type.includes('exam')) return { key: 'exam', Icon: FileCheck, label: 'Exam' };
  if (type.includes('invite')) return { key: 'invite', Icon: UserPlus, label: 'Invite' };
  if (type.includes('resolved') || type.includes('fixed')) {
    return { key: 'resolved', Icon: BadgeCheck, label: 'Resolved' };
  }
  return { key: 'notice', Icon: Bell, label: 'Notification' };
};

export const notificationTitle = (item) => {
  const actor = notificationActor(item);
  const ref = refOf(item);
  const exam = examOf(item);
  const given = String(item?.title || '').trim();
  const kind = notificationKind(item);

  if (actor) {
    if (kind.key === 'endorse') return `${actor} endorsed ${ref || 'your problem'}`;
    if (kind.key === 'mention') return `${actor} mentioned you`;
    if (kind.key === 'reply') {
      const thread = threadOf(item);
      return thread ? `${actor} replied in “${thread}”` : `${actor} replied`;
    }
    if (kind.key === 'review') return `${actor} left notes on ${ref || 'your problem'}`;
    if (kind.key === 'invite') return `${actor} invited you`;
  }

  if (exam && kind.key === 'placement') return `${ref || 'An item'} was placed in ${exam}`;
  if (exam && kind.key === 'exam') return `${exam} is drafted`;
  if (kind.key === 'review-needed' && ref) return `${ref} needs a review`;
  if (kind.key === 'placement' && ref) return `${ref} was placed on an exam`;

  if (given && !GENERIC.has(given.toLowerCase())) return given;
  return given || kind.label;
};

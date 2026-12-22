import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Archive as ArchiveIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  Image as ImageIcon,
  ListTree,
  Lock,
  Mail,
  Megaphone,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Search,
  Send,
  Smile,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useOptionalDemo } from '../../utils/DemoContext.jsx';
import { renderLatexToHtml } from '../../lib/latexRender.js';
import { formatDiscussionMarkdown } from '../../lib/discussionMarkdown.js';
import Header from '../shell/Header.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import ProblemPeek from '../components/ProblemPeek.jsx';
import UserLink from '../components/UserLink.jsx';
import TagPill from '../components/TagPill.jsx';
import './Discussions.css';

const REACTION_GROUPS = [
  {
    label: 'Common',
    items: [
      { emoji: '👍', name: 'thumbs up agree' },
      { emoji: '❤️', name: 'heart love' },
      { emoji: '✅', name: 'check done' },
    ],
  },
  {
    label: 'Work',
    items: [
      { emoji: '💡', name: 'idea lightbulb' },
      { emoji: '❓', name: 'question' },
    ],
  },
  {
    label: 'Hype',
    items: [
      { emoji: '🔥', name: 'fire' },
      { emoji: '🚀', name: 'rocket ship' },
      { emoji: '🎉', name: 'party celebrate' },
      { emoji: '👏', name: 'clap applause' },
    ],
  },
  {
    label: 'Watch',
    items: [
      { emoji: '👀', name: 'eyes watching' },
      { emoji: '🧠', name: 'brain think' },
    ],
  },
];
const REACTION_CHOICES = REACTION_GROUPS.flatMap((group) => group.items.map((item) => item.emoji));
const RAIL_KEY = 'prose.discussions.railWidth';
const SPLIT_KEY = 'prose.discussions.split';
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const ATTACHMENT_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,application/pdf';

// Settings → Roles/permissions is the single gate for announcement channels.
export const canManageDiscussionBoards = (user) => {
  const role = user?.membership?.role || user?.role;
  return Boolean(
    user?.isOwner ||
      role === 'prose_manager' ||
      role === 'owner' ||
      user?.membership?.permissions?.['discussions.manageBoards']
  );
};

// Editing is personal: only the person who wrote the message can change its
// words. Managers keep moderation powers such as delete and archive below.
export const canEditDiscussionMessage = (message, user) =>
  Boolean(
    message &&
      ((message.authorId && String(message.authorId) === String(user?.id)) ||
        (!message.authorId && message.name && message.name === user?.name))
  );

export const canModerateDiscussion = (user) => {
  const roles = [user?.role, user?.membership?.role].filter(Boolean);
  return Boolean(
    user?.isOwner ||
      user?.isAdmin ||
      user?.isDirector ||
      user?.ownerMode ||
      roles.some((role) => ['director', 'prose_manager', 'owner'].includes(role)) ||
      user?.membership?.permissions?.['content.manage']
  );
};

const formatFileSize = (bytes) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const isPdfAttachment = (attachment) =>
  String(attachment?.kind || '').toLowerCase() === 'application/pdf' ||
  /\.pdf$/i.test(String(attachment?.name || ''));

const isImageAttachment = (attachment) =>
  /^image\//i.test(String(attachment?.kind || '')) ||
  /\.(png|jpe?g|webp|gif)$/i.test(String(attachment?.name || ''));

const attachmentPath = (attachment) => {
  const key = String(attachment?.key || attachment?.url || '');
  if (/^(https?:|data:|blob:)/i.test(key)) return key;
  const match = key.match(/^discussions\/([^/]+)\/([^/?#]+)$/i);
  return match ? `/discussions/attachments/${match[1]}/${match[2]}` : '';
};

const attachmentFromFile = (file) => {
  if (!file) return { error: '' };
  const allowed =
    /^image\/(png|jpe?g|webp|gif)$/i.test(file.type || '') ||
    file.type === 'application/pdf' ||
    /\.pdf$/i.test(file.name || '');
  if (!allowed) return { error: 'Choose a PNG, JPEG, WebP, GIF or PDF file.' };
  if (file.size > MAX_ATTACHMENT_BYTES) return { error: 'Files are limited to 5 MB.' };
  return {
    attachment: {
      file,
      name: file.name,
      size: file.size,
      kind: file.type || (/\.pdf$/i.test(file.name || '') ? 'application/pdf' : 'application/octet-stream'),
      previewUrl:
        typeof URL !== 'undefined' && URL.createObjectURL && /^image\//i.test(file.type || '')
          ? URL.createObjectURL(file)
          : '',
    },
    error: '',
  };
};

const uploadDiscussionAttachment = async (attachment) => {
  if (!attachment?.file) return attachment || null;
  const form = new FormData();
  form.append('file', attachment.file);
  const response = await api.post('/discussions/attachments', form);
  return response?.data?.attachment || null;
};

function clampSplit(value) {
  if (value == null || value === '') return 0.5;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.5;
  return Math.min(0.75, Math.max(0.25, number));
}

function readSplit() {
  try {
    return clampSplit(window.localStorage.getItem(SPLIT_KEY));
  } catch {
    return 0.5;
  }
}

const CLOSED_DMS_KEY = 'prose.discussions.closed';
const RAIL_MIN = 240;
const RAIL_MAX = 520;

function clampRail(width) {
  const numeric = Number(width);
  const next = Number.isFinite(numeric) && numeric > 0 ? numeric : 296;
  return Math.max(RAIL_MIN, Math.min(RAIL_MAX, next));
}

function readRailWidth() {
  try {
    return clampRail(window.localStorage.getItem(RAIL_KEY));
  } catch {
    return 296;
  }
}

function readClosedDms() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(CLOSED_DMS_KEY) || '[]');
    return Array.isArray(saved) ? saved.map(String) : [];
  } catch {
    return [];
  }
}

const DEMO_THREADS = [
  {
    id: 't0',
    title: 'Round Planning & Geometric Inversion',
    snip: 'no sqrt bc inversion, i will not allow it',
    replies: '6 replies',
    when: '1h',
    board: 'pw-general',
    boardSlug: 'pw-general',
    tags: ['geometry', 'planning'],
    msgs: [
      {
        id: 'm0-1',
        name: 'Muztaba Syed',
        initials: 'MS',
        roleBadge: 'PW, TD',
        when: 'Nov 18, 4:14 PM',
        createdAt: '2026-11-18T16:14:00Z',
        body: '# Round Planning & Test Organizers\n\nAlright time to see who the dedicated prose users are that will check this!\n\nHere is what we need:\n- **Easy stuff**: Of course\n- **NT**: Strangely pretty good\n- **Combo**: Need mid level and easy combo\n- **Geo**: Mainly easy and mid level\n- **Algebra**: Pretty good shape, need some easy/mid\n\nOptions for test organizers: `alg/nt (indiv)`, `combo (indiv)`, `geo (indiv)`, `tunnels (team)`, `guts (team)`.\n\nReply to this if you want to organize a round!',
      },
      {
        id: 'm0-2',
        name: 'Kenneth',
        initials: 'K',
        when: 'Yesterday at 5:13 PM',
        createdAt: '2026-11-18T17:13:00Z',
        body: 'thoughts on geometric inversion\n(I am bad at it)',
      },
      {
        id: 'm0-3',
        name: 'Muztaba Syed',
        initials: 'MS',
        roleBadge: 'PW, TD',
        when: 'Yesterday at 5:19 PM',
        createdAt: '2026-11-18T17:19:00Z',
        body: 'no\nno inversion',
      },
      {
        id: 'm0-4',
        name: 'deltoidal_icositetrahedron',
        initials: 'DI',
        when: 'Yesterday at 5:53 PM',
        createdAt: '2026-11-18T17:53:00Z',
        parentId: 'm0-2',
        body: 'it is a cool idea\ni think its most well known use case is a bit generic (pappus chain)\nbut im sure theres cool ideas out there',
      },
      {
        id: 'm0-5',
        name: 'Kenneth',
        initials: 'K',
        when: 'Yesterday at 6:02 PM',
        createdAt: '2026-11-18T18:02:00Z',
        body: 'sqrt(bc) inversion',
      },
      {
        id: 'm0-6',
        name: 'Muztaba Syed',
        initials: 'MS',
        roleBadge: 'PW, TD',
        when: 'Yesterday at 6:08 PM',
        createdAt: '2026-11-18T18:08:00Z',
        body: 'no sqrt bc inversion\ni will not allow it',
      },
      {
        id: 'm0-7',
        name: 'Arpit Uppal',
        initials: 'AU',
        when: 'Nov 19, 4:36 PM',
        createdAt: '2026-11-19T16:36:00Z',
        body: 'sounds good to me lols',
      },
    ],
  },
  {
    id: 't1',
    title: 'Two equations on the team round',
    snip: 'I’ll put it at team P7 and mirror a shorter one.',
    replies: '5 replies',
    when: '4m',
    dot: true,
    msgs: [
      {
        id: 'm1',
        name: 'Maya Lin',
        initials: 'ML',
        when: '2h',
        body: 'P7 is doing two jobs. From $3a+2b=31$ and $a+2b=13$, subtracting gives $2a=18$.',
      },
      {
        id: 'm2',
        name: 'Chloe Park',
        initials: 'CP',
        when: '1h',
        body: 'Drop the second equation and $a^2+3ab-b$ isn’t determined. I’d keep both and ask for $a+b$.',
      },
      {
        id: 'm3',
        name: 'Rohan Mehta',
        initials: 'RM',
        when: '26m',
        body: 'Then $a=9$, $b=2$, and the value is $133$.',
      },
      {
        id: 'm4',
        name: 'Arpit Uppal',
        initials: 'AU',
        when: '8m',
        body: 'Leaving it. Subtraction is the path we want, and $133$ is awkward in a good way.',
      },
      {
        id: 'm5',
        name: 'David Reyes',
        initials: 'DR',
        when: '4m',
        body: 'I’ll put it at team P7 and mirror a shorter one on the individual.',
      },
    ],
  },
  {
    id: 't2',
    title: 'How long is the team round',
    snip: 'Ten problems felt right last spring.',
    replies: '6 replies',
    when: '1h',
    msgs: [
      {
        id: 'm1',
        name: 'Sofia Alvarez',
        initials: 'SA',
        when: '1h',
        body: 'Ten problems felt right last spring. Forty minutes was the constraint that made people rush.',
      },
      {
        id: 'm2',
        name: 'Maya Lin',
        initials: 'ML',
        when: '52m',
        body: 'Ten is still the right count if we keep the last two short.',
      },
    ],
  },
  {
    id: 't3',
    title: 'The frog hint gives away the count',
    snip: 'The hint names the shift by one.',
    replies: '3 replies',
    when: '3h',
    msgs: [
      {
        id: 'm1',
        name: 'Chloe Park',
        initials: 'CP',
        when: '3h',
        body: 'The hint names the shift by one. That is the whole problem.',
      },
    ],
  },
  {
    id: 't4',
    title: 'Exact form, not decimals',
    snip: '$41.6$ should have been a fraction.',
    replies: '2 replies',
    when: 'Yesterday',
    msgs: [
      {
        id: 'm1',
        name: 'Rohan Mehta',
        initials: 'RM',
        when: 'Yesterday',
        body: '$41.6$ should have been a fraction. The answer line invites a decimal.',
      },
    ],
  },
  {
    id: 't5',
    title: 'Geometry reviews on Thursday',
    snip: 'I can take the incircle ones.',
    replies: '4 replies',
    when: 'Mon',
    dot: true,
    msgs: [
      {
        id: 'm1',
        name: 'Maya Lin',
        initials: 'ML',
        when: 'Mon',
        body: 'I can take the incircle ones. Send me the two that still need a diagram check.',
      },
    ],
  },
  {
    id: 't6',
    title: 'Another lattice-point problem',
    snip: 'The circle one already covers this.',
    replies: '1 reply',
    when: 'Tue',
    msgs: [
      {
        id: 'm1',
        name: 'Akilan Paramasivam',
        initials: 'AP',
        when: 'Tue',
        body: 'The circle one already covers this. Keep the new one for the individual.',
      },
    ],
  },
];

const DEMO_BOARD = {
  t0: 'pw-general',
  t1: 'pw-general',
  t2: 'pw-general',
  t3: 'general',
  t4: 'general',
  t5: 'pw-general',
  t6: 'general',
};

const DEMO_TAGS = {
  t0: ['geometry', 'planning'],
  t1: ['algebra', 'team-round'],
  t2: ['format'],
  t3: ['wording'],
  t4: ['answers'],
  t5: ['reviews'],
  t6: ['geometry'],
};

const withBoard = (list) =>
  list.map((thread) => ({ ...thread, board: thread.board || DEMO_BOARD[thread.id] || 'pw-general' }));

const BOARDS = ['All', 'pw-general', 'general'];

const oneLine = (value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 140);

const personName = (person) => {
  if (!person) return 'Member';
  if (typeof person === 'string') return person;
  return (
    person.name ||
    `${person.firstName || ''} ${person.lastName || ''}`.trim() ||
    person.initials ||
    'Member'
  );
};

/* The reaction summary carries user IDs, not names. Resolve them against the
   member directory for the hover/focus tooltip, keeping the current user as
   “You” and collapsing a long list to two names plus the remaining count. */
export function reactionTooltip(entry, namesById, currentUserId) {
  const count = Math.max(0, Number(entry?.count) || 0);
  const me = currentUserId == null ? '' : String(currentUserId);
  const names = [];
  for (const id of Array.isArray(entry?.userIds) ? entry.userIds : []) {
    const key = String(id ?? '');
    if (!key) continue;
    const name = key === me ? 'You' : namesById?.get?.(key);
    if (name && !names.includes(name)) names.push(name);
  }
  if (names.includes('You')) {
    names.splice(names.indexOf('You'), 1);
    names.unshift('You');
  }
  if (!names.length) {
    return `${count} ${count === 1 ? 'person' : 'people'} reacted with ${entry?.reaction || 'this reaction'}`;
  }
  const shown = names.slice(0, 2);
  const others = Math.max(0, count - shown.length);
  const who = others
    ? `${shown.join(' and ')}${shown.length > 1 ? ',' : ''} and ${others} other${others === 1 ? '' : 's'}`
    : shown.join(' and ');
  return `${who} reacted with ${entry?.reaction || 'this reaction'}`;
}

const stamp = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const shortStamp = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const relativeTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60 * 1000) return 'just now';
  const minutes = Math.floor(diffMs / (60 * 1000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 60) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${Math.max(1, months)}mo ago`;
  return `${Math.max(1, Math.floor(days / 365))}y ago`;
};

const replyText = (count) => {
  const total = Number(count) || 0;
  return `${total} ${total === 1 ? 'reply' : 'replies'}`;
};

const plainPreview = (text, problemsByToken) =>
  String(text || '')
    .replace(/@\[([^\]]+)\]/g, (_, token) => {
      const key = String(token || '').trim().toLowerCase();
      return problemsByToken?.get?.(key) || '';
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

const DEMO_DMS = [
  {
    id: 'd1',
    title: 'Chloe Park',
    initials: 'CP',
    online: true,
    snip: 'I will flag anything that reads two ways.',
    when: '8:24 AM',
    msgs: [
      { id: 'm1', name: 'Chloe Park', initials: 'CP', when: '4:12 PM', day: 'Yesterday', body: 'P4 says three factors. I read that as divisors.' },
      { id: 'm2', name: 'Arpit Uppal', initials: 'AU', when: '4:18 PM', day: 'Yesterday', body: 'Same thing here. Divisors is the word we want.' },
      { id: 'm3', name: 'Chloe Park', initials: 'CP', when: '4:21 PM', day: 'Yesterday', body: 'Then it is squares of primes. I count $4, 9, 25, 49$.' },
      { id: 'm4', name: 'Arpit Uppal', initials: 'AU', when: '4:40 PM', day: 'Yesterday', body: 'Leave the bound at 50, so 49 is the last one.' },
      { id: 'm5', name: 'Chloe Park', initials: 'CP', when: '8:02 AM', day: 'Today', body: 'Worth a look before tonight.', problem: { code: 'AU-0014', title: 'System of equations' } },
      { id: 'm6', name: 'Arpit Uppal', initials: 'AU', when: '8:11 AM', day: 'Today', body: 'Subtracting gives $2a=18$, so $a=9$. The value is $133$.' },
      { id: 'm7', name: 'Chloe Park', initials: 'CP', when: '8:16 AM', day: 'Today', body: 'I can test-solve the individual tonight if you send it.' },
      { id: 'm8', name: 'Arpit Uppal', initials: 'AU', when: '8:20 AM', day: 'Today', body: 'Sending it now. Sixty minutes, problems only.' },
      { id: 'm9', name: 'Chloe Park', initials: 'CP', when: '8:24 AM', day: 'Today', body: 'I will flag anything that reads two ways.' },
    ],
  },
  {
    id: 'd2',
    title: 'David Reyes',
    initials: 'DR',
    snip: 'Sending the individual draft.',
    when: 'Mon',
    msgs: [
      { id: 'm1', name: 'David Reyes', initials: 'DR', when: 'Mon', day: 'Mon', body: 'Sending the individual draft.' },
    ],
  },
  {
    id: 'd3',
    title: 'Round 3 writers',
    initials: 'R3',
    isGroup: true,
    members: [
      { id: 'p1', name: 'Akilan Paramasivam' },
      { id: 'p2', name: 'Maya Lin' },
      { id: 'p3', name: 'Rohan Mehta' },
    ],
    snip: 'The P7 wording is settled.',
    when: 'Tue',
    msgs: [
      { id: 'm1', name: 'Akilan Paramasivam', initials: 'AP', when: 'Tue', day: 'Tue', body: 'The P7 wording is settled.' },
    ],
  },
];

const demoThreads = () =>
  withBoard(DEMO_THREADS).map((thread, index) => ({
    ...thread,
    postId: thread.id,
    replyCount: Math.max(0, thread.msgs.length - 1),
    tags: DEMO_TAGS[thread.id] || [],
    votes: { score: 12 - index, mine: 0, up: 0, down: 0 },
    reactions:
      index % 2 === 0
        ? [
            { reaction: '👍', count: 2, mine: false },
            { reaction: '💡', count: 1, mine: false },
          ]
        : [],
    msgs: thread.msgs.map((message, msgIndex) => ({
      ...message,
      commentId: msgIndex === 0 ? null : message.id,
      votes: { score: msgIndex + 1, mine: 0, up: 0, down: 0 },
      reactions: [],
    })),
  }));

function initialsOf(name = '') {
  return String(name)
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

const MentionDataContext = React.createContext({
  people: [],
  topics: [],
  exams: [],
  channels: [],
  problemsByToken: new Map(),
});

/* `@[I-0011]` can be a problem, a person or an exam: the autocomplete writes
   the same bracket token for all three. Resolve the label against the live
   mention directory before falling back to the problem-preview chip, which
   keeps older problem-only messages working. A `#topic` stays a topic chip.
   Message bodies, thread titles and quoted snippets all share this parse so a
   token reads the same wherever it appears. */
function useMentionDirectory() {
  const { people, topics, exams, problemsByToken } = React.useContext(MentionDataContext);
  return useMemo(() => {
    const peopleByName = new Map(
      (people || []).map((person) => [String(person.name || '').toLowerCase(), person])
    );
    const examsByName = new Map(
      (exams || []).map((exam) => [String(exam.name || '').toLowerCase(), exam])
    );
    const topicNames = new Set(
      (topics || []).map((topic) => String(topic).replace(/^#/, '').toLowerCase())
    );
    return {
      peopleByName,
      examsByName,
      topicNames,
      problemsByToken: problemsByToken || new Map(),
    };
  }, [people, topics, exams, problemsByToken]);
}

function useMentionSegments(text) {
  const directory = useMentionDirectory();
  return useMemo(() => {
    const { peopleByName, examsByName, topicNames, problemsByToken } = directory;
    const value = String(text || '');
    const parts = [];
    const regex = /@\[([^\]]+)\]|#([A-Za-z0-9_-]+)/g;
    let last = 0;
    let match;
    while ((match = regex.exec(value)) !== null) {
      if (match.index > last) {
        parts.push({ type: 'text', value: value.slice(last, match.index) });
      }
      const bracketed = match[1] != null;
      const token = String(match[1] ?? match[2]).trim();
      const key = token.replace(/^#/, '').toLowerCase();
      const person = bracketed ? peopleByName.get(token.toLowerCase()) : null;
      const exam = bracketed ? examsByName.get(token.toLowerCase()) : null;
      const topic = topicNames.has(key);
      const mappedProblem = bracketed ? problemsByToken.get(token.toLowerCase()) : null;
      if (person) {
        parts.push({ type: 'person', token, id: person.id });
      } else if (exam) {
        parts.push({ type: 'exam', token, id: exam.id });
      } else if (topic) {
        parts.push({ type: 'topic', token: key });
      } else if (mappedProblem) {
        parts.push({ type: 'problem', token: mappedProblem });
      } else if (bracketed) {
        // Never print a raw internal legacy ID; unresolved mentions are muted
        // until the canonical display id is available.
        if (!/^I-\d+$/i.test(token)) parts.push({ type: 'problem', token });
      } else {
        parts.push({ type: 'text', value: match[0] });
      }
      last = regex.lastIndex;
    }
    if (last < value.length) parts.push({ type: 'text', value: value.slice(last) });
    return parts;
  }, [text, directory]);
}

function useProblemPreview() {
  const [peek, setPeek] = useState(null);
  const openProblem = async (token) => {
    setPeek({ token, problem: null, error: '' });
    try {
      const res = await api.get(`/problems/${encodeURIComponent(token)}`);
      setPeek({ token, problem: res.data, error: '' });
    } catch {
      setPeek({ token, problem: null, error: `Could not load ${token}.` });
    }
  };
  return { peek, openProblem, close: () => setPeek(null) };
}

function MentionChip({ part, onProblem }) {
  if (part.type === 'person' || part.type === 'exam') {
    return (
      <Link
        to={part.type === 'person' ? `/users/${part.id}` : `/exams/${part.id}`}
        className="v2-disc-mention"
        title={`Open ${part.token}`}
      >
        @{part.token}
      </Link>
    );
  }
  if (part.type === 'topic') {
    return <span className="v2-disc-topic">#{part.token}</span>;
  }
  return (
    <button
      type="button"
      className="v2-disc-inline-problem"
      aria-label={`Preview problem ${part.token}`}
      onClick={() => onProblem(part.token)}
    >
      {part.token}
    </button>
  );
}

function ProblemPreviewOverlay({ preview }) {
  const { peek, close } = preview;
  return (
    <>
      {peek?.problem ? <ProblemPeek problem={peek.problem} onClose={close} /> : null}
      {peek && !peek.problem ? (
        <span className="v2-disc-peek" role="status">
          <span>{peek.error || `Loading ${peek.token}…`}</span>
          {peek.error ? (
            <button type="button" onClick={close}>
              Dismiss
            </button>
          ) : null}
        </span>
      ) : null}
    </>
  );
}

function MathBody({ body }) {
  const segments = useMentionSegments(body);
  const preview = useProblemPreview();
  return (
    <>
      <div className="v2-disc-copy">
        {segments.map((part, index) =>
          part.type === 'text' ? (
            <span
              key={index}
              dangerouslySetInnerHTML={{
                __html: formatDiscussionMarkdown(part.value),
              }}
            />
          ) : (
            <MentionChip key={index} part={part} onProblem={preview.openProblem} />
          )
        )}
      </div>
      <ProblemPreviewOverlay preview={preview} />
    </>
  );
}

/* The thread title is written with the same mention syntax as a message. It
   used to print `@[I-0011]` literally, so the problem chip in the first
   message was clickable while the same ID in the heading was not. Render the
   heading through the shared token map; keep its own preview overlay outside
   the heading so the dialog never becomes part of the heading's markup. */
function ThreadTitle({ title, as: Heading = 'h2', className = '' }) {
  const segments = useMentionSegments(title);
  const preview = useProblemPreview();
  return (
    <>
      <Heading className={`v2-disc-title${className ? ` ${className}` : ''}`}>
        {segments.map((part, index) =>
          part.type === 'text' ? (
            <React.Fragment key={index}>{part.value}</React.Fragment>
          ) : (
            <MentionChip key={index} part={part} onProblem={preview.openProblem} />
          )
        )}
      </Heading>
      <ProblemPreviewOverlay preview={preview} />
    </>
  );
}

/* List rows and plan title buttons cannot nest a <button> inside another
   button, so this renders the same canonical mention labels as plain spans. */
function ThreadTitleText({ title }) {
  const segments = useMentionSegments(title);
  return segments.map((part, index) => {
    if (part.type === 'text') return <React.Fragment key={index}>{part.value}</React.Fragment>;
    if (part.type === 'problem') {
      return (
        <span key={index} className="v2-disc-inline-problem">
          {part.token}
        </span>
      );
    }
    if (part.type === 'topic') {
      return (
        <span key={index} className="v2-disc-topic">
          #{part.token}
        </span>
      );
    }
    return (
      <span key={index} className="v2-disc-mention">
        @{part.token}
      </span>
    );
  });
}

function ProblemRefs({ codes = [], className = '' }) {
  const preview = useProblemPreview();
  if (!codes.length) return null;
  return (
    <>
      {codes.map((code) => (
        <button
          key={code}
          type="button"
          className={`v2-disc-problemlink${className ? ` ${className}` : ''}`}
          aria-label={`Preview problem ${code}`}
          onClick={(event) => {
            event.stopPropagation();
            preview.openProblem(code);
          }}
        >
          {code}
        </button>
      ))}
      <ProblemPreviewOverlay preview={preview} />
    </>
  );
}

/* `@` autocomplete for titles and message bodies: people, topics, exams, and a
   live problem search. A plain `@` with nothing chosen stays literal text. */
function MentionField({ as = 'textarea', value = '', onChange, ...rest }) {
  const { people, topics, exams, channels } = React.useContext(MentionDataContext);
  const fieldRef = useRef(null);
  const [menu, setMenu] = useState(null);
  const [selected, setSelected] = useState(0);
  const [problems, setProblems] = useState([]);
  const timer = useRef(null);

  const query = menu?.query || '';
  const q = query.toLowerCase();

  useEffect(() => {
    if (!menu) return undefined;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      if (!q) {
        setProblems([]);
        return;
      }
      try {
        const res = await api.get(`/problems?search=${encodeURIComponent(q)}`);
        const list = Array.isArray(res.data) ? res.data : res.data?.problems || [];
        setProblems(list.slice(0, 5));
      } catch {
        setProblems([]);
      }
    }, 200);
    return () => clearTimeout(timer.current);
  }, [menu, q]);

  useEffect(() => {
    if (as === 'textarea' && fieldRef.current) {
      fieldRef.current.style.height = 'auto';
      const scrollH = fieldRef.current.scrollHeight;
      const newHeight = Math.min(Math.max(scrollH, 38), 240);
      fieldRef.current.style.height = `${newHeight}px`;
    }
  }, [value, as]);

  const options = useMemo(() => {
    if (!menu) return [];
    const filter = (list, key = 'name') =>
      (list || [])
        .filter((item) => {
          const val = typeof item === 'string' ? item : item[key] || item.slug;
          return String(val || '').toLowerCase().includes(q);
        })
        .slice(0, 4);

    if (menu.trigger === '#') {
      const list = [];
      filter(channels, 'name').forEach((ch) => {
        const slug = ch.slug || ch.name;
        list.push({
          key: `c-${slug}`,
          kind: 'channel',
          label: `#${slug.replace(/^PROSE\//, '')}`,
          insert: `#${slug} `,
        });
      });
      filter(topics).forEach((topic) => {
        const topicName = typeof topic === 'string' ? topic : topic.name;
        list.push({
          key: `t-${topicName}`,
          kind: 'topic',
          label: `#${topicName}`,
          insert: `#${topicName} `,
        });
      });
      return list.slice(0, 8);
    }

    // Problems sit immediately after people and before the other groups. A
    // long roster or exam list used to fill the 12-row menu first, so a live
    // problem result could be fetched and then silently sliced away.
    const list = [];
    filter(people).slice(0, 4).forEach((person) =>
      list.push({
        key: `u-${person.id}`,
        kind: 'person',
        label: person.name,
        insert: `@[${person.name}] `,
      })
    );
    (problems || []).slice(0, 3).forEach((problem) =>
      list.push({
        key: `p-${problem.id}`,
        kind: 'problem',
        label: problem.displayId || problem.id,
        insert: `@[${problem.displayId || problem.id}] `,
      })
    );
    filter(topics).slice(0, 2).forEach((topic) => {
      const topicName = typeof topic === 'string' ? topic : topic.name;
      list.push({
        key: `t-${topicName}`,
        kind: 'topic',
        label: `#${topicName}`,
        insert: `@[#${topicName}] `,
      });
    });
    filter(exams).slice(0, 2).forEach((exam) =>
      list.push({
        key: `e-${exam.id}`,
        kind: 'project',
        label: exam.name,
        insert: `@[${exam.name}] `,
      })
    );
    return list.slice(0, 12);
  }, [menu, q, people, topics, exams, channels, problems]);

  const choose = (option) => {
    if (!menu || !option) return;
    const el = fieldRef.current;
    const caret = Math.min(menu.caret, value.length);
    const before = value.slice(0, menu.start);
    const after = value.slice(caret);
    const next = `${before}${option.insert}${after}`;
    onChange(next);
    setMenu(null);
    requestAnimationFrame(() => {
      if (!el) return;
      const pos = before.length + option.insert.length;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const handleChange = (event) => {
    const next = event.target.value;
    onChange(next);
    let caret = event.target.selectionStart;
    if (caret == null) caret = next.length;
    if (!caret && next) caret = next.length;
    const match = next.slice(0, caret).match(/(?:^|\s)([@#])([^\s@#]*)$/);
    if (match) {
      setMenu({ trigger: match[1], start: caret - match[2].length - 1, caret, query: match[2] });
      setSelected(0);
    } else {
      setMenu(null);
    }
  };

  const handleKeyDown = (event) => {
    if (menu && options.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelected((index) => (index + 1) % options.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelected((index) => (index - 1 + options.length) % options.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        choose(options[selected]);
        return;
      }
      if (event.key === 'Escape') {
        setMenu(null);
        return;
      }
    }
    rest.onKeyDown?.(event);
  };

  const Control = as === 'input' ? 'input' : 'textarea';
  return (
    <span className="v2-mention-field">
      <Control
        {...rest}
        ref={fieldRef}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={() => window.setTimeout(() => setMenu(null), 120)}
      />
      {menu && options.length ? (
        <div className="v2-mention-menu" role="listbox" aria-label="Mention suggestions">
          {options.map((option, index) => (
            <button
              key={option.key}
              type="button"
              role="option"
              aria-selected={index === selected}
              className={index === selected ? 'on' : ''}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              <span className="v2-mention-kind">{option.kind}</span>
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

function DiscussionAttachment({ attachment, onOpenLightbox }) {
  const direct = /^(https?:|data:|blob:)/i.test(
    String(attachment?.previewUrl || attachment?.url || attachment?.key || '')
  );
  const path = direct ? '' : attachmentPath(attachment);
  const [src, setSrc] = useState(
    direct ? String(attachment.previewUrl || attachment.url || attachment.key) : ''
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (direct || !path) return undefined;
    let active = true;
    let objectUrl = '';
    api
      .get(path, { responseType: 'blob' })
      .then((response) => {
        objectUrl = URL.createObjectURL(response.data);
        if (active) setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [direct, path]);

  const pdf = isPdfAttachment(attachment);
  const image = isImageAttachment(attachment);
  const open = () => {
    if (image && src && onOpenLightbox) {
      onOpenLightbox(src, attachment.name || 'Attachment');
    } else if (src) {
      window.open(src, '_blank', 'noopener,noreferrer');
    }
  };

  if (image && src) {
    return (
      <div className="v2-disc-attach-imgwrap">
        <img
          className="v2-disc-inline-img"
          src={src}
          alt={attachment.name || 'Attachment'}
          onClick={open}
          title="Click to view full size"
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`v2-disc-attachcard${pdf ? ' is-pdf' : ''}${failed ? ' is-failed' : ''}`}
      onClick={open}
      disabled={!src}
      title={src ? `Open ${attachment.name}` : 'Loading attachment…'}
    >
      <span className="v2-disc-attachcard__icon" aria-hidden="true">
        {pdf ? <FileText size={17} /> : <ImageIcon size={17} />}
      </span>
      <span className="v2-disc-attachcard__text">
        <b title={attachment.name}>{attachment.name || 'Attachment'}</b>
        <small>
          {formatFileSize(attachment.size)}
          {pdf ? ' · PDF' : ''}
          {failed ? ' · unavailable' : ''}
        </small>
      </span>
      <ExternalLink className="v2-disc-attachcard__open" size={13} strokeWidth={1.8} />
    </button>
  );
}

const extractUrl = (text) => {
  const match = String(text || '').match(/https?:\/\/[^\s<)]+/i);
  return match ? match[0] : null;
};

function DiscordEmbed({ url, onDismiss }) {
  let hostname = '';
  let title = url;
  let isWiki = false;
  try {
    const u = new URL(url);
    hostname = u.hostname.replace(/^www\./, '');
    if (hostname.includes('wikipedia.org')) {
      isWiki = true;
      const parts = u.pathname.split('/');
      title = decodeURIComponent(parts[parts.length - 1] || 'Wikipedia Article').replace(/_/g, ' ');
    } else if (hostname.includes('youtube.com') || hostname.includes('youtu.be')) {
      title = 'YouTube Video';
    } else if (hostname.includes('artofproblemsolving.com') || hostname.includes('aops.com')) {
      title = 'Art of Problem Solving Community Discussion';
    } else {
      title = hostname;
    }
  } catch {
    hostname = 'link';
  }

  return (
    <div className="v2-disc-embed">
      <div className="v2-disc-embed__head">
        <span className="v2-disc-embed__site">{hostname}</span>
        {onDismiss ? (
          <button
            type="button"
            className="v2-disc-embed__close"
            onClick={onDismiss}
            title="Remove embed"
            aria-label="Remove embed"
          >
            <X size={13} />
          </button>
        ) : null}
      </div>
      <a href={url} target="_blank" rel="noopener noreferrer" className="v2-disc-embed__title">
        {title}
      </a>
      <p className="v2-disc-embed__desc">
        {isWiki
          ? 'An interactive mathematical reference and historical survey overview.'
          : `External link reference to ${hostname}. Click to view source.`}
      </p>
    </div>
  );
}

const REACTION_MENU_WIDTH = 258;
const REACTION_MENU_MAX_HEIGHT = 320;
const REACTION_MENU_GAP = 4;
const REACTION_MENU_MARGIN = 8;
const REACTION_MENU_FULL_HEIGHT = 264;

// The picker lives inside the scrolling message list, so an upward tray needs
// to know whether the list actually has room for it. Open below when the top
// edge would clip the search and first group, and shift left when the tray
// would run past the right edge of the list.
export const getReactionMenuPlacement = (anchor, bounds) => {
  const spaceAbove = Math.max(
    0,
    anchor.top + REACTION_MENU_GAP - bounds.top - REACTION_MENU_MARGIN
  );
  const spaceBelow = Math.max(
    0,
    bounds.bottom - anchor.bottom - REACTION_MENU_GAP - REACTION_MENU_MARGIN
  );
  const openBelow = spaceAbove < REACTION_MENU_FULL_HEIGHT && spaceBelow > spaceAbove;
  const maxLeft = bounds.right - REACTION_MENU_WIDTH - REACTION_MENU_MARGIN;
  const left = Math.max(
    bounds.left + REACTION_MENU_MARGIN,
    Math.min(anchor.left, maxLeft)
  );
  return {
    openBelow,
    offsetLeft: left - anchor.left,
    maxHeight: Math.max(
      160,
      Math.min(REACTION_MENU_MAX_HEIGHT, openBelow ? spaceBelow : spaceAbove)
    ),
  };
};

function ReactionPicker({ onPick, className = '', placement = null }) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const groups = REACTION_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => !needle || item.name.includes(needle) || item.emoji === needle
    ),
  })).filter((group) => group.items.length);

  return (
    <div
      className={`v2-disc-rxmenu is-picker${className ? ` ${className}` : ''}${
        placement?.openBelow ? ' is-below' : ''
      }`}
      style={
        placement
          ? {
              left: `${placement.offsetLeft}px`,
              maxHeight: `${placement.maxHeight}px`,
            }
          : undefined
      }
      role="menu"
      onClick={(event) => event.stopPropagation()}
    >
      <input
        type="search"
        className="v2-disc-rxmenu__search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search emoji"
        aria-label="Search reactions"
      />
      {groups.length ? (
        groups.map((group) => (
          <div key={group.label}>
            <div className="v2-disc-rxmenu__group-label">{group.label}</div>
            <div className="v2-disc-rxmenu__grid">
              {group.items.map((item) => (
                <button
                  key={item.emoji}
                  type="button"
                  role="menuitem"
                  aria-label={`React ${item.emoji}`}
                  title={`${item.name} · Shift-click to add more`}
                  onClick={(event) => onPick(item.emoji, { keepOpen: event.shiftKey })}
                >
                  {item.emoji}
                </button>
              ))}
            </div>
          </div>
        ))
      ) : (
        <span className="v2-disc-member-empty">No emoji match that search.</span>
      )}
    </div>
  );
}

function MessageComposer({
  value,
  onChange,
  onSubmit,
  placeholder,
  mode,
  setMode,
  submitLabel = 'Send',
  hideSend = false,
  rows = 1,
  attachment = null,
  onAttachmentChange,
  allowAttachment = true,
  ariaLabel,
  attachmentError = '',
  replyingTo = null,
  onCancelReply = null,
  replyMention = true,
  onToggleReplyMention = null,
  onArrowUp = null,
}) {
  const [showPreview, setShowPreview] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [fileError, setFileError] = useState('');
  const fileRef = useRef(null);

  const preview = useMemo(
    () => formatDiscussionMarkdown(value || ''),
    [value]
  );

  const chooseAttachment = (file) => {
    const result = attachmentFromFile(file);
    if (result.error) {
      setFileError(result.error);
      return;
    }
    setFileError('');
    onAttachmentChange?.(result.attachment);
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          chooseAttachment(file);
          break;
        }
      }
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) chooseAttachment(file);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSend) onSubmit?.();
    } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (canSend) onSubmit?.();
    } else if (
      event.key === 'ArrowUp' &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !String(value || '').trim() &&
      !document.querySelector('.v2-mention-menu')
    ) {
      event.preventDefault();
      onArrowUp?.();
    }
  };

  const canSend = Boolean(value?.trim()) || Boolean(attachment);

  return (
    <div
      className={`v2-disc-elastic-composer${isDragging ? ' is-dragging' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Quoting banner when replying */}
      {replyingTo ? (
        <div className="v2-disc-reply-banner">
          <div className="v2-disc-reply-banner__content">
            <CornerDownRight size={13} className="v2-disc-reply-banner__icon" />
            <span>Replying to <strong>{replyingTo.name}</strong></span>
            <span className="v2-disc-reply-banner__snip">{replyingTo.body ? oneLine(replyingTo.body) : ''}</span>
            {onToggleReplyMention ? (
              <button
                type="button"
                className={`v2-disc-reply-banner__mention${replyMention ? ' on' : ''}`}
                aria-pressed={replyMention}
                title={replyMention ? 'Reply mentions the author' : 'Reply does not mention the author'}
                onClick={onToggleReplyMention}
              >
                @ {replyMention ? 'Mention on' : 'Mention off'}
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="v2-disc-reply-banner__close"
            aria-label="Cancel reply"
            onClick={onCancelReply}
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      {/* Attachment pending chip */}
      {attachment ? (
        <div className="v2-disc-pending">
          {!isPdfAttachment(attachment) && attachment.previewUrl ? (
            <img className="v2-disc-pending__thumb" src={attachment.previewUrl} alt="" />
          ) : (
            <span className="v2-disc-pending__icon" aria-hidden="true">
              {isPdfAttachment(attachment) ? <FileText size={14} /> : <ImageIcon size={14} />}
            </span>
          )}
          <span className="v2-disc-pending__name" title={attachment.name}>
            {attachment.name}
          </span>
          <span className="v2-disc-pending__size">{formatFileSize(attachment.size)}</span>
          <button
            type="button"
            className="v2-disc-pending__remove"
            aria-label="Remove attachment"
            onClick={() => {
              setFileError('');
              onAttachmentChange?.(null);
            }}
          >
            <X size={12} strokeWidth={2} />
          </button>
        </div>
      ) : null}

      {/* Live Preview Box */}
      {showPreview && value?.trim() ? (
        <div
          className="v2-disc-preview-box"
          dangerouslySetInnerHTML={{ __html: preview }}
        />
      ) : null}

      {/* Errors */}
      {attachmentError || fileError ? (
        <p className="v2-disc-fileerror" role="alert">
          {attachmentError || fileError}
        </p>
      ) : null}

      {/* Composer Row */}
      <div className="v2-disc-elastic-row">
        {allowAttachment ? (
          <>
            <input
              ref={fileRef}
              type="file"
              accept={ATTACHMENT_ACCEPT}
              className="v2-disc-fileinput"
              aria-label="Attach file"
              onChange={(event) => {
                chooseAttachment(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              className="v2-disc-elastic-plus"
              aria-label="Attach file"
              title="Add attachment (images, diagrams, PDF)"
              onClick={() => fileRef.current?.click()}
            >
              <Plus size={16} strokeWidth={2.2} />
            </button>
          </>
        ) : null}

        <MentionField
          as="textarea"
          value={value}
          onChange={onChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder || 'Send a message...'}
          aria-label={ariaLabel || 'Message'}
          className="v2-disc-elastic-textarea"
          rows={rows || 1}
        />

        <div className="v2-disc-elastic-actions">
          <button
            type="button"
            className={`v2-disc-elastic-btn${showPreview ? ' on' : ''}`}
            aria-label={showPreview ? 'Hide preview' : 'Show preview'}
            title={showPreview ? 'Hide preview' : 'Markdown & KaTeX preview'}
            onClick={() => setShowPreview((v) => !v)}
          >
            <Eye size={15} />
          </button>

          <div className="v2-disc-rxwrap">
            <button
              type="button"
              className="v2-disc-elastic-btn"
              aria-label="Add emoji"
              title="Emoji"
              onClick={() => setEmojiOpen((v) => !v)}
            >
              <Smile size={15} />
            </button>
            {emojiOpen ? (
              <ReactionPicker
                onPick={(rx) => {
                  onChange(`${value || ''}${rx} `);
                  setEmojiOpen(false);
                }}
              />
            ) : null}
          </div>

          {!hideSend ? (
            <button
              type="button"
              className="v2-disc-elastic-send"
              onClick={onSubmit}
              disabled={!canSend}
              aria-label={submitLabel}
              title={submitLabel}
            >
              <Send size={13} strokeWidth={2.2} />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const problemRefsForPost = (post, replies = []) => {
  const mentions = Array.isArray(post.mentions) ? post.mentions : [];
  const byToken = new Map();
  mentions.forEach((mention) => {
    if (mention?.token) byToken.set(String(mention.token).toLowerCase(), mention);
  });
  const refs = [];
  const push = (value) => {
    const clean = String(value || '').trim();
    if (clean && !refs.includes(clean)) refs.push(clean);
  };
  mentions.forEach((mention) => {
    if (mention?.kind === 'problem') {
      push(mention.problem?.displayId || mention.label || mention.token);
    }
  });
  const corpus = [post.title, post.body, ...replies.map((reply) => reply.body)].join('\n');
  const tokenRegex = /@\[([^\]]+)\]/g;
  let match;
  while ((match = tokenRegex.exec(corpus)) !== null) {
    const token = String(match[1] || '').trim();
    if (!token) continue;
    const resolved = byToken.get(token.toLowerCase());
    if (resolved?.kind === 'problem') {
      push(resolved.problem?.displayId || resolved.label || resolved.token);
    }
  }
  return refs;
};

const getThreadReplyRows = (thread) => {
  const all = thread?.msgs || [];
  const opIds = new Set([all[0]?.id, thread?.postId, `${thread?.postId || ''}-body`]);
  const replies = all.filter((message) => message.kind !== 'post');
  const byId = new Map(replies.map((reply) => [reply.id, reply]));
  const children = new Map();
  const roots = [];
  replies.forEach((reply) => {
    const parentId = reply.parentId;
    if (!parentId || opIds.has(parentId) || !byId.has(parentId)) {
      roots.push(reply);
    } else {
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(reply);
    }
  });
  const rows = [];
  const seen = new Set();
  const visit = (message, depth) => {
    if (seen.has(message.id)) return;
    seen.add(message.id);
    rows.push({ message, depth: Math.min(depth, 2) });
    (children.get(message.id) || []).forEach((child) => visit(child, depth + 1));
  };
  roots.forEach((root) => visit(root, 0));
  replies.forEach((reply) => {
    if (!seen.has(reply.id)) visit(reply, 0);
  });
  return rows;
};

function toThread(post, i) {
  const replies = Array.isArray(post.comments) ? post.comments : [];
  const count = post.commentCount ?? replies.length;
  const mentions = Array.isArray(post.mentions) ? post.mentions : [];
  return {
    id: post.id || `t${i}`,
    postId: post.id || `t${i}`,
    title: post.title || post.subject || 'Thread',
    body: post.body || '',
    snip: oneLine(
      (replies[replies.length - 1]?.body || post.body || '')
    ),
    authorName: personName(post.author) || 'Member',
    authorId: post.authorId || post.author?.id || '',
    mentions,
    problemRefs: problemRefsForPost(post, replies),
    isArchived: Boolean(post.isArchived),
    archivedAt: post.archivedAt || null,
    lastActivityAt: post.lastActivityAt || post.updatedAt || post.createdAt || null,
    createdAt: post.createdAt || null,
    replyCount: Number(count) || 0,
    when: shortStamp(post.lastActivityAt || post.updatedAt || post.createdAt),
    board: post.board?.name || post.boardName || 'General',
    boardSlug: post.board?.slug || '',
    boardKind: post.board?.kind === 'announcement' ? 'announcement' : 'text',
    tags: Array.isArray(post.tags) ? post.tags : [],
    votes: post.votes || { score: 0, mine: 0 },
    reactions: Array.isArray(post.reactions) ? post.reactions : [],
    msgs: [
      {
        id: `${post.id || i}-body`,
        commentId: null,
        parentId: null,
        authorId: post.authorId || post.author?.id || '',
        kind: 'post',
        targetId: post.id || null,
        name: personName(post.author),
        initials: initialsOf(personName(post.author)),
        when: stamp(post.createdAt),
        createdAt: post.createdAt,
        updatedAt: post.updatedAt,
        body: post.body || '',
        attachment: post.attachment || null,
        isPinned: Boolean(post.isPinned),
        votes: post.votes || { score: 0, mine: 0 },
        reactions: Array.isArray(post.reactions) ? post.reactions : [],
      },
      ...replies.map((comment, j) => ({
        id: comment.id || `c${j}`,
        commentId: comment.id || null,
        parentId: comment.parentId || null,
        authorId: comment.authorId || comment.author?.id || '',
        kind: 'comment',
        targetId: comment.id || null,
        name: personName(comment.author),
        initials: initialsOf(personName(comment.author)),
        when: stamp(comment.createdAt),
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
        body: comment.body || '',
        attachment: comment.attachment || null,
        isPinned: Boolean(comment.isPinned),
        votes: comment.votes || { score: 0, mine: 0 },
        reactions: Array.isArray(comment.reactions) ? comment.reactions : [],
      })),
    ],
  };
}

function parseDiscussionBoards(summaryRes) {
  const summaryData = summaryRes?.data || summaryRes;
  const boardList = Array.isArray(summaryData?.boards)
    ? summaryData.boards
        .map((entry) => ({
          slug: entry.slug || '',
          name: entry.name || entry.slug || 'General',
          kind: entry.kind === 'announcement' ? 'announcement' : 'text',
        }))
        .filter((entry) => entry.name)
    : [];
  return boardList.length ? [{ slug: '', name: 'All' }, ...boardList] : [{ slug: '', name: 'All' }];
}

function parseDiscussionMembers(summaryRes) {
  const summaryData = summaryRes?.data || summaryRes;
  return Array.isArray(summaryData?.members)
    ? summaryData.members
        .map((entry) => ({
          id: String(entry.id || entry.userId || ''),
          name: entry.name || 'Member',
        }))
        .filter((entry) => entry.id)
    : [];
}

function parseDiscussionPosts(postsRes) {
  const posts = Array.isArray(postsRes?.data)
    ? postsRes.data
    : postsRes?.data?.posts || (Array.isArray(postsRes) ? postsRes : []);
  return posts.slice(0, 60).map(toThread);
}

function parseDiscussionConversations(convRes, currentUserId) {
  const conversations = Array.isArray(convRes?.data)
    ? convRes.data
    : convRes?.data?.conversations || (Array.isArray(convRes) ? convRes : []);
  return conversations.slice(0, 30).map((conversation, i) => {
    const members = Array.isArray(conversation.members) ? conversation.members : [];
    const others = members.filter((member) => member.id !== currentUserId);
    const people = others.map((member) => member.name).filter(Boolean).join(', ');
    const title =
      conversation.title ||
      people ||
      members.map((member) => member.name).filter(Boolean).join(', ') ||
      'Conversation';
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    const last = messages[messages.length - 1];
    const age = conversation.lastMessageAt || last?.createdAt || conversation.updatedAt;
    return {
      id: conversation.id || `d${i}`,
      title,
      initials: initialsOf(title),
      people: people || title,
      snip:
        oneLine(last?.body || conversation.preview || '') ||
        last?.attachment?.name ||
        'No messages yet',
      when: shortStamp(age),
      unread: Number(conversation.unread) || 0,
      members: others.map((member) => ({
        id: member.id,
        name:
          member.name ||
          [member.firstName, member.lastName].filter(Boolean).join(' ') ||
          member.initials ||
          '',
      })),
      isGroup: Boolean(conversation.isGroup) || members.length > 2,
      kind: conversation.kind === 'announcement' ? 'announcement' : 'text',
      msgs: messages.map((message, j) => ({
        id: message.id || `dm${j}`,
        authorId: message.senderId || message.sender?.id || '',
        kind: 'dm',
        targetId: message.id || null,
        name: personName(message.sender),
        initials: initialsOf(personName(message.sender)),
        when: stamp(message.createdAt),
        body: message.body || message.content || '',
        attachment: message.attachment || null,
        isPinned: Boolean(message.isPinned),
        reactions: message.reactions || [],
      })),
    };
  });
}

export default function Discussions() {
  const { conversationId, postId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const { isDemo } = useOptionalDemo() || {};
  const canManageBoards = canManageDiscussionBoards(user);
  const canModerate = canModerateDiscussion(user);
  const [threads, setThreads] = useState(() => {
    if (isDemo) return demoThreads();
    if (typeof api.peek === 'function') {
      const cached = api.peek('/discussions/posts');
      if (cached?.data) return parseDiscussionPosts(cached.data);
    }
    return [];
  });
  const [dms, setDms] = useState(() => {
    if (isDemo) {
      return DEMO_DMS.map((conversation) => ({
        ...conversation,
        unread: 0,
        people: conversation.title,
      }));
    }
    if (typeof api.peek === 'function') {
      const cached = api.peek('/discussions/conversations');
      if (cached?.data) return parseDiscussionConversations(cached.data, user?.id);
    }
    return [];
  });
  const [threadId, setThreadId] = useState(postId || searchParams.get('thread') || '');
  const [selectedDmId, setSelectedDmId] = useState('');
  const viewedDmIdRef = useRef(conversationId || '');
  viewedDmIdRef.current = conversationId || '';
  const [panel, setPanel] = useState(() =>
    conversationId || searchParams.get('view') === 'messages' ? 'dms' : 'threads'
  );
  const [threadFilter, setThreadFilter] = useState('active');
  const [feedQuery, setFeedQuery] = useState('');
  const [archiveAfterDays, setArchiveAfterDays] = useState(7);
  const [boards, setBoards] = useState(() => {
    if (isDemo) return BOARDS.map((name) => ({ slug: '', name }));
    if (typeof api.peek === 'function') {
      const cached = api.peek('/discussions/summary');
      if (cached?.data) return parseDiscussionBoards(cached.data);
    }
    return [{ slug: '', name: 'All' }];
  });
  const [draft, setDraft] = useState('');
  const [draftsByConv, setDraftsByConv] = useState({});
  const [replyingTo, setReplyingTo] = useState(null);
  const [replyMention, setReplyMention] = useState(true);
  const [toast, setToast] = useState('');
  const toastTimerRef = useRef(null);
  const [activeSideThread, setActiveSideThread] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [threadsMenuOpen, setThreadsMenuOpen] = useState(false);
  const [threadSearchQuery, setThreadSearchQuery] = useState('');
  const [pinsOpen, setPinsOpen] = useState(false);
  const [pinnedIds, setPinnedIds] = useState(() => new Set());
  const [contextMenu, setContextMenu] = useState(null);
  const [dismissedEmbeds, setDismissedEmbeds] = useState(() => new Set());

  const applyPinState = (messageId, isPinned) => {
    const patch = (list) =>
      list.map((entry) =>
        Array.isArray(entry.msgs)
          ? {
              ...entry,
              msgs: entry.msgs.map((message) =>
                message.id === messageId ? { ...message, isPinned } : message
              ),
            }
          : entry
      );
    setThreads(patch);
    setDms(patch);
    setActiveSideThread((prev) =>
      prev
        ? {
            ...prev,
            rootMessage:
              prev.rootMessage?.id === messageId
                ? { ...prev.rootMessage, isPinned }
                : prev.rootMessage,
            msgs: prev.msgs.map((message) =>
              message.id === messageId ? { ...message, isPinned } : message
            ),
          }
        : prev
    );
  };

  const togglePin = async (message) => {
    if (!message?.id) return;
    const wasPinned = Boolean(message.isPinned || pinnedIds.has(message.id));
    const nextPinned = !wasPinned;
    setPinnedIds((prev) => {
      const next = new Set(prev);
      if (nextPinned) next.add(message.id);
      else next.delete(message.id);
      return next;
    });
    applyPinState(message.id, nextPinned);

    if (isDemo || !message.targetId) {
      showToast(nextPinned ? 'Message pinned' : 'Message unpinned');
      return;
    }

    const resource =
      message.kind === 'post' ? 'posts' : message.kind === 'comment' ? 'comments' : 'messages';
    try {
      const response = await api.post(`/discussions/${resource}/${message.targetId}/pin`);
      const saved = response?.data?.comment || response?.data?.post || response?.data;
      const savedPinned = typeof saved?.isPinned === 'boolean' ? saved.isPinned : nextPinned;
      applyPinState(message.id, savedPinned);
      setPinnedIds((prev) => {
        const next = new Set(prev);
        if (savedPinned) next.add(message.id);
        else next.delete(message.id);
        return next;
      });
      showToast(savedPinned ? 'Message pinned' : 'Message unpinned');
    } catch {
      applyPinState(message.id, wasPinned);
      setPinnedIds((prev) => {
        const next = new Set(prev);
        if (wasPinned) next.add(message.id);
        else next.delete(message.id);
        return next;
      });
      showToast('Could not update the pin.');
    }
  };

  const showToast = (message) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2200);
  };

  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    },
    []
  );

  useEffect(() => {
    const handleClickOutside = () => {
      if (contextMenu) setContextMenu(null);
    };
    window.addEventListener('click', handleClickOutside);
    return () => window.removeEventListener('click', handleClickOutside);
  }, [contextMenu]);

  const [composerMode, setComposerMode] = useState('write');
  const [newThreadMode, setNewThreadMode] = useState('write');
  const [mobileThread, setMobileThread] = useState(
    Boolean(postId || conversationId || searchParams.get('thread'))
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState(() => new Set());
  const [deleteThreadOpen, setDeleteThreadOpen] = useState(false);
  const [threadActionBusy, setThreadActionBusy] = useState(false);
  const [threadActionError, setThreadActionError] = useState('');
  const selectedBoard = 'All';
  const [tagFilter, setTagFilter] = useState('');
  const [composeOpen, setComposeOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newAttachment, setNewAttachment] = useState(null);
  const [draftAttachment, setDraftAttachment] = useState(null);
  const [editAttachment, setEditAttachment] = useState(null);
  const [composeError, setComposeError] = useState('');
  const [railWidth, setRailWidth] = useState(readRailWidth);
  const [resizing, setResizing] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [closedDms, setClosedDms] = useState(readClosedDms);
  const [closedOpen, setClosedOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupBody, setGroupBody] = useState('');
  const [groupMode, setGroupMode] = useState('write');
  const [groupAttachment, setGroupAttachment] = useState(null);
  const [groupMemberIds, setGroupMemberIds] = useState([]);
  const [groupError, setGroupError] = useState('');
  const [draftError, setDraftError] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editDraft, setEditDraft] = useState('');
  const [activeMessageId, setActiveMessageId] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef(null);

  useEffect(() => {
    if (!filtersOpen) return undefined;
    const closeOnOutside = (event) => {
      if (filtersRef.current && !filtersRef.current.contains(event.target)) {
        setFiltersOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setFiltersOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [filtersOpen]);


  const [split, setSplit] = useState(readSplit);
  const [splitDragging, setSplitDragging] = useState(false);
  const [membersDirectory, setMembersDirectory] = useState(() => {
    if (typeof api.peek === 'function') {
      const cached = api.peek('/discussions/summary');
      if (cached?.data) return parseDiscussionMembers(cached.data);
    }
    return [];
  });
  const [groupIsDm, setGroupIsDm] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState('');
  const panesRef = useRef(null);
  const messagesEndRef = useRef(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [archivedThreads, setArchivedThreads] = useState([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [openArchived, setOpenArchived] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [rxMenuId, setRxMenuId] = useState('');
  const [rxMenuPlacement, setRxMenuPlacement] = useState(null);
  const [exams, setExams] = useState([]);
  const [confirmId, setConfirmId] = useState('');

  // Escape unwinds the lightest layer first: an open reaction tray, then the
  // context menu, then the reply banner, then an inline edit or delete prompt.
  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (rxMenuId) return setRxMenuId('');
      if (contextMenu) return setContextMenu(null);
      if (confirmId) return setConfirmId('');
      if (editingId) {
        setEditingId('');
        setEditAttachment(null);
        return;
      }
      if (replyingTo) return setReplyingTo(null);
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [rxMenuId, contextMenu, confirmId, editingId, replyingTo]);
  const [dmMenuOpen, setDmMenuOpen] = useState(false);
  const [renamingDm, setRenamingDm] = useState(false);
  const [dmNameDraft, setDmNameDraft] = useState('');
  const [memberDropdownOpen, setMemberDropdownOpen] = useState(false);
  const [memberHighlightedIndex, setMemberHighlightedIndex] = useState(0);
  const memberPickerRef = useRef(null);
  const memberChipsRef = useRef(null);
  const peopleInputRef = useRef(null);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addMemberQuery, setAddMemberQuery] = useState('');
  const addMemberRef = useRef(null);

  useEffect(() => {
    const scroller = memberChipsRef.current;
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;
  }, [groupMemberIds]);

  useEffect(() => {
    if (!memberDropdownOpen && !addMemberOpen) return undefined;
    const handleOutside = (event) => {
      if (
        memberDropdownOpen &&
        memberPickerRef.current &&
        !memberPickerRef.current.contains(event.target)
      ) {
        setMemberDropdownOpen(false);
      }
      if (
        addMemberOpen &&
        addMemberRef.current &&
        !addMemberRef.current.contains(event.target)
      ) {
        setAddMemberOpen(false);
      }
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        setMemberDropdownOpen(false);
        setAddMemberOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [memberDropdownOpen, addMemberOpen]);

  // Header menus and the reaction tray close on the way out: a click
  // anywhere else, Escape, or choosing an item. The toggle shares its wrap
  // with the menu, so a mousedown there belongs to the toggle.
  useEffect(() => {
    if (!menuOpen && !dmMenuOpen && !rxMenuId) return undefined;
    const close = (event) => {
      if (event.type === 'keydown') {
        if (event.key !== 'Escape') return;
      } else if (event.target.closest?.('.v2-disc-menuwrap, .v2-disc-rxwrap')) {
        return;
      }
      setMenuOpen(false);
      setDmMenuOpen(false);
      setRxMenuId('');
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [dmMenuOpen, menuOpen, rxMenuId]);
  const railDrag = useRef(null);

  useEffect(() => {
    if (!lightbox) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightbox]);

  const jumpToMessage = (msgId) => {
    if (!msgId) return;
    const el = document.getElementById(`disc-msg-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('is-flash-highlight');
      void el.offsetWidth;
      el.classList.add('is-flash-highlight');
    }
  };

  const copyMessageText = async (message) => {
    try {
      await navigator.clipboard.writeText(String(message?.body || ''));
      showToast('Copied to clipboard');
    } catch {
      showToast('Could not copy that message');
    }
  };

  const beginEditMessage = (message) => {
    if (!canEditDiscussionMessage(message, user)) return;
    setReplyingTo(null);
    setContextMenu(null);
    setEditingId(message.id);
    setEditDraft(message.body);
    setEditAttachment(message.attachment || null);
  };

  const editLatestOwnMessage = (list = []) => {
    const own = [...list]
      .reverse()
      .find(
        (message) =>
          (message.authorId && String(message.authorId) === String(user?.id)) ||
          (!message.authorId && message.name === user?.name)
      );
    beginEditMessage(own);
  };

  const openSideThread = (message) => {
    if (!message) return;
    const currentMsgs = messagesMode ? (activeDm?.msgs || []) : (activeThread?.msgs || []);
    const childMsgs = currentMsgs.filter((m) => m.parentId === message.id);
    // Replies to an opening post must not send the synthetic UI id
    // (`<postId>-body`) as parentId. Use the real post id (or null) instead.
    const parentId =
      message.kind === 'post'
        ? activeThread?.postId || message.targetId || null
        : message.commentId || (message.kind === 'comment' ? message.id : null);
    setActiveSideThread({
      id: message.id,
      parentId,
      title: oneLine(message.body) || 'Thread',
      rootMessage: message,
      msgs: childMsgs,
    });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [summaryRes, postsRes, archivedRes, convRes] = await Promise.all([
          api.get('/discussions/summary').catch(() => null),
          api.get('/discussions/posts').catch(() => null),
          api.get('/discussions/posts?archive=true').catch(() => null),
          api.get('/discussions/conversations').catch(() => null),
        ]);
        if (cancelled) return;

        if (summaryRes?.data) {
          const nextBoards = parseDiscussionBoards(summaryRes.data);
          if (nextBoards.length > 1) setBoards(nextBoards);
          const nextMembers = parseDiscussionMembers(summaryRes.data);
          if (nextMembers.length) setMembersDirectory(nextMembers);
          const days = Number(summaryRes.data.archiveAfterDays);
          if ([3, 7, 14].includes(days)) setArchiveAfterDays(days);
        }

        if (postsRes?.data) {
          setThreads(parseDiscussionPosts(postsRes.data));
        }

        if (archivedRes?.data) {
          setArchivedThreads(
            parseDiscussionPosts(archivedRes.data).map((thread) => ({ ...thread, isArchived: true }))
          );
        }

        if (convRes?.data) {
          const parsedDms = parseDiscussionConversations(convRes.data, user?.id);
          const viewedId = viewedDmIdRef.current;
          setDms(
            viewedId
              ? parsedDms.map((conversation) =>
                  conversation.id === viewedId ? { ...conversation, unread: 0 } : conversation
                )
              : parsedDms
          );
        }
      } catch {
        /* keep existing state on network error */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, refreshTick]);

  useEffect(() => {
    const handleDataRefreshed = (event) => {
      const url = event.detail?.url;
      if (!url || typeof api.peek !== 'function') return;
      if (url.includes('/discussions/posts') && url.includes('archive=true')) {
        const peeked = api.peek(url.replace(/^.*?\/discussions/, '/discussions'));
        if (peeked?.data) {
          setArchivedThreads(
            parseDiscussionPosts(peeked.data).map((thread) => ({ ...thread, isArchived: true }))
          );
        }
      } else if (url.includes('/discussions/posts')) {
        const peeked = api.peek('/discussions/posts');
        if (peeked?.data) setThreads(parseDiscussionPosts(peeked.data));
      } else if (url.includes('/discussions/conversations')) {
        const peeked = api.peek('/discussions/conversations');
        if (peeked?.data) {
          const parsedDms = parseDiscussionConversations(peeked.data, user?.id);
          const viewedId = viewedDmIdRef.current;
          setDms(
            viewedId
              ? parsedDms.map((conversation) =>
                  conversation.id === viewedId ? { ...conversation, unread: 0 } : conversation
                )
              : parsedDms
          );
        }
      } else if (url.includes('/discussions/summary')) {
        const peeked = api.peek('/discussions/summary');
        if (peeked?.data) {
          const nextBoards = parseDiscussionBoards(peeked.data);
          if (nextBoards.length > 1) setBoards(nextBoards);
          const nextMembers = parseDiscussionMembers(peeked.data);
          if (nextMembers.length) setMembersDirectory(nextMembers);
        }
      }
    };
    window.addEventListener('prose:data-refreshed', handleDataRefreshed);
    return () => window.removeEventListener('prose:data-refreshed', handleDataRefreshed);
  }, [user?.id]);

  // Persist once the drag settles instead of writing to localStorage on every
  // pointer frame; the storage write must not add hitches to the resize.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(RAIL_KEY, String(railWidth));
      } catch {
        /* storage is optional; the split still drags */
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [railWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CLOSED_DMS_KEY, JSON.stringify(closedDms));
    } catch {
      /* storage is optional */
    }
  }, [closedDms]);

  useEffect(() => {
    if (!resizing) return undefined;
    const move = (event) => {
      const drag = railDrag.current;
      if (!drag) return;
      setRailWidth(clampRail(drag.width + event.clientX - drag.x));
    };
    const stop = () => {
      railDrag.current = null;
      setResizing(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [resizing]);

  useEffect(() => {
    if (!postId) return;
    setThreadId(postId);
    setPanel('threads');
    setMobileThread(true);
  }, [postId]);

  useEffect(() => {
    if (conversationId) {
      setPanel('dms');
      setDms((list) =>
        list.map((conversation) =>
          conversation.id === conversationId && Number(conversation.unread) > 0
            ? { ...conversation, unread: 0 }
            : conversation
        )
      );
      if (!isDemo) {
        const request = api.post?.(`/discussions/conversations/${conversationId}/read`);
        request?.catch?.(() => {});
      }
    } else {
      setSelectedDmId('');
    }
  }, [conversationId, isDemo]);

  const messagesMode =
    panel === 'dms' ||
    Boolean(conversationId) ||
    Boolean(selectedDmId) ||
    searchParams.get('view') === 'messages';

  const activeDm = useMemo(() => {
    if (!messagesMode) return null;
    const wanted = conversationId || selectedDmId;
    return dms.find((conversation) => conversation.id === wanted) || dms[0] || null;
  }, [conversationId, dms, messagesMode, selectedDmId]);

  // A thread opens only when explicitly chosen (feed row, archive row, or URL).
  // There is no implicit channel selection in the Threads feed.
  const activeThread = useMemo(() => {
    if (openArchived) return openArchived;
    if (!threadId) return null;
    return (
      threads.find((thread) => thread.id === threadId) ||
      archivedThreads.find((thread) => thread.id === threadId) ||
      null
    );
  }, [archivedThreads, openArchived, threadId, threads]);

  const activeBoard = useMemo(
    () =>
      boards.find(
        (entry) =>
          entry.slug === (activeThread?.boardSlug || selectedBoard) ||
          entry.name === activeThread?.board
      ) || null,
    [activeThread?.board, activeThread?.boardSlug, boards, selectedBoard]
  );

  // The channel rows mark where the open thread lives. A thread opened from the
  // Discussions list leaves selectedBoard on "All", so reading only that state
  // made every channel look unselected; fall back to the explicit channel pick
  // only when the thread itself carries no resolvable board.
  const activeChannelSlug = useMemo(() => {
    if (messagesMode) return '';
    const wanted = [activeThread?.boardSlug, activeThread?.board]
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean);
    const match = wanted.length
      ? boards.find((entry) =>
          [entry.slug, entry.name]
            .map((value) => String(value || '').trim().toLowerCase())
            .some((value) => value && wanted.includes(value))
        )
      : null;
    return match?.slug || match?.name || (selectedBoard !== 'All' ? selectedBoard : '');
  }, [activeThread?.board, activeThread?.boardSlug, boards, messagesMode, selectedBoard]);
  const activeChannelKind = activeDm
    ? activeDm.isGroup && activeDm.kind === 'announcement'
      ? 'announcement'
      : 'text'
    : activeThread?.boardKind === 'announcement' || activeBoard?.kind === 'announcement'
      ? 'announcement'
      : 'text';
  const canPostInActiveChannel = activeChannelKind !== 'announcement' || canManageBoards;
  const canDeleteActiveThread = Boolean(activeThread) &&
    (isDemo || canManageBoards || activeThread.msgs?.[0]?.authorId === String(user?.id || ''));

  useEffect(() => {
    if (typeof messagesEndRef.current?.scrollIntoView === 'function') {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeDm?.id, activeThread?.id, activeDm?.msgs?.length, activeThread?.msgs?.length]);

  const tagOptions = useMemo(() => {
    const counts = new Map();
    [...threads, ...archivedThreads].forEach((thread) => {
      (thread.tags || []).forEach((tag) => {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      });
    });
    return [...counts.keys()].sort((a, b) => a.localeCompare(b));
  }, [archivedThreads, threads]);

  const roster = useMemo(() => {
    const people = new Map();
    dms.forEach((conversation) => {
      (conversation.members || []).forEach((member) => {
        if (member.id && member.name) people.set(member.id, member.name);
      });
    });
    threads.forEach((thread) => {
      (thread.msgs || []).forEach((message) => {
        if (message.authorId && message.name) people.set(message.authorId, message.name);
      });
    });
    if (user?.id) people.delete(String(user.id));
    return [...people.entries()].map(([id, name]) => ({ id, name }));
  }, [dms, threads, user?.id]);

  const people = useMemo(() => {
    const map = new Map();
    [...membersDirectory, ...roster].forEach((person) => {
      if (person?.id && person.name) {
        map.set(String(person.id), { id: String(person.id), name: person.name });
      }
    });
    if (user?.id) map.delete(String(user.id));
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [membersDirectory, roster, user?.id]);

  // Keep the current user in the lookup for reaction names; `people` removes
  // them so mention and add-member menus do not offer yourself.
  const reactionPeople = useMemo(() => {
    const map = new Map();
    [...membersDirectory, ...roster].forEach((person) => {
      if (person?.id && person.name) map.set(String(person.id), person.name);
    });
    if (user?.id) map.set(String(user.id), personName(user));
    return map;
  }, [membersDirectory, roster, user]);

  const filteredPeople = useMemo(() => {
    const needle = peopleQuery.trim().toLowerCase();
    return needle
      ? people.filter((person) => person.name.toLowerCase().includes(needle))
      : people;
  }, [people, peopleQuery]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SPLIT_KEY, String(Math.round(split * 100) / 100));
    } catch {
      /* storage is optional */
    }
  }, [split]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/exams');
        const list = Array.isArray(res.data) ? res.data : res.data?.exams || [];
        if (!cancelled) {
          setExams(
            list
              .map((exam) => ({ id: exam.id, name: exam.name || exam.title || 'Exam' }))
              .filter((exam) => exam.id && exam.name)
          );
        }
      } catch {
        /* exam suggestions are optional */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openDms = dms.filter((conversation) => !closedDms.includes(conversation.id));
  const privateChannels = openDms.filter((conversation) => conversation.isGroup);
  const directMessages = openDms.filter((conversation) => !conversation.isGroup);
  const hiddenDms = dms.filter((conversation) => closedDms.includes(conversation.id));
  const visibleThreads = useMemo(() => {
    const source =
      threadFilter === 'archived'
        ? archivedThreads
        : threads.filter((thread) => !thread.isArchived);
    const needle = feedQuery.trim().toLowerCase();
    return source.filter((thread) => {
      if (tagFilter && !(thread.tags || []).includes(tagFilter)) return false;
      if (!needle) return true;
      return (
        String(thread.title || '').toLowerCase().includes(needle) ||
        String(thread.body || '').toLowerCase().includes(needle) ||
        String(thread.authorName || '').toLowerCase().includes(needle) ||
        (thread.tags || []).some((tag) => String(tag).toLowerCase().includes(needle)) ||
        (thread.problemRefs || []).some((code) => String(code).toLowerCase().includes(needle))
      );
    });
  }, [archivedThreads, feedQuery, tagFilter, threadFilter, threads]);

  const problemsByToken = useMemo(() => {
    const map = new Map();
    [...threads, ...archivedThreads].forEach((thread) => {
      (thread.mentions || []).forEach((mention) => {
        if (mention?.kind === 'problem' && mention.token) {
          map.set(
            String(mention.token).toLowerCase(),
            mention.problem?.displayId || mention.label || mention.token
          );
        }
      });
    });
    return map;
  }, [archivedThreads, threads]);

  const dmUnreadCount = useMemo(
    () => dms.reduce((sum, conversation) => sum + (Number(conversation.unread) || 0), 0),
    [dms]
  );

  const goBack = () => {
    setMobileThread(false);
    setSelectedDmId('');
    setOpenArchived(null);
    setThreadId('');
    setComposeOpen(false);
    setGroupOpen(false);
    setMenuOpen(false);
    setDmMenuOpen(false);
    setRenamingDm(false);
    setNewAttachment(null);
    setDraftAttachment(null);
    setDraftError('');
    setEditAttachment(null);
    navigate('/discussions');
  };

  const switchPanel = (next) => {
    setPanel(next);
    setActiveSideThread(null);
    setMenuOpen(false);
    setDmMenuOpen(false);
    setPlusOpen(false);
    if (next === 'dms') {
      setComposeOpen(false);
      setGroupOpen(false);
      if (!selectedDmId && (conversationId || dms[0]?.id)) {
        setSelectedDmId(conversationId || dms[0]?.id || '');
      }
      navigate('/discussions?view=messages');
    } else {
      setSelectedDmId('');
      setOpenArchived(null);
      setThreadId('');
      navigate('/discussions');
    }
  };

  const openThread = (id) => {
    setPanel('threads');
    setSelectedDmId('');
    setActiveSideThread(null);
    const archived = archivedThreads.find((thread) => thread.id === id) || null;
    const live = threads.find((thread) => thread.id === id) || null;
    setOpenArchived(archived && !live ? archived : live?.isArchived ? live : null);
    setThreadFilter(archived && !live ? 'archived' : live?.isArchived ? 'archived' : 'active');
    setThreadId(id);
    setComposeOpen(false);
    setGroupOpen(false);
    setPlusOpen(false);
    setMobileThread(true);
    setMenuOpen(false);
    navigate(`/discussions?thread=${encodeURIComponent(id)}`);
  };

  const openThreadComposer = () => {
    setPlusOpen(false);
    setGroupOpen(false);
    setComposeOpen(true);
    setPanel('threads');
    setThreadId('');
    setOpenArchived(null);
    setSelectedDmId('');
    setMobileThread(true);
    setComposeError('');
    setNewAttachment(null);
  };

  const openDmComposer = () => {
    setPlusOpen(false);
    setComposeOpen(false);
    setPanel('dms');
    setGroupOpen(true);
    setGroupIsDm(true);
    setSelectedDmId('');
    setMobileThread(true);
    navigate('/discussions?view=messages');
    setGroupError('');
    setGroupName('');
    setGroupBody('');
    setGroupMode('write');
    setGroupAttachment(null);
    setGroupMemberIds([]);
    setPeopleQuery('');
    setMemberDropdownOpen(false);
    setMemberHighlightedIndex(0);
  };

  const closeGroupComposer = () => {
    setGroupOpen(false);
    setGroupError('');
    setMemberDropdownOpen(false);
    if (!activeDm && !activeThread) setMobileThread(false);
  };

  // A composer covers the reading pane, so Escape must leave it the same way
  // the back arrow does instead of stranding the user on a full-page form.
  useEffect(() => {
    if (!composeOpen && !groupOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      setComposeOpen(false);
      setGroupOpen(false);
      setMemberDropdownOpen(false);
      setMobileThread(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [composeOpen, groupOpen]);

  const startSplitResize = (event) => {
    if (event.button != null && event.button !== 0) return;
    const box = panesRef.current?.getBoundingClientRect();
    if (!box?.height) return;
    event.preventDefault();
    setSplitDragging(true);
    const move = (moveEvent) => {
      setSplit(clampSplit((moveEvent.clientY - box.top) / box.height));
    };
    const stop = () => {
      setSplitDragging(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  const startRailResize = (event) => {
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();
    railDrag.current = { x: event.clientX, width: railWidth };
    setResizing(true);
  };

  const updateMessageBody = (message, body, attachment = undefined) => {
    if (messagesMode && activeDm) {
      setDms((list) =>
        list.map((conversation) =>
          conversation.id === activeDm.id
            ? {
                ...conversation,
                snip: oneLine(body),
                msgs: conversation.msgs.map((item) =>
                  item.id === message.id
                    ? {
                        ...item,
                        body,
                        ...(attachment !== undefined ? { attachment } : {}),
                        when: 'Edited',
                      }
                    : item
                ),
              }
            : conversation
        )
      );
      return;
    }
    if (!activeThread) return;
    setThreads((list) =>
      list.map((thread) =>
        thread.id === activeThread.id
          ? {
              ...thread,
              snip: oneLine(body),
              msgs: thread.msgs.map((item) =>
                item.id === message.id
                  ? {
                      ...item,
                      body,
                      ...(attachment !== undefined ? { attachment } : {}),
                      when: 'Edited',
                    }
                  : item
              ),
            }
          : thread
      )
    );
  };

  const saveEdit = async (message) => {
    const body = editDraft.trim();
    if (!body && !editAttachment) return;
    const previous = message.body;
    const previousAttachment = message.attachment || null;
    let uploaded = editAttachment;
    if (uploaded?.file) {
      try {
        uploaded = await uploadDiscussionAttachment(uploaded);
      } catch {
        return;
      }
    }
    const nextAttachment = uploaded || null;
    updateMessageBody(message, body, nextAttachment);
    setEditingId('');
    setEditAttachment(null);
    if (isDemo || !message.targetId) return;
    const url =
      message.kind === 'post'
        ? `/discussions/posts/${message.targetId}`
        : message.kind === 'comment'
          ? `/discussions/comments/${message.targetId}`
          : `/discussions/messages/${message.targetId}`;
    try {
      await api.patch(url, {
        body,
        attachment: nextAttachment,
      });
    } catch {
      updateMessageBody(message, previous, previousAttachment);
    }
  };

  const deleteMessage = async (message) => {
    setConfirmId('');
    if (message.kind === 'post' && activeThread) {
      const targetId = activeThread.id;
      setThreads((list) => list.filter((thread) => thread.id !== targetId));
      navigate('/discussions');
    } else if (messagesMode && activeDm) {
      setDms((list) =>
        list.map((conversation) =>
          conversation.id === activeDm.id
            ? {
                ...conversation,
                msgs: conversation.msgs.filter((item) => item.id !== message.id),
              }
            : conversation
        )
      );
    } else if (activeThread) {
      setThreads((list) =>
        list.map((thread) =>
          thread.id === activeThread.id
            ? {
                ...thread,
                replyCount: Math.max(0, (thread.replyCount || 0) - 1),
                msgs: thread.msgs.filter((item) => item.id !== message.id),
              }
            : thread
        )
      );
    }
    if (isDemo || !message.targetId) return;
    const url =
      message.kind === 'post'
        ? `/discussions/posts/${message.targetId}`
        : message.kind === 'comment'
          ? `/discussions/comments/${message.targetId}`
          : `/discussions/messages/${message.targetId}`;
    try {
      await api.delete(url);
    } catch {
      /* the row returns on the next load */
    }
  };

  const renameConversation = async () => {
    const title = dmNameDraft.trim();
    if (!activeDm || !title || title === activeDm.title) {
      setRenamingDm(false);
      return;
    }
    const previous = activeDm.title;
    setDms((list) =>
      list.map((conversation) =>
        conversation.id === activeDm.id
          ? { ...conversation, title, initials: initialsOf(title) }
          : conversation
      )
    );
    setRenamingDm(false);
    setDmMenuOpen(false);
    if (isDemo) return;
    try {
      await api.patch(`/discussions/conversations/${activeDm.id}`, { title });
    } catch {
      setDms((list) =>
        list.map((conversation) =>
          conversation.id === activeDm.id
            ? { ...conversation, title: previous, initials: initialsOf(previous) }
            : conversation
        )
      );
    }
  };

  const toggleReactionMenu = (event, message) => {
    if (rxMenuId === message.id) {
      setRxMenuId('');
      return;
    }
    const article = event.currentTarget.closest('.v2-disc-msg');
    const anchor = article?.querySelector('.v2-disc-rxadd') || event.currentTarget;
    const scroller = event.currentTarget.closest('.v2-disc-msgs');
    const box = scroller?.getBoundingClientRect();
    const bounds =
      box && box.width > 0 && box.height > 0
        ? box
        : {
            top: 0,
            left: 0,
            right: typeof window !== 'undefined' ? window.innerWidth : 1200,
            bottom: typeof window !== 'undefined' ? window.innerHeight : 900,
          };
    setRxMenuPlacement(
      getReactionMenuPlacement(anchor.getBoundingClientRect(), bounds)
    );
    setRxMenuId(message.id);
  };

  const toggleReaction = async (message, reaction, { keepOpen = false } = {}) => {
    if (!keepOpen) setRxMenuId('');
    const current = (message.reactions || []).find((entry) => entry.reaction === reaction);
    const mine = !current?.mine;

    const me = user?.id ? String(user.id) : '';
    const patchReactions = (reactions = [], delta) => {
      const exists = reactions.some((entry) => entry.reaction === reaction);
      if (!exists) {
        return [...reactions, { reaction, count: 1, mine: true, userIds: me ? [me] : [] }];
      }
      return reactions
        .map((entry) => {
          if (entry.reaction !== reaction) return entry;
          const ids = Array.isArray(entry.userIds) ? entry.userIds.map(String) : [];
          const userIds = me
            ? mine
              ? ids.includes(me) ? ids : [...ids, me]
              : ids.filter((id) => id !== me)
            : ids;
          return { ...entry, mine, count: Math.max(0, (entry.count || 0) + delta), userIds };
        })
        .filter((entry) => (entry.count || 0) > 0 || entry.mine);
    };

    if (messagesMode && activeDm) {
      if (!isDemo && !message.targetId) return;
      const applyDmReactions = (reactions) => {
        setDms((list) =>
          list.map((c) =>
            c.id === activeDm.id
              ? {
                  ...c,
                  msgs: c.msgs.map((item) =>
                    item.id === message.id ? { ...item, reactions } : item
                  ),
                }
              : c
          )
        );
      };
      const optimistic = patchReactions(message.reactions || [], mine ? 1 : -1);
      applyDmReactions(optimistic);
      if (isDemo) return;
      try {
        const response = await api.post(
          `/discussions/messages/${message.targetId}/reactions`,
          { reaction }
        );
        const saved = response?.data;
        const serverReactions = Array.isArray(saved?.reactions)
          ? saved.reactions
          : Array.isArray(saved?.message?.reactions)
            ? saved.message.reactions
            : null;
        if (serverReactions) applyDmReactions(serverReactions);
      } catch {
        applyDmReactions(Array.isArray(message.reactions) ? message.reactions : []);
        showToast('Could not save that reaction.');
      }
      return;
    }

    if (!activeThread) return;
    const apply = (delta) => {
      setThreads((list) =>
        list.map((thread) =>
          thread.id === activeThread.id
            ? {
                ...thread,
                msgs: thread.msgs.map((item) =>
                  item.id === message.id ? { ...item, reactions: patchReactions(item.reactions, delta) } : item
                ),
              }
            : thread
        )
      );
    };
    apply(mine ? 1 : -1);
    if (isDemo) return;
    try {
      await api.post(
        message.commentId
          ? `/discussions/comments/${message.commentId}/reactions`
          : `/discussions/posts/${activeThread.postId}/reactions`,
        { reaction }
      );
    } catch {
      apply(mine ? -1 : 1);
    }
  };

  const closeConversation = (id) => {
    setClosedDms((list) => [...new Set([...list, id])]);
    setDmMenuOpen(false);
    if (activeDm?.id === id) navigate('/discussions');
  };

  const availableTeammates = useMemo(() => {
    if (!activeDm) return [];
    const activeIds = new Set((activeDm.members || []).map((m) => String(m.id || m.userId)));
    const needle = addMemberQuery.trim().toLowerCase();
    return people.filter((p) => {
      if (activeIds.has(String(p.id))) return false;
      if (!needle) return true;
      return p.name.toLowerCase().includes(needle);
    });
  }, [activeDm, addMemberQuery, people]);

  const addMemberToActiveDm = async (person) => {
    if (!activeDm || !person) return;
    const newMember = { id: person.id, name: person.name };
    const updatedMembers = [...(activeDm.members || []), newMember];
    const updatedTitle = activeDm.isGroup
      ? activeDm.title
      : updatedMembers
          .filter((m) => m.id !== user?.id)
          .map((m) => m.name)
          .join(', ') || activeDm.title;

    // Instant local optimistic update (0ms lag)
    setDms((list) =>
      list.map((c) =>
        c.id === activeDm.id
          ? {
              ...c,
              isGroup: true,
              members: updatedMembers,
              title: updatedTitle,
              people: updatedMembers
                .filter((m) => m.id !== user?.id)
                .map((m) => m.name)
                .join(', '),
            }
          : c
      )
    );
    setAddMemberOpen(false);
    setAddMemberQuery('');

    if (isDemo) return;
    try {
      await api.post(`/discussions/conversations/${activeDm.id}/members`, {
        memberId: person.id,
      });
    } catch {
      // background update rollback handled gracefully
    }
  };

  const handlePeopleKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setMemberDropdownOpen(true);
      setMemberHighlightedIndex((prev) =>
        prev < filteredPeople.length - 1 ? prev + 1 : 0
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setMemberDropdownOpen(true);
      setMemberHighlightedIndex((prev) =>
        prev > 0 ? prev - 1 : filteredPeople.length - 1
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (memberDropdownOpen && filteredPeople[memberHighlightedIndex]) {
        const person = filteredPeople[memberHighlightedIndex];
        const isSelected = groupMemberIds.includes(person.id);
        // Instant local optimistic update (0ms lag)
        setGroupMemberIds((list) =>
          isSelected ? list.filter((id) => id !== person.id) : [...list, person.id]
        );
        setPeopleQuery('');
        setMemberHighlightedIndex(0);
      }
    } else if (event.key === 'Escape') {
      setMemberDropdownOpen(false);
    } else if (event.key === 'Backspace' && !peopleQuery && groupMemberIds.length > 0) {
      setGroupMemberIds((list) => list.slice(0, -1));
    }
  };

  const createGroupConversation = async () => {
    const isDm = groupIsDm;
    // One person is a direct message, several are a group. The title follows
    // the people chosen unless the group composer was given a name, so one
    // picker starts either kind of conversation.
    const chosen = people.filter((entry) => groupMemberIds.includes(entry.id));
    const title = isDm
      ? chosen.map((entry) => entry.name).join(', ')
      : groupName.trim();
    const body = groupBody.trim();
    if (!title || (!body && !groupAttachment) || chosen.length === 0) {
      setGroupError(
        chosen.length === 0
          ? 'Choose at least one person.'
          : !title
            ? 'Name this private channel.'
            : 'Write a first message.'
      );
      return;
    }
    setGroupError('');
    let uploaded = null;
    if (groupAttachment) {
      try {
        uploaded = await uploadDiscussionAttachment(groupAttachment);
      } catch {
        setGroupError('Could not upload that file. Try again.');
        return;
      }
    }
    const myName = personName(user) || 'You';
    const withMe = [
      { id: user?.id || 'me', name: myName },
      ...people.filter((person) => groupMemberIds.includes(person.id)),
    ];
    const localId = `${isDm ? 'dm' : 'group'}-${Date.now()}`;
    const localMessageId = `group-msg-${Date.now()}`;
    const local = {
      id: localId,
      title,
      initials: initialsOf(title),
      people: withMe
        .filter((member) => member.id !== user?.id)
        .map((member) => member.name)
        .join(', '),
      snip: oneLine(body) || uploaded?.name || groupAttachment?.name || 'Attachment',
      when: 'Now',
      unread: 0,
      members: withMe,
      isGroup: !isDm,
      msgs: [
        {
          id: localMessageId,
          authorId: user?.id || '',
          kind: 'dm',
          targetId: null,
          name: myName,
          initials: user?.initials || initialsOf(myName) || 'ME',
          when: 'Now',
          body,
          attachment: uploaded || groupAttachment || null,
        },
      ],
    };
    setDms((list) => [local, ...list]);
    setSelectedDmId(localId);
    setGroupOpen(false);
    setGroupAttachment(null);
    setMobileThread(true);
    navigate(`/discussions/dm/${localId}`);
    if (isDemo) return;
    try {
      const response = await api.post('/discussions/conversations', {
        title: isDm ? undefined : title,
        body,
        attachment: uploaded,
        memberIds: groupMemberIds,
        isPrivateChannel: !isDm,
      });
      const created = response?.data;
      if (created?.id) {
        const firstMessage = created.messages?.[0];
        setDms((list) =>
          list.map((conversation) =>
            conversation.id === localId
              ? {
                  ...conversation,
                  id: created.id,
                  msgs: conversation.msgs.map((message) =>
                    message.id === localMessageId
                      ? {
                          ...message,
                          id: firstMessage?.id || message.id,
                          targetId: firstMessage?.id || null,
                          attachment: firstMessage?.attachment || message.attachment,
                        }
                      : message
                  ),
                }
              : conversation
          )
        );
        setSelectedDmId(created.id);
        navigate(`/discussions/dm/${created.id}`, { replace: true });
      }
    } catch (err) {
      setDms((list) => list.filter((conversation) => conversation.id !== localId));
      setGroupOpen(true);
      setGroupError(
        err?.response?.data?.error?.message || 'Could not create that group.'
      );
    }
  };

  const send = async () => {
    const text = draft.trim();
    const attachment = draftAttachment;
    if (!text && !attachment) return;
    if (!messagesMode && !activeThread) return;
    const replyTarget = replyingTo;
    const messageBody =
      replyTarget && replyMention ? `@[${replyTarget.name}] ${text}`.trim() : text;
    let uploaded = null;
    if (attachment) {
      try {
        uploaded = await uploadDiscussionAttachment(attachment);
      } catch {
        setDraftError('Could not upload that file. Try again.');
        return;
      }
    }
    setDraftError('');
    setDraft('');
    setDraftAttachment(null);
    setComposerMode('write');
    const myName = personName(user) || 'You';
    const mine = {
      authorId: user?.id || '',
      name: myName,
      initials: user?.initials || initialsOf(myName) || 'ME',
      when: 'Now',
      body: messageBody,
    };

    if (messagesMode) {
      if (!activeDm) return;
      const temp = {
        ...mine,
        id: `local-${Date.now()}`,
        kind: 'dm',
        targetId: null,
        attachment: uploaded,
        status: 'sending',
      };
      setDms((list) =>
        list.map((conversation) =>
          conversation.id === activeDm.id
            ? {
                ...conversation,
                snip: oneLine(text) || uploaded?.name || 'Attachment',
                when: 'Now',
                unread: 0,
                msgs: [...conversation.msgs, temp],
              }
            : conversation
        )
      );
      if (isDemo) {
        window.setTimeout(() => {
          setDms((list) =>
            list.map((conversation) =>
              conversation.id === activeDm.id
                ? {
                    ...conversation,
                    msgs: conversation.msgs.map((message) =>
                      message.id === temp.id ? { ...message, status: 'sent' } : message
                    ),
                  }
                : conversation
            )
          );
        }, 350);
        return;
      }
      try {
        const response = await api.post(
          `/discussions/conversations/${activeDm.id}/messages`,
          { body: text, attachment: uploaded }
        );
        const saved = response?.data;
        if (saved?.id) {
          setDms((list) =>
            list.map((conversation) =>
              conversation.id === activeDm.id
                ? {
                    ...conversation,
                    msgs: conversation.msgs.map((message) =>
                      message.id === temp.id
                        ? {
                            ...message,
                            id: saved.id,
                            targetId: saved.id,
                            status: 'sent',
                            attachment: saved.attachment || message.attachment,
                          }
                        : message
                    ),
                  }
                : conversation
            )
          );
        }
      } catch {
        setDms((list) =>
          list.map((conversation) =>
            conversation.id === activeDm.id
              ? {
                  ...conversation,
                  msgs: conversation.msgs.map((message) =>
                    message.id === temp.id
                      ? { ...message, status: 'failed' }
                      : message
                  ),
                }
              : conversation
          )
        );
      }
      return;
    }

    if (!activeThread) return;
    const replyToOp =
      replyTarget &&
      (replyTarget.kind === 'post' ||
        replyTarget.id === activeThread.postId ||
        replyTarget.id === `${activeThread.postId}-body`);
    const targetParentId = replyToOp ? null : replyTarget?.id || null;
    const wasArchived = Boolean(activeThread.isArchived);
    setReplyingTo(null);
    setReplyMention(true);
    const temp = {
      ...mine,
      id: `local-${Date.now()}`,
      kind: 'comment',
      targetId: null,
      commentId: null,
      parentId: targetParentId,
      attachment: uploaded,
      votes: { score: 0, mine: 0 },
      reactions: [],
      status: 'sending',
    };

    if (!activeThread.postId) {
      const channelSlug = activeThread.boardSlug || selectedBoard || 'pw-general';
      const newPost = {
        ...activeThread,
        id: `local-post-${Date.now()}`,
        postId: `local-post-${Date.now()}`,
        title: channelSlug,
        snip: oneLine(text),
        replyCount: 1,
        msgs: [
          {
            ...mine,
            id: `local-msg-${Date.now()}`,
            kind: 'post',
            targetId: null,
            parentId: null,
            attachment: uploaded,
            votes: { score: 0, mine: 0 },
            reactions: [],
            status: isDemo ? 'sent' : 'sending',
          },
        ],
      };
      setThreads((list) => [newPost, ...list]);
      setThreadId(newPost.id);
      if (!isDemo) {
        api.post('/discussions/posts', {
          title: channelSlug,
          body: messageBody,
          attachment: uploaded,
          boardSlug: channelSlug,
        }).then((res) => {
          if (res?.data?.id) {
            setThreads((list) => list.map((t) => t.id === newPost.id ? { ...t, id: res.data.id, postId: res.data.id, msgs: t.msgs.map((m) => ({ ...m, status: 'sent' })) } : t));
            setThreadId(res.data.id);
          }
        }).catch(() => {
          setThreads((list) => list.map((t) => t.id === newPost.id ? { ...t, msgs: t.msgs.map((m) => ({ ...m, status: 'failed' })) } : t));
        });
      }
      return;
    }

    setThreads((list) => {
      // Archived threads are held outside the active list until reopened, so
      // seed the live list with the archived snapshot before updating it.
      const baseList = list.some((thread) => thread.id === activeThread.id)
        ? list
        : [activeThread, ...list];
      const updated = baseList.map((thread) =>
        thread.id === activeThread.id
          ? {
              ...thread,
              snip: oneLine(text),
              lastActivityAt: new Date().toISOString(),
              replyCount: (thread.replyCount || 0) + 1,
              msgs: [...thread.msgs, temp],
              ...(wasArchived ? { isArchived: false, archivedAt: null } : {}),
            }
          : thread
      );
      if (!wasArchived) return updated;
      const reopened = updated.find((thread) => thread.id === activeThread.id);
      return reopened
        ? [reopened, ...updated.filter((thread) => thread.id !== activeThread.id)]
        : updated;
    });
    if (wasArchived) {
      setArchivedThreads((list) => list.filter((thread) => thread.id !== activeThread.id));
      setOpenArchived(null);
      setThreadFilter('active');
      showToast('Thread reopened');
    }
    if (isDemo) {
      window.setTimeout(() => {
        setThreads((list) =>
          list.map((thread) =>
            thread.id === activeThread.id
              ? {
                  ...thread,
                  msgs: thread.msgs.map((message) =>
                    message.id === temp.id ? { ...message, status: 'sent' } : message
                  ),
                }
              : thread
          )
        );
      }, 350);
      return;
    }
    try {
      const response = await api.post(`/discussions/posts/${activeThread.postId}/comments`, {
        body: messageBody,
        attachment: uploaded,
        parentId: targetParentId,
      });
      const saved = response?.data;
      if (saved?.reopened && !wasArchived) {
        setArchivedThreads((list) => list.filter((thread) => thread.id !== activeThread.id));
        setOpenArchived(null);
        setThreadFilter('active');
      }
      if (saved?.id) {
        setThreads((list) =>
          list.map((thread) =>
            thread.id === activeThread.id
              ? {
                  ...thread,
                  msgs: thread.msgs.map((message) =>
                    message.id === temp.id
                      ? {
                          ...message,
                          id: saved.id,
                          commentId: saved.id,
                          targetId: saved.id,
                          status: 'sent',
                          attachment: saved.attachment || message.attachment,
                          when: stamp(saved.createdAt),
                          votes: saved.votes || message.votes,
                          reactions: saved.reactions || message.reactions,
                        }
                      : message
                  ),
                }
              : thread
          )
        );
      }
    } catch {
      setThreads((list) =>
        list.map((thread) =>
          thread.id === activeThread.id
            ? {
                ...thread,
                msgs: thread.msgs.map((message) =>
                  message.id === temp.id
                    ? { ...message, status: 'failed' }
                    : message
                ),
              }
            : thread
        )
      );
    }
  };

  const retrySendMessage = async (failedMessage) => {
    if (!failedMessage) return;
    if (messagesMode && activeDm) {
      setDms((list) =>
        list.map((conversation) =>
          conversation.id === activeDm.id
            ? {
                ...conversation,
                msgs: conversation.msgs.map((m) =>
                  m.id === failedMessage.id ? { ...m, status: 'sending' } : m
                ),
              }
            : conversation
        )
      );
      try {
        const response = await api.post(
          `/discussions/conversations/${activeDm.id}/messages`,
          { body: failedMessage.body, attachment: failedMessage.attachment }
        );
        const saved = response?.data;
        if (saved?.id) {
          setDms((list) =>
            list.map((conversation) =>
              conversation.id === activeDm.id
                ? {
                    ...conversation,
                    msgs: conversation.msgs.map((m) =>
                      m.id === failedMessage.id
                        ? {
                            ...m,
                            id: saved.id,
                            targetId: saved.id,
                            status: 'sent',
                            attachment: saved.attachment || m.attachment,
                          }
                        : m
                    ),
                  }
                : conversation
            )
          );
        }
      } catch {
        setDms((list) =>
          list.map((conversation) =>
            conversation.id === activeDm.id
              ? {
                  ...conversation,
                  msgs: conversation.msgs.map((m) =>
                    m.id === failedMessage.id ? { ...m, status: 'failed' } : m
                  ),
                }
              : conversation
          )
        );
      }
      return;
    }

    if (activeThread && activeThread.postId) {
      setThreads((list) =>
        list.map((thread) =>
          thread.id === activeThread.id
            ? {
                ...thread,
                msgs: thread.msgs.map((m) =>
                  m.id === failedMessage.id ? { ...m, status: 'sending' } : m
                ),
              }
            : thread
        )
      );
      try {
        const response = await api.post(`/discussions/posts/${activeThread.postId}/comments`, {
          body: failedMessage.body,
          attachment: failedMessage.attachment,
          parentId: failedMessage.parentId,
        });
        const saved = response?.data;
        if (saved?.id) {
          setThreads((list) =>
            list.map((thread) =>
              thread.id === activeThread.id
                ? {
                    ...thread,
                    msgs: thread.msgs.map((m) =>
                      m.id === failedMessage.id
                        ? {
                            ...m,
                            id: saved.id,
                            commentId: saved.id,
                            targetId: saved.id,
                            status: 'sent',
                            attachment: saved.attachment || m.attachment,
                          }
                        : m
                    ),
                  }
                : thread
            )
          );
        }
      } catch {
        setThreads((list) =>
          list.map((thread) =>
            thread.id === activeThread.id
              ? {
                  ...thread,
                  msgs: thread.msgs.map((m) =>
                    m.id === failedMessage.id ? { ...m, status: 'failed' } : m
                  ),
                }
              : thread
          )
        );
      }
    }
  };

  const createThread = async () => {
    const title = newTitle.trim();
    const body = newBody.trim();
    if (!title || (!body && !newAttachment)) {
      setComposeError('Add a title and a first message.');
      return;
    }
    setComposeError('');
    const tags = newTags
      .split(',')
      .map((tag) => tag.trim().replace(/^#/, ''))
      .filter(Boolean)
      .slice(0, 5);
    const boardName = selectedBoard === 'All' ? 'General' : selectedBoard;
    const boardRow = boards.find((entry) => entry.name === selectedBoard);

    let uploaded = null;
    if (newAttachment) {
      try {
        uploaded = await uploadDiscussionAttachment(newAttachment);
      } catch {
        setComposeError('Could not upload that file. Try again.');
        return;
      }
    }

    let created = null;
    if (!isDemo) {
      try {
        const response = await api.post('/discussions/posts', {
          title,
          body,
          attachment: uploaded,
          tags,
          boardSlug: boardRow?.slug || undefined,
        });
        created = response?.data || null;
      } catch (err) {
        setComposeError(err?.response?.data?.error?.message || 'Could not post that discussion.');
        return;
      }
    }

    const id = created?.id || `local-${Date.now()}`;
    const localMentions = [];
    if (!created) {
      String(`${title}\n${body}`).replace(/@\[([^\]]+)\]/g, (_, rawToken) => {
        const token = String(rawToken || '').trim();
        if (!token) return '';
        const mapped = problemsByToken.get(token.toLowerCase());
        const code = mapped || (/^I-\d+$/i.test(token) ? '' : token);
        if (code && !localMentions.some((entry) => entry.token === token)) {
          localMentions.push({
            token,
            kind: 'problem',
            label: code,
            problem: { id: token, displayId: code },
          });
        }
        return '';
      });
    }
    const thread = created
      ? {
          id,
          postId: id,
          title: created.title || title,
          body: created.body || body,
          authorName: personName(created.author || user) || 'Member',
          authorId: created.authorId || created.author?.id || user?.id || '',
          mentions: Array.isArray(created.mentions) ? created.mentions : [],
          problemRefs: problemRefsForPost(created || { title, body }, []),
          isArchived: false,
          archivedAt: null,
          lastActivityAt: created.lastActivityAt || new Date().toISOString(),
          createdAt: created.createdAt || new Date().toISOString(),
          snip: oneLine(body) || uploaded?.name || newAttachment?.name || 'Attachment',
          replyCount: 0,
          when: 'Just now',
          board: created.board?.name || boardName,
          boardSlug: created.board?.slug || boardRow?.slug || '',
          tags: Array.isArray(created.tags) ? created.tags : tags,
          votes: created.votes || { score: 0, mine: 0 },
          reactions: [],
          msgs: [
            {
              id: `${id}-body`,
              commentId: null,
              authorId: user?.id || '',
              kind: 'post',
              targetId: id,
              name: personName(created.author || user),
              initials: initialsOf(personName(created.author || user)),
              when: 'Just now',
              body,
              attachment: created.attachment || uploaded || null,
              votes: created.votes || { score: 0, mine: 0 },
              reactions: [],
            },
          ],
        }
      : {
          id,
          postId: id,
          title,
          body,
          authorName: personName(user) || 'You',
          authorId: user?.id || '',
          mentions: localMentions,
          problemRefs: problemRefsForPost({ title, body, mentions: localMentions }, []),
          isArchived: false,
          archivedAt: null,
          lastActivityAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          snip: oneLine(body) || newAttachment?.name || 'Attachment',
          replyCount: 0,
          when: 'Just now',
          board: boardName,
          boardSlug: boardRow?.slug || '',
          tags,
          votes: { score: 1, mine: 1 },
          reactions: [],
          msgs: [
            {
              id: `${id}-body`,
              commentId: null,
              authorId: user?.id || '',
              kind: 'post',
              targetId: id,
              name: personName(user) || 'You',
              initials: user?.initials || initialsOf(personName(user)) || 'ME',
              when: 'Just now',
              body,
              attachment: uploaded || newAttachment || null,
              votes: { score: 1, mine: 1 },
              reactions: [],
            },
          ],
        };

    setThreads((current) => [thread, ...current]);
    setThreadId(thread.id);
    setPanel('threads');
    setThreadFilter('active');
    setOpenArchived(null);
    setComposeOpen(false);
    setNewTitle('');
    setNewBody('');
    setNewTags('');
    setNewAttachment(null);
    setMobileThread(true);
    navigate(`/discussions?thread=${encodeURIComponent(thread.id)}`);
  };

  const deleteThread = async () => {
    if (!activeThread) return;
    setThreadActionBusy(true);
    setThreadActionError('');
    if (!isDemo) {
      try {
        await api.delete(`/discussions/posts/${activeThread.postId}`);
      } catch {
        setThreadActionError('Could not delete this thread. Try again.');
        setThreadActionBusy(false);
        return;
      }
    }
    setThreads((list) => list.filter((thread) => thread.id !== activeThread.id));
    setThreadId('');
    setOpenArchived(null);
    setDeleteThreadOpen(false);
    setThreadActionBusy(false);
    navigate('/discussions');
  };

  const archiveThread = async () => {
    if (!activeThread) return;
    setMenuOpen(false);
    if (!isDemo) {
      try {
        await api.post(`/discussions/posts/${activeThread.postId}/archive`);
      } catch {
        return;
      }
    }
    const archivedThread = { ...activeThread, isArchived: true, archivedAt: new Date().toISOString() };
    setThreads((list) => list.filter((thread) => thread.id !== activeThread.id));
    if (!archivedThreads.some((thread) => thread.id === activeThread.id)) {
      setArchivedThreads((list) => [archivedThread, ...list]);
    }
    setThreadId('');
    setOpenArchived(null);
    showToast('Thread archived');
    navigate('/discussions');
  };

  // Opening an archived thread reads it in the same pane as a live one. The
  // rail keeps its own selection; this only fills the reading side.
  const openArchivedThread = (thread) => {
    setPanel('threads');
    setSelectedDmId('');
    setComposeOpen(false);
    setGroupOpen(false);
    setMenuOpen(false);
    setThreadFilter('archived');
    setOpenArchived({ ...thread, isArchived: true });
    setThreadId(thread.id);
    setMobileThread(true);
    navigate(`/discussions?thread=${encodeURIComponent(thread.id)}`);
  };

  const loadArchivedThreads = async (force = false) => {
    if (archivedLoading) return;
    if (!force && archivedThreads.length) return;
    setArchivedLoading(true);
    try {
      const res = await api.get('/discussions/posts?archive=true');
      const posts = Array.isArray(res.data) ? res.data : res.data?.posts || [];
      const parsed = posts.map(toThread).map((thread) => ({ ...thread, isArchived: true }));
      setArchivedThreads(parsed);
    } catch {
      if (force) setArchivedThreads([]);
    } finally {
      setArchivedLoading(false);
    }
  };

  const toggleArchived = async () => {
    const next = !archivedOpen;
    setArchivedOpen(next);
    if (!next || archivedThreads.length) return;
    await loadArchivedThreads(true);
  };

  const switchThreadFilter = (next) => {
    setThreadFilter(next);
    setTagFilter('');
    setThreadId('');
    setOpenArchived(null);
    setActiveSideThread(null);
    setMobileThread(false);
    navigate('/discussions');
    if (next === 'archived') loadArchivedThreads(true);
  };

  const restoreThread = async (thread) => {
    if (!isDemo) {
      try {
        await api.post(`/discussions/posts/${thread.id}/unarchive`);
      } catch {
        return;
      }
    }
    const restored = {
      ...thread,
      isArchived: false,
      archivedAt: null,
      lastActivityAt: new Date().toISOString(),
    };
    setArchivedThreads((list) => list.filter((item) => item.id !== thread.id));
    setThreads((list) => [restored, ...list.filter((item) => item.id !== thread.id)]);
    if (openArchived?.id === thread.id) {
      setOpenArchived(null);
      setThreadFilter('active');
    }
    showToast('Thread restored');
    if (!isDemo) setRefreshTick((tick) => tick + 1);
  };

  const copyLink = async () => {
    setMenuOpen(false);
    try {
      await navigator.clipboard?.writeText(window.location.href);
    } catch {
      /* clipboard can be unavailable */
    }
  };

  const handleMessageContainerClick = () => {};

  const startReplyTo = (message) => {
    setReplyMention(true);
    setReplyingTo({
      id: message.targetId || message.id,
      name: message.name,
      body: message.body,
    });
  };

  const renderMessage = (message, index, list, options = {}) => {
    const previous = index > 0 ? list[index - 1] : null;
    const day = message.day && message.day !== previous?.day ? message.day : null;
    const isAuthor = canEditDiscussionMessage(message, user);
    const parentMsg = message.parentId
      ? list.find((m) => m.id === message.parentId || m.targetId === message.parentId)
      : null;
    const isEdited = Boolean(
      message.updatedAt &&
      message.createdAt &&
      new Date(message.updatedAt).getTime() - new Date(message.createdAt).getTime() > 1000
    );
    const threadRepliesCount = list.filter((m) => m.parentId === message.id).length;
    const previousTime = new Date(previous?.createdAt || '').getTime();
    const currentTime = new Date(message.createdAt || '').getTime();
    const sameAuthor = Boolean(
      previous &&
        ((previous.authorId &&
          message.authorId &&
          String(previous.authorId) === String(message.authorId)) ||
          (!previous.authorId && !message.authorId && previous.name === message.name))
    );
    const isGrouped = Boolean(
      previous &&
        sameAuthor &&
        !day &&
        !message.parentId &&
        !previous.parentId &&
        Number.isFinite(previousTime) &&
        Number.isFinite(currentTime) &&
        currentTime >= previousTime &&
        currentTime - previousTime <= 5 * 60 * 1000
    );

    return (
      <React.Fragment key={message.id}>
        {day ? <div className="v2-disc-day">{day}</div> : null}
        <article
          id={`disc-msg-${message.id}`}
          className={`v2-disc-msg${activeMessageId === message.id ? ' is-selected' : ''}${isGrouped ? ' is-grouped' : ''}${message.status === 'sending' ? ' is-pending' : ''}`}
          onClick={() => setActiveMessageId((curr) => (curr === message.id ? null : message.id))}
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              message,
            });
          }}
        >
          <span className="av" aria-hidden="true">
            {message.initials || initialsOf(message.name)}
          </span>
          <div className="v2-disc-msgmain">
            {/* Quoted Reply reference if this message is replying to another */}
            {message.parentId ? (
              <div
                className={`v2-disc-quoted-reply${!parentMsg ? ' is-deleted' : ''}`}
                onClick={() => parentMsg && jumpToMessage(parentMsg.id)}
                title={parentMsg ? `Jump to ${parentMsg.name}'s message` : 'Original message was deleted'}
              >
                <CornerDownRight size={12} className="v2-disc-quoted-arrow" />
                {parentMsg ? (
                  <>
                    <span className="v2-disc-quoted-av">{parentMsg.initials || initialsOf(parentMsg.name)}</span>
                    <span className="v2-disc-quoted-author">{parentMsg.name}</span>
                    <span className="v2-disc-quoted-snippet">{oneLine(parentMsg.body)}</span>
                  </>
                ) : (
                  <span className="v2-disc-quoted-snippet is-deleted">Original message was deleted</span>
                )}
              </div>
            ) : null}

            <div className="v2-disc-mh">
              <b className="v2-disc-author"><UserLink userId={message.authorId} name={message.name} /></b>
              {message.roleBadge ? (
                <span className="v2-disc-tag v2-disc-role-badge">
                  {message.roleBadge}
                </span>
              ) : null}
              {message.when ? <time className="v2-disc-time">{message.when}</time> : null}
              {isEdited ? <span className="v2-disc-edited">(edited)</span> : null}
              {message.status === 'sending' ? (
                <span className="v2-disc-pending-dot" role="status" aria-label="Sending" />
              ) : null}
              {message.status === 'failed' ? (
                <button
                  type="button"
                  className="v2-disc-retry-btn"
                  onClick={() => retrySendMessage(message)}
                  title="Failed to send. Click to retry."
                >
                  <AlertCircle size={12} />
                  <span>Failed to send · Retry</span>
                </button>
              ) : null}
              <button
                type="button"
                className="v2-disc-touch-more-btn"
                aria-label="Message options"
                title="Message options"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setContextMenu({
                    x: Math.min(typeof window !== 'undefined' ? window.innerWidth - 220 : 500, rect.left),
                    y: Math.min(typeof window !== 'undefined' ? window.innerHeight - 300 : 500, rect.bottom + 4),
                    message,
                  });
                }}
              >
                <MoreHorizontal size={14} />
              </button>
            </div>
            {editingId === message.id ? (
              <div className="v2-disc-edit">
                {message.attachment ? (
                  <div className="v2-disc-editattach">
                    <DiscussionAttachment
                      attachment={message.attachment}
                      onOpenLightbox={(src, name) => setLightbox({ src, name })}
                    />
                    <label className="v2-disc-editattach__replace">
                      <Paperclip size={12} strokeWidth={1.8} />
                      <span>{editAttachment?.file ? 'New file selected' : 'Replace file'}</span>
                      <input
                        type="file"
                        accept={ATTACHMENT_ACCEPT}
                        aria-label="Replace attachment"
                        onChange={(event) => {
                          const result = attachmentFromFile(event.target.files?.[0]);
                          if (result.attachment) setEditAttachment(result.attachment);
                          event.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="v2-disc-ghost"
                      onClick={() => setEditAttachment(null)}
                    >
                      Remove file
                    </button>
                  </div>
                ) : (
                  <label className="v2-disc-editattach__replace is-empty">
                    <Paperclip size={12} strokeWidth={1.8} />
                    <span>{editAttachment?.file ? editAttachment.name : 'Attach a file'}</span>
                    <input
                      type="file"
                      accept={ATTACHMENT_ACCEPT}
                      aria-label="Attach file to edit"
                      onChange={(event) => {
                        const result = attachmentFromFile(event.target.files?.[0]);
                        if (result.attachment) setEditAttachment(result.attachment);
                        event.target.value = '';
                      }}
                    />
                  </label>
                )}
                <textarea
                  value={editDraft}
                  onChange={(event) => setEditDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setEditingId('');
                      setEditAttachment(null);
                      return;
                    }
                    if (event.key !== 'Enter' || event.shiftKey) return;
                    event.preventDefault();
                    if (!editDraft.trim() && !editAttachment) {
                      setEditingId('');
                      setConfirmId(message.id);
                      return;
                    }
                    saveEdit(message);
                  }}
                  rows={2}
                  aria-label="Edit message text"
                  autoFocus
                />
                <div className="v2-disc-editactions">
                  <button
                    type="button"
                    className="v2-disc-ghost"
                    onClick={() => {
                      setEditingId('');
                      setEditAttachment(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="v2-disc-primary"
                    onClick={() => saveEdit(message)}
                    disabled={!editDraft.trim() && !editAttachment}
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : confirmId === message.id ? (
              <div className="v2-disc-edit">
                <p className="v2-disc-confirm">
                  {message.kind === 'post'
                    ? 'Delete this thread and all its replies?'
                    : 'Delete this message?'}
                </p>
                <div className="v2-disc-editactions">
                  <button type="button" className="v2-disc-ghost" onClick={() => setConfirmId('')}>
                    Cancel
                  </button>
                  <button type="button" className="v2-disc-danger" onClick={() => deleteMessage(message)}>
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              <>
                <MathBody body={message.body} />
                {extractUrl(message.body) && !dismissedEmbeds.has(message.id) ? (
                  <DiscordEmbed
                    url={extractUrl(message.body)}
                    onDismiss={() => setDismissedEmbeds((prev) => new Set([...prev, message.id]))}
                  />
                ) : null}
                {message.attachment ? (
                  <DiscussionAttachment
                    attachment={message.attachment}
                    onOpenLightbox={(src, name) => setLightbox({ src, name })}
                  />
                ) : null}
              </>
            )}
            {message.problem ? (
              <div className="v2-disc-problem">
                <span className="code">{message.problem.code}</span>
                <span>{message.problem.title}</span>
              </div>
            ) : null}

            {/* Thread button if this message has spawned a thread */}
            {threadRepliesCount > 0 && !options.hideThreadBadge ? (
              <button
                type="button"
                className="v2-disc-thread-badge"
                onClick={() => openSideThread(message)}
              >
                <MessageSquare size={12} />
                <span>{threadRepliesCount} {threadRepliesCount === 1 ? 'reply' : 'replies'} · View thread</span>
              </button>
            ) : null}

            <div className="v2-disc-msgfoot">
              {(message.reactions || [])
                .filter((entry) => entry.count > 0 || entry.mine)
                .map((entry) => {
                  const tip = reactionTooltip(entry, reactionPeople, user?.id);
                  return (
                    <button
                      key={entry.reaction}
                      type="button"
                      className={`v2-disc-rxbtn${entry.mine ? ' on' : ''}`}
                      aria-pressed={entry.mine}
                      aria-label={tip}
                      data-tip={tip}
                      title={tip}
                      onClick={() => toggleReaction(message, entry.reaction)}
                    >
                      <span>{entry.reaction}</span>
                      <span className="v2-disc-rxcount">{entry.count}</span>
                    </button>
                  );
                })}
              <div className="v2-disc-rxwrap">
                <button
                  type="button"
                  className="v2-disc-rxadd"
                  aria-label="Add reaction"
                  aria-expanded={rxMenuId === message.id}
                  onClick={(event) => toggleReactionMenu(event, message)}
                >
                  <Smile size={13} strokeWidth={1.8} />
                </button>
                {rxMenuId === message.id ? (
                  <ReactionPicker
                    placement={rxMenuPlacement}
                    onPick={(reaction, options) => toggleReaction(message, reaction, options)}
                  />
                ) : null}
              </div>
              {options.threadView && message.kind !== 'post' ? (
                <button
                  type="button"
                  className="v2-disc-footreply"
                  onClick={(event) => {
                    event.stopPropagation();
                    startReplyTo(message);
                  }}
                >
                  <CornerDownRight size={12} strokeWidth={1.9} />
                  <span>Reply</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Floating Action Bar */}
          <div className="v2-disc-action-bar">
            {REACTION_CHOICES.slice(0, 4).map((rx) => (
              <button
                key={rx}
                type="button"
                className="v2-disc-act-btn"
                data-tip={`React ${rx}`}
                aria-label={`React ${rx}`}
                title={`React ${rx}`}
                onClick={() => toggleReaction(message, rx)}
              >
                <span>{rx}</span>
              </button>
            ))}
            <button
              type="button"
              className="v2-disc-act-btn"
              data-tip="Add reaction"
              aria-label="Add reaction"
              title="Add reaction"
              aria-expanded={rxMenuId === message.id}
              onClick={(event) => toggleReactionMenu(event, message)}
            >
              <Smile size={14} />
            </button>
            <span className="v2-disc-act-sep" />
            <button
              type="button"
              className="v2-disc-act-btn"
              data-tip="Reply"
              aria-label="Reply"
              title="Reply"
              onClick={() => startReplyTo(message)}
            >
              <CornerDownRight size={14} />
            </button>
            <button
              type="button"
              className="v2-disc-act-btn"
              data-tip="Create thread"
              aria-label="Start thread"
              title="Start thread"
              onClick={() => openSideThread(message)}
            >
              <MessageSquare size={14} />
            </button>
            <button
              type="button"
              className={`v2-disc-act-btn${pinnedIds.has(message.id) || message.isPinned ? ' on' : ''}`}
              data-tip={pinnedIds.has(message.id) || message.isPinned ? 'Unpin message' : 'Pin message'}
              aria-label={pinnedIds.has(message.id) || message.isPinned ? 'Unpin message' : 'Pin message'}
              title={pinnedIds.has(message.id) || message.isPinned ? 'Unpin message' : 'Pin message'}
              onClick={() => togglePin(message)}
            >
              <Pin size={13} />
            </button>
            <button
              type="button"
              className="v2-disc-act-btn"
              data-tip="More actions"
              title="More actions"
              aria-label="More actions"
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setContextMenu({
                  x: Math.min(typeof window !== 'undefined' ? window.innerWidth - 220 : 500, rect.left),
                  y: Math.min(typeof window !== 'undefined' ? window.innerHeight - 300 : 500, rect.bottom + 4),
                  message,
                });
              }}
            >
              <MoreHorizontal size={13} />
            </button>
            {isAuthor || canModerate ? (
              <>
                <span className="v2-disc-act-sep" />
                {isAuthor ? (
                  <button
                    type="button"
                    className="v2-disc-act-btn"
                    data-tip="Edit message"
                    title="Edit message"
                    aria-label="Edit message"
                    onClick={() => beginEditMessage(message)}
                  >
                    <Pencil size={13} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="v2-disc-act-btn is-danger"
                  data-tip="Delete message · Shift-click to skip"
                  title="Delete message (Shift-click to skip confirmation)"
                  aria-label="Delete message"
                  onClick={(event) => {
                    if (event.shiftKey) deleteMessage(message);
                    else setConfirmId(message.id);
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </>
            ) : null}
          </div>
        </article>
      </React.Fragment>
    );
  };

  const sendThreadMessage = async () => {
    if (!activeSideThread) return;
    const key = activeSideThread.id;
    const text = (draftsByConv[key] || '').trim();
    if (!text) return;
    setDraftsByConv((prev) => ({ ...prev, [key]: '' }));
    const myName = personName(user) || 'You';
    const sideParentId =
      activeSideThread.parentId !== undefined
        ? activeSideThread.parentId
        : activeSideThread.rootMessage?.kind === 'post'
          ? activeThread?.postId || activeSideThread.rootMessage?.targetId || null
          : activeSideThread.rootMessage?.commentId || activeSideThread.id;
    const tempMsg = {
      id: `thread-local-${Date.now()}`,
      parentId: sideParentId,
      kind: 'comment',
      authorId: user?.id || '',
      name: myName,
      initials: user?.initials || initialsOf(myName) || 'ME',
      when: 'Now',
      body: text,
      attachment: null,
      reactions: [],
      votes: { score: 0, mine: 0 },
      status: 'sending',
    };
    setActiveSideThread((prev) => prev ? { ...prev, msgs: [...prev.msgs, tempMsg] } : null);
    if (activeThread) {
      setThreads((list) =>
        list.map((t) =>
          t.id === activeThread.id
            ? { ...t, msgs: [...t.msgs, tempMsg], replyCount: (t.replyCount || 0) + 1 }
            : t
        )
      );
    }
    if (isDemo || !activeThread?.postId) {
      window.setTimeout(() => {
        setActiveSideThread((prev) =>
          prev
            ? {
                ...prev,
                msgs: prev.msgs.map((m) =>
                  m.id === tempMsg.id ? { ...m, status: 'sent' } : m
                ),
              }
            : null
        );
      }, 350);
      return;
    }
    try {
      const response = await api.post(`/discussions/posts/${activeThread.postId}/comments`, {
        body: text,
        parentId: sideParentId,
      });
      const saved = response?.data;
      if (saved?.id) {
        setActiveSideThread((prev) =>
          prev
            ? {
                ...prev,
                msgs: prev.msgs.map((m) =>
                  m.id === tempMsg.id
                    ? {
                        ...m,
                        status: 'sent',
                        id: saved.id,
                        commentId: saved.id,
                        targetId: saved.id,
                        parentId: saved.parentId ?? sideParentId,
                      }
                    : m
                ),
              }
            : null
        );
      }
    } catch {
      setActiveSideThread((prev) =>
        prev
          ? {
              ...prev,
              msgs: prev.msgs.map((m) =>
                m.id === tempMsg.id ? { ...m, status: 'failed' } : m
              ),
            }
          : null
      );
    }
  };

  const openOpReply = () => {
    if (!activeThread) return;
    const op = activeThread.msgs?.[0] || null;
    setReplyingTo({
      id: activeThread.postId,
      kind: 'post',
      name: op?.name || activeThread.authorName || 'Member',
      body: activeThread.body || op?.body || '',
    });
    setReplyMention(true);
  };

  const replyRows = activeThread ? getThreadReplyRows(activeThread) : [];
  const activeThreadOp = activeThread?.msgs?.find((message) => message.kind === 'post') || activeThread?.msgs?.[0] || null;

  return (
    <MentionDataContext.Provider
      value={{ people, topics: tagOptions, exams, channels: boards, problemsByToken }}
    >
    <>
      <Header
        title="Discussions"
        crumbs={<b className="v2-disc-crumb">Discussions</b>}
      />
      <div className="v2-page v2-page--flush">
        <div
          className={`v2-disc v2-disc-panel-${panel}${resizing ? ' is-resizing' : ''}${activeSideThread ? ' has-thread-panel' : ''}`}
          style={{ '--disc-rail-w': `${railWidth}px` }}
          data-mobile-thread={messagesMode || mobileThread || composeOpen || groupOpen ? '1' : '0'}
          data-panel={panel}
        >
          <div className="v2-disc-topbar">
            <div className="v2-disc-tabs" role="tablist" aria-label="Discussions workspace">
              <button
                type="button"
                role="tab"
                aria-selected={panel === 'threads'}
                className={`v2-disc-tab${panel === 'threads' ? ' on' : ''}`}
                onClick={() => switchPanel('threads')}
              >
                Threads
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={panel === 'dms'}
                className={`v2-disc-tab${panel === 'dms' ? ' on' : ''}`}
                onClick={() => switchPanel('dms')}
              >
                Direct Messages
                {dmUnreadCount > 0 ? (
                  <span className="v2-disc-tab-badge" aria-label={`${dmUnreadCount} unread`}>
                    {dmUnreadCount}
                  </span>
                ) : null}
              </button>
            </div>
            <div className="v2-disc-topbar__tools">
              {panel !== 'dms' ? (
                <button
                  type="button"
                  className="v2-disc-topbarbtn"
                  aria-label="New direct message"
                  title="New direct message"
                  onClick={openDmComposer}
                >
                  <Mail size={15} strokeWidth={1.8} />
                </button>
              ) : null}
              <div className="v2-disc-pluswrap">
                <button
                  type="button"
                  className="v2-disc-plus"
                  aria-label="New conversation"
                  aria-expanded={plusOpen}
                  onClick={() => setPlusOpen((open) => !open)}
                >
                  <Plus size={15} strokeWidth={1.9} />
                </button>
                {plusOpen ? (
                  <div className="v2-disc-menu v2-disc-plusmenu" role="menu">
                    <button type="button" role="menuitem" onClick={openThreadComposer}>
                      <MessageSquare size={14} strokeWidth={1.7} />
                      <span>New discussion</span>
                    </button>
                    <button type="button" role="menuitem" onClick={openDmComposer}>
                      <Mail size={14} strokeWidth={1.7} />
                      <span>Direct message</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <section className="v2-disc-main">
            {panel === 'dms' ? (
              <div className="v2-disc-dmview">
                <aside className="v2-disc-dmlist" aria-label="Direct messages list">
                  <div className="v2-disc-dmlisthead">
                    <h2 className="v2-disc-dmlisttitle">Direct Messages</h2>
                    <button
                      type="button"
                      className="v2-disc-dmsadd"
                      aria-label="New direct message"
                      title="New direct message"
                      onClick={openDmComposer}
                    >
                      <Plus size={14} strokeWidth={1.9} />
                    </button>
                  </div>
                  <div className="v2-disc-dmlistrows">
                    {openDms.length === 0 ? (
                      <p className="v2-disc-sideempty">No direct messages yet.</p>
                    ) : null}
                    {openDms.map((conversation) => (
                      <Link
                        key={conversation.id}
                        to={`/discussions/dm/${conversation.id}`}
                        className={`v2-disc-dmrow${activeDm?.id === conversation.id ? ' on' : ''}`}
                        onClick={() => {
                          setPanel('dms');
                          setSelectedDmId(conversation.id);
                          setActiveSideThread(null);
                          setComposeOpen(false);
                          setGroupOpen(false);
                          setMobileThread(true);
                        }}
                      >
                        <span className="av" aria-hidden="true">
                          {conversation.initials || initialsOf(conversation.title)}
                        </span>
                        <span className="v2-disc-dmrowmain">
                          <span className="v2-disc-dmname">
                            <span className="v2-disc-dmname-text">{conversation.title}</span>
                            {conversation.isGroup ? (
                              <span className="v2-disc-dmgroupbadge">Group</span>
                            ) : null}
                          </span>
                          <span className="v2-disc-dmsnip">{conversation.snip}</span>
                        </span>
                        <span className="v2-disc-dmrowmeta">
                          {conversation.when ? (
                            <span className="v2-disc-dmwhen">{conversation.when}</span>
                          ) : null}
                          {conversation.unread > 0 ? (
                            <i aria-label={`${conversation.unread} unread`} />
                          ) : null}
                        </span>
                      </Link>
                    ))}
                    {hiddenDms.length ? (
                      <div className="v2-disc-closed">
                        <button
                          type="button"
                          className="v2-disc-dmchev"
                          aria-label="Closed conversations"
                          aria-expanded={closedOpen}
                          onClick={() => setClosedOpen((open) => !open)}
                        >
                          {closedOpen ? (
                            <ChevronDown size={13} strokeWidth={1.9} />
                          ) : (
                            <ChevronRight size={13} strokeWidth={1.9} />
                          )}
                          <span>{hiddenDms.length} closed</span>
                        </button>
                        {closedOpen
                          ? hiddenDms.map((conversation) => (
                              <div key={conversation.id} className="v2-disc-dmrow is-closed">
                                <span className="v2-disc-dmname">{conversation.title}</span>
                                <button
                                  type="button"
                                  className="v2-disc-reopen"
                                  onClick={() =>
                                    setClosedDms((list) =>
                                      list.filter((id) => id !== conversation.id)
                                    )
                                  }
                                >
                                  Reopen
                                </button>
                              </div>
                            ))
                          : null}
                      </div>
                    ) : null}
                  </div>
                </aside>
                <div className="v2-disc-dmchat">
                  {groupOpen ? (

              <div className="v2-disc-newthread">
                <header className="v2-disc-thead">
                  <button
                    type="button"
                    className="v2-disc-back"
                    aria-label="Back to conversations"
                    onClick={closeGroupComposer}
                  >
                    <ChevronLeft size={18} strokeWidth={1.8} />
                  </button>
                  <div className="v2-disc-theadmain">
                    <h2 className="v2-disc-title">
                      {groupIsDm ? 'New message' : 'New private channel'}
                    </h2>
                  </div>
                </header>
                <div className="v2-disc-form">
                  {groupIsDm ? null : (
                    <>
                      <p className="v2-disc-formhint">
                        <Lock size={13} strokeWidth={1.9} aria-hidden="true" />
                        Only the people you choose can see this channel and its messages.
                      </p>
                      <label className="v2-disc-field">
                        <span>Channel name</span>
                        <input
                          value={groupName}
                          onChange={(event) => setGroupName(event.target.value)}
                          placeholder="round-3-writers"
                          aria-label="Channel name"
                        />
                      </label>
                    </>
                  )}
                  <div className="v2-disc-field v2-disc-member-field" ref={memberPickerRef}>
                    <span>People</span>
                    <div
                      className={`v2-disc-member-box${memberDropdownOpen ? ' is-focused' : ''}`}
                      onClick={() => {
                        setMemberDropdownOpen(true);
                        peopleInputRef.current?.focus();
                      }}
                    >
                      {groupMemberIds.length ? (
                        <div className="v2-disc-chip-scroller" ref={memberChipsRef}>
                          {groupMemberIds.map((id) => {
                            const person = people.find((p) => p.id === id);
                            return (
                              <span key={id} className="v2-disc-chip">
                                <span className="v2-disc-chip__name">{person?.name || id}</span>
                                <button
                                  type="button"
                                  aria-label={`Remove ${person?.name || id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setGroupMemberIds((list) => list.filter((item) => item !== id));
                                  }}
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      ) : null}
                      <input
                        ref={peopleInputRef}
                        value={peopleQuery}
                        onChange={(event) => {
                          setPeopleQuery(event.target.value);
                          setMemberDropdownOpen(true);
                          setMemberHighlightedIndex(0);
                        }}
                        onFocus={() => setMemberDropdownOpen(true)}
                        onKeyDown={handlePeopleKeyDown}
                        placeholder={groupMemberIds.length ? 'Add another teammate…' : 'Search teammates…'}
                        aria-label="Search teammates"
                        className="v2-disc-member-input"
                      />
                    </div>

                    {memberDropdownOpen && (
                      <div className="v2-disc-member-dropdown" role="listbox">
                        {filteredPeople.length === 0 ? (
                          <div className="v2-disc-member-empty">
                            {peopleQuery.trim() ? `No teammates match "${peopleQuery}"` : 'No teammates found'}
                          </div>
                        ) : (
                          filteredPeople.map((person, idx) => {
                            const isSelected = groupMemberIds.includes(person.id);
                            const isHighlighted = idx === memberHighlightedIndex;
                            return (
                              <div
                                key={person.id}
                                role="option"
                                aria-selected={isSelected}
                                className={`v2-disc-member-option${isSelected ? ' is-selected' : ''}${
                                  isHighlighted ? ' is-highlighted' : ''
                                }`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  // Immediate optimistic local update (0ms latency)
                                  setGroupMemberIds((list) =>
                                    isSelected
                                      ? list.filter((id) => id !== person.id)
                                      : [...list, person.id]
                                  );
                                  setPeopleQuery('');
                                  setMemberHighlightedIndex(0);
                                  peopleInputRef.current?.focus();
                                }}
                              >
                                <span className="v2-disc-member-avatar">
                                  {initialsOf(person.name)}
                                </span>
                                <span className="v2-disc-member-name">{person.name}</span>
                                {isSelected ? (
                                  <Check size={14} className="v2-disc-member-check" />
                                ) : null}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                  <label className="v2-disc-field">
                    <span>First message</span>
                    <MessageComposer
                      value={groupBody}
                      onChange={setGroupBody}
                      mode={groupMode}
                      setMode={setGroupMode}
                      attachment={groupAttachment}
                      onAttachmentChange={(next) => {
                        setGroupError('');
                        setGroupAttachment(next);
                      }}
                      placeholder={groupIsDm ? 'Write your message' : 'What is this channel for?'}
                      ariaLabel={groupIsDm ? 'Group first message' : 'Channel first message'}
                      hideSend
                    />
                  </label>
                  {groupError ? (
                    <p className="v2-disc-error" role="alert">
                      {groupError}
                    </p>
                  ) : null}
                  <div className="v2-disc-actions">
                    <button type="button" className="v2-disc-ghost" onClick={closeGroupComposer}>
                      Cancel
                    </button>
                    <button type="button" className="v2-disc-primary" onClick={createGroupConversation}>
                      {groupIsDm ? 'Send message' : 'Create private channel'}
                    </button>
                  </div>
                </div>
              </div>
                  ) : composeOpen ? (

              <div className="v2-disc-newthread">
                <header className="v2-disc-thead">
                  <button
                    type="button"
                    className="v2-disc-back"
                    aria-label="Back to threads"
                    onClick={goBack}
                  >
                    <ChevronLeft size={18} strokeWidth={1.8} />
                  </button>
                  <div className="v2-disc-theadmain">
                    <h2 className="v2-disc-title">New discussion</h2>
                    <p className="v2-disc-sub">Write the opening message, then check it in Preview.</p>
                  </div>
                </header>
                <div className="v2-disc-form">
                  <label className="v2-disc-field">
                    <span>Title</span>
                    <MentionField
                      as="input"
                      value={newTitle}
                      onChange={setNewTitle}
                      placeholder="What should the team discuss?"
                      aria-label="New discussion title"
                    />
                  </label>
                  <div className="v2-disc-field">
                    <span>Discussion body</span>
                    <MessageComposer
                      value={newBody}
                      onChange={setNewBody}
                      attachment={newAttachment}
                      onAttachmentChange={(next) => {
                        setComposeError('');
                        setNewAttachment(next);
                      }}
                      placeholder="Write the opening message."
                      mode={newThreadMode}
                      setMode={setNewThreadMode}
                      hideSend
                      rows={5}
                      ariaLabel="Discussion body"
                    />
                  </div>
                  <label className="v2-disc-field">
                    <span>Tags</span>
                    <input
                      value={newTags}
                      onChange={(event) => setNewTags(event.target.value)}
                      placeholder="algebra, team-round"
                      aria-label="New discussion tags"
                    />
                  </label>
                  {composeError ? (
                    <p className="v2-disc-error" role="alert">
                      {composeError}
                    </p>
                  ) : null}
                  <div className="v2-disc-actions">
                    <button type="button" className="v2-disc-ghost" onClick={goBack}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="v2-disc-primary"
                      onClick={createThread}
                      disabled={!newTitle.trim() || (!newBody.trim() && !newAttachment)}
                    >
                      Post discussion
                    </button>
                  </div>
                </div>
              </div>
                  ) : (

              activeDm ? (
                <>
                  <header className="v2-disc-thead">
                    <button
                      type="button"
                      className="v2-disc-back"
                      aria-label="Back to threads"
                      onClick={goBack}
                    >
                      <ChevronLeft size={18} strokeWidth={1.8} />
                    </button>
                    <div className="v2-disc-theadmain">
                      {renamingDm ? (
                        <div className="v2-disc-rename">
                          <input
                            value={dmNameDraft}
                            onChange={(event) => setDmNameDraft(event.target.value)}
                            aria-label="Conversation name"
                            autoFocus
                          />
                          <button type="button" className="v2-disc-primary" onClick={renameConversation}>
                            Save
                          </button>
                          <button
                            type="button"
                            className="v2-disc-ghost"
                            onClick={() => setRenamingDm(false)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="v2-disc-theaddm">
                          {activeDm.isGroup ? (
                            activeDm.kind === 'announcement' ? (
                              <Megaphone
                                size={16}
                                strokeWidth={1.9}
                                className="v2-disc-privateicon"
                                aria-label="Announcement channel"
                              />
                            ) : (
                              <Lock
                                size={16}
                                strokeWidth={1.9}
                                className="v2-disc-privateicon"
                                aria-label="Private channel"
                              />
                            )
                          ) : null}
                          <h2 className="v2-disc-title">{activeDm.title}</h2>
                          {activeDm.members && activeDm.members.length > 0 ? (
                            <span className="v2-disc-dm-membercount">
                              {activeDm.members.length + 1} member{activeDm.members.length + 1 === 1 ? '' : 's'}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </div>
                    <div className="v2-disc-theadactions">
                      <div className="v2-disc-menuwrap" ref={addMemberRef}>
                        <button
                          type="button"
                          className="v2-disc-iconbtn"
                          aria-label="Add teammate to conversation"
                          aria-haspopup="dialog"
                          aria-expanded={addMemberOpen}
                          data-tip="Add members"
                          title="Add members"
                          onClick={() => setAddMemberOpen((open) => !open)}
                        >
                          <UserPlus size={16} strokeWidth={1.8} />
                        </button>
                        {addMemberOpen && (
                          <div className="v2-disc-addmember-popover" role="dialog" aria-label="Add teammate">
                            <div className="v2-disc-addmember-head">
                              <b>Add teammate to conversation</b>
                              <button
                                type="button"
                                onClick={() => setAddMemberOpen(false)}
                                aria-label="Close"
                              >
                                <X size={13} strokeWidth={1.8} />
                              </button>
                            </div>
                            <input
                              type="text"
                              autoFocus
                              value={addMemberQuery}
                              onChange={(e) => setAddMemberQuery(e.target.value)}
                              placeholder="Search teammates…"
                              aria-label="Search teammates"
                              className="v2-disc-addmember-input"
                            />
                            <div className="v2-disc-addmember-list">
                              {availableTeammates.length === 0 ? (
                                <p className="v2-disc-member-empty">
                                  {addMemberQuery.trim()
                                    ? 'No matching teammates.'
                                    : 'All teammates are in this conversation.'}
                                </p>
                              ) : (
                                availableTeammates.map((person) => (
                                  <button
                                    key={person.id}
                                    type="button"
                                    className="v2-disc-addmember-item"
                                    onClick={() => addMemberToActiveDm(person)}
                                  >
                                    <span className="v2-disc-member-avatar">
                                      {initialsOf(person.name)}
                                    </span>
                                    <span className="v2-disc-member-name">{person.name}</span>
                                    <Plus size={13} strokeWidth={2} className="v2-disc-addmember-plus" />
                                  </button>
                                ))
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="v2-disc-menuwrap">
                        <button
                          type="button"
                          className="v2-disc-iconbtn"
                          aria-label="Conversation options"
                          aria-haspopup="menu"
                          aria-expanded={dmMenuOpen}
                          data-tip="Channel options"
                          title="Channel options"
                          onClick={() => {
                            setDmNameDraft(activeDm.title);
                            setDmMenuOpen((open) => !open);
                          }}
                        >
                          <MoreHorizontal size={17} strokeWidth={1.8} />
                        </button>
                        {dmMenuOpen ? (
                          <div className="v2-disc-menu" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setDmNameDraft(activeDm.title);
                                setRenamingDm(true);
                                setDmMenuOpen(false);
                              }}
                            >
                              <Pencil size={13} strokeWidth={1.8} />
                              <span>Rename</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => closeConversation(activeDm.id)}
                            >
                              <X size={13} strokeWidth={1.8} />
                              <span>Close</span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </header>
                  <div className="v2-disc-body">
                    <div className="v2-disc-msgs" onClick={handleMessageContainerClick}>
                      {activeDm.msgs.length === 0 ? (
                        <p className="v2-disc-sideempty" style={{ padding: '24px 0', textAlign: 'center' }}>
                          No messages yet.
                        </p>
                      ) : (
                        activeDm.msgs.map((message, index) =>
                          renderMessage(message, index, activeDm.msgs)
                        )
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  </div>
                  <div className="v2-disc-replybar">
                    {canPostInActiveChannel ? (
                      <MessageComposer
                        value={draft}
                        onChange={setDraft}
                        onSubmit={send}
                        attachment={draftAttachment}
                        onAttachmentChange={(next) => {
                          setDraftError('');
                          setDraftAttachment(next);
                        }}
                        attachmentError={draftError}
                        placeholder={`Message ${activeDm.title}`}
                        mode={composerMode}
                        setMode={setComposerMode}
                      />
                    ) : (
                      <p className="v2-disc-announce-readonly">
                        <Megaphone size={14} strokeWidth={1.8} aria-hidden="true" />
                        Only managers can post in this channel.
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <div className="v2-disc-empty">No direct messages yet.</div>
              )
                  )}
                </div>
              </div>
            ) : composeOpen ? (

              <div className="v2-disc-newthread">
                <header className="v2-disc-thead">
                  <button
                    type="button"
                    className="v2-disc-back"
                    aria-label="Back to threads"
                    onClick={goBack}
                  >
                    <ChevronLeft size={18} strokeWidth={1.8} />
                  </button>
                  <div className="v2-disc-theadmain">
                    <h2 className="v2-disc-title">New discussion</h2>
                    <p className="v2-disc-sub">Write the opening message, then check it in Preview.</p>
                  </div>
                </header>
                <div className="v2-disc-form">
                  <label className="v2-disc-field">
                    <span>Title</span>
                    <MentionField
                      as="input"
                      value={newTitle}
                      onChange={setNewTitle}
                      placeholder="What should the team discuss?"
                      aria-label="New discussion title"
                    />
                  </label>
                  <div className="v2-disc-field">
                    <span>Discussion body</span>
                    <MessageComposer
                      value={newBody}
                      onChange={setNewBody}
                      attachment={newAttachment}
                      onAttachmentChange={(next) => {
                        setComposeError('');
                        setNewAttachment(next);
                      }}
                      placeholder="Write the opening message."
                      mode={newThreadMode}
                      setMode={setNewThreadMode}
                      hideSend
                      rows={5}
                      ariaLabel="Discussion body"
                    />
                  </div>
                  <label className="v2-disc-field">
                    <span>Tags</span>
                    <input
                      value={newTags}
                      onChange={(event) => setNewTags(event.target.value)}
                      placeholder="algebra, team-round"
                      aria-label="New discussion tags"
                    />
                  </label>
                  {composeError ? (
                    <p className="v2-disc-error" role="alert">
                      {composeError}
                    </p>
                  ) : null}
                  <div className="v2-disc-actions">
                    <button type="button" className="v2-disc-ghost" onClick={goBack}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="v2-disc-primary"
                      onClick={createThread}
                      disabled={!newTitle.trim() || (!newBody.trim() && !newAttachment)}
                    >
                      Post discussion
                    </button>
                  </div>
                </div>
              </div>
            ) : activeThread ? (
              <>
                <header className="v2-disc-threadbar">
                  <button
                    type="button"
                    className="v2-disc-back"
                    aria-label="Back to threads"
                    onClick={goBack}
                  >
                    <ChevronLeft size={18} strokeWidth={1.8} />
                  </button>
                  <div className="v2-disc-threadbar__main">
                    <span className="v2-disc-threadbar__crumb">
                      Threads{activeThread.board ? ` / ${activeThread.board}` : ''}
                    </span>
                    {activeThread.isArchived ? (
                      <span className="v2-disc-archbadge">Archived</span>
                    ) : null}
                  </div>
                  <div className="v2-disc-theadactions">
                    {activeThread.isArchived ? (
                      <button
                        type="button"
                        className="v2-disc-reopenbtn"
                        onClick={() => restoreThread(activeThread)}
                      >
                        Restore thread
                      </button>
                    ) : null}
                    <div className="v2-disc-menuwrap">
                      <button
                        type="button"
                        className="v2-disc-iconbtn"
                        aria-label="Thread options"
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        title="Thread options"
                        onClick={() => setMenuOpen((open) => !open)}
                      >
                        <MoreHorizontal size={17} strokeWidth={1.8} />
                      </button>
                      {menuOpen ? (
                        <div className="v2-disc-menu" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuOpen(false);
                              navigate(`/discussions?thread=${encodeURIComponent(activeThread.id)}`);
                            }}
                          >
                            <Search size={13} strokeWidth={1.8} />
                            <span>Open thread</span>
                          </button>
                          {!activeThread.isArchived ? (
                            <button type="button" role="menuitem" onClick={archiveThread}>
                              <ArchiveIcon size={13} strokeWidth={1.8} />
                              <span>Archive thread</span>
                            </button>
                          ) : null}
                          {canDeleteActiveThread ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="is-danger"
                              onClick={() => {
                                setMenuOpen(false);
                                setThreadActionError('');
                                setDeleteThreadOpen(true);
                              }}
                            >
                              <Trash2 size={13} strokeWidth={1.8} />
                              <span>Delete thread</span>
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </header>
                {activeThread.isArchived ? (
                  <div className="v2-disc-archbanner" role="status">
                    Archived after {archiveAfterDays} days of inactivity — post a reply to reopen
                  </div>
                ) : null}
                <div className="v2-disc-threadview">
                  <div className="v2-disc-opwrap">
                    <div className="v2-disc-optags">
                      {(activeThread.tags || []).map((tag) => (
                        <TagPill key={tag} tag={tag} className="v2-disc-tag">
                          #{tag}
                        </TagPill>
                      ))}
                    </div>
                    <ThreadTitle
                      as="h1"
                      className="v2-disc-optitle"
                      title={
                        activeThread.title || activeThread.boardSlug || activeThread.board
                      }
                    />
                    {(activeThread.problemRefs || []).length ? (
                      <div className="v2-disc-opproblems">
                        <ProblemRefs codes={activeThread.problemRefs} />
                      </div>
                    ) : null}
                    <div className="v2-disc-opcard">
                      <div className="v2-disc-opcard__bar">
                        <span>Opening post</span>
                        <button
                          type="button"
                          className="v2-disc-opreply"
                          onClick={openOpReply}
                        >
                          <CornerDownRight size={13} strokeWidth={1.9} />
                          <span>Reply</span>
                        </button>
                      </div>
                      {activeThreadOp ? (
                        renderMessage(activeThreadOp, 0, activeThread.msgs, { threadView: true, hideThreadBadge: true })
                      ) : (
                        <p className="v2-disc-sideempty">This thread has no opening post.</p>
                      )}
                    </div>
                  </div>
                  <div className="v2-disc-replies">
                    <div className="v2-disc-replies__head">
                      <span>{replyText(replyRows.length)}</span>
                    </div>
                    {replyRows.length === 0 ? (
                      <div className="v2-disc-noreplies">
                        No replies yet. Share the first thought.
                      </div>
                    ) : (
                      replyRows.map(({ message, depth }, index) => (
                        <div
                          key={message.id}
                          className={`v2-disc-replynode depth-${depth}`}
                          data-depth={depth}
                        >
                          {renderMessage(message, index, activeThread.msgs, { threadView: true, hideThreadBadge: true })}
                        </div>
                      ))
                    )}
                  </div>
                  <div ref={messagesEndRef} />
                </div>
                <div className="v2-disc-replybar">
                  {canPostInActiveChannel ? (
                    <MessageComposer
                      value={draft}
                      onChange={setDraft}
                      onSubmit={send}
                      attachment={draftAttachment}
                      onAttachmentChange={(next) => {
                        setDraftError('');
                        setDraftAttachment(next);
                      }}
                      attachmentError={draftError}
                      placeholder={
                        replyingTo ? `Replying to @${replyingTo.name}...` : 'Write a reply...'
                      }
                      replyingTo={replyingTo}
                      replyMention={replyMention}
                      onToggleReplyMention={() => setReplyMention((value) => !value)}
                      onCancelReply={() => setReplyingTo(null)}
                      onArrowUp={() =>
                        editLatestOwnMessage(activeDm?.msgs || activeThread?.msgs || [])
                      }
                      mode={composerMode}
                      setMode={setComposerMode}
                    />
                  ) : (
                    <p className="v2-disc-announce-readonly">
                      <Megaphone size={14} strokeWidth={1.8} aria-hidden="true" />
                      Only managers can post in this channel.
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="v2-disc-feedview">
                <div className="v2-disc-feedhead">
                  <div className="v2-disc-feedtabs" role="tablist" aria-label="Thread status">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={threadFilter === 'active'}
                      className={`v2-disc-feedtab${threadFilter === 'active' ? ' on' : ''}`}
                      onClick={() => switchThreadFilter('active')}
                    >
                      Active
                      <span className="v2-disc-feedtab__count">
                        {threads.filter((thread) => !thread.isArchived).length}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={threadFilter === 'archived'}
                      className={`v2-disc-feedtab${threadFilter === 'archived' ? ' on' : ''}`}
                      onClick={() => switchThreadFilter('archived')}
                    >
                      Archived
                      <span className="v2-disc-feedtab__count">{archivedThreads.length}</span>
                    </button>
                  </div>
                  <div className="v2-disc-feedtools">
                    <div className="v2-disc-feedsearch">
                      <Search size={14} strokeWidth={1.9} aria-hidden="true" />
                      <input
                        type="search"
                        value={feedQuery}
                        onChange={(event) => setFeedQuery(event.target.value)}
                        placeholder="Search threads"
                        aria-label="Search threads"
                      />
                    </div>
                    {tagOptions.length ? (
                      <div className="v2-disc-filterwrap" ref={filtersRef}>
                        <button
                          type="button"
                          className={`v2-disc-filter${tagFilter ? ' on' : ''}`}
                          aria-expanded={filtersOpen}
                          aria-haspopup="menu"
                          aria-label={tagFilter ? 'Filter tags (1 active)' : 'Filter tags'}
                          onClick={() => setFiltersOpen((open) => !open)}
                        >
                          <Filter size={15} strokeWidth={1.9} />
                          {tagFilter ? (
                            <span className="v2-disc-filter__count" aria-hidden="true">
                              1
                            </span>
                          ) : null}
                        </button>
                        {filtersOpen ? (
                          <div
                            className="v2-disc-menu v2-disc-filtermenu"
                            role="menu"
                            aria-label="Filter by tag"
                          >
                            {tagOptions.map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                role="menuitemradio"
                                aria-checked={tagFilter === tag}
                                className={tagFilter === tag ? 'on' : ''}
                                title={`#${tag}`}
                                onClick={() => {
                                  setTagFilter(tagFilter === tag ? '' : tag);
                                  setFiltersOpen(false);
                                }}
                              >
                                #{tag}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      className="v2-disc-newthreadbtn"
                      onClick={openThreadComposer}
                    >
                      <Plus size={14} strokeWidth={2} />
                      <span>New thread</span>
                    </button>
                  </div>
                </div>
                {threadFilter === 'archived' && archivedLoading ? (
                  <p className="v2-disc-feedstatus">Loading archived threads…</p>
                ) : visibleThreads.length === 0 ? (
                  <div className="v2-disc-feedempty">
                    <h3>
                      {feedQuery.trim() || tagFilter
                        ? 'No threads match these filters'
                        : threadFilter === 'archived'
                          ? 'No archived threads'
                          : 'No threads yet'}
                    </h3>
                    <p>
                      {feedQuery.trim() || tagFilter
                        ? 'Try a different search or tag.'
                        : threadFilter === 'archived'
                          ? 'Threads archive automatically after inactivity.'
                          : 'Start a durable, searchable thread for a wording ruling or checklist.'}
                    </p>
                  </div>
                ) : (
                  <div className="v2-disc-feedlist" role="list" aria-label="Threads">
                    {visibleThreads.map((thread) => (
                      <article
                        key={thread.id}
                        role="listitem"
                        className={`v2-disc-trow${thread.isArchived ? ' is-archived' : ''}`}
                      >
                        <button
                          type="button"
                          className="v2-disc-trow__main"
                          onClick={() =>
                            thread.isArchived ? openArchivedThread(thread) : openThread(thread.id)
                          }
                        >
                          <span className="v2-disc-trow__title">
                            <ThreadTitleText title={thread.title} />
                          </span>
                          {thread.body || thread.snip ? (
                            <span className="v2-disc-trow__snip">
                              {plainPreview(thread.body || thread.snip, problemsByToken)}
                            </span>
                          ) : null}
                          <span className="v2-disc-trow__meta">
                            {thread.isArchived ? (
                              <span className="v2-disc-archbadge">Archived</span>
                            ) : null}
                            {(thread.tags || []).slice(0, 5).map((tag) => (
                              <span key={tag} className="v2-disc-tag">
                                #{tag}
                              </span>
                            ))}
                            <span className="v2-disc-trow__author">
                              {thread.authorName || 'Member'}
                            </span>
                            <span className="v2-disc-trow__replycount">
                              {replyText(
                                thread.replyCount ||
                                  Math.max(0, (thread.msgs?.length || 1) - 1)
                              )}
                            </span>
                            <span className="v2-disc-trow__time">
                              {relativeTime(thread.lastActivityAt || thread.createdAt) ||
                                thread.when}
                            </span>
                          </span>
                        </button>
                        <div className="v2-disc-trow__side">
                          <ProblemRefs codes={thread.problemRefs || []} />
                          {thread.isArchived ? (
                            <button
                              type="button"
                              className="v2-disc-trow__restore"
                              onClick={() => restoreThread(thread)}
                            >
                              Restore
                            </button>
                          ) : null}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Side Thread Panel (branching sub-conversation) */}
          {activeSideThread ? (
            <aside className="v2-disc-thread-panel">
              <header className="v2-disc-thread-panel__head">
                <div className="v2-disc-thread-panel__title-wrap">
                  <MessageSquare size={16} />
                  <h3>{activeSideThread.title || 'Thread'}</h3>
                </div>
                <button
                  type="button"
                  className="v2-disc-thread-panel__close"
                  aria-label="Close thread panel"
                  onClick={() => setActiveSideThread(null)}
                >
                  <X size={16} />
                </button>
              </header>
              <div className="v2-disc-thread-panel__body">
                <div className="v2-disc-thread-panel__root">
                  <span className="av" aria-hidden="true">
                    {activeSideThread.rootMessage.initials || initialsOf(activeSideThread.rootMessage.name)}
                  </span>
                  <div className="v2-disc-msgmain">
                    <b>{activeSideThread.rootMessage.name}</b>
                    <MathBody body={activeSideThread.rootMessage.body} />
                  </div>
                </div>
                <div className="v2-disc-thread-panel__divider">
                  <span>Thread discussion</span>
                </div>
                <div className="v2-disc-thread-panel__msgs" onClick={handleMessageContainerClick}>
                  {activeSideThread.msgs.length === 0 ? (
                    <p className="v2-disc-sideempty" style={{ padding: '20px 0', textAlign: 'center' }}>
                      No replies in this thread yet. Start the conversation below!
                    </p>
                  ) : (
                    activeSideThread.msgs.map((m, idx) =>
                      renderMessage(m, idx, activeSideThread.msgs)
                    )
                  )}
                </div>
              </div>
              <div className="v2-disc-thread-panel__composer">
                <MessageComposer
                  value={draftsByConv[activeSideThread.id] || ''}
                  onChange={(val) => setDraftsByConv((prev) => ({ ...prev, [activeSideThread.id]: val }))}
                  onSubmit={sendThreadMessage}
                  onArrowUp={() => editLatestOwnMessage(activeSideThread.msgs)}
                  placeholder="Reply in thread..."
                />
              </div>
            </aside>
          ) : null}
        </div>
      </div>

      <Dialog
        open={deleteThreadOpen}
        onClose={() => {
          if (threadActionBusy) return;
          setDeleteThreadOpen(false);
          setThreadActionError('');
        }}
        title="Delete thread?"
        initialFocus="panel"
        footer={
          <>
            <button
              type="button"
              className="v2-disc-ghost"
              onClick={() => {
                setDeleteThreadOpen(false);
                setThreadActionError('');
              }}
              disabled={threadActionBusy}
            >
              Cancel
            </button>
            <button
              type="button"
              className="v2-disc-danger"
              onClick={deleteThread}
              disabled={threadActionBusy}
            >
              {threadActionBusy ? 'Deleting…' : 'Delete thread'}
            </button>
          </>
        }
      >
        <p className="v2-disc-confirm">
          Delete “{activeThread?.title || 'this thread'}” and all its replies for everyone? This can’t be undone.
        </p>
        {threadActionError ? (
          <p className="v2-disc-error" role="alert">
            {threadActionError}
          </p>
        ) : null}
      </Dialog>

      {/* Lightbox modal for high-res geometry diagrams & attachments */}
      {lightbox ? (
        <div
          className="v2-disc-lightbox"
          onClick={() => setLightbox(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="v2-disc-lightbox__toolbar" onClick={(e) => e.stopPropagation()}>
            <span className="v2-disc-lightbox__name">{lightbox.name || 'Diagram'}</span>
            <div className="v2-disc-lightbox__btns">
              <a
                href={lightbox.src}
                download={lightbox.name || 'diagram.png'}
                target="_blank"
                rel="noopener noreferrer"
                className="v2-disc-lightbox__btn"
                title="Download original"
              >
                <Download size={16} />
              </a>
              <button
                type="button"
                className="v2-disc-lightbox__btn"
                onClick={() => setLightbox(null)}
                title="Close (Esc)"
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <div className="v2-disc-lightbox__content" onClick={(e) => e.stopPropagation()}>
            <img
              src={lightbox.src}
              alt={lightbox.name || 'Diagram'}
              className="v2-disc-lightbox__img"
            />
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="v2-disc-toast" role="status">
          {toast}
        </div>
      ) : null}

      {/* Discord Message Context Menu */}
      {contextMenu ? (
        <div
          className="v2-disc-contextmenu"
          style={{
            top: Math.min(typeof window !== 'undefined' ? window.innerHeight - 320 : 500, contextMenu.y),
            left: Math.min(typeof window !== 'undefined' ? window.innerWidth - 220 : 500, contextMenu.x),
          }}
          role="menu"
        >
          <div className="v2-disc-contextmenu__quickrx">
            {REACTION_CHOICES.slice(0, 4).map((rx) => (
              <button
                key={rx}
                type="button"
                className="v2-disc-contextmenu__quickbtn"
                title={`React ${rx}`}
                onClick={() => {
                  toggleReaction(contextMenu.message, rx);
                  setContextMenu(null);
                }}
              >
                {rx}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="v2-disc-contextmenu__item"
            role="menuitem"
            onClick={() => {
              setReplyMention(true);
              setReplyingTo({
                id: contextMenu.message.targetId || contextMenu.message.id,
                name: contextMenu.message.name,
                body: contextMenu.message.body,
              });
              setContextMenu(null);
            }}
          >
            <CornerDownRight size={14} />
            <span>Reply</span>
          </button>
          <button
            type="button"
            className="v2-disc-contextmenu__item"
            role="menuitem"
            onClick={() => {
              openSideThread(contextMenu.message);
              setContextMenu(null);
            }}
          >
            <MessageSquare size={14} />
            <span>Create Thread</span>
          </button>
          <button
            type="button"
            className="v2-disc-contextmenu__item"
            role="menuitem"
            onClick={() => {
              togglePin(contextMenu.message);
              setContextMenu(null);
            }}
          >
            <Pin size={14} />
            <span>
              {pinnedIds.has(contextMenu.message.id) || contextMenu.message.isPinned
                ? 'Unpin Message'
                : 'Pin Message'}
            </span>
          </button>
          <button
            type="button"
            className="v2-disc-contextmenu__item"
            role="menuitem"
            onClick={() => {
              copyMessageText(contextMenu.message);
              setContextMenu(null);
            }}
          >
            <FileText size={14} />
            <span>Copy Text</span>
          </button>
          {canEditDiscussionMessage(contextMenu.message, user) || canModerate ? (
            <>
              <div className="v2-disc-contextmenu__sep" />
              {canEditDiscussionMessage(contextMenu.message, user) ? (
                <button
                  type="button"
                  className="v2-disc-contextmenu__item"
                  role="menuitem"
                  onClick={() => beginEditMessage(contextMenu.message)}
                >
                  <Pencil size={14} />
                  <span>Edit Message</span>
                </button>
              ) : null}
              <button
                type="button"
                className="v2-disc-contextmenu__item is-danger"
                role="menuitem"
                onClick={(event) => {
                  if (event.shiftKey) deleteMessage(contextMenu.message);
                  else setConfirmId(contextMenu.message.id);
                  setContextMenu(null);
                }}
              >
                <Trash2 size={14} />
                <span>Delete Message</span>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </>
    </MentionDataContext.Provider>
  );
}

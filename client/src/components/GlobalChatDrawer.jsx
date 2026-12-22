import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  MessageSquare,
  MessageCircle,
  Globe,
  Users,
  Sparkles,
  Send,
  X,
  Image as ImageIcon,
  FileText,
  Paperclip,
  Plus,
  ExternalLink,
  GripVertical,
  Info,
  Pencil,
  Trash2,
  RotateCcw,
  MoreHorizontal,
} from 'lucide-react';
import { Button } from './ui/Button';
import api from '../utils/api';
import { useAuth } from '../utils/AuthContext';
import { useDemo } from '../utils/DemoContext';
import { useToast } from './Toast';
import KatexRenderer from './KatexRenderer';
import { parseSegments, renderChatTextToHtml } from '../lib/latexRender.js';
import { useScoutEnabled } from '../utils/scout';
import '../styles/global-chat-drawer.css';

const formatFileSize = (bytes) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const ChatImageAttachment = ({ src, alt, name, attachmentKey }) => {
  const [resolvedSrc, setResolvedSrc] = useState(src || '');
  const [hasError, setHasError] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (resolvedSrc || !attachmentKey) return;
    if (/^(https?:|data:|blob:)/i.test(attachmentKey)) {
      setResolvedSrc(attachmentKey);
      return;
    }
    const match = attachmentKey.match(/^discussions\/([^/]+)\/([^/?#]+)$/i);
    if (!match) return;
    let active = true;
    api
      .get(`/discussions/attachments/${match[1]}/${match[2]}`, { responseType: 'blob' })
      .then((res) => {
        if (!active) return;
        setResolvedSrc(URL.createObjectURL(res.data));
      })
      .catch(() => {
        if (active) setHasError(true);
      });
    return () => {
      active = false;
    };
  }, [attachmentKey, resolvedSrc]);

  if (!resolvedSrc || hasError) {
    return (
      <div className="prose-chat-img-fallback">
        <ImageIcon size={15} />
        <span>{name || alt || 'Photo attachment'}</span>
      </div>
    );
  }

  return (
    <>
      <div
        className="prose-chat-img-wrap"
        onClick={() => setPreviewOpen(true)}
        title="Click to view full photo"
        role="button"
        tabIndex={0}
      >
        <img
          src={resolvedSrc}
          alt={alt || name || 'Photo attachment'}
          className="prose-chat-msg-img"
          loading="lazy"
          onError={() => setHasError(true)}
        />
      </div>
      {previewOpen && (
        <div className="prose-chat-lightbox" onClick={() => setPreviewOpen(false)}>
          <div className="prose-chat-lightbox-content" onClick={(e) => e.stopPropagation()}>
            <img src={resolvedSrc} alt={alt || name || 'Full preview'} />
            <div className="prose-chat-lightbox-footer">
              <span>{name || alt || 'Photo preview'}</span>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setPreviewOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

const ChatPdfAttachment = ({ attachment }) => {
  const [resolvedUrl, setResolvedUrl] = useState(() => {
    if (attachment.previewUrl) return attachment.previewUrl;
    const key = attachment.key || attachment.url || '';
    if (/^(https?:|data:|blob:)/i.test(key)) return key;
    return '';
  });
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const openPdf = async (e) => {
    e.preventDefault();
    if (resolvedUrl) {
      window.open(resolvedUrl, '_blank');
      return;
    }
    const key = attachment.key || attachment.url || '';
    const match = key.match(/^discussions\/([^/]+)\/([^/?#]+)$/i);
    if (!match) {
      toast.show('Document reference unavailable.', { type: 'error' });
      return;
    }
    setLoading(true);
    try {
      const res = await api.get(`/discussions/attachments/${match[1]}/${match[2]}?kind=application/pdf`, {
        responseType: 'blob',
      });
      const blobUrl = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      setResolvedUrl(blobUrl);
      window.open(blobUrl, '_blank');
    } catch {
      toast.show('Could not open PDF document.', { type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="prose-chat-pdf-card"
      onClick={openPdf}
      role="button"
      tabIndex={0}
      title="Click to view PDF"
    >
      <div className="prose-chat-pdf-icon">
        <FileText size={18} />
      </div>
      <div className="prose-chat-pdf-info">
        <div className="prose-chat-pdf-name" title={attachment.name}>
          {attachment.name || 'Document.pdf'}
        </div>
        <div className="prose-chat-pdf-meta">
          {formatFileSize(attachment.size)} · PDF
        </div>
      </div>
      <span className="prose-chat-pdf-action">
        {loading ? <RotateCcw size={13} className="animate-spin" /> : <ExternalLink size={13} />}
      </span>
    </div>
  );
};

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Splits a chat message into plain text and resolved @mentions. The composer
// inserts a friendly "@Full Name" (not a bracket token), so the roster names
// are the source of truth for names with spaces. Bracket tokens written by
// older clients still render as mentions.
const splitChatMentions = (text, members = []) => {
  const value = String(text || '');
  if (!value) return [];
  const names = [...new Set(
    (members || []).flatMap((member) => {
      const name = String(member?.name || '').trim();
      if (!name) return [];
      return member?.isBot ? [name, 'Scout', 'SCOUT'] : [name, name.split(/\s+/)[0]];
    })
  )]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  const namePattern = names.length ? names.join('|') : '[A-Za-z0-9_.:-]+';
  const regex = new RegExp(
    `@\\[([^\\]]+)\\]|(?<=^|[\\s(])@(${namePattern})(?![\\w])`,
    'g'
  );
  const segments = [];
  let lastIndex = 0;
  let match;
  while ((match = regex.exec(value)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: value.slice(lastIndex, match.index) });
    }
    const label = String(match[1] || match[2] || '').replace(/^@+/, '').trim();
    if (label) segments.push({ type: 'mention', value: label });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < value.length) {
    segments.push({ type: 'text', value: value.slice(lastIndex) });
  }
  return segments;
};

const ChatMessageContent = ({ post, members = [] }) => {
  const body = String(post?.body || '');
  const attachment = post?.attachment;

  // Extract embedded markdown images: ![alt](url)
  const parsed = useMemo(() => {
    const imgRegex = /!\[([^\]]*)\]\s*\(([^)]+)\)/gs;
    const images = [];
    let match;
    while ((match = imgRegex.exec(body)) !== null) {
      const url = match[2]?.trim();
      if (url) {
        images.push({ alt: match[1]?.trim() || 'Photo', url });
      }
    }
    const cleanText = body.replace(imgRegex, '').trim();
    return { cleanText, images };
  }, [body]);

  const mathSegments = useMemo(() => parseSegments(parsed.cleanText), [parsed.cleanText]);

  const hasAttachment = Boolean(attachment);
  const isPdfAttachment =
    attachment &&
    (attachment.kind === 'application/pdf' ||
      (attachment.name && attachment.name.toLowerCase().endsWith('.pdf')));

  return (
    <div className="prose-chat-msg-content">
      {parsed.cleanText && (
        <div className="prose-chat-msg-body">
          {mathSegments.map((segment, index) => {
            if (segment.type === 'text') {
              return splitChatMentions(segment.value, members).map((part, partIndex) =>
                part.type === 'mention' ? (
                  <span key={`mention-${index}-${partIndex}`} className="prose-chat-mention">
                    @{part.value}
                  </span>
                ) : (
                  <span
                    key={`text-${index}-${partIndex}`}
                    dangerouslySetInnerHTML={{ __html: renderChatTextToHtml(part.value) }}
                  />
                )
              );
            }
            if (segment.type === 'display') {
              return (
                <KatexRenderer
                  key={`display-${index}`}
                  latex={`\\[${segment.value}\\]`}
                  block
                />
              );
            }
            return (
              <KatexRenderer
                key={`inline-${index}`}
                latex={`\\(${segment.value}\\)`}
                inline
              />
            );
          })}
        </div>
      )}

      {/* Render embedded markdown images (e.g. from existing chat posts) */}
      {parsed.images.map((img, i) => (
        <div key={i} className="prose-chat-attachment-section">
          <ChatImageAttachment src={img.url} alt={img.alt} />
        </div>
      ))}

      {/* Render structured attachments */}
      {hasAttachment && (
        <div className="prose-chat-attachment-section">
          {isPdfAttachment ? (
            <ChatPdfAttachment attachment={attachment} />
          ) : (
            <ChatImageAttachment
              src={
                attachment.previewUrl ||
                attachment.url ||
                (attachment.key && /^(https?:|data:|blob:)/i.test(attachment.key)
                  ? attachment.key
                  : null)
              }
              attachmentKey={attachment.key}
              name={attachment.name}
            />
          )}
        </div>
      )}
    </div>
  );
};


const formatChatTime = (isoString) => {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (isToday) return timeStr;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
};

const hasLatex = (text) => {
  if (!text || typeof text !== 'string') return false;
  return text.includes('$') || text.includes('\\') || text.includes('{') || text.includes('^');
};

// The team-chat author payload is privacy-trimmed (firstName/lastName/email
// only — no `name`), so resolve a display name from what is on the wire:
// the author's own fields, then the member roster, then the email handle.
const chatDisplayName = (author, member) => {
  const full = [author?.firstName, author?.lastName].filter(Boolean).join(' ').trim();
  if (full) return full;
  if (member?.name) return member.name;
  const email = author?.email || member?.email || '';
  if (email.includes('@')) return email.split('@')[0];
  return 'Author';
};

const chatInitials = (author, member, name) => {
  if (author?.initials) return author.initials;
  if (member?.initials) return member.initials;
  const parts = String(name || '').split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return 'P';
};

const conversationTitle = (conversation, userId) => {
  if (conversation?.title) return conversation.title;
  const others = (conversation?.members || [])
    .filter((member) => String(member.id || member.userId) !== String(userId))
    .map(
      (member) =>
        member.name ||
        [member.firstName, member.lastName].filter(Boolean).join(' ') ||
        member.initials ||
        ''
    )
    .filter(Boolean);
  return others.join(', ') || 'Conversation';
};

// DMs arrive with a sender object; the team-chat renderer expects author/authorId.
const asChatMessage = (message) => ({
  ...message,
  authorId: message.senderId || message.sender?.id || '',
  author: message.sender || null,
  createdAt: message.createdAt,
});

const formatRole = (role) => {
  if (!role) return '';
  const r = String(role).trim().toUpperCase();
  if (r === 'BOT') return 'BOT';
  if (r === 'PROSE_MANAGER' || r === 'MANAGER') return 'Manager';
  if (r === 'TOURNAMENT_DIRECTOR' || r === 'DIRECTOR') return 'Director';
  if (r === 'PROBLEM_AUTHOR' || r === 'AUTHOR') return 'Author';
  if (r === 'REVIEWER') return 'Reviewer';
  if (r === 'ADMIN' || r === 'OWNER') return 'Admin';
  if (r === 'CONTRIBUTOR' || r === 'PROSE_CONTRIBUTOR') return 'Contributor';
  if (r === 'MEMBER') return 'Member';
  return r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

const SCOUT_MEMBER = {
  id: 'scout-ai',
  name: 'Scout',
  initials: 'SC',
  role: 'BOT',
  online: true,
  isBot: true,
};

const isScoutMember = (member) => (
  member?.id === 'scout-ai'
  || member?.isBot === true
  || member?.name === 'SCOUT'
);

const isEditedPost = (post) => {
  const created = new Date(post?.createdAt).getTime();
  const updated = new Date(post?.updatedAt).getTime();
  return Number.isFinite(created) && Number.isFinite(updated) && updated - created > 5000;
};

const GlobalChatDrawer = ({ defaultOpen = false }) => {
  const scoutEnabled = useScoutEnabled();
  const scoutEnabledRef = useRef(scoutEnabled);
  scoutEnabledRef.current = scoutEnabled;
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [isMounted, setIsMounted] = useState(defaultOpen);
  const [isClosing, setIsClosing] = useState(false);
  const isOpenRef = useRef(defaultOpen);
  const [posts, setPosts] = useState([]);
  const [members, setMembers] = useState(() => (scoutEnabled ? [SCOUT_MEMBER] : []));
  const [composerText, setComposerText] = useState('');
  const [mentionQuery, setMentionQuery] = useState(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [attachedFile, setAttachedFile] = useState(null); // { file, previewUrl, name, size, type, isPdf, isImage }
  const [unreadCount, setUnreadCount] = useState(0);
  // Optimistic outbox: messages shown instantly while the POST is in flight.
  // Kept separate from `posts` so the 15s poll can never wipe an unsent row.
  const [pending, setPending] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [busyMessageId, setBusyMessageId] = useState(null);
  const [typingUsers, setTypingUsers] = useState([]);
  const [menuPostId, setMenuPostId] = useState(null);
  // Three scopes share one drawer: the workspace room, the conversation for
  // the route in front of you, and the existing DM/group threads.
  const [section, setSection] = useState('global');
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const [conversations, setConversations] = useState([]);
  const [conversationsState, setConversationsState] = useState('idle');
  const [conversationsError, setConversationsError] = useState('');
  const [activeConversationId, setActiveConversationId] = useState('');

  const openDrawer = useCallback(() => {
    isOpenRef.current = true;
    setIsMounted(true);
    setIsClosing(false);
    setIsOpen(true);
  }, []);

  const finishClose = useCallback(() => {
    setIsMounted(false);
    setIsClosing(false);
  }, []);

  const closeDrawer = useCallback(() => {
    if (!isOpenRef.current) return;
    isOpenRef.current = false;
    setIsOpen(false);
    setIsClosing(true);
  }, []);

  const handleCloseAnimationEnd = (event) => {
    if (event.target !== event.currentTarget || !isClosing) return;
    finishClose();
  };

  // The global reduced-motion rule collapses the exit animation; this fallback
  // also handles a skipped animation so the drawer can never remain mounted.
  useEffect(() => {
    if (!isClosing) return undefined;
    const timer = setTimeout(finishClose, 260);
    return () => clearTimeout(timer);
  }, [isClosing, finishClose]);

  useEffect(() => {
    const handleDocClick = () => setMenuPostId(null);
    document.addEventListener('click', handleDocClick);
    return () => document.removeEventListener('click', handleDocClick);
  }, []);
  const lastTypingPingRef = useRef(0);

  // Position & Dimensions state for movable/resizable popup
  const [position, setPosition] = useState(() => {
    try {
      const saved = localStorage.getItem('prose_chat_pos');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed?.x === 'number') {
          const safeX = Math.max(12, Math.min(window.innerWidth - 320, parsed.x));
          const safeY = parsed.y != null ? Math.max(12, Math.min(window.innerHeight - 200, parsed.y)) : null;
          return { x: safeX, y: safeY };
        }
      }
    } catch {
      // safe fallback
    }
    return { x: 216, y: null }; // default x: sidebar width + margin, y: null means bottom: 16px
  });

  const [size] = useState(() => {
    try {
      const saved = localStorage.getItem('prose_chat_size');
      if (saved) return JSON.parse(saved);
    } catch {
      // safe fallback
    }
    return { width: 420, height: 550 };
  });

  const [isMobile, setIsMobile] = useState(() => {
    return typeof window !== 'undefined' ? window.innerWidth <= 768 : false;
  });

  const [visualHeight, setVisualHeight] = useState(null);
  const touchStartY = useRef(0);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Visual viewport height for mobile keyboards
  useEffect(() => {
    if (!isMobile || !isOpen || typeof window === 'undefined' || !window.visualViewport) return;
    const updateVisualHeight = () => {
      setVisualHeight(window.visualViewport.height);
    };
    window.visualViewport.addEventListener('resize', updateVisualHeight);
    window.visualViewport.addEventListener('scroll', updateVisualHeight);
    updateVisualHeight();
    return () => {
      window.visualViewport.removeEventListener('resize', updateVisualHeight);
      window.visualViewport.removeEventListener('scroll', updateVisualHeight);
    };
  }, [isMobile, isOpen]);

  // Lock body scroll when mobile sheet is open
  useEffect(() => {
    if (isMobile && isOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [isMobile, isOpen]);

  const handleTouchStart = (e) => {
    if (e.touches && e.touches[0]) {
      touchStartY.current = e.touches[0].clientY;
    }
  };

  const handleTouchEnd = (e) => {
    if (e.changedTouches && e.changedTouches[0]) {
      const deltaY = e.changedTouches[0].clientY - touchStartY.current;
      if (deltaY > 60) {
        closeDrawer();
      }
    }
  };

  useEffect(() => {
    if (isOpen && isMobile) {
      window.dispatchEvent(new CustomEvent('prose:close-mobile-nav'));
    }
  }, [isOpen, isMobile]);

  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isDemo } = useDemo();
  const toast = useToast();

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversationId) || null,
    [conversations, activeConversationId]
  );
  const activeConversationTitle = activeConversation
    ? conversationTitle(activeConversation, user?.id)
    : '';
  const dmMessages = useMemo(
    () =>
      (activeConversation?.messages || [])
        .filter((message) => !message.isDeleted)
        .map(asChatMessage),
    [activeConversation]
  );
  const composerDisabled = section === 'dms' && !activeConversation;

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);
  const popupRef = useRef(null);
  const lastPostCountRef = useRef(0);
  const dragRef = useRef({ isDragging: false, startX: 0, startY: 0, initialLeft: 0, initialTop: 0 });

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  // The shared composer reserves 96px for the taller discussion editors. Live
  // Chat sits in a fixed drawer, so it rests at one line plus padding and grows
  // with the message up to the same 140px cap as the other chat fields.
  useEffect(() => {
    const field = textareaRef.current;
    if (!field) return;
    field.style.height = 'auto';
    const maxHeight = 140;
    const nextHeight = Math.min(field.scrollHeight, maxHeight);
    field.style.height = `${nextHeight}px`;
    field.style.overflowY = field.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [composerText, isOpen, isMounted, section]);

  // Desktop chat is a popover rather than a modal sheet: clicking outside it
  // dismisses it through the same exit phase as the close button. The rail
  // toggle is excluded so one click does not close and immediately reopen.
  useEffect(() => {
    if (!isOpen || isMobile) return undefined;
    const onPointerDown = (event) => {
      if (popupRef.current?.contains(event.target)) return;
      if (event.target.closest?.('.v2-chat-btn, .plane-sidebar-chat-btn, .plane-mobile-header__chat-btn')) return;
      closeDrawer();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isOpen, isMobile, closeDrawer]);

  // Load the active team-chat scope. Page chat is keyed by the route, not by
  // an exam id, so the same builder route always carries the same conversation.
  const fetchTeamChat = useCallback(async () => {
    if (sectionRef.current === 'dms') return;
    const channelPath = sectionRef.current === 'page' ? location.pathname : null;
    const requestedSection = sectionRef.current;
    try {
      const res = await api.get(
        '/discussions/team-chat',
        channelPath ? { params: { path: channelPath } } : undefined
      );
      if (
        sectionRef.current !== requestedSection ||
        (requestedSection === 'page' ? location.pathname : null) !== channelPath
      ) {
        return;
      }
      const data = res.data || {};
      const rawPosts = Array.isArray(data.posts) ? data.posts : [];
      const newPosts = rawPosts.slice().sort((a, b) => {
        const timeA = new Date(a.createdAt || a.lastActivityAt || 0).getTime();
        const timeB = new Date(b.createdAt || b.lastActivityAt || 0).getTime();
        return timeA - timeB;
      });
      const newMembers = Array.isArray(data.members) ? data.members : [];
      const typing = Array.isArray(data.typing)
        ? data.typing.filter((t) => t && String(t.userId) !== String(user?.id))
        : [];

      if (
        !channelPath &&
        !isOpenRef.current &&
        lastPostCountRef.current > 0 &&
        newPosts.length > lastPostCountRef.current
      ) {
        setUnreadCount((c) => c + (newPosts.length - lastPostCountRef.current));
      }
      lastPostCountRef.current = newPosts.length;
      setPosts(newPosts);
      const rest = newMembers.filter((m) => !isScoutMember(m));
      setMembers(scoutEnabledRef.current ? [SCOUT_MEMBER, ...rest] : rest);
      setTypingUsers(typing);
    } catch {
      // Quiet fail on network flutter
    }
  }, [user?.id, location.pathname]);

  const loadConversations = useCallback(async () => {
    setConversationsState('loading');
    setConversationsError('');
    try {
      const res = await api.get('/discussions/conversations');
      const list = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data?.conversations)
          ? res.data.conversations
          : [];
      setConversations(list);
      setActiveConversationId((current) =>
        list.some((conversation) => conversation.id === current)
          ? current
          : list[0]?.id || ''
      );
      setConversationsState('ready');
    } catch (err) {
      setConversations([]);
      setConversationsState('error');
      setConversationsError(
        err?.response?.data?.error?.message ||
          'Direct messages are unavailable right now. Open Discussions to try again.'
      );
    }
  }, []);

  // Switching section is just switching the source of truth; the composer and
  // message rendering stay shared.
  const switchSection = (next) => {
    if (next === sectionRef.current) return;
    sectionRef.current = next;
    setSection(next);
    setMenuPostId(null);
    setTypingUsers([]);
    setComposerText('');
    setAttachedFile(null);
    setMentionQuery(null);
  };

  useEffect(() => {
    if (!user) return;
    if (section === 'dms') {
      void loadConversations();
      return;
    }
    setPosts([]);
    void fetchTeamChat();
  }, [section, user, location.pathname, fetchTeamChat, loadConversations]);

  // Window focus & tab visibility listener: sync unread / messages when returning to tab
  useEffect(() => {
    if (!user) return;
    const handleSync = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        if (sectionRef.current === 'dms') void loadConversations();
        else void fetchTeamChat();
      }
    };
    window.addEventListener('focus', handleSync);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleSync);
    }
    return () => {
      window.removeEventListener('focus', handleSync);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleSync);
      }
    };
  }, [user, isDemo, fetchTeamChat, loadConversations]);

  // 2. Real-time team chat via SSE event stream (ON-DEMAND: active ONLY when drawer is OPEN & tab is visible)
  useEffect(() => {
    if (!user || isDemo || !isOpen) return;

    let eventSource = null;
    let reconnectTimer = null;
    let retryCount = 0;
    let isDisposed = false;

    const connectSSE = () => {
      if (isDisposed || (typeof document !== 'undefined' && document.hidden)) return;
      try {
        eventSource = new EventSource('/api/discussions/team-chat/stream', { withCredentials: true });

        eventSource.onmessage = (event) => {
          retryCount = 0;
          try {
            if (!event.data || event.data.startsWith(':')) return;
            const data = JSON.parse(event.data);
            const activeChannel = sectionRef.current === 'page' ? location.pathname : null;
            if (
              data.type === 'new_message' &&
              data.post &&
              sectionRef.current !== 'dms' &&
              (data.post.channelPath || null) === activeChannel
            ) {
              setPosts((prev) => {
                if (prev.some((p) => p.id === data.post.id)) return prev;
                return [...prev, data.post];
              });
              if (!isOpenRef.current && !activeChannel) {
                setUnreadCount((c) => c + 1);
              }
            } else if (data.type === 'edit_message' && data.post) {
              setPosts((prev) => prev.map((p) => (p.id === data.post.id ? data.post : p)));
            } else if (data.type === 'delete_message' && data.id) {
              setPosts((prev) => prev.filter((p) => p.id !== data.id));
            } else if (data.type === 'new_reply' && data.reply && data.postId) {
              setPosts((prev) =>
                prev.map((p) =>
                  p.id === data.postId
                    ? {
                        ...p,
                        comments: [...(p.comments || []), data.reply],
                      }
                    : p
                )
              );
            } else if (data.type === 'typing' && data.userId && data.name) {
              if (String(data.userId) !== String(user?.id)) {
                setTypingUsers((prev) => {
                  if (prev.some((t) => t.userId === data.userId)) return prev;
                  return [...prev, { userId: data.userId, name: data.name }];
                });
                setTimeout(() => {
                  setTypingUsers((prev) => prev.filter((t) => t.userId !== data.userId));
                }, 3500);
              }
            }
          } catch {
            // Safe parse ignore
          }
        };

        eventSource.onerror = () => {
          if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
          if (isDisposed) return;
          retryCount += 1;
          // Exponential backoff with jitter (2s, 3s, 4.5s, 6.7s... capped at 60s)
          const delay = Math.min(60000, 2000 * Math.pow(1.5, Math.min(retryCount, 8)) + Math.random() * 1000);
          reconnectTimer = setTimeout(connectSSE, delay);
        };
      } catch {
        // Fallback quiet
      }
    };

    connectSSE();

    // Pause / reconnect stream based on tab visibility
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (eventSource) {
          eventSource.close();
          eventSource = null;
        }
        if (reconnectTimer) clearTimeout(reconnectTimer);
      } else {
        fetchTeamChat();
        if (!eventSource) {
          retryCount = 0;
          connectSSE();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Gentle 60s fallback sync while drawer is active
    const fallbackSync = setInterval(() => {
      if (document.hidden || !isOpenRef.current) return;
      if (sectionRef.current === 'dms') void loadConversations();
      else void fetchTeamChat();
    }, 60000);

    return () => {
      isDisposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (eventSource) eventSource.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(fallbackSync);
    };
  }, [user, isDemo, isOpen, fetchTeamChat, loadConversations]);

  // 3. Heartbeat & presence broadcasting: 60s interval when visible & active (0 requests when hidden or idle)
  useEffect(() => {
    if (!user && !isDemo) return;

    let lastActivityTime = Date.now();
    const handleUserActivity = () => {
      lastActivityTime = Date.now();
    };

    window.addEventListener('mousemove', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('touchstart', handleUserActivity, { passive: true });

    let lastReportedPath = '';
    let lastReportedTime = 0;

    const reportPresence = async (force = false) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      // If user has been inactive for > 5 minutes, do not report presence (idle)
      if (!force && now - lastActivityTime > 5 * 60 * 1000) return;
      // Throttle path changes to at most once per 10s
      if (!force && now - lastReportedTime < 10000 && lastReportedPath === location.pathname) return;

      lastReportedPath = location.pathname;
      lastReportedTime = now;

      try {
        await api.post('/discussions/presence', {
          path: location.pathname,
          title: document.title || 'P.R.O.S.E. Workspace',
        });
      } catch {
        // Safe ignore
      }
    };

    reportPresence(true);
    const interval = setInterval(() => reportPresence(false), 60000); // 60s interval instead of 15s

    const handleVisibility = () => {
      if (!document.hidden) {
        lastActivityTime = Date.now();
        reportPresence(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      window.removeEventListener('mousemove', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('touchstart', handleUserActivity);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [location.pathname, user, isDemo]);

  // Cross-tab real-time sync via BroadcastChannel
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('prose_live_chat');
    channel.onmessage = (event) => {
      const data = event.data;
      const activeChannel = sectionRef.current === 'page' ? location.pathname : null;
      if (
        data?.type === 'new_message' &&
        data.post &&
        sectionRef.current !== 'dms' &&
        (data.post.channelPath || null) === activeChannel
      ) {
        setPosts((prev) => {
          if (prev.some((p) => p.id === data.post.id)) return prev;
          return [...prev, data.post];
        });
      } else if (data?.type === 'refresh') {
        fetchTeamChat();
      }
    };
    return () => {
      channel.close();
    };
  }, [fetchTeamChat]);

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    if (isOpen && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [posts, pending, isOpen, section, activeConversationId, dmMessages.length]);

  // Handle drawer open/close
  const toggleDrawer = useCallback(() => {
    if (isOpenRef.current) closeDrawer();
    else openDrawer();
  }, [closeDrawer, openDrawer]);

  useEffect(() => {
    if (isOpen) {
      setUnreadCount(0);
      if (sectionRef.current === 'dms') void loadConversations();
      else void fetchTeamChat();
    }
  }, [isOpen, fetchTeamChat, loadConversations]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpenRef.current) closeDrawer();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeDrawer]);

  // File upload handling (Photo or PDF)
  const handleSelectedFile = (file) => {
    if (!file) return;
    const isImg = file.type.startsWith('image/');
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isImg && !isPdf) {
      toast.show('Please choose a photo (PNG, JPG, WebP, GIF) or PDF document.', { type: 'error' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.show('File exceeds 5MB limit.', { type: 'error' });
      return;
    }
    const previewUrl = isImg ? URL.createObjectURL(file) : '';
    setAttachedFile({
      file,
      previewUrl,
      name: file.name,
      size: file.size,
      type: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
      isPdf,
      isImage: isImg,
    });
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/') || item.type === 'application/pdf') {
        const file = item.getAsFile();
        if (file) {
          handleSelectedFile(file);
          e.preventDefault();
          break;
        }
      }
    }
  };

  // Message send — optimistic. The row renders instantly with a Sending
  // indicator; the composer stays usable the whole time. A failed POST keeps
  // its row with a retry affordance instead of silently dropping the text.
  const postMessage = useCallback(async (entry) => {
    setPending((prev) => prev.map((p) => (p.clientId === entry.clientId ? { ...p, failed: false } : p)));
    const channelPath = sectionRef.current === 'page' ? location.pathname : null;
    try {
      const res = await api.post('/discussions/team-chat', {
        title: entry.title,
        body: entry.body,
        attachment: entry.attachment,
        channelPath,
      });
      setPending((prev) => prev.filter((p) => p.clientId !== entry.clientId));
      if (res.data?.id) {
        setPosts((prev) => {
          if (prev.some((p) => p.id === res.data.id)) return prev;
          return [...prev, res.data];
        });
        if (typeof BroadcastChannel !== 'undefined') {
          try {
            const channel = new BroadcastChannel('prose_live_chat');
            channel.postMessage({ type: 'new_message', post: res.data });
            channel.close();
          } catch {
            // ignore
          }
        }

        // @Scout in live chat asks Scout once, then posts the reply back to the room.
        if (scoutEnabledRef.current && entry.body && /@(scout|scout)\b/i.test(entry.body)) {
          const queryText = entry.body.replace(/@(scout|scout)\b/gi, '').trim();
          setTimeout(async () => {
            try {
              const aiRes = await api.post('/ai/chat', {
                message: queryText || 'Hello Scout! Please provide a brief Olympiad update.',
                context: { channel: 'live-chat', teamBroadcast: true },
              });
              const botReply = aiRes.data?.reply;
              if (botReply) {
                await api.post('/discussions/team-chat', {
                  title: 'Scout Broadcast',
                  body: botReply,
                  channelPath,
                });
                await fetchTeamChat();
              }
            } catch (err) {
              console.error('Scout live chat broadcast error:', err);
            }
          }, 350);
        }
      } else {
        await fetchTeamChat();
      }
    } catch {
      setPending((prev) => prev.map((p) => (p.clientId === entry.clientId ? { ...p, failed: true } : p)));
    }
  }, [fetchTeamChat]);

  const handleSendMessage = async (e) => {
    if (e) e.preventDefault();
    const trimmed = composerText.trim();
    if ((!trimmed && !attachedFile) || !user) return;

    if (section === 'dms') {
      if (!activeConversation) return;
      const dmFile = attachedFile;
      setComposerText('');
      setMentionQuery(null);
      setMentionIndex(0);
      setAttachedFile(null);
      try {
        let attachment = null;
        if (dmFile?.file) {
          const form = new FormData();
          form.append('file', dmFile.file);
          const uploadRes = await api.post('/discussions/attachments', form);
          attachment = uploadRes.data?.attachment || null;
        }
        const res = await api.post(
          `/discussions/conversations/${activeConversation.id}/messages`,
          { body: trimmed, attachment }
        );
        const saved = res.data;
        if (saved?.id) {
          setConversations((list) =>
            list.map((conversation) =>
              conversation.id === activeConversation.id
                ? {
                    ...conversation,
                    messages: [...(conversation.messages || []), saved],
                    lastMessageAt: saved.createdAt || new Date().toISOString(),
                  }
                : conversation
            )
          );
        } else {
          await loadConversations();
        }
      } catch {
        setComposerText(trimmed);
        setAttachedFile(dmFile);
        toast.show('Failed to send that message. Please try again.', { type: 'error' });
      }
      return;
    }

    const fileToUpload = attachedFile;
    const clientId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const optimisticEntry = {
      clientId,
      title: trimmed.slice(0, 60) || fileToUpload?.name || 'Team message',
      body: trimmed,
      attachment: fileToUpload
        ? {
            key: fileToUpload.previewUrl || '',
            name: fileToUpload.name,
            size: fileToUpload.size,
            kind: fileToUpload.type,
            previewUrl: fileToUpload.previewUrl,
          }
        : null,
      createdAt: new Date().toISOString(),
      failed: false,
      author: {
        firstName: user.firstName || '',
        lastName: user.lastName || '',
        email: user.email || '',
      },
      authorId: user.id,
    };

    setPending((prev) => [...prev, optimisticEntry]);
    setComposerText('');
    setMentionQuery(null);
    setMentionIndex(0);
    setAttachedFile(null);

    let finalAttachment = null;
    if (fileToUpload?.file) {
      try {
        const form = new FormData();
        form.append('file', fileToUpload.file);
        const uploadRes = await api.post('/discussions/attachments', form);
        finalAttachment = uploadRes.data?.attachment || null;
      } catch {
        setPending((prev) => prev.map((p) => (p.clientId === clientId ? { ...p, failed: true } : p)));
        toast.show('Failed to upload file attachment.', { type: 'error' });
        return;
      }
    }

    await postMessage({
      ...optimisticEntry,
      attachment: finalAttachment || optimisticEntry.attachment,
    });
  };

  const handleEditMessage = async (post) => {
    const trimmed = editText.trim();
    if (!trimmed || busyMessageId) return;
    setBusyMessageId(post.id);
    try {
      const res = await api.patch(`/discussions/team-chat/${post.id}`, { body: trimmed });
      if (res.data?.id) {
        setPosts((prev) => prev.map((p) => (p.id === post.id ? res.data : p)));
      } else {
        await fetchTeamChat();
      }
      setEditingId(null);
      setEditText('');
    } catch {
      toast.show('Failed to save edit. Please try again.', { type: 'error' });
    } finally {
      setBusyMessageId(null);
    }
  };

  const handleDeleteMessage = async (post) => {
    if (busyMessageId) return;
    if (!window.confirm('Delete this message? This cannot be undone.')) return;
    setBusyMessageId(post.id);
    try {
      await api.delete(`/discussions/team-chat/${post.id}`);
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
    } catch {
      toast.show('Failed to delete message. Please try again.', { type: 'error' });
    } finally {
      setBusyMessageId(null);
    }
  };

  // Typing ping — throttled keystroke broadcast. The server expiry means no
  // "stopped typing" signal is needed; silence ages the indicator out.
  const pingTyping = useCallback(() => {
    const now = Date.now();
    if (now - lastTypingPingRef.current < 2500) return;
    lastTypingPingRef.current = now;
    api.post('/discussions/presence', {
      path: location.pathname,
      title: document.title || 'P.R.O.S.E. Workspace',
      typing: true,
    }).catch(() => {});
  }, [location.pathname]);

  const handleComposerChange = (e) => {
    const val = e.target.value;
    setComposerText(val);
    if (val.trim() && section !== 'dms') pingTyping();

    const cursorPos = e.target.selectionStart;
    const textBefore = val.slice(0, cursorPos);
    const match = textBefore.match(/(^|[\s(])@([^\n@]{0,30})$/);
    if (match) {
      setMentionQuery(match[2].toLowerCase());
      setMentionIndex(0);
    } else {
      setMentionQuery(null);
    }
  };

  const handleClearChat = async () => {
    if (!window.confirm('Clear all temporary messages from this live chat? Permanent discussions are unaffected.')) return;
    try {
      await api.delete('/discussions/team-chat/clear');
      setPosts([]);
      toast.show('Temporary chat cleared.', { type: 'info' });
    } catch {
      toast.show('Could not clear chat.', { type: 'error' });
    }
  };

  const allAvailableMentions = useMemo(() => {
    const people = members.filter((m) => !isScoutMember(m));
    return scoutEnabled ? [SCOUT_MEMBER, ...people] : people;
  }, [members, scoutEnabled]);

  const matchingMentions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return allAvailableMentions
      .filter(
        (m) =>
          (m.name || '').toLowerCase().includes(q) ||
          (m.role && m.role.toLowerCase().includes(q)) ||
          (m.initials || '').toLowerCase().includes(q) ||
          (m.email || '').toLowerCase().includes(q)
      )
      .sort(
        (a, b) =>
          Number(Boolean(b.online)) - Number(Boolean(a.online)) ||
          String(a.name || '').localeCompare(String(b.name || ''))
      )
      .slice(0, 6);
  }, [mentionQuery, allAvailableMentions]);

  const insertMention = (mention) => {
    const name = String(typeof mention === 'string' ? mention : mention?.name || '').trim();
    if (!name) return;
    const field = textareaRef.current;
    const cursorPos = field?.selectionStart ?? composerText.length;
    const textBefore = composerText.slice(0, cursorPos);
    const textAfter = composerText.slice(cursorPos);
    const trigger = textBefore.match(/(^|[\s(])@([^\n@]*)$/);
    const start = trigger ? textBefore.length - trigger[2].length - 1 : cursorPos;
    const insertion = `@${name} `;
    const next = `${composerText.slice(0, start)}${insertion}${textAfter}`;
    setComposerText(next);
    setMentionQuery(null);
    setMentionIndex(0);
    requestAnimationFrame(() => {
      const nextField = textareaRef.current;
      if (!nextField) return;
      nextField.focus();
      const nextCaret = start + insertion.length;
      nextField.setSelectionRange(nextCaret, nextCaret);
    });
  };

  // 1-Click "Draft Problem from this Idea"
  const handleDraftProblem = (latexOrText) => {
    if (!latexOrText) return;
    const cleanMath = latexOrText.replace(/!\[diagram\]\([^)]+\)/g, '').trim();
    navigate(`/write?latex=${encodeURIComponent(cleanMath)}`);
    toast.show('Opened problem editor with drafted mathematical statement.', { type: 'success' });
  };

  const onlineMembers = useMemo(
    () => members.filter((m) => m.online && (scoutEnabled || !isScoutMember(m))),
    [members, scoutEnabled],
  );

  useEffect(() => {
    setMembers((prev) => {
      const rest = prev.filter((m) => !isScoutMember(m));
      return scoutEnabled ? [SCOUT_MEMBER, ...rest] : rest;
    });
  }, [scoutEnabled]);

  // Member roster keyed by user id — backs display names, initials, and the
  // role badge when the trimmed post author payload falls short.
  const memberByUserId = useMemo(() => {
    const map = new Map();
    for (const m of members) {
      if (m?.id) map.set(String(m.id), m);
    }
    return map;
  }, [members]);

  // Sync state to sidebar button and listen for toggle/open/close events
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('prose:chat-sync', {
        detail: {
          isOpen,
          unreadCount,
          onlineCount: onlineMembers.length || 1,
        },
      })
    );
  }, [isOpen, unreadCount, onlineMembers.length]);

  useEffect(() => {
    const onToggle = () => toggleDrawer();
    const onOpen = () => openDrawer();
    const onClose = () => closeDrawer();

    window.addEventListener('prose:toggle-chat', onToggle);
    window.addEventListener('prose:open-chat', onOpen);
    window.addEventListener('prose:close-chat', onClose);

    return () => {
      window.removeEventListener('prose:toggle-chat', onToggle);
      window.removeEventListener('prose:open-chat', onOpen);
      window.removeEventListener('prose:close-chat', onClose);
    };
  }, [toggleDrawer, openDrawer, closeDrawer]);

  // Draggable logic for header (desktop only)
  const handleMouseDownDrag = (e) => {
    if (isMobile) return;
    // Only drag with left click on the drag handle / header area (not on buttons)
    if (e.button !== 0 || e.target.closest('button')) return;
    const el = popupRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    dragRef.current = {
      isDragging: true,
      startX: e.clientX,
      startY: e.clientY,
      initialLeft: rect.left,
      initialTop: rect.top,
    };

    const handleMouseMove = (moveEvent) => {
      if (!dragRef.current.isDragging) return;
      const dx = moveEvent.clientX - dragRef.current.startX;
      const dy = moveEvent.clientY - dragRef.current.startY;

      const newLeft = Math.max(10, Math.min(window.innerWidth - 100, dragRef.current.initialLeft + dx));
      const newTop = Math.max(10, Math.min(window.innerHeight - 80, dragRef.current.initialTop + dy));

      setPosition({ x: newLeft, y: newTop });
    };

    const handleMouseUp = () => {
      if (dragRef.current.isDragging) {
        dragRef.current.isDragging = false;
        try {
          const rectNow = el.getBoundingClientRect();
          localStorage.setItem('prose_chat_pos', JSON.stringify({ x: rectNow.left, y: rectNow.top }));
        } catch {
          // ignore
        }
      }
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Native resize observer to preserve user resize in localStorage (desktop only)
  useEffect(() => {
    if (isMobile) return;
    const el = popupRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 240 && height > 240) {
          try {
            localStorage.setItem('prose_chat_size', JSON.stringify({ width: Math.round(width), height: Math.round(height) }));
          } catch {
            // ignore
          }
        }
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, [isOpen, isMobile]);

  if (!isMounted) return null;

  const popupStyle = isMobile
    ? visualHeight
      ? {
          height: `${Math.min(visualHeight * 0.88, 620)}px`,
          maxHeight: `${Math.min(visualHeight * 0.94, 620)}px`,
        }
      : undefined
    : {
        width: `${size.width}px`,
        height: `${size.height}px`,
        left: `${position.x}px`,
        ...(position.y != null
          ? { top: `${position.y}px`, bottom: 'auto' }
          : { bottom: '16px', top: 'auto' }),
      };

  return (
    <>
      {isMobile && (
        <div
          className={`prose-chat-mobile-backdrop${isClosing ? ' is-closing' : ''}`}
          onClick={closeDrawer}
          aria-hidden="true"
        />
      )}
      <aside
        ref={popupRef}
        className={`prose-chat-popup${isClosing ? ' is-closing' : ''} animate-fadeIn ${isMobile ? 'prose-chat-popup--mobile' : ''}`}
        style={popupStyle}
        aria-label="P.R.O.S.E. Live Global Chat"
        onAnimationEnd={handleCloseAnimationEnd}
      >
        {isMobile && (
          <div
            className="prose-chat-sheet-handle"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            aria-hidden="true"
          />
        )}
        {/* Header — drag handle on desktop */}
        <div
          className={`prose-chat-header ${!isMobile ? 'prose-chat-header--draggable' : ''}`}
          onMouseDown={handleMouseDownDrag}
        >
          <div className="prose-chat-header-top">
            <div className="prose-chat-title-group">
              {!isMobile && (
                <GripVertical size={15} className="text-[var(--color-text-muted)] cursor-grab" />
              )}
              <MessageSquare size={16} className="text-[var(--color-accent)]" />
              <span className="prose-chat-title">Live Chat</span>
            </div>
            <div className="prose-chat-header-actions">
              {section === 'global' && posts.length > 0 && (
                <button
                  type="button"
                  className="prose-chat-icon-btn"
                  onClick={handleClearChat}
                  title="Clear temporary messages"
                  aria-label="Clear temporary messages"
                >
                  <Trash2 size={15} />
                </button>
              )}
              <button
                type="button"
                className="prose-chat-icon-btn"
                onClick={closeDrawer}
                title="Close chat (Esc)"
                aria-label="Close chat"
              >
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="prose-chat-sections" role="tablist" aria-label="Chat sections">
            <button
              type="button"
              role="tab"
              aria-selected={section === 'global'}
              className={`prose-chat-section${section === 'global' ? ' is-active' : ''}`}
              onClick={() => switchSection('global')}
            >
              <Globe size={13} />
              <span>Global</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === 'page'}
              className={`prose-chat-section${section === 'page' ? ' is-active' : ''}`}
              onClick={() => switchSection('page')}
              title={`Only messages about ${location.pathname}`}
            >
              <FileText size={13} />
              <span>This page</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={section === 'dms'}
              className={`prose-chat-section${section === 'dms' ? ' is-active' : ''}`}
              onClick={() => switchSection('dms')}
            >
              <Users size={13} />
              <span>DMs &amp; groups</span>
            </button>
          </div>
        </div>

      {/* Global, page and DM conversations share one message surface. */}
      <div className="prose-chat-body">
        {section === 'dms' ? (
          <div className="prose-chat-dm-pane">
            {conversationsState === 'error' ? (
              <div className="prose-chat-empty-card my-auto" role="alert">
                <div className="prose-chat-empty-icon">
                  <Users size={22} />
                </div>
                <h4 className="prose-chat-empty-title">Messages are unavailable</h4>
                <p className="prose-chat-empty-desc">{conversationsError}</p>
                <button type="button" className="prose-chat-empty-action" onClick={loadConversations}>
                  Try again
                </button>
              </div>
            ) : conversationsState === 'loading' && conversations.length === 0 ? (
              <div className="prose-chat-dm-loading" role="status">Loading conversations…</div>
            ) : conversations.length === 0 ? (
              <div className="prose-chat-empty-card my-auto">
                <div className="prose-chat-empty-icon">
                  <Users size={22} />
                </div>
                <h4 className="prose-chat-empty-title">No direct messages yet</h4>
                <p className="prose-chat-empty-desc">
                  Start a direct message or group in Discussions. It will appear here for quick replies.
                </p>
                <button
                  type="button"
                  className="prose-chat-empty-action"
                  onClick={() => {
                    closeDrawer();
                    navigate('/discussions');
                  }}
                >
                  Open Discussions
                </button>
              </div>
            ) : (
              <>
                <div className="prose-chat-dm-list" role="tablist" aria-label="Direct messages and groups">
                  {conversations.map((conversation) => {
                    const title = conversationTitle(conversation, user?.id);
                    return (
                      <button
                        key={conversation.id}
                        type="button"
                        role="tab"
                        aria-selected={conversation.id === activeConversationId}
                        className={`prose-chat-dm-chip${conversation.id === activeConversationId ? ' is-active' : ''}`}
                        onClick={() => setActiveConversationId(conversation.id)}
                        title={title}
                      >
                        {conversation.isGroup ? <Users size={12} /> : <MessageCircle size={12} />}
                        <span>{title}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="prose-chat-dm-new"
                    onClick={() => {
                      closeDrawer();
                      navigate('/discussions');
                    }}
                    title="New message or group"
                  >
                    <Plus size={12} /> New
                  </button>
                </div>
                <div className="prose-chat-messages-stream">
                  {!activeConversation ? (
                    <div className="prose-chat-empty-card my-auto">
                      <p className="prose-chat-empty-desc">Choose a conversation above.</p>
                    </div>
                  ) : dmMessages.length === 0 ? (
                    <div className="prose-chat-empty-card my-auto">
                      <h4 className="prose-chat-empty-title">{activeConversationTitle}</h4>
                      <p className="prose-chat-empty-desc">No messages yet. Say hello.</p>
                    </div>
                  ) : (
                    dmMessages.map((post) => {
                      const authorName = chatDisplayName(post.author, null);
                      return (
                        <div key={post.id} className="prose-chat-msg-row">
                          <div className="prose-chat-msg-main">
                            <div className="prose-chat-msg-header">
                              <span className="prose-chat-author-name">{authorName}</span>
                              <span className="prose-chat-msg-time">
                                {formatChatTime(post.createdAt)}
                              </span>
                            </div>
                            <ChatMessageContent post={post} members={members} />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
        <div className="prose-chat-messages-stream">
          {posts.length === 0 && pending.length === 0 ? (
            <div className="prose-chat-empty-card my-auto">
              <div className="prose-chat-empty-icon">
                {section === 'page' ? <FileText size={22} /> : <MessageSquare size={22} />}
              </div>
              <h4 className="prose-chat-empty-title">
                {section === 'page' ? 'No messages on this page' : 'Welcome to Global Chat'}
              </h4>
              <p className="prose-chat-empty-desc">
                {section === 'page'
                  ? `Start a conversation about ${location.pathname}. These messages stay with this page instead of Global.`
                  : 'Discuss math ideas, share problem proposals, and brainstorm with your team.'}
              </p>
            </div>
          ) : (
            <>
            {posts.map((post) => {
                const author = post.author || {};
                const member = post.authorId != null ? memberByUserId.get(String(post.authorId)) : null;
                const authorName = chatDisplayName(author, member);
                const role = author.role || member?.role || '';
                const isMine =
                  post.authorId != null &&
                  user?.id != null &&
                  String(post.authorId) === String(user.id);
                const isEditing = editingId === post.id;
                const busy = busyMessageId === post.id;
                return (
                  <div key={post.id} className="prose-chat-msg-row">
                    <div className="prose-chat-msg-main">
                      <div className="prose-chat-msg-header">
                        <span className="prose-chat-author-name">{authorName}</span>
                        {role && (
                          <span className="prose-chat-author-badge">{formatRole(role)}</span>
                        )}
                        <span className="prose-chat-msg-time">
                          {formatChatTime(post.createdAt || post.lastActivityAt)}
                          {isEditedPost(post) && ' · edited'}
                        </span>
                      </div>

                      {isEditing ? (
                        <div className="prose-chat-edit-box">
                          <textarea
                            className="prose-chat-edit-textarea"
                            rows={2}
                            value={editText}
                            onChange={(e) => setEditText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleEditMessage(post);
                              }
                              if (e.key === 'Escape') {
                                setEditingId(null);
                                setEditText('');
                              }
                            }}
                            autoFocus
                          />
                          <div className="prose-chat-edit-actions">
                            <Button
                              type="button"
                              variant="quiet"
                              size="xs"
                              onClick={() => {
                                setEditingId(null);
                                setEditText('');
                              }}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="xs"
                              disabled={busy || !editText.trim()}
                              onClick={() => handleEditMessage(post)}
                            >
                              {busy ? 'Saving…' : 'Save'}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <ChatMessageContent post={post} members={members} />
                      )}
                    </div>

                    {/* Three-dots Action Menu */}
                    {!isEditing && (
                      <div className="prose-chat-msg-actions-wrap relative">
                        <button
                          type="button"
                          className="prose-chat-more-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuPostId((prev) => (prev === post.id ? null : post.id));
                          }}
                          aria-label="Message options"
                          title="Message options"
                        >
                          <MoreHorizontal size={14} />
                        </button>

                        {menuPostId === post.id && (
                          <div
                            className="prose-chat-msg-menu absolute right-0 top-6 z-50 bg-[var(--color-surface)] border border-[var(--color-border)] rounded shadow-lg py-1 min-w-[140px]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="w-full text-left px-3 py-1.5 text-xs text-[var(--color-text)] hover:bg-[var(--surface-sunken)] flex items-center gap-2 cursor-pointer bg-transparent border-none transition-colors"
                              onClick={() => {
                                setMenuPostId(null);
                                handleDraftProblem(post.body);
                              }}
                            >
                              <Sparkles size={13} className="text-[var(--color-accent)]" />
                              <span>Draft Problem</span>
                            </button>
                            {isMine && (
                              <>
                                <button
                                  type="button"
                                  className="w-full text-left px-3 py-1.5 text-xs text-[var(--color-text)] hover:bg-[var(--surface-sunken)] flex items-center gap-2 cursor-pointer bg-transparent border-none transition-colors"
                                  disabled={busy}
                                  onClick={() => {
                                    setMenuPostId(null);
                                    setEditingId(post.id);
                                    setEditText(post.body || '');
                                  }}
                                >
                                  <Pencil size={13} className="text-[var(--color-text-muted)]" />
                                  <span>Edit message</span>
                                </button>
                                <button
                                  type="button"
                                  className="w-full text-left px-3 py-1.5 text-xs text-[var(--color-danger,crimson)] hover:bg-[var(--surface-sunken)] flex items-center gap-2 cursor-pointer bg-transparent border-none transition-colors"
                                  disabled={busy}
                                  onClick={() => {
                                    setMenuPostId(null);
                                    handleDeleteMessage(post);
                                  }}
                                >
                                  <Trash2 size={13} />
                                  <span>Delete message</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            {pending.map((entry) => {
              const entryName = chatDisplayName(entry.author, null);
              return (
                <div key={entry.clientId} className={`prose-chat-msg-row${entry.failed ? ' prose-chat-msg-row--failed' : ''}`}>
                  <div className="prose-chat-avatar">
                    {chatInitials(entry.author, null, entryName)}
                  </div>
                  <div className="prose-chat-msg-main">
                    <div className="prose-chat-msg-header">
                      <span className="prose-chat-author-name">{entryName}</span>
                      <span className="prose-chat-msg-time">
                        {entry.failed ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            icon={RotateCcw}
                            onClick={() => postMessage(entry)}
                            title="Retry sending"
                          >
                            Failed to send — retry
                          </Button>
                        ) : (
                          <span className="prose-chat-sending">Sending…</span>
                        )}
                      </span>
                    </div>
                    <ChatMessageContent post={entry} members={members} />
                  </div>
                </div>
              );
            })}
            </>
          )}
          <div ref={messagesEndRef} />
        </div>
        )}
      </div>

      {/* Persistent Math-Aware Composer */}
      <form className="prose-chat-composer" onSubmit={handleSendMessage}>
        {/* Typing indicator */}
        {section !== 'dms' && typingUsers.length > 0 && (
          <div className="prose-chat-typing" role="status" aria-live="polite">
            <span className="prose-chat-status-dot prose-chat-status-dot--pulse" />
            <span>
              {typingUsers.length === 1
                ? `${typingUsers[0].name} is typing…`
                : typingUsers.length === 2
                  ? `${typingUsers[0].name} and ${typingUsers[1].name} are typing…`
                  : 'Several people are typing…'}
            </span>
          </div>
        )}
        {/* Live KaTeX Math Preview Banner */}
        {hasLatex(composerText) && (
          <div className="prose-chat-math-preview">
            <span className="prose-chat-math-preview-label">
              <Sparkles size={11} />
              Live KaTeX Preview
            </span>
            <div className="prose-chat-math-preview-content">
              <KatexRenderer latex={composerText} />
            </div>
          </div>
        )}

        {/* File Attachment Preview */}
        {attachedFile && (
          <div className="prose-chat-image-chip">
            {attachedFile.isPdf ? (
              <div className="prose-chat-chip-pdf-icon">
                <FileText size={14} className="text-red-500" />
              </div>
            ) : (
              <img src={attachedFile.previewUrl} alt="Preview" />
            )}
            <span className="prose-chat-image-chip-name">
              {attachedFile.name} ({formatFileSize(attachedFile.size)})
            </span>
            <button
              type="button"
              className="prose-chat-image-remove"
              onClick={() => setAttachedFile(null)}
              title="Remove attachment"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* Mention Autocomplete Popover */}
        {mentionQuery !== null && matchingMentions.length > 0 && (
          <div className="prose-chat-mention-popover" role="listbox">
            {matchingMentions.map((m, index) => (
              <button
                key={m.id}
                type="button"
                className={`prose-chat-mention-item${index === mentionIndex ? ' is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertMention(m)}
                role="option"
                aria-selected={index === mentionIndex}
              >
                <span className="prose-chat-mention-person">
                  <span className="prose-chat-mention-avatar" aria-hidden="true">
                    {chatInitials(null, m, m.name)}
                  </span>
                  <span className="prose-chat-mention-name">@{m.name}</span>
                </span>
                <span className="prose-chat-author-badge">{formatRole(m.role) || 'Member'}</span>
              </button>
            ))}
            <div className="prose-chat-mention-hint" aria-hidden="true">
              ↑↓ choose · Enter insert · Esc close
            </div>
          </div>
        )}

        {/* Input & Action Buttons */}
        <div className="prose-chat-input-wrapper ui-composer">
          <textarea
            ref={textareaRef}
            className="prose-chat-textarea ui-composer__input"
            rows={1}
            value={composerText}
            onChange={handleComposerChange}
            onPaste={handlePaste}
            disabled={composerDisabled}
            onKeyDown={(e) => {
              if (mentionQuery !== null && e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setMentionQuery(null);
                return;
              }
              if (mentionQuery !== null && matchingMentions.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMentionIndex((index) => (index + 1) % matchingMentions.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMentionIndex(
                    (index) => (index - 1 + matchingMentions.length) % matchingMentions.length
                  );
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  insertMention(matchingMentions[mentionIndex] || matchingMentions[0]);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            placeholder={
              composerDisabled
                ? 'Choose a conversation to reply…'
                : section === 'dms'
                  ? `Message ${activeConversationTitle || 'conversation'}…`
                  : section === 'page'
                    ? 'Message this page…'
                    : 'Type a message...'
            }
          />

          <div className="prose-chat-composer-controls ui-composer__foot">
            <input
              type="file"
              ref={fileInputRef}
              accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
              className="hidden"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files?.[0]) handleSelectedFile(e.target.files[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="prose-chat-attach-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={composerDisabled}
              title="Attach photo or PDF (paste also supported)"
              aria-label="Attach file"
            >
              <Plus size={16} />
            </button>

            <button
              type="submit"
              disabled={composerDisabled || (!composerText.trim() && !attachedFile)}
              className="prose-chat-send-btn ui-composer__send"
              title="Send message (Enter)"
              aria-label="Send message"
            >
              <Send size={14} />
            </button>
          </div>
        </div>

        {/* Ephemeral Info Notice */}
        <div className="prose-chat-storage-notice">
          <Info size={12} className="flex-shrink-0 text-[var(--color-accent)]" />
          <span>
            {section === 'dms' ? (
              <>Direct messages and groups are permanent.</>
            ) : (
              <>
                {section === 'page' ? 'Page chat is temporary.' : 'Chat is temporary.'} Use{' '}
                <button
                  type="button"
                  className="prose-chat-notice-link"
                  onClick={() => {
                    closeDrawer();
                    navigate('/discussions');
                  }}
                >
                  Discussions
                </button>{' '}
                for permanent threads.
              </>
            )}
          </span>
        </div>
      </form>
    </aside>
    </>
  );
};

export default GlobalChatDrawer;

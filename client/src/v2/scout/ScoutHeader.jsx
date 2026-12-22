import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, Check, ChevronDown, Copy, Maximize2, Minus, MoreHorizontal, Pencil, Pin, Plus, SquarePen, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import { MessageAction } from '@/components/ai-elements/message';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/shadcn/dropdown-menu';
import { usePhoneViewport } from '../shell/usePhoneViewport.js';
import { useScoutUnreadThreads } from './scoutUnread.js';
import ThinkingOrb from './ThinkingOrb.jsx';

const timeAgo = (iso) => {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 45) return 'now';
  if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))}m`;
  if (seconds < 86400) return `${Math.max(1, Math.floor(seconds / 3600))}hr`;
  if (seconds < 7 * 86400) return `${Math.max(1, Math.floor(seconds / 86400))}d`;
  if (seconds < 30 * 86400) return `${Math.max(1, Math.floor(seconds / (7 * 86400)))}w`;
  if (seconds < 365 * 86400) return `${Math.max(1, Math.floor(seconds / (30 * 86400)))}mo`;
  return `${Math.max(1, Math.floor(seconds / (365 * 86400)))}y`;
};

function RowMenu({ row, x, y, onClose, onAction }) {
  const ref = useRef(null);
  useEffect(() => {
    const down = (event) => {
      if (ref.current?.contains(event.target)) return;
      onClose();
    };
    const key = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);
  if (typeof document === 'undefined') return null;
  const choose = (action) => (event) => {
    event.preventDefault();
    event.stopPropagation();
    onAction(action, row);
    onClose();
  };
  const left = Math.max(8, Math.min(x, (window.innerWidth || 1024) - 208));
  const top = Math.max(8, Math.min(y, (window.innerHeight || 768) - 224));
  return createPortal(
    <div ref={ref} role="menu" aria-label={`Chat actions for ${row.title || 'this chat'}`}
      className="scout-row-menu" style={{ left, top }}>
      <button type="button" role="menuitem" className="scout-row-menu-item" onClick={choose('rename')}>
        <Pencil size={14} aria-hidden /> Rename…
      </button>
      <button type="button" role="menuitem" className="scout-row-menu-item" onClick={choose('copy')}>
        <Copy size={14} aria-hidden /> Copy as Markdown
      </button>
      <button type="button" role="menuitem" className="scout-row-menu-item" onClick={choose('pin')}>
        <Pin size={14} aria-hidden /> {row.pinnedAt ? 'Unpin' : 'Pin'}
      </button>
      <button type="button" role="menuitem" className="scout-row-menu-item" onClick={choose('archive')}>
        <Archive size={14} aria-hidden /> {row.archivedAt ? 'Restore' : 'Archive'}
      </button>
      <div className="scout-row-menu-separator" />
      <button type="button" role="menuitem" className="scout-row-menu-item scout-row-menu-item--danger" onClick={choose('delete')}>
        <Trash2 size={14} aria-hidden /> Delete…
      </button>
    </div>,
    document.body
  );
}

export default function ScoutHeader({ chat, dock, onMinimize, onClose, onExpand, onRename, onDelete, onCopy, onPin, onArchive, onThreadAction }) {
  const { thread, threads, openThread } = chat;
  const title = thread?.title || 'New chat';
  // A blank new chat has no thread to park yet; Minimize and Close both just
  // dismiss the popup there. While the first turn is pending, Minimize still
  // lets the reply finish in the bottom row.
  const canMinimize = Boolean(thread?.id || chat.pending);
  const phone = usePhoneViewport();
  const unreadThreads = useScoutUnreadThreads();
  const [rowMenu, setRowMenu] = useState(null);
  const morePressRef = useRef(null);
  const openRowMenu = (row, x, y) => setRowMenu({ row, x, y });
  const runRowAction = (action, row) => {
    if (onThreadAction) onThreadAction(action, row);
    else if (action === 'open') openThread(row.id);
  };
  return (
    <div className="scout-header-controls">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="scout-title" aria-label={`Chat history: ${title}`}>
            {dock ? (
              <span className="scout-dock-title-orb" aria-hidden="true">
                <ThinkingOrb state="idle" variant="default" size={14} paused />
              </span>
            ) : null}
            <span className="truncate">{title}</span>
            <ChevronDown size={13} aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="scout-menu max-h-[min(420px,70dvh)] w-[min(320px,calc(100vw-24px))] overflow-y-auto p-1.5">
          <DropdownMenuItem className="scout-new-chat" onSelect={() => openThread(null)}><Plus aria-hidden /> New chat</DropdownMenuItem>
          {threads.length ? <DropdownMenuSeparator className="my-1.5" /> : null}
          {threads.map((row) => (
            <div key={row.id} className="scout-thread-row"
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openRowMenu(row, event.clientX, event.clientY);
              }}>
              <DropdownMenuItem className="scout-thread-item" onSelect={() => openThread(row.id)}
                onPointerDown={() => { morePressRef.current = null; }}
                onPointerUp={(event) => {
                  if (morePressRef.current !== row.id) return;
                  morePressRef.current = null;
                  event.preventDefault();
                }}>
                {row.pinnedAt ? <Pin size={12} aria-label="Pinned" className="shrink-0 text-muted-foreground" /> : null}
                <span className="min-w-0 flex-1 truncate">{row.title}</span>
                {unreadThreads.includes(row.id) ? (
                  <span className="scout-thread-unread" data-scout="thread-unread" aria-label="Unread reply" title="Unread reply" />
                ) : null}
                {row.archivedAt ? <small className="text-muted-foreground">Archived</small> : null}
                {thread?.id === row.id ? <Check size={14} className="scout-thread-check shrink-0" aria-label="Current chat" /> : null}
                <small className="scout-thread-time shrink-0 tabular-nums text-muted-foreground">{timeAgo(row.lastMessageAt)}</small>
              </DropdownMenuItem>
              <button type="button" className="scout-thread-more" aria-label={`Chat actions for ${row.title}`}
                aria-haspopup="menu" aria-expanded={rowMenu?.row?.id === row.id}
                onPointerDown={(event) => {
                  morePressRef.current = row.id;
                  event.stopPropagation();
                  try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* pointer capture unavailable */ }
                }}
                onPointerUp={(event) => {
                  if (morePressRef.current === row.id) morePressRef.current = null;
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  morePressRef.current = null;
                  event.preventDefault();
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  openRowMenu(row, rect.right - 192, rect.bottom + 4);
                }}>
                <MoreHorizontal size={14} aria-hidden />
              </button>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {thread?.id || dock ? (
        <div className="scout-header-actions">
          {thread?.id && (dock || !phone) ? (
            <MessageAction className="scout-icon scout-new-chat-action" label="New chat" tooltip="New chat" onClick={() => openThread(null)}>
              <SquarePen size={15} aria-hidden />
            </MessageAction>
          ) : null}
          {thread?.id ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="scout-icon" aria-label="Chat options">
                  <MoreHorizontal size={16} aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="scout-menu p-1.5">
                <DropdownMenuItem onSelect={onRename}><Pencil aria-hidden /> Rename…</DropdownMenuItem>
                <DropdownMenuItem onSelect={onCopy}><Copy aria-hidden /> Copy as Markdown</DropdownMenuItem>
                <DropdownMenuItem onSelect={onPin}><Pin aria-hidden /> {thread.pinnedAt ? 'Unpin' : 'Pin'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={onArchive}><Archive aria-hidden /> {thread.archivedAt ? 'Restore' : 'Archive'}</DropdownMenuItem>
                <DropdownMenuSeparator className="my-1.5" />
                <DropdownMenuItem className="text-bad [&_svg]:text-bad" onSelect={onDelete}><Trash2 aria-hidden /> Delete…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {dock ? (
            <div className="flex shrink-0 items-center gap-0.5">
              {canMinimize ? <MessageAction className="scout-icon" label="Minimize Scout" tooltip="Minimize" onClick={onMinimize}><Minus size={15} aria-hidden /></MessageAction> : null}
              <MessageAction className="scout-icon" label="Open in Scout" tooltip="Open full page" onClick={onExpand}><Maximize2 size={14} aria-hidden /></MessageAction>
              <MessageAction className="scout-icon" label="Close Scout" tooltip="Close" onClick={onClose}><X size={16} aria-hidden /></MessageAction>
            </div>
          ) : null}
        </div>
      ) : null}
      {rowMenu ? (
        <RowMenu row={rowMenu.row} x={rowMenu.x} y={rowMenu.y}
          onClose={() => setRowMenu(null)} onAction={runRowAction} />
      ) : null}
    </div>
  );
}

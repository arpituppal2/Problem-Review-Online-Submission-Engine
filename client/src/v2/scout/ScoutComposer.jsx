import { useLayoutEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  PromptInput, PromptInputBody, PromptInputButton, PromptInputFooter,
  PromptInputSubmit, PromptInputTextarea, PromptInputTools,
} from '@/components/ai-elements/prompt-input';
import ScoutCharCount from './ScoutCharCount.jsx';
import {
  SCOUT_MESSAGE_LIMIT, SCOUT_MESSAGE_LIMIT_ERROR, scoutMessageLimitState,
} from './scoutMessageLimit.js';

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const readDataUrl = (file) => new Promise((resolve, reject) => {
  if (typeof FileReader === 'undefined') {
    reject(new Error('Could not read image.'));
    return;
  }
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(new Error('Could not read image.'));
  reader.readAsDataURL(file);
});

export default function ScoutComposer({ inputRef, draft, setDraft, onSend, onStop, canStop = false, busy, disabled, hasMessages, attachments = [], setAttachments }) {
  const fileRef = useRef(null);
  const [attachError, setAttachError] = useState('');

  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  }, [draft, inputRef]);

  const addImages = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setAttachError('');
    const next = [...attachments];
    for (const file of files) {
      if (!IMAGE_TYPES.has(file.type)) {
        setAttachError('Choose a PNG, JPEG or WebP image.');
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        setAttachError('Each image must be 2 MB or smaller.');
        continue;
      }
      if (next.length >= MAX_IMAGES) {
        setAttachError(`Attach at most ${MAX_IMAGES} images.`);
        break;
      }
      try {
        const dataUrl = await readDataUrl(file);
        next.push({
          id: `img-${Date.now()}-${next.length}`,
          name: file.name || 'pasted-image.png',
          type: file.type,
          size: file.size,
          dataUrl,
        });
      } catch {
        setAttachError('Could not read that image.');
      }
    }
    setAttachments(next);
  };

  const removeAttachment = (id) => {
    setAttachments((previous) => previous.filter((item) => item.id !== id));
  };

  const attach = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.type.startsWith('image/')) {
      await addImages([file]);
      return;
    }
    setAttachError('');
    if (!/\.(tex|txt|md)$/i.test(file.name)) return setAttachError('Choose a .tex, .txt or .md file.');
    if (file.size > 64 * 1024) return setAttachError('File exceeds 64 KB.');
    try {
      const text = await file.text();
      if (draft.length + text.length + (draft ? 2 : 0) > SCOUT_MESSAGE_LIMIT) {
        setAttachError('The message and attachment exceed 4,000 characters.');
      } else {
        setDraft((previous) => `${previous}${previous ? '\n\n' : ''}${text}`);
        inputRef.current?.focus();
      }
    } catch {
      setAttachError('Could not read file.');
    }
  };

  const onPaste = (event) => {
    const files = [];
    const items = event.clipboardData?.items || [];
    for (const item of items) {
      if (item?.type?.startsWith('image/')) {
        const file = item.getAsFile?.();
        if (file) files.push(file);
      }
    }
    if (files.length) {
      event.preventDefault();
      void addImages(files);
    }
  };

  const onDrop = (event) => {
    const files = event.dataTransfer?.files;
    if (files?.length) {
      event.preventDefault();
      void addImages(files);
    }
  };

  const locked = busy || disabled;
  const limit = scoutMessageLimitState(draft.length);
  const canSend = Boolean(draft.trim() || attachments.length);
  return (
    <div>
      {limit.over ? (
        <p data-scout="limit-error" className="mb-2 text-xs text-bad" role="alert">{SCOUT_MESSAGE_LIMIT_ERROR}</p>
      ) : null}
      {attachError ? <p data-scout="attach-error" className="mb-2 text-xs text-bad" role="alert">{attachError}</p> : null}
      <PromptInput className="scout-composer rounded-[10px] shadow-none"
        onDragOver={(event) => { if (event.dataTransfer?.types?.includes('Files')) event.preventDefault(); }}
        onDrop={onDrop}
        onSubmit={(event) => {
          event.preventDefault();
          if (!locked && !limit.over && canSend) {
            setAttachError('');
            onSend?.(attachments);
          }
        }}>
        {attachments.length ? (
          <div className="scout-attachments" data-scout="attachments">
            {attachments.map((item) => (
              <span key={item.id} className="scout-attachment">
                <img src={item.dataUrl} alt={item.name} className="scout-attachment-thumb" />
                <span className="scout-attachment-name">{item.name}</span>
                <button type="button" className="scout-attachment-remove" aria-label={`Remove ${item.name}`}
                  disabled={locked} onClick={() => removeAttachment(item.id)}>
                  <X size={12} aria-hidden />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <PromptInputBody>
          <PromptInputTextarea
            ref={inputRef}
            aria-label="Ask Scout"
            placeholder={hasMessages ? 'Reply…' : 'Ask Scout…'}
            className="scout-compose-field min-h-12 px-3 pt-3 text-sm"
            value={draft}
            disabled={disabled}
            aria-invalid={limit.over || undefined}
            onPaste={onPaste}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
          />
        </PromptInputBody>
        <PromptInputFooter className="justify-end gap-1 px-2 pb-2">
          <ScoutCharCount length={draft.length} />
          <PromptInputTools>
            <PromptInputButton
              label="Attach an image, TeX or text file" tooltip="Attach a file" data-scout="attach"
              className="scout-icon" disabled={locked} onClick={() => fileRef.current?.click()}
            ><Plus size={16} aria-hidden /></PromptInputButton>
            <input ref={fileRef} type="file" hidden accept=".tex,.txt,.md,text/plain,image/png,image/jpeg,image/webp"
              multiple data-scout="attach-input" onChange={attach} />
          </PromptInputTools>
          <PromptInputSubmit data-scout="send" type={canStop ? 'button' : 'submit'} status={canStop ? 'streaming' : 'ready'}
            className="scout-send size-7 rounded-full shadow-none"
            disabled={canStop ? false : (locked || !canSend || limit.over)}
            onClick={canStop ? (event) => { event.preventDefault(); onStop?.(); } : undefined} />
        </PromptInputFooter>
      </PromptInput>
    </div>
  );
}

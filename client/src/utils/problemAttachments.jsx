import { FileText } from 'lucide-react';

export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2 MB

const ATTACHMENT_MARKDOWN_RE =
  /!\[([^\]]*)\]\((data:image\/[^)\s]+|https?:\/\/[^)\s]+|\/discussions\/[^)\s]+)\)|\[Attachment:\s*([^\]]*)\]\((data:[^)\s]+|https?:\/\/[^)\s]+|\/discussions\/[^)\s]+)\)/g;

/**
 * Parses markdown alt text into clean name and optional width/align/position attributes.
 * Example: "Fig1|w=50|align=center|pos=below" -> { name: "Fig1", width: 50, align: "center", position: "below" }
 */
export function parseImageAttributes(rawAlt = '') {
  if (!rawAlt) return { name: '', width: 60, align: 'center', position: 'below' };
  const parts = rawAlt.split('|').map((s) => s.trim());
  const name = parts[0] || '';
  let width = 60;
  let align = 'center';
  let position = 'below';

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (/^w(?:idth)?=(\d+)%?$/i.test(part)) {
      width = parseInt(part.match(/^w(?:idth)?=(\d+)%?$/i)[1], 10);
    } else if (/^(\d+)%$/.test(part)) {
      width = parseInt(part, 10);
    } else if (/^(left|center|right)$/i.test(part)) {
      align = part.toLowerCase();
    } else if (/^align=(left|center|right)$/i.test(part)) {
      align = part.match(/^align=(left|center|right)$/i)[1].toLowerCase();
    } else if (/^(above|below|top|bottom)$/i.test(part)) {
      position = part === 'top' || part === 'above' ? 'above' : 'below';
    } else if (/^pos(?:ition)?=(above|below|top|bottom)$/i.test(part)) {
      const val = part.match(/^pos(?:ition)?=(above|below|top|bottom)$/i)[1].toLowerCase();
      position = val === 'top' || val === 'above' ? 'above' : 'below';
    }
  }
  return { name, width, align, position };
}

/**
 * Extracts embedded markdown image/file attachments out of raw LaTeX and solution strings.
 * Returns the stripped (clean) text and an array of attachment objects.
 */
export function parseEmbeddedAttachments(latex = '', solution = '') {
  const images = [];

  const extractFromField = (text, destination) => {
    if (!text || typeof text !== 'string') return '';
    let counter = 1;
    const cleanText = text.replace(ATTACHMENT_MARKDOWN_RE, (match, imgAlt, imgUrl, fileAlt, fileUrl) => {
      const isImg = Boolean(imgUrl);
      const url = imgUrl || fileUrl;
      const alt = (imgAlt || fileAlt || '').trim();
      const parsed = isImg
        ? parseImageAttributes(alt)
        : { name: alt, width: 60, align: 'center', position: 'below' };
      const id = `att-${destination}-${Date.now()}-${counter++}-${Math.random().toString(36).slice(2, 6)}`;
      images.push({
        id,
        name: parsed.name || (isImg ? `Image ${counter - 1}` : `Attachment ${counter - 1}`),
        dataUrl: url,
        destination,
        isImage: isImg,
        width: parsed.width,
        align: parsed.align,
        position: parsed.position,
        rawMarkdown: match,
      });
      return '';
    });
    // Normalize excess blank lines left after stripping
    return cleanText.replace(/\n{3,}/g, '\n\n').trim();
  };

  const cleanLatex = extractFromField(latex, 'problem');
  const cleanSolution = extractFromField(solution, 'solution');

  return { cleanLatex, cleanSolution, images };
}

/**
 * Re-serializes clean text with its active attachments for a given destination.
 */
export function serializeWithAttachments(text = '', images = [], destination = 'problem') {
  let result = (text || '').trim();
  const destImgs = (images || []).filter((img) => img.destination === destination);
  if (!destImgs.length) return result;

  const above = [];
  const below = [];

  destImgs.forEach((img, i) => {
    const isImg =
      img.isImage !== false &&
      !img.type?.startsWith('text/') &&
      !img.name?.endsWith('.tex') &&
      !img.name?.endsWith('.txt');
    if (!isImg) {
      below.push(`[Attachment: ${img.name || `File ${i + 1}`}](${img.dataUrl})`);
      return;
    }
    const attrs = [];
    if (img.width && img.width !== 60 && img.width !== 100) attrs.push(`w=${img.width}`);
    if (img.align && img.align !== 'center') attrs.push(`align=${img.align}`);
    if (img.position && img.position !== 'below') attrs.push(`pos=${img.position}`);
    const attrStr = attrs.length ? `|${attrs.join('|')}` : '';
    const tag = `![${(img.name || `Image ${i + 1}`) + attrStr}](${img.dataUrl})`;
    if (img.position === 'above') {
      above.push(tag);
    } else {
      below.push(tag);
    }
  });

  const parts = [];
  if (above.length) parts.push(above.join('\n'));
  if (result) parts.push(result);
  if (below.length) parts.push(below.join('\n'));

  return parts.join('\n\n');
}

/**
 * Component to preview attachments associated with a problem field.
 */
export const AttachmentsBlock = ({ images = [], destination = 'problem' }) => {
  const files = (images || []).filter((img) => img.destination === destination);
  if (!files.length) return null;

  return (
    <div className="write-attachments-preview space-y-2 mt-3 pt-3 border-t border-[var(--color-border)]">
      <div className="grid grid-cols-2 gap-2">
        {files
          .filter(
            (f) =>
              f.isImage !== false &&
              !f.type?.startsWith('text/') &&
              !f.name?.endsWith('.tex') &&
              !f.name?.endsWith('.txt')
          )
          .map((img, i) => (
            <img
              key={img.id || i}
              src={img.dataUrl}
              className="border border-[var(--color-border)] max-h-48 object-contain rounded-[var(--radius-sm,4px)] bg-white"
              alt={img.name || 'preview'}
            />
          ))}
      </div>
      {files
        .filter(
          (f) =>
            f.isImage === false ||
            f.type?.startsWith('text/') ||
            f.name?.endsWith('.tex') ||
            f.name?.endsWith('.txt')
        )
        .map((file, i) => (
          <div
            key={file.id || i}
            className="flex items-center gap-2 p-2 border border-[var(--color-border)] bg-[var(--color-surface)] rounded-[var(--radius-md,6px)] text-xs"
          >
            <FileText size={14} className="text-[var(--color-accent)] flex-shrink-0" />
            <span className="font-mono truncate flex-1">{file.name || 'document.txt'}</span>
            <span className="text-xs uppercase font-semibold text-[var(--color-text-faint)] px-1.5 py-0.5 rounded bg-[var(--color-surface-2)]">
              {file.name?.endsWith('.tex') ? 'LaTeX' : 'Text'}
            </span>
          </div>
        ))}
    </div>
  );
};

import {
  Source,
  Sources,
  SourcesContent,
  SourcesTrigger,
} from '@/components/ai-elements/sources';
import { isSelfReferentialProseGithubUrl } from '@/lib/sourceLinks';

/**
 * The rows an answer was built from, folded under `Used N sources`.
 *
 * Only what the server stored travels here: a display id, a title and a path.
 * There is no fetch on open — a source is a link to a page the member can
 * already read, not a preview of someone else's work.
 */
export default function SourcesFold({ sources = [], open, onToggle }) {
  const rows = (Array.isArray(sources) ? sources : [])
    .filter((source) => !isSelfReferentialProseGithubUrl(source?.path || source?.url));
  if (!rows.length) return null;
  return (
    <Sources
      open={open}
      onOpenChange={(next) => {
        if (onToggle) onToggle(next);
      }}
      className="w-full"
    >
      <SourcesTrigger count={rows.length} />
      <SourcesContent>
        {rows.map((source, index) => (
          <Source
            key={`${source.label || source.title}-${index}`}
            href={source.path || undefined}
            label={source.label}
            title={source.title}
          />
        ))}
      </SourcesContent>
    </Sources>
  );
}

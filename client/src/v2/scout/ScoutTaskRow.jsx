import { useState } from 'react';
import { ArrowUpRight, ChevronRight, CircleAlert, CircleCheck, Loader2 } from 'lucide-react';
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/shadcn/trace';
import { citationLink } from './ScoutCitations.jsx';
import { toolActiveStep, toolErrorDetail, toolLabel } from './scoutToolTrace.js';

/** One AI Elements Task row for a Scout tool call, built on Trace. */
export default function ScoutTask({ call }) {
  const [open, setOpen] = useState();
  const running = call?.phase === 'start';
  const failed = !running && Boolean(call?.error);
  const status = running ? 'running' : failed ? 'error' : undefined;
  const links = Array.isArray(call?.links) ? call.links : [];
  const chips = Array.isArray(call?.chips) ? call.chips : [];
  const metas = Array.isArray(call?.meta) ? call.meta : [];
  const detail = call?.detail || '';
  const scorecard = call?.scorecard && Array.isArray(call.scorecard.dimensions) && call.scorecard.dimensions.length
    ? call.scorecard
    : null;
  const activeStep = running ? toolActiveStep(call) : '';
  const errorDetail = failed ? String(call?.errorDetail ?? toolErrorDetail(call)) : '';
  const hasNested = Boolean(activeStep || links.length || chips.length || metas.length || detail || scorecard || errorDetail);
  const title = call?.stepTitle || toolLabel(call);
  const row = (
    <>
      <TraceIcon>
        {running ? <Loader2 className="scout-spin" /> : failed ? <CircleAlert /> : <CircleCheck />}
      </TraceIcon>
      <TraceTitle title={title}>{title}</TraceTitle>
      {failed ? <span className="scout-task__status">failed</span> : null}
    </>
  );
  const taskAttrs = {
    'data-scout': 'task',
    'data-tool': call?.toolName || 'tool',
    'data-phase': running ? 'start' : 'end',
    'data-error': failed ? 'true' : undefined,
  };
  if (!hasNested) {
    return <TraceLine {...taskAttrs} status={status}>{row}</TraceLine>;
  }
  return (
    <TraceCollapsible {...taskAttrs} open={open ?? running} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>
        <TraceLine status={status}>{row}</TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <Trace>
          {activeStep ? (
            <TraceLine status="running">
              <TraceTitle title={activeStep}>{activeStep}</TraceTitle>
            </TraceLine>
          ) : null}
          {links.map((link, index) => {
            const href = citationLink(link.href) || '#';
            const external = /^https?:\/\//i.test(href);
            const linkTitle = String(link.title || '').replace(/\s+/g, ' ').trim();
            const shortTitle = linkTitle.length > 58 ? `${linkTitle.slice(0, 57).trimEnd()}…` : linkTitle;
            const fixLink = /\/fix(?:[?#]|$)/i.test(href);
            const linkLabel = fixLink && link.label
              ? (/^Fix\b/i.test(link.label) ? link.label : `Fix ${link.label}`)
              : link.label;
            const text = fixLink && linkLabel
              ? linkLabel
              : (shortTitle && linkLabel && shortTitle !== linkLabel
                ? `${shortTitle} | ${linkLabel}`
                : (shortTitle || linkLabel || href));
            return (
              <a key={`${href}-${index}`} href={href} title={text}
                target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>
                <TraceLine>
                  <TraceTitle>{text}</TraceTitle>
                  <TraceIcon className="scout-task__linkIcon">
                    {external ? <ArrowUpRight /> : <ChevronRight />}
                  </TraceIcon>
                </TraceLine>
              </a>
            );
          })}
          {chips.length ? (
            <div className="scout-task__chips">
              {chips.map((chip, index) => <span key={`${chip}-${index}`} className="scout-task__chip">{chip}</span>)}
            </div>
          ) : null}
          {!links.length ? metas.map((meta, index) => (
            <TraceLine key={`${meta}-${index}`}><TraceTitle>{meta}</TraceTitle></TraceLine>
          )) : null}
          {detail ? <TraceLine><TraceTitle>{detail}</TraceTitle></TraceLine> : null}
          {scorecard ? (
            <div className="scout-scorecard">
              {Number.isFinite(scorecard.overallScore) ? (
                <div className="scout-scorecard__overall">
                  <span>Overall {scorecard.overallScore}/{scorecard.overallMaxScore || 5}</span>
                  {scorecard.overallBand ? <span className="scout-scorecard__band">{scorecard.overallBand}</span> : null}
                </div>
              ) : null}
              <ul className="scout-scorecard__list">
                {scorecard.dimensions.map((dimension) => (
                  <li key={dimension.id || dimension.name} className="scout-scorecard__item">
                    <div className="scout-scorecard__row">
                      <span className="scout-scorecard__name">{dimension.name}</span>
                      <span className="scout-scorecard__score">{dimension.score}/{dimension.maxScore}</span>
                    </div>
                    <p className="scout-scorecard__evidence">{dimension.evidence}</p>
                  </li>
                ))}
              </ul>
              {scorecard.humanTestSolversNote ? (
                <p className="scout-scorecard__note">{scorecard.humanTestSolversNote}</p>
              ) : null}
            </div>
          ) : null}
          {errorDetail ? <span className="scout-task__error">{errorDetail}</span> : null}
        </Trace>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  InlineCitation,
  InlineCitationCard,
  InlineCitationCardBody,
  InlineCitationCardTrigger,
  InlineCitationCarousel,
  InlineCitationCarouselContent,
  InlineCitationCarouselHeader,
  InlineCitationCarouselIndex,
  InlineCitationCarouselItem,
  InlineCitationCarouselNext,
  InlineCitationCarouselPrev,
  InlineCitationQuote,
  InlineCitationSource,
  InlineCitationText,
} from '../components/ai-elements/inline-citation.jsx';

afterEach(() => {
  cleanup();
});

describe('Inline Citation', () => {
  it('opens a hover card on keyboard focus with a source link and new-tab note', async () => {
    render(
      <InlineCitation>
        <InlineCitationText>Next.js optimizes images</InlineCitationText>
        <InlineCitationCard>
          <InlineCitationCardTrigger sources={['https://www.nextjs.org/docs']} />
          <InlineCitationCardBody>
            <InlineCitationSource
              title="Image Component"
              url="https://nextjs.org/docs"
              description="Automatic sizing and modern formats."
            />
          </InlineCitationCardBody>
        </InlineCitationCard>
      </InlineCitation>
    );

    const trigger = screen.getByRole('button', { name: 'nextjs.org' });
    expect(trigger.getAttribute('data-slot')).toBe('inline-citation-trigger');
    expect(trigger.className).toContain('h-5');
    expect(trigger.className).not.toContain('h-6');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.focus(trigger);
    await waitFor(() => expect(screen.getByText('Image Component')).toBeTruthy());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const link = screen.getByRole('link', { name: /nextjs\.org/ });
    expect(trigger.getAttribute('aria-controls')).toBe(link.closest('[data-slot="inline-citation-card"]').id);
    expect(link.getAttribute('href')).toBe('https://nextjs.org/docs');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.textContent).toContain('(opens in a new tab)');
    expect(screen.getByText('Automatic sizing and modern formats.')).toBeTruthy();
  });

  it('moves focus into the source link with the keyboard and closes on Escape', async () => {
    render(
      <InlineCitationCard>
        <InlineCitationCardTrigger sources={['https://nextjs.org/docs']} aria-label="Source 1: nextjs.org" />
        <InlineCitationCardBody>
          <InlineCitationSource title="Image Component" url="https://nextjs.org/docs" />
        </InlineCitationCardBody>
      </InlineCitationCard>
    );
    const trigger = screen.getByRole('button', { name: 'Source 1: nextjs.org' });
    trigger.focus();
    await waitFor(() => expect(screen.getByText('Image Component')).toBeTruthy());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const link = await screen.findByRole('link', { name: /nextjs\.org/ });
    await waitFor(() => expect(document.activeElement).toBe(link));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Image Component')).toBeNull());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows a source count when one citation holds several sources', () => {
    render(
      <InlineCitationCard>
        <InlineCitationCardTrigger
          sources={['https://nextjs.org/docs', 'https://example.com/docs']}
        />
        <InlineCitationCardBody>
          <InlineCitationSource title="Docs" url="https://nextjs.org/docs" />
        </InlineCitationCardBody>
      </InlineCitationCard>
    );
    expect(screen.getByRole('button', { name: 'nextjs.org +1' })).toBeTruthy();
  });

  it('keeps internal problem source links in the same tab for the preview popup', () => {
    render(
      <>
        <InlineCitationSource
          title="Combinatorics problem"
          url="/problem/JL-0003"
          label="JL-0003"
          description="A geometric sequence problem."
        />
        <InlineCitationSource
          title="Second combinatorics problem"
          url={`${window.location.origin}/problem/JL-0004`}
          label="JL-0004"
        />
      </>
    );
    const link = screen.getByRole('link', { name: /JL-0003/ });
    expect(link.getAttribute('href')).toBe('/problem/JL-0003');
    expect(link.getAttribute('target')).toBeNull();
    expect(link.getAttribute('rel')).toBeNull();
    expect(link.textContent).toContain('(opens problem preview)');
    expect(link.textContent).not.toContain('(opens in a new tab)');
    const absolute = screen.getByRole('link', { name: /JL-0004/ });
    expect(absolute.getAttribute('href')).toBe(`${window.location.origin}/problem/JL-0004`);
    expect(absolute.getAttribute('target')).toBeNull();
    expect(absolute.getAttribute('rel')).toBeNull();
    expect(absolute.textContent).toContain('(opens problem preview)');
  });

  it('does not make a link for an unsafe source URL and renders quotes', () => {
    render(
      <>
        <InlineCitationSource title="Unsafe" url="javascript:alert(1)" label="Bad" />
        <InlineCitationQuote>Quoted source text</InlineCitationQuote>
      </>
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Bad')).toBeTruthy();
    expect(screen.getByText('Quoted source text').tagName).toBe('BLOCKQUOTE');
  });

  it('moves through carousel items with its previous and next buttons', async () => {
    render(
      <InlineCitationCarousel>
        <InlineCitationCarouselHeader>
          <InlineCitationCarouselPrev />
          <InlineCitationCarouselIndex />
          <InlineCitationCarouselNext />
        </InlineCitationCarouselHeader>
        <InlineCitationCarouselContent>
          <InlineCitationCarouselItem>First source</InlineCitationCarouselItem>
          <InlineCitationCarouselItem>Second source</InlineCitationCarouselItem>
        </InlineCitationCarouselContent>
      </InlineCitationCarousel>
    );

    await waitFor(() => expect(screen.getByText('1/2')).toBeTruthy());
    const prev = screen.getByRole('button', { name: 'Previous source' });
    const next = screen.getByRole('button', { name: 'Next source' });
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);

    expect(screen.getByText('First source').closest('[data-slot="inline-citation-carousel-item"]').getAttribute('aria-hidden')).toBeNull();
    expect(screen.getByText('Second source').closest('[data-slot="inline-citation-carousel-item"]').getAttribute('aria-hidden')).toBe('true');

    fireEvent.click(next);
    expect(screen.getByText('2/2')).toBeTruthy();
    expect(next.disabled).toBe(true);
    expect(prev.disabled).toBe(false);
    expect(screen.getByText('First source').closest('[data-slot="inline-citation-carousel-item"]').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('Second source').closest('[data-slot="inline-citation-carousel-item"]').getAttribute('aria-hidden')).toBeNull();

    fireEvent.click(prev);
    expect(screen.getByText('1/2')).toBeTruthy();
  });
});

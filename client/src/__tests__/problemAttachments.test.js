import { describe, it, expect } from 'vitest';
import { parseEmbeddedAttachments, serializeWithAttachments } from '../utils/problemAttachments.jsx';

describe('problemAttachments', () => {
  it('extracts embedded image and file attachments from latex and solution', () => {
    const latex = 'Find the area of triangle $ABC$.\n\n![Diagram](data:image/png;base64,iVBORw0KGgoAAA)';
    const solution = 'By Pythagoras, $c = 5$.\n\n[Attachment: proof.tex](data:text/x-tex;base64,XA==)';

    const { cleanLatex, cleanSolution, images } = parseEmbeddedAttachments(latex, solution);

    expect(cleanLatex).toBe('Find the area of triangle $ABC$.');
    expect(cleanSolution).toBe('By Pythagoras, $c = 5$.');
    expect(images).toHaveLength(2);

    expect(images[0]).toMatchObject({
      name: 'Diagram',
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAA',
      destination: 'problem',
      isImage: true,
    });

    expect(images[1]).toMatchObject({
      name: 'proof.tex',
      dataUrl: 'data:text/x-tex;base64,XA==',
      destination: 'solution',
      isImage: false,
    });
  });

  it('re-serializes attachments cleanly with markdown syntax', () => {
    const text = 'Clean statement.';
    const images = [
      {
        id: '1',
        name: 'Fig1',
        dataUrl: 'data:image/png;base64,123',
        destination: 'problem',
        isImage: true,
      },
      {
        id: '2',
        name: 'notes.txt',
        dataUrl: 'data:text/plain;base64,456',
        destination: 'problem',
        isImage: false,
      },
      {
        id: '3',
        name: 'sol.png',
        dataUrl: 'data:image/png;base64,789',
        destination: 'solution',
        isImage: true,
      },
    ];

    const serializedProblem = serializeWithAttachments(text, images, 'problem');
    expect(serializedProblem).toBe('Clean statement.\n\n![Fig1](data:image/png;base64,123)\n[Attachment: notes.txt](data:text/plain;base64,456)');

    const serializedSolution = serializeWithAttachments('Clean solution.', images, 'solution');
    expect(serializedSolution).toBe('Clean solution.\n\n![sol.png](data:image/png;base64,789)');
  });

  it('handles moving an attachment between problem and solution', () => {
    const latex = 'Problem with image.\n\n![Square](data:image/png;base64,AAA)';
    const solution = 'Solution text.';

    const { cleanLatex, cleanSolution, images } = parseEmbeddedAttachments(latex, solution);
    expect(images[0].destination).toBe('problem');

    // Move attachment from problem to solution
    const movedImages = images.map((img) => ({ ...img, destination: 'solution' }));

    const newLatex = serializeWithAttachments(cleanLatex, movedImages, 'problem');
    const newSolution = serializeWithAttachments(cleanSolution, movedImages, 'solution');

    expect(newLatex).toBe('Problem with image.');
    expect(newSolution).toBe('Solution text.\n\n![Square](data:image/png;base64,AAA)');
  });

  it('handles removing an attachment', () => {
    const latex = 'Problem with image.\n\n![Square](data:image/png;base64,AAA)';
    const solution = 'Solution text.';

    const { cleanLatex, cleanSolution, images } = parseEmbeddedAttachments(latex, solution);
    expect(images).toHaveLength(1);

    // Remove attachment
    const remainingImages = [];

    const newLatex = serializeWithAttachments(cleanLatex, remainingImages, 'problem');
    expect(newLatex).toBe('Problem with image.');
  });

  it('parses and serializes custom image width, alignment, and position attributes', () => {
    const latex = 'Problem statement.\n\n![Graph A|w=50|align=left|pos=above](data:image/png;base64,AAA)';
    const solution = 'Solution text.\n\n![Proof Fig|w=75|align=right|pos=below](data:image/png;base64,BBB)';

    const { cleanLatex, cleanSolution, images } = parseEmbeddedAttachments(latex, solution);
    expect(cleanLatex).toBe('Problem statement.');
    expect(cleanSolution).toBe('Solution text.');
    expect(images).toHaveLength(2);

    expect(images[0]).toMatchObject({
      name: 'Graph A',
      width: 50,
      align: 'left',
      position: 'above',
      destination: 'problem',
    });

    expect(images[1]).toMatchObject({
      name: 'Proof Fig',
      width: 75,
      align: 'right',
      position: 'below',
      destination: 'solution',
    });

    const reSerializedProblem = serializeWithAttachments(cleanLatex, images, 'problem');
    expect(reSerializedProblem).toContain('![Graph A|w=50|align=left|pos=above](data:image/png;base64,AAA)');
    expect(reSerializedProblem.startsWith('![Graph A')).toBe(true);

    const reSerializedSolution = serializeWithAttachments(cleanSolution, images, 'solution');
    expect(reSerializedSolution).toContain('![Proof Fig|w=75|align=right](data:image/png;base64,BBB)');
  });
});

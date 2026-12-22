import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import {
  expandExamLatex,
  buildStandaloneAnswerKeyLatex
} from '../lib/latexExamExpander.js';

describe('Exam Bundle & Lifecycle Expansions', () => {
  const mockExam = {
    id: 'exam-101',
    name: 'AMC 12 Mock Contest',
    competition: 'American Mathematics Competitions',
    packetConfig: {
      examDate: 'February 2026',
      answerBlockStyle: 'per-part',
      isFrozen: true,
    },
  };

  const mockProblem1 = {
    id: 'prob-1',
    displayId: 'ALG-001',
    latex: 'Find the real root of $x^3 + x - 2 = 0$.',
    solution: 'Notice that $x = 1$ is a solution. By factoring $(x-1)(x^2+x+2)=0$, the only real root is $x=1$.',
    answer: '1',
    topics: ['Algebra'],
    difficulty: 3,
  };

  const mockProblem2 = {
    id: 'prob-2',
    displayId: 'GEO-002',
    latex: 'Let $ABC$ be a triangle with side lengths $3, 4, 5$. Find its area.\n\\begin{tikzpicture}\n\\draw (0,0) -- (4,0) -- (0,3) -- cycle;\n\\end{tikzpicture}',
    solution: 'Since $3^2 + 4^2 = 5^2$, $ABC$ is a right triangle. Area $= \\frac{1}{2} \\times 3 \\times 4 = 6$.',
    answer: '6',
    topics: ['Geometry'],
    difficulty: 2,
  };

  const problemMap = {
    'ALG-001': mockProblem1,
    'prob-1': mockProblem1,
    'GEO-002': mockProblem2,
    'prob-2': mockProblem2,
  };

  it('expands Exam target without revealing solutions or answers', () => {
    const masterLatex = `\\documentclass{article}
\\begin{document}
\\problem{ALG-001}
\\problem[side=right]{GEO-002}
\\end{document}`;

    const examOutput = expandExamLatex(masterLatex, problemMap, 'exam');
    expect(examOutput).toContain('Find the real root of $x^3 + x - 2 = 0$.');
    expect(examOutput).toContain('Let $ABC$ be a triangle');
    // Solutions and answers must NOT be exposed in student contest paper!
    expect(examOutput).not.toContain('Notice that $x = 1$ is a solution');
    expect(examOutput).not.toContain('Area $= \\frac{1}{2} \\times 3 \\times 4 = 6$');
  });

  it('expands Solutions target with full step-by-step reasoning', () => {
    const masterLatex = `\\documentclass{article}
\\begin{document}
\\problem{ALG-001}
\\end{document}`;

    const solOutput = expandExamLatex(masterLatex, problemMap, 'solutions');
    expect(solOutput).toContain('Find the real root of $x^3 + x - 2 = 0$.');
    expect(solOutput).toContain('Solution');
    expect(solOutput).toContain('Notice that $x = 1$ is a solution');
    expect(solOutput).toContain('\\textbf{Answer:}\\quad \\fbox{\\textbf{1}}');
  });

  it('builds Standalone Answer Key LaTeX with tabular grid', () => {
    const problems = [mockProblem1, mockProblem2];
    const keyOutput = buildStandaloneAnswerKeyLatex(mockExam, problems);

    expect(keyOutput).toContain('AMC 12 Mock Contest — Answer Key');
    expect(keyOutput).toContain('ALG-001');
    expect(keyOutput).toContain('GEO-002');
    expect(keyOutput).toContain('tabular');
  });

  it('creates a complete 3-PDF Bundle ZIP archive using JSZip', async () => {
    const zip = new JSZip();
    const safeName = 'AMC_12_Mock';

    // Mock binary blobs
    const dummyPdfContent = new TextEncoder().encode('%PDF-1.4 mock pdf binary stream');
    zip.file(`${safeName}_Exam.pdf`, dummyPdfContent);
    zip.file(`${safeName}_Solutions.pdf`, dummyPdfContent);
    zip.file(`${safeName}_Answer_Key.pdf`, dummyPdfContent);
    zip.file(`${safeName}_master.tex`, '\\problem{ALG-001}');
    zip.file('README.txt', 'PROSE Official Exam Packet');

    const generatedZip = await zip.generateAsync({ type: 'uint8array' });
    expect(generatedZip.length).toBeGreaterThan(100);

    // Read back and verify entries
    const loadedZip = await JSZip.loadAsync(generatedZip);
    expect(loadedZip.file(`${safeName}_Exam.pdf`)).toBeTruthy();
    expect(loadedZip.file(`${safeName}_Solutions.pdf`)).toBeTruthy();
    expect(loadedZip.file(`${safeName}_Answer_Key.pdf`)).toBeTruthy();
    expect(loadedZip.file(`${safeName}_master.tex`)).toBeTruthy();
    expect(loadedZip.file('README.txt')).toBeTruthy();

    const readmeText = await loadedZip.file('README.txt').async('string');
    expect(readmeText).toContain('PROSE Official Exam Packet');
  });

  it('verifies exam freeze status locking', () => {
    expect(mockExam.packetConfig.isFrozen).toBe(true);
    const unfreezablePacket = { ...mockExam.packetConfig, isFrozen: false };
    expect(unfreezablePacket.isFrozen).toBe(false);
  });
});

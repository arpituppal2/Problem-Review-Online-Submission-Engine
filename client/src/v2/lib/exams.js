/* Keep the assembly reference in the preamble of every generated paper: it is
   the one place a director will look before editing the source. The second
   brace is the whole printed label, not a prefix, so arbitrary round formats
   (1., 1), 1.a, Definition 1, Example, Proof) are all just text. */
export const EXAM_ASSEMBLY_HELP = [
  String.raw`% ── PROSE Exam Assembly ───────────────────────────────────────────────────`,
  String.raw`% PROSE expands these tokens during compilation; they are not ordinary macros.`,
  String.raw`% Do not edit the \providecommand above to change numbering. Label each token.`,
  String.raw`%`,
  String.raw`%   \problem{ID}                 latest problem, auto-labelled P[1], P[2], ...`,
  String.raw`%   \problem{ID}{1.a}            print exactly this label instead`,
  String.raw`%   \problem{ID}{Definition 1}   labels may be words`,
  String.raw`%   \problem*{ID}                print no label`,
  String.raw`%   \problem[points=5]{ID}       append (5 pts)`,
  String.raw`%   \problem[points=5]{ID}{1.a}  custom label plus points`,
  String.raw`%   \problem[label=1.a]{ID}      same label, written as an option`,
  String.raw`%   \problem{ID@v3}              pin saved version 3; omit @vN for latest`,
  String.raw`%   \problem{}                   leave an empty placeholder slot`,
  String.raw`%`,
  String.raw`% There is no separate prefix setting: the second brace is the whole label.`,
  String.raw`% Labels: {1.} {1)} {1.a} {6.b.A} {Definition 1} {Example} {Proof}`,
  String.raw`% Literal # needs escaping, e.g. {\#.} or {\#)}. Escape specials: \# \% \&.`,
  String.raw`% Diagram layout: [side=right|left, scale=0.8, align=center].`,
  String.raw`% Images: upload PNG/JPEG/PDF from the file tree, then Insert into document.`,
  String.raw`% Insert adds \includegraphics[width=0.5\textwidth]{name}; adjust the width freely.`,
  String.raw`% TikZ/tikzcd can be typed directly in any .tex file.`,
  String.raw`% \answer{ID} and \solution{ID} companion files use the same grammar.`,
  String.raw`% ──────────────────────────────────────────────────────────────────────────`,
];

export const BLANK_EXAM_LATEX = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\usepackage{geometry}',
  '\\geometry{margin=1in}',
  '\\providecommand{\\problem}[1]{\\par\\vspace{1.5em}\\noindent\\textbf{Problem #1.}\\par\\vspace{0.5em}}',
  '',
  ...EXAM_ASSEMBLY_HELP,
  '',
  '\\begin{document}',
  '',
  '% P1: insert problem token below (e.g. \\problem{ID} or click from Problem Bank)',
  '\\problem{}',
  '',
  '\\end{document}',
].join('\n');

export const PROBLEM_SHORT_NAMES = {
  'AU-0014': 'System',
  'CP-0031': 'Incircle',
  'AU-0012': 'Frog',
  'RM-0008': 'Three divisors',
  'SA-0041': 'Remainder',
  'EB-0019': 'Roots',
  'DR-0033': 'Diophantine',
  'ALG-0042': 'Twelve cards',
  'CP-0055': 'Lattice',
  'ML-0027': 'Tangent',
};

export const EXAM_STATUS = {
  Draft: { label: 'Drafting', short: 'Draft', dot: 'muted' },
  Review: { label: 'In review', dot: 'accent' },
  InReview: { label: 'In review', dot: 'accent' },
  Published: { label: 'Published', dot: 'ok' },
  Archived: { label: 'Archived', dot: 'muted' },
};

export const EXAM_PRIORITIES = [
  { value: 'None', label: 'No priority', tone: 'muted' },
  { value: 'Low', label: 'Low', tone: 'muted' },
  { value: 'Medium', label: 'Medium', tone: 'warn' },
  { value: 'High', label: 'High', tone: 'accent' },
  { value: 'Urgent', label: 'Urgent', tone: 'bad' },
];

export function priorityMeta(value) {
  return EXAM_PRIORITIES.find((entry) => entry.value === value) || EXAM_PRIORITIES[0];
}

export function formatExamDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/* Readiness is derived, never stored: the same slot count the builder shows is
   the source of truth, so an exam cannot claim it is ready while slots are
   empty. Published and archived papers read as complete. */
export function examReadiness(exam = {}) {
  const total = slotCount(exam);
  const placed = Math.min(total, Math.max(0, Number(placedCount(exam)) || 0));
  const percent = total ? Math.round((placed / total) * 100) : 0;
  const lifecycle = exam.lifecycle || 'Draft';
  const published = lifecycle === 'Published';
  const archived = lifecycle === 'Archived';
  const target = exam.targetDate ? new Date(exam.targetDate) : null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const overdue = Boolean(target && !Number.isNaN(target.getTime()) && target < today && !published && !archived);

  let health = { label: 'Planning', tone: 'muted', detail: 'No problems placed yet' };
  if (archived) {
    health = { label: 'Archived', tone: 'muted', detail: 'Retained for reference' };
  } else if (published || percent === 100) {
    health = { label: published ? 'Complete' : 'Ready', tone: 'ok', detail: `${placed} of ${total} slots filled` };
  } else if (overdue) {
    health = { label: 'At risk', tone: 'bad', detail: 'Target date has passed' };
  } else if (percent >= 75) {
    health = { label: 'Nearly ready', tone: 'accent', detail: `${total - placed} slots remaining` };
  } else if (placed > 0) {
    health = { label: 'In progress', tone: 'warn', detail: `${total - placed} slots remaining` };
  }

  return {
    total,
    placed,
    percent: published ? 100 : percent,
    open: Math.max(0, total - placed),
    overdue,
    health,
  };
}

export const DEMO_PROBLEMS = [
  { code: 'AU-0014', title: 'Two weights $a$ and $b$ satisfy $3a + 2b = 31$ and $a + 2b = 13$. Find $a^{2} + 3ab - b$.', topic: 'Algebra', answer: '133', difficulty: 6 },
  { code: 'CP-0031', title: 'In $\\triangle ABC$, $AB = 13$, $AC = 14$, and $BC = 15$. The incircle touches $BC$ at $X$. Find $BX$.', topic: 'Geometry', answer: '7', difficulty: 6 },
  { code: 'AU-0012', title: 'A frog starts at 0 and jumps $+1$ or $+2$. How many ways can it reach 10?', topic: 'Combinatorics', answer: '89', difficulty: 4 },
  { code: 'RM-0008', title: 'Let $N$ be the number of positive integers $n \\le 50$ with exactly three positive divisors. Find $N$.', topic: 'Number theory', answer: '4', difficulty: 5 },
  { code: 'SA-0041', title: 'Find the remainder when $2^{20} + 1$ is divided by 41.', topic: 'Algebra', answer: '2', difficulty: 3 },
  { code: 'EB-0019', title: 'A square and a triangle share side 6. Find the area of the triangle.', topic: 'Geometry', answer: '9', difficulty: 4 },
  { code: null, title: '', topic: '', answer: '', difficulty: 0 },
  { code: 'DR-0033', title: 'Twelve cards, and no suit is missing. Find the number of hands.', topic: 'Algebra', answer: '—', difficulty: 7 },
  { code: 'ALG-0042', title: 'Find the sum of the roots of $x^{2} - 7x + 11 = 0$.', topic: 'Geometry', answer: '7', difficulty: 5 },
  { code: 'CP-0055', title: 'Positive integers $n \\le 50$ with exactly three divisors. Find $N$.', topic: 'Combinatorics', answer: '4', difficulty: 6 },
];

// Test-solve has its own ten-problem fixture: the editor keeps an empty slot
// to show the unplaced state, while the solver always receives a full packet.
export const TESTSOLVE_PROBLEMS = [
  DEMO_PROBLEMS[0],
  DEMO_PROBLEMS[1],
  DEMO_PROBLEMS[2],
  { ...DEMO_PROBLEMS[3], code: 'CP-0055' },
  DEMO_PROBLEMS[4],
  DEMO_PROBLEMS[5],
  { code: 'RM-0008', title: 'Positive integers $(x,y)$ satisfy $x^{2} + y^{2} = 5xy - 9$. Find $x + y$.', topic: 'Number theory', answer: '3', difficulty: 7 },
  { ...DEMO_PROBLEMS[7], code: 'DR-0014' },
  { code: 'CP-0009', title: 'Lattice points on $x^{2} + y^{2} = 25$. How many are there?', topic: 'Number theory', answer: '12', difficulty: 8 },
  { code: 'ML-0027', title: 'The tangent at $A$ meets $BC$ at $P$. Find $PB$.', topic: 'Geometry', answer: '—', difficulty: 8 },
];

export const TESTSOLVE_NAMES = [
  'System', 'Incircle', 'Frog', 'Three divisors', 'Remainder',
  'Roots', 'Diophantine', 'Twelve cards', 'Lattice', 'Tangent',
];

export const DEMO_EXAM = {
  id: 'e1',
  name: 'Riverside Open 2026 Individual',
  competition: 'Riverside Open',
  roundName: 'Individual',
  roundType: 'Individual',
  lifecycle: 'Draft',
  isLocked: false,
  sections: [{ name: 'Main Round', slotCount: 10 }],
  assignedCount: 9,
  updatedAt: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
  packetConfig: {
    examDate: 'March 14, 2026',
    masterLatex: examLatex('Riverside Open 2026 Individual', DEMO_PROBLEMS, true),
  },
  examProblemAssignments: DEMO_PROBLEMS.map((p, index) => ({
    id: `a${index}`,
    sectionIndex: 0,
    slotIndex: index,
    problemId: p.code ? `p${index}` : null,
    problem: p.code ? { displayId: p.code, latex: p.title, answer: p.answer, topics: [p.topic], difficulty: p.difficulty } : null,
  })),
};

export const EXAM_ROWS = [
  DEMO_EXAM,
  {
    ...DEMO_EXAM,
    id: 'e2',
    name: 'Riverside Open 2026 Team',
    roundName: 'Team',
    roundType: 'Team',
    lifecycle: 'Review',
    sections: [{ name: 'Main Round', slotCount: 10 }],
    assignedCount: 10,
    updatedAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  },
  {
    ...DEMO_EXAM,
    id: 'e3',
    name: 'Riverside Open 2026 Guts',
    roundName: 'Guts',
    roundType: 'Guts',
    lifecycle: 'Draft',
    isLocked: true,
    sections: [{ name: 'Main Round', slotCount: 27 }],
    assignedCount: 27,
    updatedAt: new Date('2026-10-18T12:00:00Z').toISOString(),
  },
  {
    ...DEMO_EXAM,
    id: 'e4',
    name: 'Fall Practice Set',
    roundName: 'Practice',
    roundType: 'Practice',
    lifecycle: 'Published',
    sections: [{ name: 'Main Round', slotCount: 12 }],
    assignedCount: 6,
    updatedAt: new Date('2026-10-04T12:00:00Z').toISOString(),
  },
];

export function examLatex(name = 'New exam', problems = DEMO_PROBLEMS, complete = true, options = {}) {
  const withCover = options.cover !== false;
  const cleanName =
    String(name || 'Competition Exam')
      .replace(/^.*?(?:20\d\d)\s+/, '')
      .replace(/^[—–-]\s*/, '') || name;
  const org = options.competition || options.organization || 'Tournament Exam';

  const lines = [
    '\\documentclass[11pt]{article}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{geometry}',
    '\\geometry{margin=1in}',
    '\\providecommand{\\problem}[1]{\\par\\vspace{1.5em}\\noindent\\textbf{Problem #1.}\\par\\vspace{0.5em}}',
    '',
    ...EXAM_ASSEMBLY_HELP,
    '',
    `\\title{${name}}`,
    '\\date{}',
    '',
    '\\begin{document}',
  ];

  if (withCover) {
    lines.push(
      '\\begin{titlepage}',
      '\\centering',
      '\\vspace*{1.5cm}',
      `{\\Large\\scshape ${org}}\\par`,
      '\\vspace{0.8cm}',
      `{\\huge\\bfseries ${cleanName}}\\par`,
      '\\vspace{0.5cm}',
      '{\\large 60 Minutes \\quad \\textbar \\quad Individual Round}\\par',
      '\\vspace{1.8cm}',
      '\\begin{flushleft}',
      '\\textbf{Student Name:} \\hrulefill\\\\\\vspace{0.8cm}',
      '\\textbf{School / Team:} \\hrulefill\\\\\\vspace{0.8cm}',
      '\\textbf{Student ID:} \\underline{\\hspace{4cm}} \\hfill \\textbf{Desk \\#:} \\underline{\\hspace{2.5cm}}\\\\',
      '\\end{flushleft}',
      '\\vspace{1.5cm}',
      '\\begin{center}',
      '\\fbox{\\begin{minipage}{0.92\\textwidth}',
      '\\vspace{0.2cm}',
      '\\textbf{Official Tournament Instructions:}\\par\\vspace{0.2cm}',
      '\\begin{enumerate}',
      '  \\item Do not open this booklet until instructed to begin by the proctor.',
      '  \\item Calculators, computing devices, and notes are strictly prohibited.',
      '  \\item All answers must be written in exact, simplified form unless specified.',
      '  \\item Record all final answers on the official response sheet before time expires.',
      '\\end{enumerate}',
      '\\vspace{0.2cm}',
      '\\end{minipage}}',
      '\\end{center}',
      '\\vfill',
      '\\end{titlepage}',
      '\\newpage',
      '\\setcounter{page}{1}'
    );
  } else {
    lines.push('\\maketitle', '', '\\noindent\\textbf{Instructions.}', 'No calculators. Answers in exact form.', '');
  }

  lines.push('');

  problems.forEach((p, index) => {
    if (p.code) lines.push(`\\problem{${p.code}}`);
    else if (complete) lines.push('', `% P${index + 1}: insert problem token below (e.g. \\problem{${p.suggestedCode || 'ID'}} or click from bank)`);
  });
  lines.push('', '\\end{document}');
  return lines.join('\n');
}

export function slotCount(exam) {
  if (Array.isArray(exam?.sections) && exam.sections.length) {
    return exam.sections.reduce((sum, section) => sum + (Number(section.slotCount) || 0), 0) || 10;
  }
  return Number(exam?.questionsPerSet) || 10;
}

export function placedCount(exam) {
  return (
    exam?.assignedCount ??
    exam?.slotsFilled ??
    exam?.filledSlots ??
    (Array.isArray(exam?.examProblemAssignments) ? exam.examProblemAssignments.length : 0)
  );
}

export function normalizeExam(exam = {}) {
  const total = slotCount(exam);
  const placed = placedCount(exam);
  const priority = priorityMeta(exam.priority);
  // Lifecycle is the source of truth for status. A frozen exam version is a
  // separate editing concern; labelling it "Locked" made a Draft exam look
  // finished and disagreed with the lifecycle actions beside it.
  const status = EXAM_STATUS[exam.lifecycle] || EXAM_STATUS.Draft;
  const readiness = examReadiness(exam);
  const declaredLeadIds = Array.isArray(exam.leadIds)
    ? [...new Set(exam.leadIds.filter(Boolean).map(String))]
    : null;
  const listedLeads = Array.isArray(exam.leads)
    ? exam.leads.filter(Boolean)
    : null;
  let leads = listedLeads || (exam.lead ? [exam.lead] : []);
  if (declaredLeadIds && !listedLeads) {
    leads = leads.filter((lead) => declaredLeadIds.includes(String(lead.id)));
  }
  const leadIds =
    declaredLeadIds ||
    [...new Set([...leads.map((lead) => lead.id), exam.leadId].filter(Boolean).map(String))];
  return {
    ...exam,
    id: exam.id || exam.displayId,
    name: exam.name || exam.title || 'Untitled exam',
    round: exam.roundName || exam.roundType || 'Individual',
    total,
    placed,
    priority: priority.value,
    priorityLabel: priority.label,
    priorityTone: priority.tone,
    lead: leads[0] || null,
    leads,
    leadIds,
    leadId: leadIds[0] || null,
    targetDate: exam.targetDate || null,
    targetLabel: formatExamDate(exam.targetDate),
    readiness,
    health: readiness.health,
    status,
    dateLabel: shortDate(exam.packetConfig?.examDate || exam.examDate),
    updatedLabel: relativeTime(exam.updatedAt),
  };
}

function shortDate(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isFinite(parsed.getTime())) {
    return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return String(value).replace(/,\s*\d{4}$/, '');
}

export function relativeTime(value) {
  if (!value) return '—';
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 30) return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/* The paper's sets, in order. A Guts round is several sections of three;
   treating the exam as one long list hid every set after the first. */
export function sectionLayout(exam) {
  const sections = Array.isArray(exam?.sections) ? exam.sections.filter(Boolean) : [];
  if (!sections.length) {
    return [{ index: 0, name: '', slotCount: Number(exam?.questionsPerSet) || 10 }];
  }
  const total = sections.reduce((sum, section) => sum + (Number(section.slotCount) || 0), 0);
  if (!total) {
    return [{ index: 0, name: sections[0]?.name || '', slotCount: 10 }];
  }
  return sections.map((section, index) => ({
    index,
    name: section?.name || '',
    slotCount: Number(section.slotCount) || 0,
  }));
}

export function assignmentSlots(exam) {
  const assignments = exam?.examProblemAssignments || exam?.assignments || [];
  const slots = [];
  sectionLayout(exam).forEach((section) => {
    for (let slotIndex = 0; slotIndex < section.slotCount; slotIndex += 1) {
      const assignment = assignments.find(
        (row) =>
          Number(row.slotIndex) === slotIndex &&
          (Number(row.sectionIndex) || 0) === section.index,
      );
      // A slot is the version the paper pinned, never the live record. Falling
      // back to `problem` first meant an author's later edit silently changed a
      // paper that claimed to be pinned.
      const problem = assignment?.pinnedContent || assignment?.problem || null;
      const elo = Number(problem?.eloRating ?? problem?.rating ?? problem?.combinedElo);
      slots.push({
        index: slots.length,
        number: slots.length + 1,
        sectionIndex: section.index,
        sectionName: section.name,
        slotIndex,
        assignmentId: assignment?.id || null,
        code: problem?.displayId || problem?.id || assignment?.problem?.displayId || null,
        title: problem?.latex || problem?.title || problem?.oneLine || '',
        topic: Array.isArray(problem?.topics) ? problem.topics[0] : '',
        answer: problem?.answer || '',
        difficulty: Number(problem?.difficulty) || 0,
        elo: Number.isFinite(elo) && elo > 0 ? elo : null,
        version: assignment?.pinnedVersion ?? assignment?.pinnedRevision?.version ?? null,
        problemId: assignment?.problemId || null,
      });
    }
  });
  return slots;
}

/* Slots whose pinned revision is behind the bank. A slot with no assignment
   (an empty placeholder) can never drift. */
export function slotsNeedingRepin(exam, slots) {
  const driftMap = exam?.driftMap || {};
  return (slots || []).filter(
    (slot) => slot?.assignmentId && slot?.problemId && driftMap[slot.problemId]
  );
}

/* Materialize the revision a paper was assembled from. A bare `\\problem{ID}`
   follows the latest revision while editing; the instant a paper is printed or
   exported, every bare token becomes `\\problem{ID@vN}` so the artifact can be
   reproduced after the bank moves on. Tokens that already carry a revision are
   left exactly as the author wrote them. */
export function freezeProblemTokens(latex = '', slots = []) {
  const versionByCode = new Map();
  (slots || []).forEach((slot) => {
    if (slot?.code && slot?.version != null) {
      versionByCode.set(String(slot.code).toLowerCase(), slot.version);
    }
  });
  if (!versionByCode.size) return String(latex || '');

  return String(latex || '').replace(
    /([\\/](?:problem|answer|solution))(\[[^\]]*\])?\{([a-zA-Z0-9_-]+)\}(?:\{([^{}]*)\})?/g,
    (full, command, options = '', id, number) => {
      const version = versionByCode.get(String(id).toLowerCase());
      if (version == null) return full;
      const printed = number != null ? `{${number}}` : '';
      return `${command}${options}{${id}@v${version}}${printed}`;
    }
  );
}

/* Stable, cheap fingerprint of a document. Used to decide whether the PDF
   already rendered for this exam still matches the source, so reopening the
   builder does not recompile an unchanged paper. */
export function sourceSignature(text = '') {
  const value = String(text || '');
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return `${(hash >>> 0).toString(16)}-${value.length}`;
}

export function displayProblemName(problem, index) {
  if (problem?.code && PROBLEM_SHORT_NAMES[problem.code]) return PROBLEM_SHORT_NAMES[problem.code];
  if (problem?.topic && problem.topic !== '—') return problem.topic;
  if (problem?.title) return shortProblem(problem.title, 22);
  const fallback = ['System', 'Incircle', 'Frog', 'Three divisors', 'Remainder', 'Roots', 'Diophantine', 'Twelve cards', 'Lattice', 'Tangent'];
  return fallback[index] || `Problem ${index + 1}`;
}

export function shortProblem(text, max = 46) {
  const plain = String(text || '')
    .replace(/\$[^$]*\$/g, '…')
    .replace(/\\[a-z]+\{?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain || 'Untitled';
}

export function problemLabel(problem, index) {
  if (problem?.code) return problem.code;
  return `P${index + 1}`;
}

export function initials(name = '') {
  return String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || '??';
}

export const SEED_MEMBERS = [
  { id: 'u2', name: 'Akilan Paramasivam', initials: 'AP', wrote: 1 },
  { id: 'u3', name: 'Chloe Park', initials: 'CP', wrote: 2 },
  { id: 'u4', name: 'David Reyes', initials: 'DR', wrote: 0 },
  { id: 'u5', name: 'Ethan Brooks', initials: 'EB', wrote: 0 },
  { id: 'u6', name: 'Maya Lin', initials: 'ML', wrote: 1 },
  { id: 'u7', name: 'Rohan Mehta', initials: 'RM', wrote: 0 },
  { id: 'u8', name: 'Sofia Alvarez', initials: 'SA', wrote: 0 },
];

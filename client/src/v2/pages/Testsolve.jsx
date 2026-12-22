import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Flag,
  Star,
  X,
} from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import LatexEditor from '../../components/latex/LatexEditor.jsx';
import KatexRenderer from '../../components/KatexRenderer.jsx';
import { previewStatement } from '../../lib/latexPreview.js';
import Header from '../shell/Header.jsx';
import ExamEditor from './ExamEditor.jsx';
import {
  DEMO_EXAM,
  DEMO_PROBLEMS,
  assignmentSlots,
  initials,
  normalizeExam,
  TESTSOLVE_PROBLEMS,
} from '../lib/exams.js';
import './Exams.css';

const ISSUE_TAGS = ['Ambiguous', 'Too easy', 'Too hard', 'Typo', 'Known problem'];

const DEMO_SAMPLE_PROBLEM = TESTSOLVE_PROBLEMS[0];

/* The demo should open a paper, not a password gate. This session is local:
   one sample problem, no start request, and no real attempt consumed. */
function createDemoSampleSession(examId, exam) {
  return {
    sessionId: `demo-sample-${examId}`,
    examId,
    problems: [{
      problemId: DEMO_SAMPLE_PROBLEM.code,
      sectionIndex: 0,
      slotIndex: 0,
      index: 0,
      title: DEMO_SAMPLE_PROBLEM.title,
    }],
    timeLimit: 45,
    startedAt: new Date().toISOString(),
    testName: exam?.name || 'Demo test-solve',
    isDemoSample: true,
  };
}

const RESULT_PANE_KEY = 'prose_testsolve_results_pane';
const RESULT_PANE_MIN = 320;
const RESULT_PANE_MAX = 640;
const RESULT_PANE_DEFAULT = 390;

const DEMO_RESULT_PEOPLE = [
  { name: 'Chloe Park', initials: 'CP' },
  { name: 'David Reyes', initials: 'DR' },
  { name: 'Maya Lin', initials: 'ML' },
  { name: 'Rohan Mehta', initials: 'RM' },
];

const demoResponse = (score, timeMinutes, answer, comment = '', tags = []) => ({
  score,
  timeMinutes,
  answer,
  comment,
  tags,
  flagged: tags.length > 0,
});

/* Demo responses are per problem and per solver. Every score is one of
   0, .25, .5, .75 or 1, and every row total below is computed from them. */
const DEMO_RESULT_ROWS = [
  {
    code: 'AU-0014', statement: TESTSOLVE_PROBLEMS[0].title, rating: 1547,
    responses: [
      demoResponse(1, 3, '133', 'Subtract the equations to get $a=9$, then $b=2$.'),
      demoResponse(1, 4, '133', 'Subtracted first; the arithmetic is clean.'),
      demoResponse(0.75, 5, '133', 'Dropped a factor in the final expansion.'),
      demoResponse(1, 2, '133'),
    ],
  },
  {
    code: 'ML-0021', statement: TESTSOLVE_PROBLEMS[1].title, rating: 1684,
    responses: [
      demoResponse(1, 5, '5', 'Used $BX=s-b$ after finding the semiperimeter.'),
      demoResponse(1, 6, '5'),
      demoResponse(1, 7, '5', 'The incircle contact lengths are consistent.'),
      demoResponse(0.5, 4, '5', 'Wrong semiperimeter at the end.'),
    ],
  },
  {
    code: 'AU-0012', statement: TESTSOLVE_PROBLEMS[2].title, rating: 1438,
    responses: [
      demoResponse(1, 4, '89', 'Counted the last two jumps separately.'),
      demoResponse(1, 3, '89'),
      demoResponse(1, 4, '89'),
      demoResponse(1, 3, '89'),
    ],
  },
  {
    code: 'CP-0055', statement: TESTSOLVE_PROBLEMS[3].title, rating: 1586,
    responses: [
      demoResponse(1, 6, '4', 'The divisors come in pairs except for the square.'),
      demoResponse(1, 5, '4'),
      demoResponse(0.25, 8, '5', 'I included 1. It has one divisor, not three.', ['Ambiguous']),
      demoResponse(1, 4, '4'),
    ],
  },
  {
    code: 'SA-0004', statement: TESTSOLVE_PROBLEMS[4].title, rating: 1703,
    responses: [
      demoResponse(1, 7, '2', 'Reduced the exponent modulo $5$ and $8$.'),
      demoResponse(1, 6, '2'),
      demoResponse(1, 8, '2'),
      demoResponse(1, 5, '2', 'Straight computation modulo $41$.'),
    ],
  },
  {
    code: 'AP-0007', statement: DEMO_PROBLEMS[8].title, rating: 1329,
    responses: [
      demoResponse(1, 2, '7', 'By Vieta, the sum is $-b/a$.', ['Typo']),
      demoResponse(1, 3, '7'),
      demoResponse(1, 4, '7'),
      demoResponse(0.5, 3, '7', 'Briefly forgot that the root sum is positive.'),
    ],
  },
  {
    code: 'RM-0008', statement: TESTSOLVE_PROBLEMS[6].title, rating: 1874,
    responses: [
      demoResponse(0.5, 11, '3', 'I can bound the solutions but cannot rule out the last pair.', ['Too hard']),
      demoResponse(0.75, 9, '3', 'One case missing from the factorization.'),
      demoResponse(0.5, 12, '3', 'The substitution loses a solution.', ['Too hard']),
      demoResponse(0.5, 10, '3'),
    ],
  },
  {
    code: 'DR-0014', statement: TESTSOLVE_PROBLEMS[7].title, rating: 1591,
    responses: [
      demoResponse(1, 8, '2704', 'Counted the complement and subtracted.'),
      demoResponse(0.5, 8, '2704', 'Assumed every suit appears at least once.', ['Ambiguous']),
      demoResponse(1, 10, '2704', 'This is a known problem from last year.', ['Known problem']),
      demoResponse(0.25, 11, '2704', 'Misread “no suit is missing”.', ['Ambiguous']),
    ],
  },
  {
    code: 'CP-0009', statement: TESTSOLVE_PROBLEMS[8].title, rating: 1456,
    responses: [
      demoResponse(1, 5, '12', 'Four points on each axis and on the circle.'),
      demoResponse(1, 4, '12'),
      demoResponse(1, 6, '12'),
      demoResponse(1, 5, '12'),
    ],
  },
  {
    code: 'ML-0027', statement: TESTSOLVE_PROBLEMS[9].title, rating: 1638,
    responses: [
      demoResponse(0.75, 9, '4', 'The tangent length looks off by one.'),
      demoResponse(0.5, 8, '4', 'Used the secant theorem with the wrong segment.', ['Too hard']),
      demoResponse(0.5, 10, '4', 'The diagram is not enough to fix the configuration.'),
      demoResponse(0.25, 9, '4'),
    ],
  },
];

const median = (values) => {
  const rows = (values || []).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!rows.length) return null;
  const middle = Math.floor(rows.length / 2);
  return rows.length % 2 ? rows[middle] : (rows[middle - 1] + rows[middle]) / 2;
};

const readResultPaneWidth = () => {
  if (typeof window === 'undefined') return RESULT_PANE_DEFAULT;
  try {
    const stored = Number(window.localStorage.getItem(RESULT_PANE_KEY));
    if (Number.isFinite(stored) && stored > 0) {
      return Math.min(RESULT_PANE_MAX, Math.max(RESULT_PANE_MIN, stored));
    }
  } catch {
    // Persistence is optional; the default width still works.
  }
  return RESULT_PANE_DEFAULT;
};

const clampResultPaneWidth = (value, containerWidth) => {
  const roomForList = 360;
  const available = Number.isFinite(containerWidth) && containerWidth > 0
    ? containerWidth
    : RESULT_PANE_MAX + roomForList;
  const max = Math.max(
    RESULT_PANE_MIN,
    Math.min(RESULT_PANE_MAX, Math.max(0, available - roomForList))
  );
  return Math.round(Math.min(max, Math.max(RESULT_PANE_MIN, value)) * 100) / 100;
};

const formatResultTime = (value) => {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? `${value}m` : `${value.toFixed(1)}m`;
};

const formatResultScore = (value) => {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
};

const resultScoreLabel = (score) => {
  if (!Number.isFinite(score)) return 'Not graded';
  if (score === 1) return 'Correct';
  if (score > 0) return 'Partial';
  return 'Incorrect';
};

const responseOutcome = (response, hasScores) => {
  const score = response?.score;
  if (hasScores && typeof score === 'number' && Number.isFinite(score)) {
    return score === 1 ? 'correct' : score > 0 ? 'partial' : 'wrong';
  }
  return String(response?.answer || '').trim() || response?.hasResponse ? 'answered' : 'empty';
};

function summarizeResultRow(row, index) {
  const responses = Array.isArray(row?.responses) ? row.responses : [];
  const scores = responses
    .map((response) => response?.score)
    .filter((score) => typeof score === 'number' && Number.isFinite(score));
  const scoreTotal = Math.round(scores.reduce((sum, score) => sum + score, 0) * 100) / 100;
  const answeredCount = responses.filter((response) => String(response?.answer || '').trim()).length;
  const solvedCount = scores.filter((score) => score === 1).length;
  const countKind = row?.countKind === 'answered' ? 'answered' : 'solved';
  const issueTags = [...new Set(
    responses.flatMap((response) => (Array.isArray(response?.tags) ? response.tags : []))
  )];
  return {
    ...row,
    index,
    label: row?.label || row?.code || `Q${index + 1}`,
    title: row?.title || row?.statement || '',
    responses,
    answeredCount,
    solvedCount,
    countKind,
    countLabel: countKind === 'answered' ? 'Answered' : 'Solved',
    countText: `${countKind === 'answered' ? answeredCount : solvedCount}/${responses.length}`,
    scoreTotal,
    scoreMax: scores.length,
    medianTime: median(
      responses
        .map((response) => response?.timeMinutes)
        .filter((value) => typeof value === 'number' && Number.isFinite(value))
    ),
    flaggedCount: responses.filter(
      (response) => response?.flagged || (Array.isArray(response?.tags) && response.tags.length)
    ).length,
    issueTags,
  };
}

const DEMO_RESULT_MODEL = DEMO_RESULT_ROWS.map((row, index) => summarizeResultRow({
  ...row,
  label: row.code,
  title: row.statement,
  countKind: 'solved',
  responses: (row.responses || []).map((response, solverIndex) => ({
    ...response,
    ...DEMO_RESULT_PEOPLE[solverIndex],
  })),
}, index));

function buildRealResultRows(result) {
  const sessions = Array.isArray(result?.sessions) ? result.sessions : [];
  const sourceSlots = Array.isArray(result?.slots) && result.slots.length
    ? result.slots
    : (Array.isArray(result?.test?.examProblemAssignments) ? result.test.examProblemAssignments : [])
        .map((assignment, index) => ({
          ...assignment,
          label: assignment?.problem?.displayId || `Q${index + 1}`,
          latex: assignment?.problem?.latex || '',
        }));

  return sourceSlots.map((slot, index) => {
    const slotIndex = slot?.slotIndex ?? index;
    const sectionIndex = slot?.sectionIndex ?? 0;
    const responses = sessions.map((session, solverIndex) => {
      const allResponses = session?.problemResponses || session?.responses || [];
      const response = (Array.isArray(allResponses) ? allResponses : []).find((item) => {
        if (Number(item?.slotIndex) !== Number(slotIndex)) return false;
        return item?.sectionIndex == null || Number(item.sectionIndex) === Number(sectionIndex);
      });
      const name = session?.solverName?.trim() || session?.user?.name || `Solver ${solverIndex + 1}`;
      return {
        name,
        initials: initials(name),
        score: null,
        answer: response?.answer || '',
        workArea: response?.workArea || '',
        comment: response?.comment || '',
        tags: Array.isArray(response?.issueTags) ? response.issueTags : [],
        flagged: Boolean(response?.flagged),
        timeMinutes: Number.isFinite(Number(response?.timeMinutes)) ? Number(response.timeMinutes) : null,
        hasResponse: Boolean(response),
      };
    });
    return summarizeResultRow({
      code: slot?.label || slot?.problem?.displayId || slot?.code || `Q${index + 1}`,
      label: slot?.label || `Q${index + 1}`,
      title: slot?.latex || slot?.problem?.latex || '',
      rating: null,
      countKind: 'answered',
      responses,
    }, index);
  });
}

const MEMBER_ROLE_LABELS = {
  prose_manager: 'P.R.O.S.E. Manager',
  admin: 'Director',
  director: 'Director',
  owner: 'Owner',
  reviewer: 'Reviewer',
  contributor: 'Writer',
  writer: 'Writer',
  member: 'Writer',
  newbie: 'Newbie',
};

const memberRoleLabel = (role) => {
  const key = String(role || '').trim().toLowerCase();
  if (MEMBER_ROLE_LABELS[key]) return MEMBER_ROLE_LABELS[key];
  return key.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
};

const DEMO_WORKSPACE_MEMBERS = [
  { id: 'u1', name: 'Akilan Paramasivam', initials: 'AP', wrote: 0, role: 'Writer' },
  { id: 'u2', name: 'Chloe Park', initials: 'CP', wrote: 2, role: 'Writer' },
  { id: 'u3', name: 'David Reyes', initials: 'DR', wrote: 0, role: 'Writer' },
  { id: 'u4', name: 'Ethan Brooks', initials: 'EB', wrote: 0, role: 'Writer' },
  { id: 'u5', name: 'Maya Lin', initials: 'ML', wrote: 1, role: 'Writer' },
  { id: 'u6', name: 'Rohan Mehta', initials: 'RM', wrote: 0, role: 'Writer' },
  { id: 'u7', name: 'Sofia Alvarez', initials: 'SA', wrote: 0, role: 'Writer' },
];

function resolveMode(pathname, params) {
  if (params.get('view') === 'submitted') return 'submitted';
  if (params.get('view') === 'preview') return 'preview';
  if (pathname.endsWith('/results') || params.get('view') === 'results') return 'results';
  if (params.get('invite') === '1' || params.get('view') === 'invite' || params.get('mode') === 'invite') return 'invite';
  if (params.get('view') === 'overall' || params.get('mode') === 'overall') return 'overall';
  return 'take';
}

function memberName(member) {
  return (
    member.name ||
    member.displayName ||
    [member.firstName, member.lastName].filter(Boolean).join(' ') ||
    member.email ||
    'Member'
  );
}

function useExam(examId, isDemo) {
  const [exam, setExam] = useState(() => isDemo ? DEMO_EXAM : null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    if (!examId || examId === 'new') {
      setLoading(false);
      return undefined;
    }
    api
      .get(`/exams/${examId}`)
      .then(({ data }) => {
        if (cancelled || !data) return;
        setExam(normalizeExam(data));
      })
      .catch(() => { if (!cancelled && !isDemo) setExam(null); })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [examId, isDemo]);

  return { exam, loading };
}

function InviteModal({ examId, exam, onClose }) {
  const { isDemo } = useDemo() || {};
  const [members, setMembers] = useState(() => (isDemo ? DEMO_WORKSPACE_MEMBERS : []));
  const [selected, setSelected] = useState({});
  const [minutes, setMinutes] = useState(exam?.timeLimit || 60);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get(`/exams/${examId}/testsolve/config`)
      .then(({ data }) => {
        if (cancelled) return;
        setPassword(String(data?.password || ''));
        if (Number(data?.timeLimit) > 0) setMinutes(Number(data.timeLimit));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [examId]);

  useEffect(() => {
    let cancelled = false;
    api
      .get('/workspace/roster')
      .then(({ data }) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : data?.members || data?.users || [];
        const rows = list.map((member) => ({
          id: member.userId || member.id,
          name: memberName(member.user || member),
          email: member.email || member.user?.email,
          initials: member.initials || initials(memberName(member.user || member)),
          wrote: Number(member.acceptedProblemCount ?? member.wrote ?? 0),
          role: memberRoleLabel(member.role),
        }));
        if (!rows.length && isDemo) {
          setMembers(DEMO_WORKSPACE_MEMBERS);
        } else {
          setMembers(rows);
        }
        setSelected({});
      })
      .catch(() => {
        if (!cancelled) {
          if (isDemo) {
            setMembers(DEMO_WORKSPACE_MEMBERS);
          } else {
            setError("Couldn't load workspace members. Please try again.");
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isDemo]);

  const toggle = (id) => setSelected((current) => ({ ...current, [id]: !current[id] }));
  const userIds = Object.entries(selected).filter(([, on]) => on).map(([id]) => id);

  const createInvite = async () => {
    if (!userIds.length) {
      setError('Choose at least one test-solver.');
      return;
    }
    if (!Number(minutes)) {
      setError('Set a time limit in minutes.');
      return;
    }
    const examPassword = password.trim();
    if (!examPassword) {
      setError('Set an exam password.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post(`/exams/${examId}/testsolve/invite`, {
        userIds,
        timeLimit: Number(minutes),
        password: examPassword,
      });
      setCreated(data);
    } catch (err) {
      setError(err.response?.data?.error?.message || err.response?.data?.error || 'Could not create the invites.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="v2-exam-modal-scrim" role="dialog" aria-modal="true" aria-labelledby="testsolve-invite-title">
      <div className="v2-exam-invite">
        <div className="v2-exam-invite__head">
          <div>
            <h2 id="testsolve-invite-title">Test-solve</h2>
          </div>
          <button type="button" className="ib" aria-label="Close invite dialog" onClick={onClose}>
            <X size={16} strokeWidth={1.6} />
          </button>
        </div>

        {created ? (
          <div className="v2-exam-invite__success">
            <div className="okline">
              <Check size={16} strokeWidth={1.8} />
              <span>Invites sent.</span>
            </div>
            <div className="v2-exam-invite__foot">
              <span className="note" />
              <button type="button" className="btn primary" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <h3>People</h3>
            <div className="v2-exam-invite__people">
              {members.map((member) => (
                <label className="v2-exam-invite__person" key={member.id}>
                  <input type="checkbox" checked={Boolean(selected[member.id])} onChange={() => toggle(member.id)} />
                  <span className="name">
                    {member.name}
                    {member.wrote > 0 ? <em>wrote {member.wrote} problem{member.wrote === 1 ? '' : 's'}</em> : null}
                  </span>
                  {member.role ? <span className="role">{member.role}</span> : null}
                </label>
              ))}
            </div>
            <label className="v2-exam-invite__time">
              <span>Time limit</span>
              <span className="field">
                <input
                  type="number"
                  min={1}
                  value={minutes}
                  onChange={(event) => setMinutes(event.target.value)}
                  aria-label="Time limit in minutes"
                />
                <span>minutes</span>
              </span>
            </label>
            <label className="v2-exam-invite__time v2-exam-invite__password">
              <span>Exam password</span>
              <span className="field">
                <input
                  type="text"
                  value={password}
                  maxLength={64}
                  autoComplete="off"
                  placeholder="Set a password"
                  onChange={(event) => setPassword(event.target.value)}
                  aria-label="Exam password"
                />
              </span>
            </label>
            {error ? <p className="v2-exam-invite__error" role="alert">{error}</p> : null}
            <div className="v2-exam-invite__foot">
              <span className="note" />
              <button type="button" className="ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="btn primary" onClick={createInvite} disabled={busy || !userIds.length}>
                {busy ? 'Creating…' : 'Send invites'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function TakeMode({ examId, exam, problems, seedProblem, responses, setResponses, remaining, onProblemTime, flushTimeRef }) {
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const [active, setActive] = useState(() => Math.min(Math.max(Number(seedProblem) || 1, 1), Math.max(problems.length, 1)) - 1);
  useEffect(() => {
    setActive(Math.min(Math.max(Number(seedProblem) || 1, 1), Math.max(problems.length, 1)) - 1);
  }, [seedProblem, problems.length]);

  const onProblemTimeRef = useRef(onProblemTime);
  onProblemTimeRef.current = onProblemTime;
  useEffect(() => {
    const run = { index: active, startedAt: Date.now() };
    const flush = (restart) => {
      if (run.startedAt == null) return;
      const elapsed = (Date.now() - run.startedAt) / 1000;
      if (Number.isFinite(elapsed) && elapsed > 0) onProblemTimeRef.current?.(run.index, elapsed);
      run.startedAt = restart ? Date.now() : null;
    };
    if (flushTimeRef) flushTimeRef.current = () => flush(true);
    return () => {
      flush(false);
      if (flushTimeRef) flushTimeRef.current = null;
    };
  }, [active, flushTimeRef]);

  const problem = problems[active] || problems[0];
  const response = responses[active] || { workArea: '', answer: '', comment: '', issueTags: [] };

  const patch = (partial) => {
    setResponses((current) => ({ ...current, [active]: { workArea: '', answer: '', comment: '', issueTags: [], ...current[active], ...partial } }));
  };

  const toggleTag = (tag) => {
    const tags = new Set(response.issueTags || []);
    if (tags.has(tag)) tags.delete(tag);
    else tags.add(tag);
    patch({ issueTags: [...tags] });
  };

  const clearFlag = () => patch({ issueTags: [] });

  const goTo = (index) => {
    const next = Math.min(Math.max(index, 0), problems.length - 1);
    setActive(next);
    setSearchParams((params) => {
      params.set('problem', String(next + 1));
      return params;
    });
  };

  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');
  const flagged = (response.issueTags || []).length > 0;

  return (
    <>
      <Header
        className="v2-exam-header"
        crumbs={
          <>
            <Link to={`/exams/${examId}`} className="crumb">
              {exam?.name || 'Exam'}
            </Link>
            <span className="sep">·</span>
            <b>Test-solve</b>
          </>
        }
        right={
          <>
            <span className="v2-exam-take__timer" aria-label={`${mm} minutes ${ss} seconds remaining`}>
              <Clock size={13} strokeWidth={1.6} /> {mm}:{ss} left
            </span>
            <button type="button" className="btn primary" onClick={() => navigate(`/exams/${examId}/testsolve?view=overall`)}>
              Submit test-solve
            </button>
          </>
        }
      />
      <div className="v2-exam-take">
        <div className="v2-exam-take__body">
          <div className="v2-exam-take__meta">
            Problem {active + 1} of {problems.length}
          </div>
          <h1 className="v2-exam-take__problem">
            <KatexRenderer latex={problem?.title || problem?.statement || 'Untitled problem'} />
          </h1>

          <div className="v2-exam-take__label">Your work</div>
          <div className="v2-exam-work">
            <LatexEditor
              value={response.workArea}
              onChange={(value) => patch({ workArea: value })}
              label={`Work for problem ${active + 1}`}
              placeholder="Show your reasoning. LaTeX is supported."
              minHeight={104}
            />
          </div>

          <div className="v2-exam-answer">
            <label htmlFor="testsolve-answer">Answer</label>
            <input
              id="testsolve-answer"
              value={response.answer}
              onChange={(event) => patch({ answer: event.target.value })}
              placeholder="Exact answer"
              autoComplete="off"
            />
          </div>

          <div className="v2-exam-flags">
            <span>
              <Star size={14} strokeWidth={1.6} /> Flag an issue
            </span>
            {ISSUE_TAGS.map((tag) => {
              const on = (response.issueTags || []).includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  className={`v2-exam-flag${on ? ' on' : ''}`}
                  aria-pressed={on}
                  onClick={() => toggleTag(tag)}
                >
                  {tag}
                </button>
              );
            })}
            {flagged ? (
              <button type="button" className="v2-exam-flag clear" onClick={clearFlag}>
                Clear
              </button>
            ) : null}
          </div>

          <p className="v2-exam-flag-help">Optional. Leave clear if nothing is wrong.</p>
          <input
            className="v2-exam-comment"
            value={response.comment}
            onChange={(event) => patch({ comment: event.target.value })}
            placeholder="What was unclear? (optional)"
            aria-label="Comment about this problem"
          />

          <div className="v2-exam-pager">
            <button type="button" aria-label="Previous problem" onClick={() => goTo(active - 1)} disabled={active === 0}>
              <ArrowLeft size={16} strokeWidth={1.6} />
            </button>
            <span>
              {active + 1} / {problems.length}
            </span>
            <button type="button" aria-label="Next problem" onClick={() => goTo(active + 1)} disabled={active === problems.length - 1}>
              <ArrowRight size={16} strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function PreviewMode({ examId, exam, seedProblem }) {
  const [, setSearchParams] = useSearchParams();
  const problems = useMemo(
    () => assignmentSlots(exam).filter((slot) => String(slot?.title || '').trim()),
    [exam]
  );
  const [active, setActive] = useState(() =>
    Math.min(Math.max(Number(seedProblem) || 1, 1), Math.max(problems.length, 1)) - 1
  );

  useEffect(() => {
    if (active > problems.length - 1) setActive(Math.max(0, problems.length - 1));
  }, [active, problems.length]);

  const problem = problems[active];
  const goTo = (index) => {
    if (!problems.length) return;
    const next = Math.min(Math.max(index, 0), problems.length - 1);
    setActive(next);
    setSearchParams((params) => {
      params.set('problem', String(next + 1));
      return params;
    }, { replace: true });
  };

  return (
    <>
      <Header
        crumbs={
          <>
            <Link to={`/exams/${examId}`} className="crumb">
              {exam?.name || 'Exam'}
            </Link>
            <span className="sep">·</span>
            <b>Test-solve preview</b>
          </>
        }
        right={
          <span className="v2-exam-take__timer">
            <Eye size={13} strokeWidth={1.6} /> Preview only
          </span>
        }
      />
      <div className="v2-exam-take">
        <div className="v2-exam-take__body">
          <div className="v2-exam-take__meta">
            Problem {Math.min(active + 1, Math.max(problems.length, 1))} of {problems.length}
            {problem?.code ? <span className="v2-exam-preview-mode__code">{problem.code}</span> : null}
          </div>
          <div className="v2-exam-take__problem">
            {problem ? (
              <KatexRenderer latex={problem.title} block />
            ) : (
              <p className="v2-exam-muted">No problems are placed in this paper yet.</p>
            )}
          </div>
          <p className="v2-exam-preview-mode__note">Preview only. No attempt is started or saved.</p>
          <div className="v2-exam-pager">
            <button type="button" aria-label="Previous problem" onClick={() => goTo(active - 1)} disabled={active <= 0 || !problems.length}>
              <ArrowLeft size={16} strokeWidth={1.6} />
            </button>
            <span>{problems.length ? `${active + 1} / ${problems.length}` : '0 / 0'}</span>
            <button type="button" aria-label="Next problem" onClick={() => goTo(active + 1)} disabled={active >= problems.length - 1 || !problems.length}>
              <ArrowRight size={16} strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function OverallMode({ examId, exam, notes, setNotes, rating, setRating, submit, busy }) {

  return (
    <>
      <Header
        crumbs={
          <>
            <Link to={`/exams/${examId}`} className="crumb">
              {exam?.name || 'Exam'}
            </Link>
            <span className="sep">·</span>
            <b>Test-solve</b>
          </>
        }
        right={
          <>
            <button type="button" className="btn primary" onClick={submit} disabled={busy}>
              {busy ? 'Submitting…' : 'Submit test-solve'}
            </button>
          </>
        }
      />
      <div className="v2-exam-overall">
        <label>
          General comments
          <textarea
            rows={3}
            value={notes.general}
            onChange={(event) => setNotes({ ...notes, general: event.target.value })}
            placeholder="How does the packet read as a whole?"
          />
        </label>
        <label>
          Difficulty notes
          <textarea
            rows={2}
            value={notes.difficulty}
            onChange={(event) => setNotes({ ...notes, difficulty: event.target.value })}
            placeholder="Which rounds ramp too fast or too slowly?"
          />
        </label>
        <label>
          Technique notes
          <textarea
            rows={2}
            value={notes.technique}
            onChange={(event) => setNotes({ ...notes, technique: event.target.value })}
            placeholder="What is overrepresented or missing?"
          />
        </label>
        <label>
          Rework notes
          <textarea
            rows={2}
            value={notes.rework}
            onChange={(event) => setNotes({ ...notes, rework: event.target.value })}
            placeholder="Concrete changes before the next draft."
          />
        </label>

        <div className="v2-exam-overall__rating">
          <span>Overall</span>
          <div className="seg" role="group" aria-label="Overall verdict">
            {[
              ['ready', 'Ready'],
              ['needs_work', 'Needs work'],
              ['not_usable', 'Not usable'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={rating === value ? 'on' : ''}
                aria-pressed={rating === value}
                onClick={() => setRating(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function ResultsMode({ examId, exam, isDemo }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (isDemo) return undefined;
    let cancelled = false;
    api.get(`/testsolve/results/${encodeURIComponent(examId)}`).then(({ data }) => {
      if (!cancelled) setResult(data);
    }).catch(() => {
      if (!cancelled) setError("Couldn't load test-solve results. Please try again.");
    });
    return () => { cancelled = true; };
  }, [examId, isDemo]);
  const rows = useMemo(() => {

    return result ? buildRealResultRows(result) : [];
  }, [result]);
  if (isDemo) return <ResultsView examId={examId} exam={exam} rows={DEMO_RESULT_MODEL} />;
  if (error) return <ResultsNotice examId={examId} exam={exam} message={error} role="alert" />;
  if (!result) return <ResultsNotice examId={examId} exam={exam} message="Loading results…" role="status" />;
  if (!rows.length) return <ResultsNotice examId={examId} exam={exam} message="No test-solve results yet." role="status" />;
  return <ResultsView examId={examId} exam={exam} rows={rows} />;
}

function ResultsNotice({ examId, exam, message, role = 'status' }) {
  return (
    <>
      <Header
        crumbs={
          <>
            <Link to={`/exams/${examId}`} className="crumb">
              {exam?.name || 'Exam'}
            </Link>
            <span className="sep">·</span>
            <b>Test-solve results</b>
          </>
        }
        right={
          <Link to={`/exams/${examId}`} className="ghost v2-hide-phone" style={{ textDecoration: 'none' }}>
            Close
          </Link>
        }
      />
      <div className="v2-exam-overall">
        <p role={role}>{message}</p>
      </div>
    </>
  );
}

function ResultsView({ examId, exam, rows }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = Number(searchParams.get('problem'));
  const [selected, setSelected] = useState(() =>
    Number.isFinite(requested) && requested >= 1 && requested <= rows.length ? requested - 1 : 0
  );
  const [activeSolver, setActiveSolver] = useState(0);
  const [segment, setSegment] = useState('problem');
  const [paneWidth, setPaneWidth] = useState(readResultPaneWidth);
  const [resizing, setResizing] = useState(false);
  const resultsRef = useRef(null);
  const asideRef = useRef(null);

  useEffect(() => {
    const host = resultsRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      setPaneWidth((current) => clampResultPaneWidth(current, entry.contentRect.width));
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const hasScores = rows.some((row) => row.scoreMax > 0);
  const hasRating = rows.some((row) => Number(row.rating) > 0);
  const solverRows = rows.find((row) => row.responses.length)?.responses || [];
  const issueTotal = rows.reduce((sum, row) => sum + row.flaggedCount, 0);
  const totalResponses = rows.reduce((sum, row) => sum + row.responses.length, 0);
  const completedAttempts = rows.reduce(
    (sum, row) => sum + (row.countKind === 'answered' ? row.answeredCount : row.solvedCount),
    0
  );
  const completion = totalResponses ? Math.round((completedAttempts / totalResponses) * 100) : 0;
  const flaggedProblems = rows.filter((row) => row.flaggedCount > 0).length;
  const current = Math.min(selected, Math.max(rows.length - 1, 0));

  useEffect(() => {
    if (selected !== current) setSelected(current);
  }, [current, selected]);

  useEffect(() => {
    const requestedProblem = Number(searchParams.get('problem'));
    if (!Number.isInteger(requestedProblem) || requestedProblem < 1 || requestedProblem > rows.length) return;
    setSelected(requestedProblem - 1);
  }, [searchParams, rows.length]);

  const rememberPaneWidth = (value, containerWidth) => {
    const next = clampResultPaneWidth(value, containerWidth);
    setPaneWidth(next);
    try {
      window.localStorage.setItem(RESULT_PANE_KEY, String(next));
    } catch {
      // Persistence is optional.
    }
  };

  const beginResize = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    const host = resultsRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width) return;
    event.preventDefault();
    event.currentTarget.focus?.();
    let latest = paneWidth;
    const widthFromPointer = (clientX) => clampResultPaneWidth(rect.right - clientX, rect.width);
    const move = (moveEvent) => {
      latest = widthFromPointer(moveEvent.clientX);
      setPaneWidth(latest);
    };
    const stop = () => {
      rememberPaneWidth(latest, rect.width);
      setResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    setResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const onResizerKeyDown = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home') return;
    event.preventDefault();
    if (event.key === 'Home') {
      rememberPaneWidth(RESULT_PANE_DEFAULT, resultsRef.current?.getBoundingClientRect().width);
      return;
    }
    rememberPaneWidth(
      paneWidth + (event.key === 'ArrowLeft' ? 16 : -16),
      resultsRef.current?.getBoundingClientRect().width
    );
  };

  const selectProblem = (index, solverIndex) => {
    if (!rows.length) return;
    const next = Math.min(Math.max(index, 0), rows.length - 1);
    setSelected(next);
    if (Number.isInteger(solverIndex)) setActiveSolver(solverIndex);
    setSearchParams((params) => {
      params.set('problem', String(next + 1));
      return params;
    }, { replace: true });
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 900px)')?.matches) {
      window.setTimeout(() => asideRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 0);
    }
  };

  const problemColumns = [
    '30px',
    'minmax(0, 1fr)',
    '82px',
    ...(hasScores ? ['112px'] : []),
    '70px',
    '144px',
    ...(hasRating ? ['64px'] : []),
  ].join(' ');
  const solverColumns = [
    '26px',
    'minmax(0, 1fr)',
    '112px',
    ...(hasScores ? ['86px'] : []),
    '58px',
    '128px',
  ].join(' ');

  return (
    <>
      <Header
        crumbs={
          <>
            <Link to={`/exams/${examId}`} className="crumb v2-hide-phone">
              {exam?.name || 'Exam'}
            </Link>
            <span className="sep v2-hide-phone">›</span>
            <b>
              <span className="v2-hide-phone">Test-solve </span>Results
            </b>
          </>
        }
        right={
          <>
            {solverRows.length ? (
              <div className="seg v2-exam-results__seg v2-hide-phone" role="group" aria-label="Results view">
                <button type="button" className={segment === 'problem' ? 'on' : ''} onClick={() => setSegment('problem')}>
                  By problem
                </button>
                <button type="button" className={segment === 'solver' ? 'on' : ''} onClick={() => setSegment('solver')}>
                  By solver
                </button>
              </div>
            ) : null}
            <Link to={`/exams/${examId}/testsolve?view=preview`} className="ghost v2-hide-phone" style={{ textDecoration: 'none' }}>
              Preview paper
            </Link>
            <Link to={`/exams/${examId}`} className="ghost v2-hide-phone" style={{ textDecoration: 'none' }}>
              Close
            </Link>
          </>
        }
      />
      <div
        className={`v2-exam-results${resizing ? ' is-resizing' : ''}`}
        ref={resultsRef}
        style={{ '--results-pane-width': `${paneWidth}px` }}
      >
        <div className="v2-exam-results__main">
          <div className="v2-exam-results__stats" aria-label="Results summary">
            <div className="v2-exam-results__stat">
              <b>{rows.length}</b>
              <span>Problems</span>
            </div>
            <div className="v2-exam-results__stat">
              <b>{solverRows.length}</b>
              <span>Solvers</span>
              <em>{totalResponses} attempts</em>
            </div>
            <div className="v2-exam-results__stat v2-exam-results__stat--meter">
              <b>{completion}%</b>
              <span>{hasScores ? 'Solved' : 'Answered'}</span>
              <em>{completedAttempts} of {totalResponses} attempts</em>
              <span className="v2-exam-results__meter" aria-hidden="true">
                <i style={{ width: `${completion}%` }} />
              </span>
            </div>
            <div className={`v2-exam-results__stat${issueTotal ? ' is-flagged' : ''}`}>
              <b>{issueTotal}</b>
              <span>Flagged</span>
              <em>across {flaggedProblems} {flaggedProblems === 1 ? 'problem' : 'problems'}</em>
            </div>
          </div>

          {segment === 'problem' ? (
            <ProblemResultsTable
              rows={rows}
              selected={current}
              columns={problemColumns}
              hasScores={hasScores}
              hasRating={hasRating}
              onSelect={selectProblem}
            />
          ) : (
            <SolverResultsTable
              rows={rows}
              selected={current}
              activeSolver={activeSolver}
              columns={solverColumns}
              hasScores={hasScores}
              onPickSolver={setActiveSolver}
              onSelect={selectProblem}
            />
          )}
        </div>

        <div
          className={`v2-exam-results__resizer${resizing ? ' is-resizing' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize problem detail"
          aria-valuemin={RESULT_PANE_MIN}
          aria-valuemax={RESULT_PANE_MAX}
          aria-valuenow={Math.round(paneWidth)}
          tabIndex={0}
          title="Drag to resize; double-click to reset"
          onPointerDown={beginResize}
          onKeyDown={onResizerKeyDown}
          onDoubleClick={() => rememberPaneWidth(RESULT_PANE_DEFAULT)}
        />

        <ResultInspector
          rows={rows}
          selected={current}
          activeSolver={activeSolver}
          setActiveSolver={setActiveSolver}
          onSelect={selectProblem}
          hasScores={hasScores}
          asideRef={asideRef}
        />
      </div>
    </>
  );
}

function ProblemResultsTable({ rows, selected, columns, hasScores, hasRating, onSelect }) {
  return (
    <>
      <div className="v2-exam-results__grid v2-exam-results__grid--head" data-results-view="problem" style={{ '--results-columns': columns }}>
        <span className="v2-exam-results__number">#</span>
        <span className="v2-exam-results__problem">Problem</span>
        <span className="v2-exam-results__count">{rows[0]?.countLabel || 'Solved'}</span>
        {hasScores ? <span className="v2-exam-results__score">Score</span> : null}
        <span className="v2-exam-results__median">Median</span>
        <span className="v2-exam-results__issues">Issues</span>
        {hasRating ? <span className="v2-exam-results__rating">Rating</span> : null}
      </div>
      {rows.map((item) => {
        const scoreWidth = item.scoreMax ? Math.round((item.scoreTotal / item.scoreMax) * 100) : 0;
        return (
          <button
            type="button"
            key={`${item.label}-${item.index}`}
            className={`v2-exam-results__grid v2-exam-results__row${selected === item.index ? ' on' : ''}`}
            data-results-view="problem"
            style={{ '--results-columns': columns }}
            onClick={() => onSelect(item.index)}
            aria-pressed={selected === item.index}
            aria-label={`Problem ${item.index + 1}, ${item.code}. ${item.countText} ${item.countLabel.toLowerCase()}. ${item.flaggedCount} flagged ${item.flaggedCount === 1 ? 'response' : 'responses'}.`}
          >
            <span className="v2-exam-results__number">{String(item.index + 1).padStart(2, '0')}</span>
            <span className="v2-exam-results__problem">
              <span className="code">{item.code}</span>
              <span className="statement">
                <KatexRenderer latex={previewStatement(item.title) || 'No problem is placed in this slot.'} preview />
              </span>
            </span>
            <span className="v2-exam-results__count">
              <span className="number">{item.countText}</span>
              {item.responses.length > 0 && item.responses.length <= 8 ? (
                <span className="v2-exam-results__pips" aria-hidden="true">
                  {item.responses.map((response, responseIndex) => (
                    <i key={`${response.name}-${responseIndex}`} data-outcome={responseOutcome(response, hasScores)} />
                  ))}
                </span>
              ) : null}
            </span>
            {hasScores ? (
              <span className="v2-exam-results__score" title={`${formatResultScore(item.scoreTotal)} of ${item.scoreMax}`}>
                <span className="number">{formatResultScore(item.scoreTotal)}<em>/{item.scoreMax}</em></span>
                <span className="v2-exam-results__bar" aria-hidden="true"><i style={{ width: `${scoreWidth}%` }} /></span>
              </span>
            ) : null}
            <span className="v2-exam-results__median">{formatResultTime(item.medianTime)}</span>
            <span
              className={`v2-exam-results__issues${item.flaggedCount ? ' is-flagged' : ''}`}
              title={item.issueTags.length ? item.issueTags.join(', ') : 'No issues reported'}
            >
              {item.flaggedCount ? (
                <>
                  <span className="v2-exam-results__flagcount">
                    <Flag size={11} strokeWidth={1.9} aria-hidden="true" />
                    {item.flaggedCount}
                  </span>
                  {item.issueTags[0] ? <em>{item.issueTags[0]}</em> : null}
                </>
              ) : <span className="v2-exam-results__clear">—</span>}
            </span>
            {hasRating ? <span className="v2-exam-results__rating">{item.rating ? Number(item.rating).toLocaleString('en-US') : '—'}</span> : null}
          </button>
        );
      })}
    </>
  );
}

function SolverResultsTable({ rows, selected, activeSolver, columns, hasScores, onPickSolver, onSelect }) {
  const people = rows.find((row) => row.responses.length)?.responses || [];
  const solverIndex = Math.min(Math.max(activeSolver, 0), Math.max(people.length - 1, 0));
  return (
    <>
      <div className="v2-exam-results__solverbar" role="tablist" aria-label="Solver responses">
        {people.map((person, index) => (
          <button
            type="button"
            role="tab"
            key={`${person.name}-${index}`}
            aria-selected={solverIndex === index}
            className={solverIndex === index ? 'on' : ''}
            onClick={() => onPickSolver(index)}
          >
            <span className="initials">{person.initials}</span>
            {person.name}
          </button>
        ))}
      </div>
      <div className="v2-exam-results__grid v2-exam-results__grid--head" data-results-view="solver" style={{ '--results-columns': columns }}>
        <span className="v2-exam-results__number">#</span>
        <span className="v2-exam-results__problem">Problem</span>
        <span className="v2-exam-results__answer">Answer</span>
        {hasScores ? <span className="v2-exam-results__result">Result</span> : null}
        <span className="v2-exam-results__median">Time</span>
        <span className="v2-exam-results__issues">Issues</span>
      </div>
      {rows.map((item) => {
        const response = item.responses[solverIndex] || {};
        const score = response.score;
        const hasScore = typeof score === 'number' && Number.isFinite(score);
        return (
          <button
            type="button"
            key={`${item.label}-${item.index}`}
            className={`v2-exam-results__grid v2-exam-results__row${selected === item.index ? ' on' : ''}`}
            data-results-view="solver"
            style={{ '--results-columns': columns }}
            onClick={() => onSelect(item.index, solverIndex)}
            aria-pressed={selected === item.index}
            aria-label={`Problem ${item.index + 1}, answered by ${response.name || 'solver'}`}
          >
            <span className="v2-exam-results__number">{String(item.index + 1).padStart(2, '0')}</span>
            <span className="v2-exam-results__problem">
              <span className="code">{item.code}</span>
              <span className="statement"><KatexRenderer latex={previewStatement(item.title) || 'No problem is placed in this slot.'} preview /></span>
            </span>
            <span className="v2-exam-results__answer">
              {response.answer ? <KatexRenderer latex={response.answer} preview /> : '—'}
            </span>
            {hasScores ? (
              <span className="v2-exam-results__result">
                {hasScore ? (
                  <span className={`v2-exam-results__grade${score === 1 ? ' is-correct' : score > 0 ? ' is-partial' : ' is-wrong'}`}>
                    {resultScoreLabel(score)}
                  </span>
                ) : '—'}
              </span>
            ) : null}
            <span className="v2-exam-results__median">{formatResultTime(response.timeMinutes)}</span>
            <span className={`v2-exam-results__issues${response.tags?.length || response.flagged ? ' is-flagged' : ''}`}>
              {response.tags?.length ? response.tags.join(' · ') : response.flagged ? 'Flagged' : '—'}
            </span>
          </button>
        );
      })}
    </>
  );
}

function ResultInspector({ rows, selected, activeSolver, setActiveSolver, onSelect, hasScores, asideRef }) {
  const row = rows[selected] || rows[0];
  if (!row) return null;
  const openSolver = Math.min(Math.max(activeSolver, -1), row.responses.length - 1);
  return (
    <aside className="v2-exam-results__aside" aria-label="Problem detail" ref={asideRef}>
      <div className="v2-exam-results__nav">
        <button type="button" onClick={() => onSelect(selected - 1)} disabled={selected <= 0} aria-label="Previous problem">
          <ChevronLeft size={15} strokeWidth={1.7} />
          <span>Previous</span>
        </button>
        <span className="v2-exam-results__navpos">Problem {selected + 1} of {rows.length}</span>
        <button type="button" onClick={() => onSelect(selected + 1)} disabled={selected >= rows.length - 1} aria-label="Next problem">
          <span>Next</span>
          <ChevronRight size={15} strokeWidth={1.7} />
        </button>
        <span className="v2-exam-results__navprogress" aria-hidden="true">
          <i style={{ width: `${((selected + 1) / rows.length) * 100}%` }} />
        </span>
      </div>

      <div className="v2-exam-results__detail">
        <div className="v2-exam-results__kicker">
          <span className="v2-exam-results__detailcode">{row.code}</span>
          {row.rating ? (
            <span className="v2-exam-results__elo">
              <span>Elo</span> {Number(row.rating).toLocaleString('en-US')}
            </span>
          ) : null}
        </div>
        <div className="v2-exam-results__paper">
          <div className="v2-exam-results__statement">
            <KatexRenderer latex={row.title || 'No statement available.'} block />
          </div>
        </div>

        <div className="v2-exam-results__facts">
          <div className="v2-exam-results__fact">
            <span>{row.countLabel}</span>
            <b>{row.countText}</b>
          </div>
          {hasScores ? (
            <div className="v2-exam-results__fact">
              <span>Score</span>
              <b>{formatResultScore(row.scoreTotal)} / {row.scoreMax}</b>
            </div>
          ) : null}
          <div className="v2-exam-results__fact">
            <span>Median</span>
            <b>{formatResultTime(row.medianTime)}</b>
          </div>
          <div className={`v2-exam-results__fact${row.flaggedCount ? ' is-flagged' : ''}`}>
            <span>Flagged</span>
            <b>{row.flaggedCount}</b>
          </div>
        </div>

        <div className="v2-exam-results__responseshead">
          <h3>Responses <span>{row.responses.length}</span></h3>
          {row.flaggedCount ? (
            <span className="v2-exam-results__responseflags">
              <Flag size={11} strokeWidth={1.9} aria-hidden="true" />
              {row.flaggedCount} flagged
            </span>
          ) : null}
        </div>
        {row.responses.length ? row.responses.map((response, index) => (
          <ResultResponse
            key={`${response.name}-${index}`}
            response={response}
            open={openSolver === index}
            onToggle={() => setActiveSolver(openSolver === index ? -1 : index)}
          />
        )) : <p className="v2-exam-results__empty">No responses yet.</p>}
      </div>
    </aside>
  );
}

function ResultResponse({ response, open, onToggle }) {
  const score = response?.score;
  const hasScore = typeof score === 'number' && Number.isFinite(score);
  const answer = String(response?.answer || '').trim();
  const issueCount = response?.tags?.length || 0;
  const gradeTone = hasScore
    ? score === 1 ? ' is-correct' : score > 0 ? ' is-partial' : ' is-wrong'
    : answer ? ' is-answered' : ' is-empty';
  const gradeLabel = hasScore ? resultScoreLabel(score) : answer ? 'Answered' : 'No answer';
  return (
    <article className={`v2-exam-response${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="v2-exam-response__head"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="v2-exam-response__avatar" aria-hidden="true">{response.initials}</span>
        <span className="v2-exam-response__who">
          <span className="v2-exam-response__name">{response.name}</span>
          <span className="v2-exam-response__answerline">
            <span className="k">Answer</span>
            <span className="text">{answer ? <KatexRenderer latex={answer} preview /> : '—'}</span>
          </span>
        </span>
        <span className="v2-exam-response__result">
          <span className={`v2-exam-response__grade${gradeTone}`} title={gradeLabel}>{gradeLabel}</span>
          <span className="v2-exam-response__meta">
            <time>{formatResultTime(response.timeMinutes)}</time>
            {issueCount ? (
              <span className="v2-exam-response__flagcount" title={response.tags.join(', ')}>
                <Flag size={10} strokeWidth={2} aria-hidden="true" />
                {issueCount}
              </span>
            ) : null}
          </span>
        </span>
        <ChevronDown className="v2-exam-response__chevron" size={14} strokeWidth={1.7} aria-hidden="true" />
      </button>
      {open ? (
        <div className="v2-exam-response__body">
          {response.workArea ? (
            <div className="v2-exam-response__block">
              <span className="k">Work</span>
              <div className="v"><KatexRenderer latex={response.workArea} block /></div>
            </div>
          ) : null}
          {response.comment ? (
            <div className="v2-exam-response__block">
              <span className="k">Comment</span>
              <div className="v"><KatexRenderer latex={response.comment} block /></div>
            </div>
          ) : null}
          {response.tags?.length ? (
            <div className="v2-exam-response__issues">
              <span className="k"><Flag size={12} strokeWidth={1.8} aria-hidden="true" /> Issues</span>
              {response.tags.map((tag) => <span className="v2-exam-issue" key={tag}>{tag}</span>)}
            </div>
          ) : null}
          {!response.workArea && !response.comment && !response.tags?.length ? (
            <p className="v2-exam-results__empty">No response details.</p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

const emptyNotes = () => ({ general: '', difficulty: '', technique: '', rework: '' });

function readTestsolveDraft(key) {
  if (!key) return null;
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) || 'null');
    return draft?.session?.sessionId && Array.isArray(draft.session.problems) ? draft : null;
  } catch {
    return null;
  }
}

const sanitizeProblemSeconds = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, seconds]) => Number.isInteger(Number(key)) && Number(seconds) > 0 && Number.isFinite(Number(seconds)))
      .map(([key, seconds]) => [String(Number(key)), Number(seconds)])
  );
};

const timeMinutesFor = (seconds) => {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.max(1, Math.round(value / 60));
};

export default function Testsolve() {
  const { id } = useParams();
  const { user } = useAuth() || {};
  return <TestsolveSession key={`${user?.id || 'anonymous'}:${id}`} id={id} user={user} />;
}

function TestsolveSession({ id, user }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const mode = useMemo(() => resolveMode(location.pathname || '', searchParams), [location.pathname, searchParams]);
  const { isDemo } = useDemo() || {};
  const { exam, loading: examLoading } = useExam(id, isDemo);
  const draftKey = user?.id ? `prose:testsolve:${user.id}:${id}` : null;
  const demoTake = Boolean(isDemo && mode === 'take');
  const [initialDraft] = useState(() => (isDemo ? null : readTestsolveDraft(draftKey)));
  const [session, setSession] = useState(() => (demoTake ? createDemoSampleSession(id, exam) : null));
  const [resumeAttempt, setResumeAttempt] = useState(0);
  const [resuming, setResuming] = useState(Boolean(initialDraft));
  const [resumeError, setResumeError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [responses, setResponses] = useState(() => initialDraft?.responses || {});
  const [problemSeconds, setProblemSeconds] = useState(() => sanitizeProblemSeconds(initialDraft?.problemSeconds));
  const problemSecondsRef = useRef(problemSeconds);
  const flushTimeRef = useRef(null);
  const [notes, setNotes] = useState(() => initialDraft?.notes || emptyNotes());
  const [rating, setRating] = useState(() => initialDraft?.rating || 'needs_work');
  const [deadline, setDeadline] = useState(() => (demoTake ? Date.now() + 45 * 60_000 : null));
  const [remaining, setRemaining] = useState(() => (demoTake ? 45 * 60 : 0));
  const [password, setPassword] = useState('');
  const [solverName, setSolverName] = useState(user?.name || [user?.firstName, user?.lastName].filter(Boolean).join(' '));
  const [startBusy, setStartBusy] = useState(false);
  const [startError, setStartError] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const autoSubmitted = useRef(false);
  const submitting = useRef(false);
  const seedProblem = Number(searchParams.get('problem')) || 1;

  const addProblemTime = (index, seconds) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const key = String(index);
    const next = {
      ...problemSecondsRef.current,
      [key]: (Number(problemSecondsRef.current[key]) || 0) + seconds,
    };
    problemSecondsRef.current = next;
    setProblemSeconds(next);
  };

  useEffect(() => {
    if (!initialDraft) return undefined;
    let cancelled = false;
    setResuming(true);
    setResumeError('');
    api.get(`/testsolve/session/${encodeURIComponent(initialDraft.session.sessionId)}`).then(({ data }) => {
      if (cancelled) return;
      const startedAt = Date.parse(data?.startedAt);
      const problemsMatch = data?.examId === id && Array.isArray(data?.problems) &&
        data.problems.length === initialDraft.session.problems.length &&
        data.problems.every((problem, index) => {
          const saved = initialDraft.session.problems[index];
          return problem.problemId === saved.problemId && problem.sectionIndex === saved.sectionIndex && problem.slotIndex === saved.slotIndex;
        });
      if (!problemsMatch || !Number.isFinite(startedAt)) throw new Error('Session changed');
      setSession({ ...data, problems: data.problems.map((problem, index) => ({ ...problem, index, title: problem.latex })) });
      setDeadline(startedAt + (Number(data.timeLimit) || 60) * 60_000);
    }).catch(() => {
      if (!cancelled) setResumeError("Couldn't resume this test-solve. Your draft is still saved in this tab; check your access and try again.");
    }).finally(() => { if (!cancelled) setResuming(false); });
    return () => { cancelled = true; };
  }, [id, initialDraft, resumeAttempt]);

  useEffect(() => {
    if (!draftKey) return;
    try {
      if (session) {
        // Do not persist exam statements: the server must authorize each reload.
        const savedSession = { sessionId: session.sessionId, problems: session.problems.map(({ problemId, sectionIndex, slotIndex }) => ({ problemId, sectionIndex, slotIndex })) };
        sessionStorage.setItem(draftKey, JSON.stringify({ session: savedSession, responses, problemSeconds, notes, rating }));
      } else if (submitted) sessionStorage.removeItem(draftKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [draftKey, session, responses, problemSeconds, notes, rating, submitted]);

  useEffect(() => {
    if (!session || !deadline) return undefined;
    const update = () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [session, deadline]);

  const submit = async () => {
    if (!session || submitting.current) return;
    submitting.current = true;
    setSubmitBusy(true);
    setSubmitError('');
    if (session.isDemoSample) {
      setSession(null);
      setSubmitted(true);
      submitting.current = false;
      setSubmitBusy(false);
      navigate(`/exams/${id}/testsolve?view=submitted`);
      return;
    }
    try {
      flushTimeRef.current?.();
      const { data } = await api.post(`/testsolve/session/${encodeURIComponent(session.sessionId)}/submit`, {
        responses: session.problems.map((problem, index) => {
          const response = responses[index] || {};
          return {
            problemId: problem.problemId, sectionIndex: problem.sectionIndex, slotIndex: problem.slotIndex,
            answer: response.answer || '', workArea: response.workArea || '', comment: response.comment || '',
            issueTags: response.issueTags || [], flagged: Boolean(response.issueTags?.length),
            timeMinutes: timeMinutesFor(problemSecondsRef.current[String(index)]),
          };
        }),
        overall: { generalComments: notes.general, difficultyNotes: notes.difficulty, techniqueNotes: notes.technique, reworkNotes: notes.rework, finalRating: rating },
      });
      if (data?.ok !== true) throw new Error('Submission not acknowledged');
      setSession(null);
      setSubmitted(true);
      navigate(`/exams/${id}/testsolve?view=submitted`);
    } catch {
      setSubmitError("Couldn't submit your test-solve. Your work is still here; please try again.");
    } finally {
      submitting.current = false;
      setSubmitBusy(false);
    }
  };

  useEffect(() => {
    if (!session || !deadline || Date.now() < deadline || autoSubmitted.current) return;
    autoSubmitted.current = true;
    submit();
  }, [session, deadline, remaining]);

  const start = async (event) => {
    event.preventDefault();
    setStartBusy(true);
    setStartError('');
    try {
      const { data } = await api.post('/testsolve/start', { examId: id, password, solverName });
      const startedAt = Date.parse(data?.startedAt);
      if (!data?.sessionId || !Array.isArray(data.problems) || !data.problems.length || !Number.isFinite(startedAt)) throw new Error('Invalid session');
      setSession({ ...data, problems: data.problems.map((problem, index) => ({ ...problem, index, title: problem.latex })) });
      setResponses({});
      setProblemSeconds({});
      problemSecondsRef.current = {};
      setNotes(emptyNotes());
      setRating('needs_work');
      setDeadline(startedAt + (Number(data.timeLimit) || 60) * 60_000);
      setPassword('');
    } catch (error) {
      setStartError(error.response?.data?.error?.message || "Couldn't start your test-solve. Check the invitation and try again.");
    } finally {
      setStartBusy(false);
    }
  };

  if (mode === 'invite') {
    return (
      <>
        <Header
          crumbs={
            <>
              <Link to="/exams" className="crumb">
                Exams
              </Link>
              <span className="sep">/</span>
              <Link to={`/exams/${id}`} className="crumb">
                {exam?.name || 'Exam'}
              </Link>
              <span className="sep">/</span>
              <b>Test-solve</b>
            </>
          }
          right={<span className="v2-exam-take__timer">Invite test-solvers</span>}
        />
        <div className="v2-exam-invite-bg" aria-hidden="true">
          <ExamEditor embedded />
        </div>
        <InviteModal examId={id} exam={exam} onClose={() => navigate(`/exams/${id}`)} />
      </>
    );
  }

  if (mode === 'preview') {
    if (examLoading && !exam) return <div className="v2-exam-overall" role="status">Loading paper…</div>;
    return <PreviewMode examId={id} exam={exam} seedProblem={seedProblem} />;
  }
  if (mode === 'submitted' && submitted) return <div className="v2-exam-overall"><h1>Test-solve submitted</h1><Link to="/exams">Back to exams</Link></div>;
  if (mode === 'results') return <ResultsMode examId={id} exam={exam} isDemo={isDemo} />;
  if (resuming) return <div className="v2-exam-overall" role="status">Checking your test-solve access…</div>;
  if (resumeError) return <div className="v2-exam-overall"><p role="alert">{resumeError}</p><button type="button" className="btn secondary" onClick={() => setResumeAttempt((value) => value + 1)}>Retry</button></div>;
  if (!session) {
    return (
      <div className="v2-exam-overall">
        <h1>Start test-solve</h1>
        <form onSubmit={start}>
          <label>Your name<input value={solverName} onChange={(event) => setSolverName(event.target.value)} required /></label>
          <label>Exam password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
          {startError ? <p role="alert">{startError}</p> : null}
          <button className="btn primary" type="submit" disabled={startBusy}>Start test-solve</button>
        </form>
      </div>
    );
  }
  const sessionExam = { ...exam, name: session.testName || exam?.name };
  return <>
    {storageError ? <p role="alert">This tab cannot save your draft. Your work will be lost if you reload or close it.</p> : null}
    {submitError ? <p role="alert">{submitError} <button type="button" onClick={submit} disabled={submitBusy}>Retry submission</button></p> : null}
    {mode === 'overall'
      ? <OverallMode examId={id} exam={sessionExam} notes={notes} setNotes={setNotes} rating={rating} setRating={setRating} submit={submit} busy={submitBusy} />
      : <TakeMode examId={id} exam={sessionExam} problems={session.problems} seedProblem={seedProblem} responses={responses} setResponses={setResponses} remaining={remaining} onProblemTime={addProblemTime} flushTimeRef={flushTimeRef} />}
  </>;
}

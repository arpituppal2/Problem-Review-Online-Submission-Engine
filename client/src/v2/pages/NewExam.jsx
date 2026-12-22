import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Flag, Plus, Users } from 'lucide-react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { useDemo } from '../../utils/DemoContext.jsx';
import Header from '../shell/Header.jsx';
import { EXAM_PRIORITIES } from '../lib/exams.js';
import './ExamDetail.css';

function personName(person) {
  if (!person) return '';
  return [person.firstName, person.lastName].filter(Boolean).join(' ').trim();
}

function rosterName(member) {
  return member?.name || personName(member?.user) || 'Member';
}

export default function NewExam() {
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const { isDemo } = useDemo() || {};
  const orgName = user?.organization?.name || user?.activeOrganization?.name || (isDemo ? 'Riverside Open' : 'Tournament');
  const [form, setForm] = useState({
    name: '',
    competition: '',
    label: 'Individual',
    timeLimit: 60,
    slotCount: 10,
    description: '',
    priority: 'None',
    targetDate: '',
    leadIds: user?.id ? [String(user.id)] : [],
  });
  const [roster, setRoster] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api
      .get('/workspace/roster')
      .then(({ data }) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : data?.members || data?.users || [];
        setRoster(list);
      })
      .catch(() => {
        if (!cancelled) setRoster([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isDemo]);

  const set = (key) => (event) => {
    const value = event?.target?.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((current) => ({ ...current, [key]: value }));
  };
  const toggleLead = (memberId) => {
    const id = String(memberId);
    setForm((current) => ({
      ...current,
      leadIds: current.leadIds.includes(id)
        ? current.leadIds.filter((entry) => entry !== id)
        : [...current.leadIds, id],
    }));
  };
  const leadChoices = roster.map((member) => ({
    id: String(member.userId || member.id),
    name: rosterName(member),
  }));
  if (user?.id && !leadChoices.some((member) => member.id === String(user.id))) {
    leadChoices.unshift({ id: String(user.id), name: 'You' });
  }

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const name = form.name.trim();
    if (!name) {
      setError('Give the exam a name first.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/exams', {
        name,
        competition: form.competition.trim(),
        description: form.description.trim() || null,
        format: 'Individual',
        label: form.label.trim() || null,
        sections: [{ name: 'Main Round', slotCount: Math.max(1, Number(form.slotCount) || 10) }],
        timeLimit: form.timeLimit === '' ? null : Number(form.timeLimit),
        tags: [],
        documentKind: 'exam',
        packetConfig: {},
      });
      const createdId = data?.id || data?.exam?.id;
      if (!createdId) throw new Error('The new exam did not return an id.');

      const metadata = {};
      if (form.priority && form.priority !== 'None') metadata.priority = form.priority;
      if (form.targetDate) metadata.targetDate = new Date(`${form.targetDate}T12:00:00`).toISOString();
      metadata.leadIds = form.leadIds;
      if (Object.keys(metadata).length) {
        await api.patch(`/exams/${encodeURIComponent(createdId)}`, metadata).catch(() => null);
      }
      navigate(`/exams/${encodeURIComponent(createdId)}`);
    } catch (err) {
      setError(err.response?.data?.error?.message || err.message || 'Could not create this exam.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Header
        crumbs={
          <>
            <Link to="/exams" className="v2-exam-crumb-link">Exams</Link>
            <span className="v2-exam-crumb-sep" aria-hidden="true">›</span>
            <b>New exam</b>
          </>
        }
        right={
          <span className="v2-exam-creation-note">Nothing is saved until you create it</span>
        }
      />
      <div className="v2-page v2-exam-detail-page">
        <div className="v2-exam-detail__inner v2-exam-creation">
          <div className="v2-exam-creation__head">
            <button type="button" className="v2-exam-back" onClick={() => navigate('/exams')}>
              <ArrowLeft size={14} strokeWidth={1.7} /> All exams
            </button>
            <h1>New exam</h1>
            <p>Name the paper, choose who leads it, and set the first working target. New exams start private — share the people or subteam after creating it.</p>
          </div>

          <form className="v2-exam-creation__grid" onSubmit={submit}>
            <section className="v2-exam-panel v2-exam-panel--form" aria-label="Exam details">
              <div className="v2-exam-panel__head">
                <h2>Paper</h2>
                <span className="v2-exam-muted">The essentials</span>
              </div>

              <label className="v2-exam-field">
                <span>Exam name</span>
                <input
                  value={form.name}
                  onChange={set('name')}
                  placeholder={`e.g. ${orgName} 2027 — Individual`}
                  autoFocus
                  required
                />
              </label>

              <div className="v2-exam-fieldrow">
                <label className="v2-exam-field">
                  <span>Event</span>
                  <input
                    value={form.competition}
                    onChange={set('competition')}
                    placeholder={orgName}
                  />
                </label>
                <label className="v2-exam-field">
                  <span>Round</span>
                  <input value={form.label} onChange={set('label')} placeholder="Individual" />
                </label>
              </div>

              <div className="v2-exam-fieldrow">
                <label className="v2-exam-field">
                  <span>Time limit</span>
                  <div className="v2-exam-input-suffix">
                    <input
                      type="number"
                      min="1"
                      max="600"
                      value={form.timeLimit}
                      onChange={set('timeLimit')}
                    />
                    <span>min</span>
                  </div>
                </label>
                <label className="v2-exam-field">
                  <span>Problem slots</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={form.slotCount}
                    onChange={set('slotCount')}
                  />
                </label>
              </div>

              <label className="v2-exam-field">
                <span>Description <em>Optional</em></span>
                <textarea
                  rows={4}
                  value={form.description}
                  onChange={set('description')}
                  placeholder="What is this paper for? Who is it for?"
                />
              </label>

              {error ? <p className="v2-exam-formerror" role="alert">{error}</p> : null}

              <div className="v2-exam-formactions">
                <button type="button" className="btn secondary" onClick={() => navigate('/exams')}>
                  Cancel
                </button>
                <button type="submit" className="btn primary" disabled={busy || !form.name.trim()}>
                  <Plus size={14} strokeWidth={1.8} />
                  {busy ? 'Creating…' : 'Create exam'}
                </button>
              </div>
            </section>

            <aside className="v2-exam-panel v2-exam-panel--properties" aria-label="Working properties">
              <div className="v2-exam-panel__head">
                <h2>Working properties</h2>
              </div>

              <label className="v2-exam-field v2-exam-field--icon">
                <span><Flag size={13} strokeWidth={1.7} /> Priority</span>
                <select value={form.priority} onChange={set('priority')}>
                  {EXAM_PRIORITIES.map((priority) => (
                    <option key={priority.value} value={priority.value}>{priority.label}</option>
                  ))}
                </select>
              </label>

              <fieldset className="v2-exam-field v2-exam-field--icon v2-exam-leadfield">
                <legend><Users size={13} strokeWidth={1.7} /> Leads</legend>
                <p className="v2-exam-leadfield__hint">Choose the people working on this paper. Two to five is typical.</p>
                <div className="v2-exam-leadpicker v2-exam-leadpicker--create">
                  {leadChoices.length ? (
                    leadChoices.map((member) => (
                      <label key={member.id} className="v2-exam-leadpicker__row">
                        <input
                          type="checkbox"
                          checked={form.leadIds.includes(member.id)}
                          onChange={() => toggleLead(member.id)}
                        />
                        <span>{member.name}</span>
                      </label>
                    ))
                  ) : (
                    <p className="v2-exam-leadpicker__empty">No workspace members loaded.</p>
                  )}
                </div>
              </fieldset>

              <label className="v2-exam-field v2-exam-field--icon">
                <span><CalendarDays size={13} strokeWidth={1.7} /> Target date</span>
                <input type="date" value={form.targetDate} onChange={set('targetDate')} />
              </label>

              <div className="v2-exam-creation__hint">
                <Users size={14} strokeWidth={1.7} />
                <p>
                  Anyone in the workspace can update the leads, priority and target date later. The
                  author and content managers can edit the paper itself.
                </p>
              </div>
            </aside>
          </form>
        </div>
      </div>
    </>
  );
}

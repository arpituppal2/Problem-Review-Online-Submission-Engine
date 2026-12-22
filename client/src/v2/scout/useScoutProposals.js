import { useState } from 'react';
import api from '../../utils/api.js';
import { copyScoutText } from './scoutClipboard.js';
import { scoutError } from './useScoutChat.js';

const EDITOR_PAGE_RE = /^\/(?:write|drafts|problem\/[^/]+\/fix)(?:\/|$)/;
const pagePath = (value) => String(value || '').split(/[?#]/)[0];
const proposalEditorTarget = (proposal) => {
  const target = pagePath(proposal?.target?.page);
  return EDITOR_PAGE_RE.test(target) ? target : '';
};

const answerPart = (value, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Turn a question card's selections into the next ordinary chat message. */
export function formatQuestionAnswerMessage(proposal, answers = []) {
  const questions = Array.isArray(proposal?.questions) ? proposal.questions.slice(0, 5) : [];
  const lines = questions.map((question, index) => {
    const answer = Array.isArray(answers) ? answers[index] : null;
    const text = answerPart(answer?.answer, 300);
    const shown = answer?.other === true ? `Other: ${text}` : text;
    return `${index + 1}. ${answerPart(question?.question, 300)}\n   Answer: ${shown}`;
  });
  return `Answers to your questions:\n${lines.join('\n')}`.slice(0, 4000);
}

async function applyProposal(proposal, { navigate, page }) {
  if (proposal.type === 'memory') {
    await api.post('/ai/scout/memories', { kind: proposal.kind || 'about', key: proposal.key, value: proposal.value });
    return 'Remembered.';
  }
  if (proposal.type === 'instructions') {
    await api.put('/ai/scout/settings', { instructions: proposal.text });
    return 'Instructions saved.';
  }
  if (['inventory-filter', 'saved-view'].includes(proposal.type)) {
    const filters = proposal.filters || {};
    const params = new URLSearchParams();
    if (filters.text) params.set('q', filters.text);
    if (filters.topics?.length) params.set('tags', filters.topics.join(','));
    if (filters.stages?.length === 1) params.set('stage', filters.stages[0]);
    const rating = filters.eloMax ?? filters.ratingMax;
    if (rating != null) params.set('rating', `0-${rating}`);
    navigate(`/inventory${params.size ? `?${params}` : ''}`);
    return '';
  }
  if (proposal.type === 'tikz') {
    await copyScoutText(proposal.code);
    return 'Figure copied.';
  }
  if (proposal.type === 'source-patch') {
    await copyScoutText((proposal.patches || []).map(({ find, replace }) => `- ${find}\n+ ${replace}`).join('\n'));
    return 'Patch copied.';
  }
  if (['draft', 'draft-problem'].includes(proposal.type) && proposal.statement?.trim()) {
    navigate('/write', { state: { scoutDraft: {
      statement: proposal.statement.slice(0, 6000), solution: String(proposal.solution || '').slice(0, 6000),
      answer: String(proposal.answer || '').slice(0, 200), topic: String(proposal.topic || '').slice(0, 40),
      difficulty: proposal.difficulty != null && Number.isFinite(Number(proposal.difficulty)) ? Number(proposal.difficulty) : null,
    } } });
    return '';
  }
  window.dispatchEvent(new CustomEvent('prose:scout-apply', { detail: { proposal, page } }));
  return '';
}

export function useScoutProposals({ chat, navigate, page, setNotice }) {
  const [deciding, setDeciding] = useState(false);
  const decide = async (row, { proposalId, decision, proposal, reason = '', answers = [] }) => {
    if (deciding) return;
    const answered = decision === 'answered';
    const questionCount = Array.isArray(proposal?.questions) ? proposal.questions.length : 0;
    if (answered && (proposal?.type !== 'questions' || !questionCount || !Array.isArray(answers) || answers.length !== questionCount)) {
      setNotice('Choose or type an answer for every question.');
      return;
    }
    setDeciding(true);
    chat.setError('');
    setNotice('');
    const updateActions = (actions) => chat.setThread((thread) => thread ? {
      ...thread, messages: thread.messages.map((message) => message.id === row.id ? { ...message, actions } : message),
    } : thread);
    const acceptEdit = decision === 'accept' && proposal?.type === 'problem-edit';
    const currentPath = pagePath(page);
    const targetPage = acceptEdit ? proposalEditorTarget(proposal) : '';
    const applyHere = acceptEdit && EDITOR_PAGE_RE.test(currentPath) && (!targetPage || targetPage === currentPath);
    const openEditorFirst = acceptEdit && !applyHere && Boolean(targetPage);
    if (acceptEdit && !applyHere && !targetPage) {
      setDeciding(false);
      setNotice('Open the editor for this problem, then click Approve on this card to apply the edit.');
      return;
    }
    try {
      const savedAnswers = answered
        ? answers.slice(0, 5).map((answer) => ({
            questionId: String(answer?.questionId || '').slice(0, 40),
            question: String(answer?.question || '').slice(0, 300),
            answer: String(answer?.answer || '').slice(0, 300),
            other: answer?.other === true,
          }))
        : null;
      const recordsOnServer = Boolean(chat.thread?.id && !row.id.startsWith('local-'));
      const recordDecision = () => {
        if (!recordsOnServer) {
          updateActions({ [proposalId]: { decision, ...(reason ? { reason: String(reason).slice(0, 500) } : {}), ...(savedAnswers ? { answers: savedAnswers } : {}) } });
          return null;
        }
        return api.patch(`/ai/scout/messages/${encodeURIComponent(row.id)}/actions`, {
          proposalId,
          decision,
          ...(reason ? { reason: String(reason).slice(0, 500) } : {}),
          ...(savedAnswers ? { answers: savedAnswers } : {}),
        }).then((result) => updateActions(result?.data?.actions || {}));
      };
      // An answered card is recorded only after its chat message is actually
      // sent. If sending fails, the card stays active and useScoutChat restores
      // the answer draft so the member can retry instead of being left with a
      // read-only card that Scout never received.
      if (!answered) {
        const pending = recordDecision();
        // Local actions need no round trip; keep them in the click's own task
        // so copy actions reach the clipboard before the button settles.
        if (recordsOnServer) await pending;
      }
      if (acceptEdit) {
        if (openEditorFirst) {
          navigate(targetPage, { state: { scoutApplyProposal: { ...proposal, proposalId } } });
        } else {
          window.dispatchEvent(new CustomEvent('prose:scout-apply', { detail: { proposal, page } }));
          setNotice(/^\/problem\/[^/]+\/fix(?:\/|$)/.test(currentPath)
            ? 'Applied to the editor. Undo is available before you commit.'
            : 'Applied to editor.');
        }
      } else if (decision === 'accept') setNotice(await applyProposal(proposal, { navigate, page }));
      else if (decision === 'request_changes') {
        const requestedChanges = String(reason || '').trim().slice(0, 500);
        const fields = proposal?.fields && typeof proposal.fields === 'object' ? proposal.fields : {};
        const previousBefore = proposal?.before && typeof proposal.before === 'object' ? proposal.before : {};
        setNotice('Sent your requested changes to Scout.');
        await chat.send({
          // The bubble shows only what the member typed. The previous fields
          // travel in hidden turn context so Scout can revise the proposal.
          message: requestedChanges || 'Please revise the proposed edit.',
          editRevision: {
            requestedChanges,
            previousFields: fields,
            previousBefore,
            ...(proposal?.rationale ? { rationale: String(proposal.rationale).slice(0, 500) } : {}),
          },
        });
      } else if (answered) {
        const sent = await chat.send({ message: formatQuestionAnswerMessage(proposal, answers) });
        if (!sent) return;
        try {
          await recordDecision();
          setNotice('Sent your answers to Scout.');
        } catch (recordError) {
          updateActions({ [proposalId]: { decision: 'answered', answers: savedAnswers } });
          chat.setError(scoutError(recordError, 'Answers were sent, but the question card could not be saved.'));
        }
      }
    } catch (err) {
      if (err?.response?.status === 409) updateActions(err.response.data?.actions || {});
      chat.setError(scoutError(err, 'Could not complete that action.'));
    } finally {
      setDeciding(false);
    }
  };
  return { decide, deciding };
}

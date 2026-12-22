import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import ScoutChat from '../scout/ScoutChat.jsx';

const ACTIVE_KEY = 'prose.scout.activeThread';
const storedActiveThread = () => {
  try { return window.localStorage.getItem(ACTIVE_KEY) || ''; } catch { return ''; }
};

export default function ScoutPage() {
  const [params, setParams] = useSearchParams();
  const threadParam = params.get('thread');
  // Returning to /scout without a thread parameter resumes the last active
  // thread instead of dropping to a blank New Chat. An explicit New chat
  // clears the stored id, so a bare /scout only resumes when one is saved.
  const [resumeId, setResumeId] = useState(() => (threadParam ? '' : storedActiveThread()));
  useEffect(() => {
    if (threadParam && resumeId) setResumeId('');
  }, [threadParam, resumeId]);
  const requestedId = threadParam || resumeId || null;
  const onThreadChange = useCallback((id) => {
    // Keep the resumed id until the URL carries it: clearing it in the same
    // batch as setParams would briefly request a null thread and clear it.
    if (!id) setResumeId('');
    setParams(id ? { thread: id } : {}, { replace: true });
  }, [setParams]);
  return <ScoutChat requestedId={requestedId} onThreadChange={onThreadChange} />;
}

import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api, { getApiErrorMessage } from '../../utils/api.js';
import Header from '../shell/Header.jsx';
import '../styles/editor.css';
import './ImportPage.css';

const readBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const validRow = (row) => (row.valid !== undefined ? row.valid : row.payload?.valid);

export default function ImportPage() {
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [result, setResult] = useState(null);
  const [rebuild, setRebuild] = useState(null);

  const reset = () => {
    setError('');
    setSuccess('');
    setResult(null);
    setRebuild(null);
  };

  const previewFile = async (file) => {
    if (!file || busy) return;
    reset();
    setFileName(file.name);
    setBusy(true);
    try {
      const fileBase64 = await readBase64(file);
      const res = await api.post('/import/preview', { fileName: file.name, fileBase64 });
      setResult(Array.isArray(res.data?.rows) ? res.data.rows : []);
      setRebuild(res.data?.rebuild || null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not read this file.'));
    } finally {
      setBusy(false);
    }
  };

  const parse = async () => {
    if (!text.trim() || busy) return;
    reset();
    setFileName('');
    setBusy(true);
    try {
      const res = await api.post('/import/preview', { csv: text });
      setResult(Array.isArray(res.data?.rows) ? res.data.rows : []);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not parse this text.'));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!result?.length || busy || rebuild) return;
    const validRows = result.filter(validRow);
    if (validRows.length === 0) {
      setError('No valid problems to import. Correct errors before importing.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/import/commit', { rows: validRows });
      const created = res.data?.created ?? 0;
      const skipped = res.data?.skipped ?? 0;
      setResult(null);
      setRebuild(null);
      setText('');
      setFileName('');
      setSuccess(`Imported ${created} problem${created === 1 ? '' : 's'}.${skipped > 0 ? ` (${skipped} skipped)` : ''}`);
      window.dispatchEvent(new CustomEvent('prose:import-committed', {
        detail: { created, skipped },
      }));
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not import these problems.'));
    } finally {
      setBusy(false);
    }
  };

  const validCount = (result || []).filter(validRow).length;

  return (
    <>
      <Header title="Import problems" crumbs={<b>Import</b>} />
      <div className="v2-page v2-page--flush" style={{ overflow: 'auto' }}>
        <div className="v2-import">
          <div
            className={`v2-import-drop${dragging ? ' is-drag' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              previewFile(event.dataTransfer.files?.[0]);
            }}
            onClick={() => {
              if (!busy) fileRef.current?.click();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') fileRef.current?.click();
            }}
            role="button"
            tabIndex={0}
            aria-label="Choose a file to upload"
          >
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.tex,.zip,.pdf"
              hidden
              aria-label="Choose a file to upload"
              onChange={(event) => previewFile(event.target.files?.[0])}
            />
            <b>{fileName || 'Drop a CSV, TeX, ZIP or PDF'}</b>
            <span>
              {busy
                ? 'Reading…'
                : 'One drop. CSV and TeX sources become drafts; a PDF rebuilds from the bank by its printed IDs.'}
            </span>
          </div>

          <p className="v2-import-intro">
            Paste a contest packet or numbered problem set. PROSE parses statements, answers,
            solutions, and tags into drafts.
          </p>
          <textarea
            className="v2-import-area"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              if (result || rebuild) {
                setResult(null);
                setRebuild(null);
              }
            }}
            placeholder="Paste CSV here (e.g. content,topics)..."
            aria-label="Paste CSV to import"
          />
          <div className="v2-import-actions">
            {error ? <span className="v2-import-error">{error}</span> : null}
            {success ? (
              <span className="v2-import-success">
                {success}{' '}
                <button type="button" className="link-btn" onClick={() => navigate('/profile')}>
                  Open drafts
                </button>
              </span>
            ) : null}
            <button type="button" className="btn primary" onClick={parse} disabled={busy}>
              {busy ? 'Parsing…' : 'Parse'}
            </button>
            {rebuild ? null : result && result.length > 0 && (
              <button type="button" className="btn" onClick={commit} disabled={busy || validCount === 0}>
                {busy ? 'Importing…' : `Import (${validCount})`}
              </button>
            )}
          </div>

          {rebuild ? (
            <div className="v2-import-result">
              <div className="v2-import-result__head">
                <b>
                  {rebuild.total === 0
                    ? 'No problem IDs found in this paper'
                    : `${rebuild.matched.length} of ${rebuild.total} problems matched from your bank`}
                </b>
              </div>
              {rebuild.total === 0 ? (
                <p className="v2-import-intro">
                  Ready-built problems are matched by the IDs printed in the paper. Nothing was
                  written — import the paper’s TeX sources if the bank is missing its problems.
                </p>
              ) : null}
              {rebuild.matched.map((problem, index) => (
                <div key={`${problem.id}-${index}`} className="v2-import-row">
                  <span className="v2-import-row__num">{index + 1}</span>
                  <span className="v2-import-row__status valid">✓</span>
                  <b className="v2-import-row__title">{problem.displayId}</b>
                  <span className="v2-import-row__errors">{problem.stage}</span>
                </div>
              ))}
              {rebuild.missing.length > 0 ? (
                <p className="v2-import-error">
                  Not in the bank: {rebuild.missing.join(', ')}
                </p>
              ) : null}
            </div>
          ) : null}

          {result ? (
            <div className="v2-import-result">
              <div className="v2-import-result__head">
                <b>{result.length} {result.length === 1 ? 'problem' : 'problems'} found ({validCount} valid)</b>
                <button type="button" className="link-btn" onClick={() => navigate('/profile')}>Open drafts</button>
              </div>
              {result.map((problem, index) => {
                const payload = problem.payload || problem;
                const isValid = problem.valid !== undefined ? problem.valid : payload.valid;
                const errors = problem.errors || payload.errors || [];
                return (
                  <div key={problem.id || index} className="v2-import-row">
                    <span className="v2-import-row__num">{index + 1}</span>
                    <span className={`v2-import-row__status ${isValid ? 'valid' : 'invalid'}`}>
                      {isValid !== undefined ? (isValid ? '✓' : '✗') : '•'}
                    </span>
                    <b className="v2-import-row__title">{payload.title || payload.latex || 'Untitled'}</b>
                    {problem.sourceFile ? (
                      <span className="v2-import-row__errors">{problem.sourceFile}</span>
                    ) : null}
                    {errors.length > 0 && (
                      <span className="v2-import-row__errors">
                        {errors.join('; ')}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

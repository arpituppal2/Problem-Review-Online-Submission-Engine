import React, { useEffect, useMemo, useState } from 'react';
import api from '../../utils/api.js';
import { personName as formatPersonName } from '../../utils/personName.js';
import { reviewCommentText } from '../lib/reviewText.js';
import UserLink from './UserLink.jsx';

const HISTORY_LIMIT = 4;

function personName(person) {
  return formatPersonName(typeof person === 'string' ? { name: person } : person);
}

function whenLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function countComments(rows) {
  return rows.reduce(
    (total, row) => total + 1 + countComments(Array.isArray(row?.replies) ? row.replies : []),
    0
  );
}

function reviewStatus(review) {
  if (review?.isEndorsement) return { key: 'endorsed', label: 'Endorsed' };
  if (
    review?.resolved ||
    ['resolved', 'fixed'].includes(String(review?.resolutionStatus || '').toLowerCase())
  ) {
    return { key: 'resolved', label: 'Resolved' };
  }
  if (review?.resolutionStatus === 're_review_requested') {
    return { key: 're-review', label: 'Re-review requested' };
  }
  return { key: 'open', label: 'Needs review' };
}

function reviewScores(review) {
  const ratings = review?.ratings && typeof review.ratings === 'object' ? review.ratings : {};
  const rows = [];
  if (typeof ratings.creativity === 'number') {
    rows.push({ key: 'creativity', label: 'Creativity', value: ratings.creativity });
  }
  const polish = ratings.quality ?? ratings.polish;
  if (typeof polish === 'number') {
    rows.push({ key: 'polish', label: 'Polish', value: polish });
  }
  if (typeof ratings.difficulty === 'number') {
    rows.push({ key: 'difficulty', label: 'Perceived difficulty', value: ratings.difficulty });
  }
  return rows;
}

function CommentRow({ comment }) {
  if (!comment) return null;
  const deleted = Boolean(comment.deletedAt);
  const name = deleted
    ? comment.deletedBy
      ? `${personName(comment.deletedBy)} deleted this comment`
      : 'Comment deleted'
    : personName(comment.user);
  const replies = Array.isArray(comment.replies) ? comment.replies : [];

  return (
    <li className={`v2-peek-comment${deleted ? ' is-deleted' : ''}`}>
      <div className="v2-peek-comment__head">
        {!deleted && comment.user?.id ? (
          <UserLink userId={comment.user.id} name={name} className="v2-peek-comment__name" />
        ) : (
          <span className="v2-peek-comment__name">{name}</span>
        )}
        {comment.createdAt ? (
          <time dateTime={comment.createdAt} title={whenLabel(comment.createdAt)}>
            {whenLabel(comment.createdAt)}
          </time>
        ) : null}
        {!deleted && comment.editedAt ? <span className="v2-peek-comment__edited">edited</span> : null}
      </div>
      {!deleted && comment.body ? (
        <p className="v2-peek-comment__body">{comment.body}</p>
      ) : null}
      {replies.length ? (
        <ul className="v2-peek-comments__replies">
          {replies.map((reply) => (
            <CommentRow key={reply.id} comment={reply} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function ReviewCard({ review }) {
  if (!review) return null;
  const status = reviewStatus(review);
  const scores = reviewScores(review);
  const body = reviewCommentText(review.feedback || review.comment);
  const reviewerPerson = review.user || review.reviewer || null;
  const reviewer = personName(reviewerPerson);
  const reviewerId = reviewerPerson?.id || review.userId || null;

  return (
    <li className="v2-peek-review">
      <div className="v2-peek-review__head">
        {reviewerId ? (
          <UserLink userId={reviewerId} name={reviewer} className="v2-peek-review__name" />
        ) : (
          <span className="v2-peek-review__name">{reviewer}</span>
        )}
        <span className={`v2-peek-review__status is-${status.key}`}>{status.label}</span>
        {review.createdAt ? (
          <time dateTime={review.createdAt} title={whenLabel(review.createdAt)}>
            {whenLabel(review.createdAt)}
          </time>
        ) : null}
      </div>
      {body ? <p className="v2-peek-review__body">{body}</p> : null}
      {review.authorReply ? (
        <div className="v2-peek-review__reply">
          <span>Author reply</span>
          <p>{review.authorReply}</p>
        </div>
      ) : null}
      {scores.length ? (
        <div className="v2-peek-review__scores" aria-label="Review scores">
          {scores.map((score) => (
            <span key={score.key} className="v2-peek-review__score">
              {score.label} <b>{score.value}/10</b>
            </span>
          ))}
        </div>
      ) : null}
    </li>
  );
}

/**
 * The preview's history and discussion layer. Reviews arrive from the detail
 * payload (or the review endpoint when the inventory row opened the sheet).
 * Only review notes, scores and resolution state are printable here; answer
 * and worked-solution fields are intentionally never read.
 */
export default function ProblemPeekActivity({
  problem,
  feedbacks = [],
  reviewsState = 'idle',
  onOpenHistory,
}) {
  const id = problem?.problemId || problem?.id || '';
  const [revisions, setRevisions] = useState([]);
  const [historyState, setHistoryState] = useState('idle');
  const [comments, setComments] = useState([]);
  const [commentsState, setCommentsState] = useState('idle');

  useEffect(() => {
    if (!id) {
      setRevisions([]);
      setHistoryState('idle');
      return undefined;
    }
    let cancelled = false;
    setHistoryState('loading');
    api
      .get(`/problems/${encodeURIComponent(id)}/revisions`)
      .then(({ data }) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data : [];
        setRevisions(
          rows
            .slice()
            .sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0))
        );
        setHistoryState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setRevisions([]);
        setHistoryState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!id) {
      setComments([]);
      setCommentsState('idle');
      return undefined;
    }
    let cancelled = false;
    setCommentsState('loading');
    api
      .get(`/problems/${encodeURIComponent(id)}/comments`)
      .then(({ data }) => {
        if (cancelled) return;
        setComments(Array.isArray(data) ? data : []);
        setCommentsState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setComments([]);
        setCommentsState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const commentTotal = useMemo(() => countComments(comments), [comments]);
  const shownRevisions = revisions.slice(0, HISTORY_LIMIT);

  return (
    <div className="v2-peek-activity">
      <section className="v2-peek-section" aria-labelledby="v2-peek-history-heading">
        <div className="v2-peek-section__head">
          <h3 id="v2-peek-history-heading">History</h3>
          {onOpenHistory ? (
            <button type="button" className="v2-peek-section__action" onClick={onOpenHistory}>
              View versions
            </button>
          ) : null}
        </div>
        {historyState === 'loading' ? (
          <p className="v2-peek-section__note">Loading saved versions…</p>
        ) : null}
        {historyState === 'error' ? (
          <p className="v2-peek-section__note">Version history could not load right now.</p>
        ) : null}
        {historyState === 'ready' && !revisions.length ? (
          <p className="v2-peek-section__note">No saved versions yet.</p>
        ) : null}
        {shownRevisions.length ? (
          <ol className="v2-peek-history-preview">
            {shownRevisions.map((revision, index) => (
              <li key={revision.id || revision.version} className="v2-peek-history-preview__row">
                <span className="v2-peek-history-preview__version">v{revision.version}</span>
                <span className="v2-peek-history-preview__who">{personName(revision.user)}</span>
                <time dateTime={revision.createdAt} title={whenLabel(revision.createdAt)}>
                  {whenLabel(revision.createdAt)}
                </time>
                {index === 0 ? <span className="v2-peek-history-preview__current">current</span> : null}
              </li>
            ))}
          </ol>
        ) : null}
      </section>

      <section className="v2-peek-section" aria-labelledby="v2-peek-comments-heading">
        <div className="v2-peek-section__head">
          <h3 id="v2-peek-comments-heading">Comments</h3>
          {commentsState === 'ready' && commentTotal ? (
            <span className="v2-peek-section__count">{commentTotal}</span>
          ) : null}
        </div>
        {commentsState === 'loading' ? (
          <p className="v2-peek-section__note">Loading comments…</p>
        ) : null}
        {commentsState === 'error' ? (
          <p className="v2-peek-section__note">Comments could not load right now.</p>
        ) : null}
        {commentsState === 'ready' && !comments.length ? (
          <p className="v2-peek-section__note">No comments yet.</p>
        ) : null}
        {comments.length ? (
          <ul className="v2-peek-comments">
            {comments.map((comment) => (
              <CommentRow key={comment.id} comment={comment} />
            ))}
          </ul>
        ) : null}
      </section>

      <section className="v2-peek-section" aria-labelledby="v2-peek-reviews-heading">
        <div className="v2-peek-section__head">
          <h3 id="v2-peek-reviews-heading">Reviews</h3>
          {reviewsState === 'ready' && feedbacks.length ? (
            <span className="v2-peek-section__count">{feedbacks.length}</span>
          ) : null}
        </div>
        {reviewsState === 'loading' ? (
          <p className="v2-peek-section__note">Loading reviews…</p>
        ) : null}
        {reviewsState === 'hidden' ? (
          <p className="v2-peek-section__note">
            Submit your own review to see the other reviews here.
          </p>
        ) : null}
        {reviewsState === 'error' ? (
          <p className="v2-peek-section__note">Reviews could not load right now.</p>
        ) : null}
        {reviewsState === 'ready' && !feedbacks.length ? (
          <p className="v2-peek-section__note">No reviews yet.</p>
        ) : null}
        {feedbacks.length ? (
          <ul className="v2-peek-reviews">
            {feedbacks.map((review) => (
              <ReviewCard key={review.id} review={review} />
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

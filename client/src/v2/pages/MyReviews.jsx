import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, ListChecks, MessageSquare } from "lucide-react";
import api from "../../utils/api.js";
import Header from "../shell/Header.jsx";
import KatexRenderer from "../../components/KatexRenderer.jsx";
import { previewStatement } from "../../lib/latexPreview.js";
import { reviewCommentText } from "../lib/reviewText.js";
import { toUiStage, stageDotKind } from "../domain/stages.js";
import { SkeletonList, useDelayedLoading } from "../ui/Skeleton.jsx";
import "./MyWork.css";

function formatDay(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function reviewState(review) {
  if (review.isEndorsement) return "Endorsed";
  return review.resolved ? "Resolved" : "Open";
}

export default function MyReviews() {
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const showSkeleton = useDelayedLoading(loading);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    api
      .get("/feedback/my-feedback")
      .then(({ data }) => {
        if (!cancelled) setReviews(Array.isArray(data) ? data : []);
      })
      .catch((failure) => {
        if (cancelled) return;
        setReviews([]);
        setError(
          failure?.response?.data?.error?.message || "Could not load your reviews.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const hasReviews = reviews.length > 0;

  return (
    <>
      <Header
        title="My Reviews"
        crumbs={<b>My Reviews</b>}
        right={
          <Link className="v2-mywork__action" to="/review">
            <ListChecks size={13} strokeWidth={1.8} aria-hidden="true" />
            Review Problems
          </Link>
        }
      />
      <div className="v2-page v2-mywork v2-mywork--reviews">
        {error ? (
          <div className="v2-mywork__error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        ) : null}

        {showSkeleton && !hasReviews ? (
          <SkeletonList count={6} label="Loading your reviews…" />
        ) : null}

        {!loading && !error && !hasReviews ? (
          <div className="v2-mywork__empty">
            <MessageSquare size={20} strokeWidth={1.5} aria-hidden="true" />
            <p>No reviews yet.</p>
            <Link to="/review">Review a problem</Link>
          </div>
        ) : null}

        {hasReviews ? (
          <div className="v2-mywork__table">
            <div className="v2-mywork__grid v2-mywork__head" aria-hidden="true">
              <span>Code</span>
              <span>Problem</span>
              <span>Stage</span>
              <span>Your review</span>
              <span>Date</span>
              <span />
            </div>
            {reviews.map((review) => {
              const problem = review.problem || null;
              /* Every review belongs to a problem. If an older payload arrives
                 without that projection, read the stage the review implies
                 rather than printing a dash in the column. */
              const stage = toUiStage(
                problem
                  ? problem._displayStatus || problem.stage
                  : review.isEndorsement
                    ? "Endorsed"
                    : review.resolved
                      ? "Resolved"
                      : "Needs Review",
              );
              const state = reviewState(review);
              const problemKey = problem?.displayId || problem?.id || review.problemId;
              const note = reviewCommentText(review.comment).replace(/\s+/g, " ").trim();
              return (
                <Link
                  key={review.id}
                  className="v2-mywork__grid v2-mywork__row"
                  to={`/problem/${encodeURIComponent(problemKey)}`}
                >
                  <span className="v2-mywork__code">{problemKey}</span>
                  <span className="v2-mywork__main">
                    <span className="v2-mywork__stmt">
                      <KatexRenderer
                        latex={
                          previewStatement(problem?.latex || problem?.title || "") ||
                          "Untitled problem"
                        }
                      />
                    </span>
                    {note ? <span className="v2-mywork__sub">{note}</span> : null}
                  </span>
                  <span className={`v2-mywork__tag is-${stageDotKind(stage)}`}>
                    <span className="dot" aria-hidden="true" />
                    {stage}
                  </span>
                  <span className={`v2-mywork__review-state is-${state.toLowerCase()}`}>
                    {state}
                  </span>
                  <span className="v2-mywork__date">{formatDay(review.createdAt)}</span>
                  <ChevronRight
                    className="v2-mywork__chevron"
                    size={14}
                    strokeWidth={1.7}
                    aria-hidden="true"
                  />
                </Link>
              );
            })}
          </div>
        ) : null}
      </div>
    </>
  );
}

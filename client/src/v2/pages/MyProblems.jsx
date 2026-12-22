import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, FileText, Plus } from "lucide-react";
import api from "../../utils/api.js";
import Header from "../shell/Header.jsx";
import KatexRenderer from "../../components/KatexRenderer.jsx";
import { previewStatement } from "../../lib/latexPreview.js";
import { formatRating } from "../domain/rating.js";
import { stageDotKind, toUiStage } from "../domain/stages.js";
import { SkeletonList, useDelayedLoading } from "../ui/Skeleton.jsx";
import "./MyWork.css";

function formatDay(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function MyProblems() {
  const [problems, setProblems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const showSkeleton = useDelayedLoading(loading);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    api
      .get("/problems/my")
      .then(({ data }) => {
        if (!cancelled) setProblems(Array.isArray(data) ? data : []);
      })
      .catch((failure) => {
        if (cancelled) return;
        setProblems([]);
        setError(
          failure?.response?.data?.error?.message || "Could not load your problems.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const hasProblems = problems.length > 0;

  return (
    <>
      <Header
        title="My Problems"
        crumbs={<b>My Problems</b>}
        right={
          <Link className="v2-mywork__action" to="/write">
            <Plus size={13} strokeWidth={2} aria-hidden="true" />
            Write Problem
          </Link>
        }
      />
      <div className="v2-page v2-mywork v2-mywork--problems">
        <p className="v2-mywork__intro">
          Every problem you have written, with the stage it is in.
        </p>

        {error ? (
          <div className="v2-mywork__error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </button>
          </div>
        ) : null}

        {showSkeleton && !hasProblems ? (
          <SkeletonList count={6} label="Loading your problems…" />
        ) : null}

        {!loading && !error && !hasProblems ? (
          <div className="v2-mywork__empty">
            <FileText size={20} strokeWidth={1.5} aria-hidden="true" />
            <p>No problems yet.</p>
            <Link to="/write">Write your first problem</Link>
          </div>
        ) : null}

        {hasProblems ? (
          <div className="v2-mywork__table">
            <div className="v2-mywork__grid v2-mywork__head" aria-hidden="true">
              <span>Code</span>
              <span>Problem</span>
              <span>Stage</span>
              <span>Elo</span>
              <span>Updated</span>
              <span />
            </div>
            {problems.map((problem) => {
              const stage = toUiStage(problem._displayStatus || problem.stage);
              const to = `/problem/${encodeURIComponent(problem.displayId || problem.id)}`;
              return (
                <Link
                  key={problem.id}
                  className="v2-mywork__grid v2-mywork__row"
                  to={to}
                >
                  <span className="v2-mywork__code">{problem.displayId || problem.id}</span>
                  <span className="v2-mywork__main">
                    <span className="v2-mywork__stmt">
                      <KatexRenderer
                        latex={
                          previewStatement(problem.latex || problem.title || "") ||
                          "Untitled problem"
                        }
                      />
                    </span>
                  </span>
                  <span className={`v2-mywork__tag is-${stageDotKind(stage)}`}>
                    <span className="dot" aria-hidden="true" />
                    {stage}
                  </span>
                  <span className="v2-mywork__elo">
                    {formatRating(problem.rating ?? problem.eloRating)}
                  </span>
                  <span className="v2-mywork__date">
                    {formatDay(problem.updatedAt || problem.createdAt)}
                  </span>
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

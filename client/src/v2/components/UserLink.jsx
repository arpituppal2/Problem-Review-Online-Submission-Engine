import React from "react";
import { Link } from "react-router-dom";
import "./UserLink.css";

/**
 * A person's name, linked to their workspace profile when the payload carries
 * an id. Legacy rows without one keep the same text as a plain span.
 */
export default function UserLink({ userId, name, className = "", title, onClick, children }) {
  const label = children ?? name ?? "";
  if (!userId) return <span className={className || undefined}>{label}</span>;

  return (
    <Link
      to={`/users/${encodeURIComponent(String(userId))}`}
      className={`v2-user-link${className ? ` ${className}` : ""}`}
      title={title || (name ? `Open ${name}'s profile` : "Open profile")}
      onClick={onClick}
    >
      <span className="v2-user-link__text">{label}</span>
    </Link>
  );
}

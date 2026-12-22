import React from 'react';

/**
 * Linear-style native sidebar toggle icon.
 * A plain outline pane: rounded rectangle with a left divider and no fill.
 */
export default function LinearSidebarIcon({
  size = 16,
  strokeWidth = 1.3,
  className = '',
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="1.5" y="2.5" width="13" height="11" rx="2.5" />
      <line x1="5.75" y1="2.5" x2="5.75" y2="13.5" />
    </svg>
  );
}

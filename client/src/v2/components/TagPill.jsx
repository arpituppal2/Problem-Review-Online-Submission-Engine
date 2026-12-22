import React from 'react';
import { useOptionalConfig } from '../../utils/ConfigContext.jsx';
import {
  isTagColor,
  resolveTagColor,
  tagColorOption,
} from '../domain/tagColors.js';
import './TagPill.css';

/**
 * One tag chip for the whole app.
 *
 * Tag colour is workspace configuration, not a surface-level choice, so the
 * chip resolves it here instead of every page inventing its own palette. The
 * `color` prop exists for previews such as Settings, where the saved value is
 * intentionally bypassed while an admin is choosing a new one.
 */
export default function TagPill({
  tag = '',
  color,
  className = '',
  children,
  title,
  ...rest
}) {
  const tagColors = useOptionalConfig()?.organization?.tagGroups?.tagColors || {};
  const colorId = isTagColor(color) ? color : resolveTagColor(tag, tagColors);
  const option = tagColorOption(colorId);
  const hasCustomChildren = children !== undefined && children !== null;

  return (
    <span
      className={`v2-tag-pill${className ? ` ${className}` : ''}`}
      style={{
        '--tag-ink': option.ink,
        '--tag-bg': option.bg,
        '--tag-line': option.line,
        '--tag-swatch': option.swatch,
      }}
      title={title ?? (hasCustomChildren ? undefined : tag)}
      {...rest}
    >
      {hasCustomChildren ? children : tag}
    </span>
  );
}

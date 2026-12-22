import React from 'react';
import { STAGE_TAG_COLOR, toUiStage } from '../domain/stages.js';
import { tagColorOption } from '../domain/tagColors.js';
import './TagPill.css';
import './StagePill.css';

/**
 * One stage chip, wearing the tag chip.
 *
 * A stage is a label you scan down a column, which is the job a tag chip
 * already does well, so this reuses `.v2-tag-pill` for the shape and takes its
 * palette from `STAGE_TAG_COLOR` through the same resolver a tag uses — custom
 * hexes included, so the ink stays AA against its own tint. Archived has no
 * family and is painted neutral by `StagePill.css`.
 */
export default function StagePill({ stage, className = '', ...rest }) {
  const label = toUiStage(stage);
  const colorId = STAGE_TAG_COLOR[label];
  const classes = `v2-tag-pill v2-stage-pill${colorId ? '' : ' is-neutral'}${
    className ? ` ${className}` : ''
  }`;
  const style = colorId
    ? {
        '--tag-ink': tagColorOption(colorId).ink,
        '--tag-bg': tagColorOption(colorId).bg,
        '--tag-line': tagColorOption(colorId).line,
        '--tag-swatch': tagColorOption(colorId).swatch,
      }
    : undefined;

  return (
    <span className={classes} style={style} title={label} {...rest}>
      {label}
    </span>
  );
}

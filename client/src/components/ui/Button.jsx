import React, { forwardRef } from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Linear-density button primitive — navy primary, hairline secondary, quiet ghost.
 * Variants: 'primary' | 'secondary' | 'quiet' | 'danger' | 'neutral-primary' | 'link-neutral'
 * Sizes: 'xs' | 'sm' | 'md' | 'lg'
 */
export const Button = forwardRef(function Button(
  {
    children,
    variant = 'secondary',
    size = 'md',
    loading = false,
    disabled = false,
    icon,
    prependIcon,
    iconRight,
    className = '',
    style = {},
    type = 'button',
    ...props
  },
  ref
) {
  // Normalize variant aliases from PlaneButton
  const isLinkPrimary = variant === 'link-primary';
  const normalizedVariant =
    variant === 'neutral-primary' || variant === 'outline'
      ? 'secondary'
      : variant === 'link-neutral' || isLinkPrimary
        ? 'quiet'
        : variant;

  const sizeStyles = {
    xs: {
      padding: '0.2rem 0.6rem',
      fontSize: 'var(--text-xs)',
      borderRadius: 'var(--radius-btn, 6px)',
      gap: '0.25rem',
      minHeight: '26px',
    },
    sm: {
      padding: '0.3rem 0.75rem',
      fontSize: 'var(--text-sm)',
      borderRadius: 'var(--radius-btn, 6px)',
      gap: '0.375rem',
      minHeight: '30px',
    },
    md: {
      padding: '0.375rem 0.9rem',
      fontSize: 'var(--text-base)',
      borderRadius: 'var(--radius-btn, 6px)',
      gap: '0.375rem',
      minHeight: '34px',
    },
    lg: {
      padding: '0.5rem 1.1rem',
      fontSize: 'var(--text-base)',
      borderRadius: 'var(--radius-btn, 6px)',
      gap: '0.5rem',
      minHeight: '40px',
    },
  }[size] || {
    padding: '0.375rem 0.9rem',
    fontSize: 'var(--text-base)',
    borderRadius: 'var(--radius-btn, 6px)',
    gap: '0.375rem',
    minHeight: '34px',
  };

  const variantStyles = {
    primary: {
      background: 'var(--color-accent)',
      color: 'var(--color-text-inverse, #ffffff)',
      border: '1px solid color-mix(in srgb, var(--color-accent) 72%, #000)',
      boxShadow: 'none',
      fontWeight: 500,
    },
    secondary: {
      background: 'var(--color-surface)',
      color: 'var(--color-text)',
      border: '1px solid var(--border-subtle, var(--color-border))',
      boxShadow: 'none',
      fontWeight: 450,
    },
    quiet: {
      background: 'transparent',
      color: isLinkPrimary ? 'var(--color-accent)' : 'var(--color-text-muted)',
      border: '1px solid transparent',
      boxShadow: 'none',
      fontWeight: isLinkPrimary ? 500 : 450,
    },
    danger: {
      background: 'var(--badge-blocking-bg)',
      color: 'var(--badge-blocking-text)',
      border: '1px solid var(--badge-blocking-border)',
      boxShadow: 'none',
      fontWeight: 500,
    },
  }[normalizedVariant] || {};

  const effectiveIcon = prependIcon || icon;
  const iconSize = size === 'xs' || size === 'sm' ? 13 : 15;

  const renderIcon = (iconInput) => {
    if (!iconInput) return null;
    if (React.isValidElement(iconInput)) {
      return iconInput;
    }
    const IconComponent = iconInput;
    return <IconComponent size={iconSize} style={{ flexShrink: 0 }} />;
  };

  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={`prose-btn prose-btn--${normalizedVariant} prose-btn--${size} ${className}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'var(--font-sans)',
        lineHeight: 1.25,
        cursor: disabled || loading ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.45 : 1,
        transition:
          'background var(--transition-ui, 180ms ease), color var(--transition-ui, 180ms ease), border-color var(--transition-ui, 180ms ease), opacity var(--transition-ui, 180ms ease)',
        userSelect: 'none',
        whiteSpace: 'nowrap',
        ...sizeStyles,
        ...variantStyles,
        ...style,
      }}
      {...props}
    >
      {loading ? (
        <Loader2 size={iconSize} className="spin" style={{ flexShrink: 0 }} />
      ) : (
        renderIcon(effectiveIcon)
      )}
      {children ? (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '0.375rem',
          }}
        >
          {children}
        </span>
      ) : null}
      {!loading && renderIcon(iconRight)}
    </button>
  );
});

export default Button;

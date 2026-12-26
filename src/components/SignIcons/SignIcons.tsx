import './SignIcons.css';

/*
 * The close cross and the disclosure triangle as drawings. As text (×, ✕, ▶)
 * they sit wherever the font puts them, which is off the middle of the row, and
 * by a different amount for each font and size. Both are decoration: the button
 * around them carries the name.
 */

interface SignIconProps {
  /** Side of the square box in px. The cross itself is half of it. */
  size?: number;
}

export function CloseIcon({ size = 16 }: SignIconProps) {
  return (
    <svg className="sign-icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

/** Points right; the owner rotates it by 90° when open. */
export function TriangleIcon({ size = 12 }: SignIconProps) {
  return (
    <svg className="sign-icon" width={size} height={size} viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <path d="M4 2.5v7L9 6z" />
    </svg>
  );
}

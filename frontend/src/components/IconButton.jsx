import { useId } from 'react';

/**
 * Icon-only button with an accessible name and a visual tooltip.
 * The tooltip appears on hover and keyboard focus; screen readers get the same
 * text through aria-label, plus the shortcut through aria-keyshortcuts.
 */
export function IconButton({ label, shortcut, onClick, disabled, pressed, children, className = '', tooltipSide = 'bottom' }) {
  const tooltipId = useId();
  return (
    <span className={`tooltip-wrap tooltip-${tooltipSide}`}>
      <button
        type="button"
        className={`icon-button ${className}`.trim()}
        aria-label={label}
        aria-keyshortcuts={shortcut?.aria}
        aria-pressed={pressed}
        aria-describedby={shortcut ? tooltipId : undefined}
        onClick={onClick}
        disabled={disabled}
      >
        {children}
      </button>
      <span role="tooltip" id={tooltipId} className="tooltip">
        {label}
        {shortcut && <kbd>{shortcut.label}</kbd>}
      </span>
    </span>
  );
}

import { useCallback, useRef, useState } from 'react';

const MIN = 25;
const MAX = 75;
const STEP = 5;
const clamp = (n) => Math.min(MAX, Math.max(MIN, n));

/**
 * Two resizable columns for desktop. The divider is a focusable ARIA
 * separator: drag it, use Left/Right arrows (Home/End for min/max), or
 * double-click / press Enter to reset to 50/50.
 */
export function SplitPane({ left, right, label = 'Resize panels' }) {
  const [percent, setPercent] = useState(50);
  const containerRef = useRef(null);
  const dragging = useRef(false);

  const fromPointer = useCallback((clientX) => {
    const rect = containerRef.current.getBoundingClientRect();
    setPercent(clamp(((clientX - rect.left) / rect.width) * 100));
  }, []);

  const onPointerDown = (e) => {
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    containerRef.current.classList.add('is-resizing');
  };
  const onPointerMove = (e) => {
    if (dragging.current) fromPointer(e.clientX);
  };
  const onPointerUp = (e) => {
    dragging.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    containerRef.current.classList.remove('is-resizing');
  };

  const onKeyDown = (e) => {
    const actions = {
      ArrowLeft: () => setPercent((p) => clamp(p - STEP)),
      ArrowRight: () => setPercent((p) => clamp(p + STEP)),
      Home: () => setPercent(MIN),
      End: () => setPercent(MAX),
      Enter: () => setPercent(50),
    };
    if (actions[e.key]) {
      e.preventDefault();
      actions[e.key]();
    }
  };

  return (
    <div
      className="split-pane"
      ref={containerRef}
      style={{ gridTemplateColumns: `minmax(0, ${percent}fr) var(--splitter-width) minmax(0, ${100 - percent}fr)` }}
    >
      {left}
      <div
        className="splitter"
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuemin={MIN}
        aria-valuemax={MAX}
        aria-valuenow={Math.round(percent)}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        onDoubleClick={() => setPercent(50)}
      >
        <span className="splitter-handle" aria-hidden="true" />
      </div>
      {right}
    </div>
  );
}

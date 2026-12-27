import React, { useEffect, useId, useState } from 'react';

const POSITION_CLASSES = {
  top: 'bottom-full left-1/2 -translate-x-1/2 mb-2',
  bottom: 'top-full left-1/2 -translate-x-1/2 mt-2',
  'bottom-end': 'top-full right-0 mt-2',
  'top-end': 'bottom-full right-0 mb-2',
  left: 'right-full top-1/2 -translate-y-1/2 mr-2',
  right: 'left-full top-1/2 -translate-y-1/2 ml-2',
};

export default function Tooltip({ content, position = 'top', children, className = '' }) {
  const [visible, setVisible] = useState(false);
  const tooltipId = useId();

  useEffect(() => {
    if (!visible) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setVisible(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visible]);

  if (!content) {
    return children;
  }

  const posClass = POSITION_CLASSES[position] || POSITION_CLASSES.top;
  const canCloneChild = React.isValidElement(children) && children.type !== React.Fragment;

  const existingDescribedBy = canCloneChild ? children.props['aria-describedby'] : undefined;
  const mergedDescribedBy = visible
    ? [existingDescribedBy, tooltipId].filter(Boolean).join(' ')
    : existingDescribedBy;

  const trigger = canCloneChild
    ? React.cloneElement(children, { 'aria-describedby': mergedDescribedBy || undefined })
    : children;

  return (
    <span
      className={`relative inline-flex ${className}`}
      aria-describedby={!canCloneChild && visible ? tooltipId : undefined}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setVisible(false);
      }}
    >
      {trigger}
      {visible && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`absolute ${posClass} pointer-events-none whitespace-nowrap z-50 px-2.5 py-1 rounded-lg font-ui text-[11px] font-medium leading-tight text-on-surface dark:text-white bg-white/95 dark:bg-[#1a1d1c]/95 backdrop-blur-md border border-black/[0.08] dark:border-white/[0.12] shadow-[0_4px_16px_rgba(0,0,0,0.08)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-opacity duration-150`}
        >
          {content}
        </span>
      )}
    </span>
  );
}

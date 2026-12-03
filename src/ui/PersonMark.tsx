import type { ReactElement } from 'react';

/**
 * Each mark's shape (PPL-4), drawn in a 9 by 9 box. Shape tells people apart, colour (theme.css
 * --mark-N) helps: no four colours stay apart for every kind of colour blindness in both modes.
 */
const SHAPES: readonly ReactElement[] = [
  <circle key="circle" cx="4.5" cy="4.5" r="4" />,
  <rect key="square" x="0.75" y="0.75" width="7.5" height="7.5" rx="1" />,
  <polygon key="triangle" points="4.5,0.25 8.75,8.25 0.25,8.25" />,
  <polygon key="diamond" points="4.5,0 9,4.5 4.5,9 0,4.5" />,
];

/** A followed person's mark: under my days, beside their name and on their chip. Decorative; their name says who. */
export function PersonMark({ mark }: { mark: number }) {
  return (
    <svg className={`mark mark-${mark}`} viewBox="0 0 9 9" aria-hidden="true" focusable="false">
      {SHAPES[mark]}
    </svg>
  );
}

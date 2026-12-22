'use client';

import { cn } from '@/lib/utils';
import { motion, useReducedMotion } from 'motion/react';
import * as React from 'react';

type PageControlBackgroundStyle = 'automatic' | 'prominent' | 'minimal';

type PageControlProps = Omit<
  React.ComponentProps<'div'>,
  'onChange' | 'defaultValue'
> & {
  count: number;
  value?: number;
  defaultValue?: number;
  onValueChange?: (page: number) => void;
  backgroundStyle?: PageControlBackgroundStyle;
  allowsContinuousInteraction?: boolean;
  hidesForSinglePage?: boolean;
  maxVisibleDots?: number;
};

const DOT_SIZE = 7;
const DOT_GAP = 8;
const DOT_PITCH = DOT_SIZE + DOT_GAP;
const TRACK_PAD_X = 12;
const DRAG_THRESHOLD = 4;

const PLATTER_SPRING = {
  type: 'spring',
  stiffness: 480,
  damping: 32,
  mass: 0.7,
} as const;

const TRACK_SPRING = {
  type: 'spring',
  stiffness: 420,
  damping: 34,
  mass: 0.75,
} as const;

const DOT_SPRING = {
  type: 'spring',
  stiffness: 520,
  damping: 34,
  mass: 0.65,
} as const;

function clampPage(page: number, count: number) {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.round(page)));
}

type DragState = {
  pointerId: number;
  startX: number;
  dotIndex: number | null;
  moved: boolean;
};

function PageControl({
  count,
  value: controlledValue,
  defaultValue = 0,
  onValueChange,
  backgroundStyle = 'automatic',
  allowsContinuousInteraction = true,
  hidesForSinglePage = false,
  maxVisibleDots = 7,
  className,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onKeyDown,
  ...props
}: PageControlProps) {
  const reduced = useReducedMotion() ?? false;
  const [uncontrolled, setUncontrolled] = React.useState(() =>
    clampPage(defaultValue, count),
  );
  const [isPressed, setIsPressed] = React.useState(false);
  const [isScrubbing, setIsScrubbing] = React.useState(false);
  const [rubberOffset, setRubberOffset] = React.useState(0);

  const rootRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<DragState | null>(null);

  const isControlled = controlledValue !== undefined;
  const currentPage = clampPage(
    isControlled ? controlledValue : uncontrolled,
    count,
  );

  const setPage = React.useCallback(
    (next: number) => {
      const clamped = clampPage(next, count);
      if (clamped === currentPage) return;
      if (!isControlled) setUncontrolled(clamped);
      onValueChange?.(clamped);
    },
    [count, currentPage, isControlled, onValueChange],
  );

  if (count <= 0 || (hidesForSinglePage && count <= 1)) {
    return null;
  }

  const maxDots = Math.max(3, Math.floor(maxVisibleDots));
  const visibleCount = Math.min(count, maxDots);
  const isOverflowing = count > maxDots;
  const halfWindow = Math.floor(maxDots / 2);
  const windowStart = isOverflowing
    ? Math.max(0, Math.min(count - maxDots, currentPage - halfWindow))
    : 0;
  const hasLeftOverflow = windowStart > 0;
  const hasRightOverflow = windowStart + maxDots < count;

  const viewportWidth = visibleCount * DOT_PITCH - DOT_GAP + 4;
  const showPlatter =
    backgroundStyle === 'prominent' ||
    (backgroundStyle === 'automatic' && (isPressed || isScrubbing));

  function scrubToClientX(clientX: number) {
    const el = rootRef.current;
    if (!el || count <= 1) return;
    const rect = el.getBoundingClientRect();
    const usable = Math.max(1, rect.width - TRACK_PAD_X * 2);
    const rawRatio = (clientX - (rect.left + TRACK_PAD_X)) / usable;
    const clampedRatio = Math.max(0, Math.min(1, rawRatio));
    const next = Math.round(clampedRatio * (count - 1));
    setPage(next);

    // subtle edge resistance when dragging past the first or last dot
    if (rawRatio < 0) {
      setRubberOffset(Math.max(-4, rawRatio * 12));
    } else if (rawRatio > 1) {
      setRubberOffset(Math.min(4, (rawRatio - 1) * 12));
    } else {
      setRubberOffset(0);
    }
  }

  function resetDrag() {
    dragRef.current = null;
    setIsPressed(false);
    setIsScrubbing(false);
    setRubberOffset(0);
  }

  return (
    <div
      ref={rootRef}
      role="slider"
      tabIndex={0}
      aria-label={props['aria-label'] ?? 'Page control'}
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={currentPage + 1}
      aria-valuetext={`Page ${currentPage + 1} of ${count}`}
      data-slot="page-control"
      data-background={backgroundStyle}
      data-scrubbing={isScrubbing ? '' : undefined}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        if (event.defaultPrevented || event.button !== 0) return;

        const target = event.target as HTMLElement | null;
        const dotEl = target?.closest<HTMLElement>('[data-dot-index]');
        const dotIndex = dotEl ? Number(dotEl.dataset.dotIndex) : null;

        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          dotIndex: Number.isNaN(dotIndex) ? null : dotIndex,
          moved: false,
        };
        setIsPressed(true);
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        const drag = dragRef.current;
        if (
          event.defaultPrevented ||
          !drag ||
          drag.pointerId !== event.pointerId ||
          !allowsContinuousInteraction
        ) {
          return;
        }

        if (
          !drag.moved &&
          Math.abs(event.clientX - drag.startX) >= DRAG_THRESHOLD
        ) {
          drag.moved = true;
          setIsScrubbing(true);
        }
        if (drag.moved) {
          scrubToClientX(event.clientX);
        }
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event);
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;

        if (!drag.moved) {
          if (drag.dotIndex !== null && drag.dotIndex !== currentPage) {
            setPage(drag.dotIndex);
          } else {
            const rect = event.currentTarget.getBoundingClientRect();
            const isLeftHalf = event.clientX < rect.left + rect.width / 2;
            setPage(currentPage + (isLeftHalf ? -1 : 1));
          }
        }
        resetDrag();
      }}
      onPointerCancel={(event) => {
        onPointerCancel?.(event);
        if (dragRef.current?.pointerId === event.pointerId) resetDrag();
      }}
      onLostPointerCapture={(event) => {
        onLostPointerCapture?.(event);
        if (dragRef.current?.pointerId === event.pointerId) resetDrag();
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
          event.preventDefault();
          setPage(currentPage + 1);
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
          event.preventDefault();
          setPage(currentPage - 1);
        } else if (event.key === 'Home') {
          event.preventDefault();
          setPage(0);
        } else if (event.key === 'End') {
          event.preventDefault();
          setPage(count - 1);
        }
      }}
      className={cn(
        'relative inline-flex touch-pan-y select-none items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40',
        allowsContinuousInteraction
          ? 'cursor-grab active:cursor-grabbing'
          : 'cursor-pointer',
        className,
      )}
      {...props}
    >
      <motion.div
        animate={
          reduced
            ? undefined
            : {
                scale: isScrubbing ? 1.07 : isPressed ? 1.03 : 1,
                x: rubberOffset,
              }
        }
        transition={reduced ? { duration: 0 } : PLATTER_SPRING}
        className="relative inline-flex h-7 items-center justify-center rounded-full px-3"
      >
        {/* frosted glass pill platter */}
        <motion.span
          aria-hidden="true"
          data-slot="page-control-platter"
          initial={false}
          animate={{
            opacity: showPlatter ? 1 : 0,
            scale: showPlatter ? 1 : 0.92,
          }}
          transition={reduced ? { duration: 0 } : PLATTER_SPRING}
          className="pointer-events-none absolute inset-0 rounded-full bg-black/[0.06] shadow-[inset_0_0.5px_0_rgba(255,255,255,0.65),0_2px_10px_rgba(0,0,0,0.06)] ring-1 ring-inset ring-black/[0.06] backdrop-blur-md dark:bg-white/[0.12] dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.22),0_2px_10px_rgba(0,0,0,0.32)] dark:ring-white/[0.14]"
        />

        <div
          className="relative z-10 overflow-hidden py-1"
          style={{ width: viewportWidth }}
        >
          <motion.div
            className="flex items-center px-[2px]"
            style={{ gap: DOT_GAP }}
            initial={false}
            animate={{ x: -windowStart * DOT_PITCH }}
            transition={reduced ? { duration: 0 } : TRACK_SPRING}
          >
            {Array.from({ length: count }, (_, index) => {
              const isActive = index === currentPage;
              const inWindow =
                index >= windowStart && index < windowStart + maxDots;

              let dotScale = 1;
              let dotOpacity = 1;

              if (!inWindow) {
                dotScale = 0;
                dotOpacity = 0;
              } else if (isActive) {
                dotScale = isScrubbing ? 1.15 : 1;
                dotOpacity = 1;
              } else if (
                (hasLeftOverflow && index === windowStart) ||
                (hasRightOverflow && index === windowStart + maxDots - 1)
              ) {
                dotScale = 0.45;
                dotOpacity = 0.45;
              } else if (
                maxDots >= 5 &&
                ((hasLeftOverflow && index === windowStart + 1) ||
                  (hasRightOverflow && index === windowStart + maxDots - 2))
              ) {
                dotScale = 0.72;
                dotOpacity = 0.72;
              }

              return (
                <motion.span
                  key={index}
                  aria-hidden="true"
                  data-dot-index={index}
                  data-active={isActive ? '' : undefined}
                  initial={false}
                  animate={{
                    scale: dotScale,
                    opacity: dotOpacity,
                  }}
                  transition={reduced ? { duration: 0 } : DOT_SPRING}
                  style={{ width: DOT_SIZE, height: DOT_SIZE }}
                  className={cn(
                    'block shrink-0 rounded-full motion-safe:transition-colors motion-safe:duration-150',
                    isActive
                      ? 'bg-foreground'
                      : 'bg-foreground/28 hover:bg-foreground/45',
                  )}
                />
              );
            })}
          </motion.div>
        </div>
      </motion.div>
    </div>
  );
}

export { PageControl };
export type { PageControlProps, PageControlBackgroundStyle };

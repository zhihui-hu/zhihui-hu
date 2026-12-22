'use client';

import { Slot } from '@/lib/slot';
import { cn } from '@/lib/utils';
import * as React from 'react';

const TooltipDelayContext = React.createContext<number>(150);

type TooltipContextValue = {
  open: boolean;
  show: () => void;
  hide: () => void;
  id: string;
};

const TooltipContext = React.createContext<TooltipContextValue | null>(null);

function TooltipProvider({
  delayDuration = 150,
  children,
}: {
  delayDuration?: number;
  children: React.ReactNode;
}) {
  return (
    <TooltipDelayContext.Provider value={delayDuration}>
      {children}
    </TooltipDelayContext.Provider>
  );
}

type TooltipProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delayDuration?: number;
  children: React.ReactNode;
};

function Tooltip({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  delayDuration,
  children,
}: TooltipProps) {
  const inheritedDelay = React.useContext(TooltipDelayContext);
  const delay = delayDuration ?? inheritedDelay;
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolled;
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = React.useId();

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolled(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const show = React.useCallback(() => {
    clearTimer();
    timerRef.current = setTimeout(() => setOpen(true), delay);
  }, [delay, setOpen]);

  const hide = React.useCallback(() => {
    clearTimer();
    setOpen(false);
  }, [setOpen]);

  React.useEffect(() => clearTimer, []);

  return (
    <TooltipContext.Provider value={{ open, show, hide, id }}>
      <span data-slot="tooltip" className="relative inline-flex">
        {children}
      </span>
    </TooltipContext.Provider>
  );
}

function TooltipTrigger({
  asChild = false,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  ...props
}: React.ComponentProps<'button'> & { asChild?: boolean }) {
  const ctx = React.useContext(TooltipContext);
  const Comp = asChild ? Slot : 'button';

  return (
    <Comp
      type={asChild ? undefined : 'button'}
      aria-describedby={ctx?.open ? ctx.id : undefined}
      data-slot="tooltip-trigger"
      onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
        onMouseEnter?.(e);
        ctx?.show();
      }}
      onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
        onMouseLeave?.(e);
        ctx?.hide();
      }}
      onFocus={(e: React.FocusEvent<HTMLButtonElement>) => {
        onFocus?.(e);
        ctx?.show();
      }}
      onBlur={(e: React.FocusEvent<HTMLButtonElement>) => {
        onBlur?.(e);
        ctx?.hide();
      }}
      {...props}
    />
  );
}

function TooltipContent({
  className,
  side = 'top',
  children,
  ...props
}: React.ComponentProps<'div'> & {
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  const ctx = React.useContext(TooltipContext);
  if (!ctx?.open) return null;

  return (
    <div
      id={ctx.id}
      role="tooltip"
      data-slot="tooltip-content"
      data-side={side}
      className={cn(
        't-tooltip-in pointer-events-none absolute z-50 w-max max-w-xs rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background shadow-md',
        side === 'top' &&
          'bottom-full left-1/2 mb-2 origin-bottom -translate-x-1/2',
        side === 'bottom' &&
          'top-full left-1/2 mt-2 origin-top -translate-x-1/2',
        side === 'left' &&
          'top-1/2 right-full mr-2 origin-right -translate-y-1/2',
        side === 'right' &&
          'top-1/2 left-full ml-2 origin-left -translate-y-1/2',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };

'use client';

import { cn } from '@/lib/utils';
import { Squircle } from '@squircle-js/react';
import * as React from 'react';

export type CardVariant = 'default' | 'glass';

export type CardProps = React.ComponentProps<'div'> & {
  variant?: CardVariant;
  cornerRadius?: number;
  cornerSmoothing?: number;
};

function Card({
  className,
  variant = 'default',
  cornerRadius = 24,
  cornerSmoothing = 1,
  children,
  ...props
}: CardProps) {
  const isGlass = variant === 'glass';

  return (
    <div
      data-slot="card-frame"
      data-variant={variant}
      className={cn(
        'relative',
        isGlass
          ? 'drop-shadow-[0_12px_32px_rgba(0,0,0,0.12)] dark:drop-shadow-[0_14px_36px_rgba(0,0,0,0.45)]'
          : 'drop-shadow-[0_1px_2px_rgba(0,0,0,0.04)] drop-shadow-[0_4px_14px_rgba(0,0,0,0.06)] dark:drop-shadow-[0_2px_10px_rgba(0,0,0,0.4)]',
        className,
      )}
    >
      <Squircle
        asChild
        cornerRadius={cornerRadius}
        cornerSmoothing={cornerSmoothing}
      >
        <div
          data-slot="card"
          data-variant={variant}
          className={cn(
            'relative flex size-full flex-col gap-4 py-5 text-card-foreground has-data-[slot=card-media]:pt-0',
            isGlass
              ? 'bg-white/62 backdrop-blur-2xl backdrop-saturate-180 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),inset_0_0_0_1px_rgba(255,255,255,0.45)] dark:bg-[#1E1E22]/60 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.2),inset_0_0_0_1px_rgba(255,255,255,0.12)]'
              : 'bg-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)] dark:bg-[#1C1C1E] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.09)]',
          )}
          {...props}
        >
          {isGlass ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[linear-gradient(145deg,rgba(255,255,255,0.42)_0%,rgba(255,255,255,0.06)_42%,transparent_65%,rgba(255,255,255,0.16)_100%)] dark:bg-[linear-gradient(145deg,rgba(255,255,255,0.14)_0%,rgba(255,255,255,0.02)_42%,transparent_65%,rgba(255,255,255,0.07)_100%)]"
            />
          ) : null}
          {children}
        </div>
      </Squircle>
    </div>
  );
}

function CardMedia({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-media"
      className={cn('relative w-full overflow-hidden', className)}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        '@container/card-header relative grid auto-rows-min grid-rows-[auto_auto] items-start gap-2 px-6 has-data-[slot=card-action]:grid-cols-[1fr_auto] [.border-b]:pb-6',
        className,
      )}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-title"
      className={cn('leading-none font-semibold', className)}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        'col-start-2 row-span-2 row-start-1 self-start justify-self-end',
        className,
      )}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-content"
      className={cn('relative px-6', className)}
      {...props}
    />
  );
}

function CardFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        'relative flex items-center px-6 [.border-t]:pt-6',
        className,
      )}
      {...props}
    />
  );
}

export {
  Card,
  CardMedia,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
};

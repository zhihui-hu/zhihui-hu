'use client';

import {
  getBlogSafeInternalHref,
  isBlogDirectActionLink,
  isBlogInternalPath,
  isBlogSameSiteUrl,
  isBlogStaticAssetLink,
  isBlogTrustedExternalUrl,
  resolveBlogUrl,
} from '@/components/blog/link-safety';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/dialog';
import { AlertTriangleIcon, ExternalLinkIcon } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';

function ExternalLinkWarningDialog({
  href,
  open,
  onOpenChange,
}: {
  href: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const resolvedUrl = href ? resolveBlogUrl(href) : null;
  const displayHref = resolvedUrl?.toString() ?? href;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        className="w-[min(380px,calc(100vw-2rem))]"
        variant="glass"
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangleIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-amber-500"
            />
            即将离开本站
          </AlertDialogTitle>
          <AlertDialogDescription>
            这个链接会打开非信任站点。请先确认链接地址无误，再决定是否继续访问。
          </AlertDialogDescription>
          <div className="mt-2 rounded-2xl border border-border/60 bg-background/60 px-3 py-2">
            <p className="text-[11px] text-muted-foreground">目标链接</p>
            <p className="mt-0.5 break-all font-mono text-xs text-foreground">
              {displayHref}
            </p>
          </div>
        </AlertDialogHeader>

        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            className="gap-1.5"
            onClick={() => {
              window.open(displayHref, '_blank', 'noopener,noreferrer');
            }}
            preferred
          >
            <ExternalLinkIcon aria-hidden="true" className="size-4" />
            继续访问
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function useBlogExternalLinkWarning() {
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  const openWarning = useCallback((href: string) => {
    setPendingHref(href);
  }, []);

  const dialog = useMemo(
    () => (
      <ExternalLinkWarningDialog
        href={pendingHref ?? ''}
        onOpenChange={(open) => {
          if (!open) {
            setPendingHref(null);
          }
        }}
        open={pendingHref !== null}
      />
    ),
    [pendingHref],
  );

  return {
    dialog,
    openWarning,
  };
}

type BlogLinkProps = React.ComponentProps<'a'> & {
  href?: string;
  transitionTypes?: string[];
};

export function BlogLink({
  href = '',
  onClick,
  rel,
  target,
  transitionTypes,
  ...props
}: BlogLinkProps) {
  const { dialog, openWarning } = useBlogExternalLinkWarning();
  const resolvedUrl = href ? resolveBlogUrl(href) : null;
  const isSameSite = resolvedUrl ? isBlogSameSiteUrl(resolvedUrl) : false;
  const isTrustedExternal = resolvedUrl
    ? isBlogTrustedExternalUrl(resolvedUrl)
    : false;

  if (!href) {
    return <a {...props} />;
  }

  if (href.startsWith('#')) {
    return <a href={href} onClick={onClick} {...props} />;
  }

  if (isBlogStaticAssetLink(href) || isBlogDirectActionLink(href)) {
    return <a href={href} onClick={onClick} {...props} />;
  }

  if (isBlogInternalPath(href)) {
    return (
      <Link
        href={href}
        onClick={onClick}
        transitionTypes={transitionTypes}
        {...props}
      >
        {props.children}
      </Link>
    );
  }

  if (resolvedUrl && isSameSite) {
    return (
      <Link
        href={getBlogSafeInternalHref(resolvedUrl)}
        onClick={onClick}
        transitionTypes={transitionTypes}
        {...props}
      >
        {props.children}
      </Link>
    );
  }

  if (resolvedUrl && isTrustedExternal) {
    return (
      <a
        href={href}
        onClick={onClick}
        rel={rel ?? 'noopener noreferrer'}
        target={target ?? '_blank'}
        {...props}
      />
    );
  }

  return (
    <>
      <a
        href={href}
        onClick={(event) => {
          onClick?.(event);

          if (event.defaultPrevented) {
            return;
          }

          event.preventDefault();
          openWarning(href);
        }}
        rel={rel ?? 'noopener noreferrer'}
        target={target ?? '_blank'}
        {...props}
      />

      {dialog}
    </>
  );
}

'use client';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ArrowUpIcon } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export function BackToTop() {
  const [visible, setVisible] = useState(false);
  const ticking = useRef(false);
  const pathname = usePathname();
  // post pages use the scroll-progress pill below xl
  const isPost = /^\/blog\/[^/]+/.test(pathname);

  useEffect(() => {
    const onScroll = () => {
      if (ticking.current) return;
      ticking.current = true;
      requestAnimationFrame(() => {
        setVisible(window.scrollY > 300);
        ticking.current = false;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <Button
      aria-label="回到顶部"
      className={cn(
        'fixed right-8 bottom-8 z-50 rounded-full text-muted-foreground [corner-shape:round] hover:text-foreground',
        'transition-[opacity,transform,background-color,color] duration-200',
        isPost ? 'hidden xl:inline-flex' : 'inline-flex',
        visible
          ? 'pointer-events-auto translate-y-0 opacity-100'
          : 'pointer-events-none translate-y-1.5 opacity-0',
      )}
      onClick={scrollToTop}
      size="icon"
      tabIndex={visible ? 0 : -1}
      type="button"
      variant="outline"
    >
      <ArrowUpIcon aria-hidden="true" className="size-4" />
    </Button>
  );
}

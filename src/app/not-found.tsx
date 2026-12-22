'use client';

import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { FluidOrb } from '@/components/ui/fluid-orb';
import { ArrowLeftIcon } from 'lucide-react';
import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Empty className="max-w-md border-0 p-6">
        <EmptyHeader>
          <EmptyMedia className="mb-4">
            <FluidOrb
              aria-hidden="true"
              className="shadow-[0_24px_48px_-24px_rgba(26,115,242,0.42)]"
              size={140}
            />
          </EmptyMedia>
          <p className="font-mono text-xs font-medium tracking-widest text-muted-foreground">
            404
          </p>
          <EmptyTitle className="text-2xl font-semibold tracking-tight">
            页面未找到
          </EmptyTitle>
          <EmptyDescription>
            你访问的页面可能已移动或不存在，可以返回首页继续浏览。
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            asChild
            className="rounded-full px-5 [corner-shape:round]"
            size="lg"
          >
            <Link href="/">
              <ArrowLeftIcon aria-hidden="true" className="size-4" />
              返回首页
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

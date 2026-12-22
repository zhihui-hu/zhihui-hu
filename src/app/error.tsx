'use client';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { AlertCircleIcon, HomeIcon, RotateCcwIcon } from 'lucide-react';
import Link from 'next/link';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <title>出错了</title>
      <Empty className="max-w-md border-0 p-6">
        <EmptyHeader>
          <EmptyMedia
            className="size-12 rounded-2xl bg-destructive/10 text-destructive"
            variant="icon"
          >
            <AlertCircleIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle className="text-2xl font-semibold tracking-tight">
            页面加载出错了
          </EmptyTitle>
          <EmptyDescription>
            渲染当前页面时发生了意外错误，你可以尝试重新加载或返回首页。
          </EmptyDescription>
        </EmptyHeader>

        <EmptyContent>
          {error.message ? (
            <Alert className="text-left" variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>错误信息</AlertTitle>
              <AlertDescription className="break-all font-mono text-xs">
                {error.message}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <Button
              className="rounded-full px-5 [corner-shape:round]"
              onClick={reset}
              size="lg"
              variant="outline"
            >
              <RotateCcwIcon aria-hidden="true" className="size-4" />
              重试
            </Button>
            <Button
              asChild
              className="rounded-full px-5 [corner-shape:round]"
              size="lg"
            >
              <Link href="/">
                <HomeIcon aria-hidden="true" className="size-4" />
                返回首页
              </Link>
            </Button>
          </div>
        </EmptyContent>
      </Empty>
    </div>
  );
}

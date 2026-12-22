import {
  SharedElementTransition,
  getSharedTitleTransitionName,
} from '@/components/route-view-transitions';
import { Badge } from '@/components/ui/badge';
import {
  type BlogPost,
  estimateBlogReadingTime,
  formatBlogDate,
  getBlogWordCount,
} from '@/lib/blog';

import { RelativeTime } from './relative-time';

interface PostHeaderProps {
  post: BlogPost;
}

export function PostHeader({ post }: PostHeaderProps) {
  const wordCount = getBlogWordCount(post.content);
  const readingTime = estimateBlogReadingTime(post.content);
  const formattedDate = formatBlogDate(post.metadata.publishedAt);
  const tags = post.metadata.tags ?? [];
  const title = post.metadata.title;
  const subtitleStart = title.indexOf('：') + 1;

  return (
    <header className="mb-10">
      <SharedElementTransition
        name={getSharedTitleTransitionName('blog', post.slug)}
      >
        <h1 className="title text-[clamp(1.85rem,4.25vw,2.75rem)] leading-[1.16] font-bold tracking-[-0.035em] wrap-anywhere text-foreground [line-break:strict]">
          {subtitleStart > 0 && subtitleStart < title.length ? (
            <>
              <span className="inline-block max-w-full align-top">
                {title.slice(0, subtitleStart)}
              </span>{' '}
              <span className="inline-block max-w-full align-top">
                {title.slice(subtitleStart).trimStart()}
              </span>
            </>
          ) : (
            title
          )}
        </h1>
      </SharedElementTransition>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
        <RelativeTime
          className="tabular-nums"
          dateTime={post.metadata.publishedAt}
          fallback={formattedDate}
        />
        <span aria-hidden="true" className="size-1 rounded-full bg-border" />
        <span className="tabular-nums">
          {wordCount.toLocaleString()} 字 · {readingTime} 分钟读完
        </span>
        {tags.length > 0 ? (
          <ul className="flex basis-full flex-wrap gap-1.5 sm:basis-auto sm:pl-1">
            {tags.map((tag) => (
              <li key={tag}>
                <Badge
                  className="bg-foreground/[0.05] px-2.5 text-foreground/70 dark:bg-foreground/[0.08]"
                  variant="secondary"
                >
                  {tag}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </header>
  );
}

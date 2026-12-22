import pkg from '@/../package.json';
import { InteractiveGridBackground } from '@/components/home/interactive-grid-background';
import { ThemeProvider } from '@/components/theme/provider';
import { AppInfo } from '@/components/ui/app-info';
import { TooltipProvider } from '@/components/ui/tooltip';
import { UpdateNotice } from '@/components/ui/update-notice';

import { QueryProvider } from './query';

const APP_INFO = {
  [pkg.name]: pkg.version,
  'build time': process.env.NEXT_PUBLIC_BUILD_TIME ?? 'dev',
};

const UPDATE_NOTICE_LABELS = {
  title: '发现新版本',
  description: '更新已准备好，刷新即可体验最新版本。',
  action: '刷新更新',
  updating: '正在更新…',
  later: '稍后再说',
};

export function Providers({ children }: React.PropsWithChildren) {
  return (
    <ThemeProvider>
      <AppInfo info={APP_INFO} />
      <UpdateNotice labels={UPDATE_NOTICE_LABELS} />
      <div className="relative min-h-screen">
        <InteractiveGridBackground className="fixed inset-0 z-0" />
        <div className="relative z-10">
          <QueryProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </QueryProvider>
        </div>
      </div>
    </ThemeProvider>
  );
}

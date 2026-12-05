'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('App error boundary caught:', error);
  }, [error]);

  return (
    <main className="flex min-h-[calc(100dvh-88px)] flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/mascot/curious.png"
        alt="Chief Coo"
        width={140}
        height={126}
        className="h-36 w-auto object-contain drop-shadow-sm"
      />
      <div className="space-y-1.5">
        <h1 className="font-display text-[22px] font-bold text-ink">
          Chief Coo hit a small breeze
        </h1>
        <p className="max-w-[300px] text-[14px] leading-relaxed text-muted">
          Something unexpected happened on this screen. Give it another try and we&rsquo;ll pick right back up.
        </p>
      </div>
      <div className="mt-2 flex w-full max-w-[260px] flex-col gap-2.5">
        <Button onClick={reset} className="w-full">
          Try again
        </Button>
        <Link
          href="/home"
          className="inline-flex min-h-[44px] items-center justify-center rounded-btn border border-line bg-surface px-4 text-[14px] font-bold text-ink transition active:scale-95"
        >
          Back to Home
        </Link>
      </div>
    </main>
  );
}

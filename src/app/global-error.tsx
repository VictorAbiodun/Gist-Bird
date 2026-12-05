'use client';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col items-center justify-center bg-bg px-6 text-center text-ink">
        <div className="max-w-[340px] space-y-4">
          <h1 className="font-display text-[24px] font-bold">Something went wrong</h1>
          <p className="text-[14px] text-muted">
            Chief Coo ran into an unexpected hiccup. Tap below to reload the app.
          </p>
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-[48px] w-full items-center justify-center rounded-btn bg-primary px-5 font-bold text-on-primary transition active:scale-95"
          >
            Reload Gist Bird
          </button>
        </div>
      </body>
    </html>
  );
}

import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/mascot/curious.png"
        alt="Chief Coo"
        width={140}
        height={126}
        className="h-36 w-auto object-contain drop-shadow-sm"
      />
      <div className="space-y-1">
        <h1 className="font-display text-[24px] font-bold text-ink">Nothing on this branch</h1>
        <p className="max-w-[300px] text-[14px] text-muted">
          This page may have flown away or the link is no longer active.
        </p>
      </div>
      <Link
        href="/home"
        className="mt-2 inline-flex min-h-[48px] w-full max-w-[240px] items-center justify-center rounded-btn bg-primary px-5 font-bold text-on-primary transition active:scale-95"
      >
        Back to the Tree
      </Link>
    </main>
  );
}

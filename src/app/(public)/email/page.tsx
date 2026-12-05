import Link from 'next/link';
import { Header } from '@/components/ui';
import { EmailForm } from '@/components/AuthForms';
import { VaoBadge } from '@/components/VaoBadge';

export default function EmailPage() {
  return (
    <main className="flex min-h-[100svh] flex-col bg-bg">
      <div className="bg-gradient-to-b from-[#D7F4E3]/80 via-[#ECF9F1]/40 to-bg pb-3 dark:from-[#13291D] dark:via-[#102017]/60 dark:to-bg">
        <Header back="/welcome" />
        <div className="px-5 pt-2">
          <div className="flex items-center gap-3.5">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-surface p-1 shadow-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/mascot/cool.jpg" alt="" className="h-full w-full rounded-xl object-cover" />
            </div>
            <div>
              <h1 className="font-display text-[26px] font-extrabold leading-tight text-ink">
                Join Gist Bird
              </h1>
              <p className="text-[13.5px] text-muted">
                Your email is only for sign-in and never shown publicly.
              </p>
            </div>
          </div>

          {/* Segmented Log In / Create Account Switcher */}
          <div className="mt-5 grid grid-cols-2 rounded-full border border-line bg-surface-alt/70 p-1">
            <Link
              href="/login"
              className="rounded-full py-2 text-center text-[13px] font-semibold text-muted transition-colors hover:text-ink"
            >
              Log in
            </Link>
            <span className="rounded-full bg-surface py-2 text-center text-[13px] font-bold text-ink shadow-xs">
              Create account
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between px-5 pb-6 pt-2">
        <div className="rounded-[24px] border border-line bg-surface p-5 shadow-xs">
          <EmailForm />
        </div>

        <div className="flex flex-col items-center pt-6">
          <VaoBadge />
        </div>
      </div>
    </main>
  );
}

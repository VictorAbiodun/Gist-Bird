import { Header } from '@/components/ui';
import { VerifyForm } from '@/components/AuthForms';
import { Icon } from '@/components/Icon';
import { VaoBadge } from '@/components/VaoBadge';

const mask = (e: string) => e.replace(/^(.{2}).*(@.*)$/, '$1***$2');

export default function VerifyPage({ searchParams }: { searchParams: { email?: string } }) {
  const email = searchParams.email ?? '';
  return (
    <main className="flex min-h-[100svh] flex-col bg-bg">
      <div className="bg-gradient-to-b from-[#D7F4E3]/80 via-[#ECF9F1]/40 to-bg pb-3 dark:from-[#13291D] dark:via-[#102017]/60 dark:to-bg">
        <Header back="/email" />
        <div className="px-5 pt-2">
          <h1 className="font-display text-[26px] font-extrabold leading-tight text-ink">
            Check your email
          </h1>
          <div className="mt-2 inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-semibold text-ink shadow-2xs">
            <Icon name="mail" size={15} className="text-primary" />
            <span>{email ? mask(email) : 'your inbox'}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between px-5 pb-6 pt-2">
        <div className="rounded-[24px] border border-line bg-surface p-5 shadow-xs">
          <VerifyForm email={email} />
        </div>

        <div className="flex flex-col items-center pt-6">
          <VaoBadge />
        </div>
      </div>
    </main>
  );
}

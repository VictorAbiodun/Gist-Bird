import Link from 'next/link';
import { signOut } from '@/app/actions/auth';
import { Header } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { DarkModeToggle } from '@/components/DarkModeToggle';
import { ReplayTutorialRow } from '@/components/ReplayTutorialRow';
import { PermissionsSettingsRow } from '@/components/PermissionsSettingsRow';
import { VaoBadge } from '@/components/VaoBadge';

const Row = ({ href, title }: { href: string; title: string }) => (
  <Link href={href} className="flex min-h-[56px] items-center rounded-card border-[1.5px] border-line bg-surface p-3.5 font-bold"><span className="flex-1">{title}</span><Icon name="chev" size={20} className="text-muted" /></Link>
);

export default function Settings() {
  return (
    <main>
      <Header title="Settings" back="/me" />
      <div className="space-y-3 px-5 pt-2">
        <Row href="/settings/verify-school" title="Verify university email" />
        <Row href="/settings/password" title="Set or change password" />
        <Row href="/notifications" title="Notifications" />
        <PermissionsSettingsRow />
        <Row href="/settings/blocked" title="Blocked people" />
        <Row href="/rules" title="Rules and privacy" />
        <ReplayTutorialRow />
        <div className="flex min-h-[56px] items-center rounded-card border-[1.5px] border-line bg-surface p-3.5 font-bold">
          <span className="flex-1">Dark mode</span>
          <DarkModeToggle />
        </div>
        <form action={signOut}>
          <button className="flex min-h-[56px] w-full items-center gap-3 rounded-card border-[1.5px] border-line bg-surface p-3.5 text-left font-bold">
            <Icon name="logOut" size={18} />
            <span className="flex-1">Log out</span>
          </button>
        </form>
        <Link href="/settings/delete" className="flex min-h-[56px] items-center rounded-card border-[1.5px] border-line bg-surface p-3.5 font-bold text-danger">Delete account</Link>
      </div>
      <div className="mt-7 flex flex-col items-center gap-1.5 pb-6">
        <VaoBadge showTagline />
        <p className="text-[11px] text-muted">Gist Bird v0.1.0</p>
      </div>
    </main>
  );
}

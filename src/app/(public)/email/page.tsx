import { Header } from '@/components/ui';
import { EmailForm } from '@/components/AuthForms';

export default function EmailPage() {
  return (
    <main className="min-h-dvh bg-bg pb-8">
      <Header back="/welcome" />
      <div className="space-y-4 px-5 pt-2">
        <h1 className="text-[28px] leading-[34px]">Join Gist Bird</h1>
        <p className="text-muted">
          Tell us who you are so we can set up your profile. Your email is never shown to anyone.
        </p>
        <EmailForm />
      </div>
    </main>
  );
}

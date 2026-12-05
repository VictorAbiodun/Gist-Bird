'use client';
import { useRef, useState } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import Link from 'next/link';
import {
  requestCode,
  verifyCode,
  loginWithPassword,
  setPassword,
  requestSchoolVerification,
  type FormState,
} from '@/app/actions/auth';
import { Button, Field, inputCls, Notice } from './ui';
import { Icon } from './Icon';
import type { AccountType } from '@/lib/types';

function Submit({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className="w-full">
      {pending ? 'One moment…' : children}
    </Button>
  );
}
const initial: FormState = {};

export function LoginForm() {
  const [state, action] = useFormState(loginWithPassword, initial);
  return (
    <form action={action} className="space-y-4" noValidate>
      <Field label="Email address" error={state.error}>
        <input
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          className={`${inputCls(!!state.error)} h-[52px]`}
          aria-invalid={!!state.error}
        />
      </Field>
      <Field label="Password">
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          placeholder="••••••••"
          className={`${inputCls(!!state.error)} h-[52px]`}
        />
      </Field>
      {state.error && (
        <Notice tone="err" title="Could not log in">
          {state.error}
        </Notice>
      )}
      <Submit>Log in</Submit>
      <div className="flex flex-col gap-2 pt-2 text-center text-label">
        <Link href="/email" className="font-semibold text-primary underline">
          Sign in with email code instead
        </Link>
      </div>
    </form>
  );
}

const ROLE_OPTIONS: {
  id: AccountType;
  title: string;
  subtitle: string;
  icon: 'school' | 'star' | 'me';
}[] = [
  {
    id: 'student',
    title: 'University Student',
    subtitle: 'Currently studying at a university',
    icon: 'school',
  },
  {
    id: 'graduate',
    title: 'University Graduate',
    subtitle: 'Already graduated from a university',
    icon: 'star',
  },
  {
    id: 'general',
    title: 'Not from a university',
    subtitle: 'Join as a regular user (no school badge)',
    icon: 'me',
  },
];

export function EmailForm() {
  const [state, action] = useFormState(requestCode, initial);
  const [step, setStep] = useState<'role' | 'method' | 'email'>('role');
  const [accountType, setAccountType] = useState<AccountType>('student');
  const [emailMode, setEmailMode] = useState<'school' | 'personal'>('school');

  if (step === 'role') {
    return (
      <div className="space-y-3">
        <div className="space-y-2.5">
          {ROLE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setAccountType(opt.id);
                if (opt.id === 'general') {
                  setEmailMode('personal');
                  setStep('email');
                } else {
                  setStep('method');
                }
              }}
              className="flex w-full items-center gap-3.5 rounded-card border-[1.5px] border-line bg-surface p-4 text-left shadow-2xs transition hover:border-primary/50 active:scale-[0.98]"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface-alt text-primary">
                <Icon name={opt.icon} size={22} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-display text-[16px] font-bold text-ink">{opt.title}</p>
                <p className="mt-0.5 text-[13px] text-muted">{opt.subtitle}</p>
              </div>
              <Icon name="chev" size={18} className="text-muted" />
            </button>
          ))}
        </div>

        <p className="pt-2 text-center text-[13px] text-muted">
          Already have an account?{' '}
          <Link href="/login" className="font-bold text-primary underline">
            Log in
          </Link>
        </p>
      </div>
    );
  }

  if (step === 'method') {
    const roleLabel = accountType === 'graduate' ? 'Graduate' : 'Student';
    return (
      <div className="space-y-3.5">
        <button
          type="button"
          onClick={() => setStep('role')}
          className="inline-flex items-center gap-1 text-[13px] font-bold text-muted hover:text-ink"
        >
          <Icon name="back" size={16} />
          <span>Change status</span>
        </button>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              setEmailMode('school');
              setStep('email');
            }}
            className="flex w-full items-center gap-3.5 rounded-card border-[1.5px] border-primary/50 bg-primary/5 p-4 text-left transition active:scale-[0.98]"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
              <Icon name="shield" size={22} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-[16px] font-bold text-ink">
                Sign in with a school email
              </p>
              <p className="mt-0.5 text-[13px] text-muted">
                Get your Verified {roleLabel} badge immediately
              </p>
            </div>
            <Icon name="chev" size={18} className="text-primary" />
          </button>

          <button
            type="button"
            onClick={() => {
              setEmailMode('personal');
              setStep('email');
            }}
            className="flex w-full items-center gap-3.5 rounded-card border-[1.5px] border-line bg-surface p-4 text-left transition hover:border-primary/40 active:scale-[0.98]"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface-alt text-ink">
              <Icon name="mail" size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-[16px] font-bold text-ink">
                Sign in without a school email
              </p>
              <p className="mt-0.5 text-[13px] text-muted">
                Use your personal email now — verify a school email later to get your badge
              </p>
            </div>
            <Icon name="chev" size={18} className="text-muted" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="accountType" value={accountType} />
      <input type="hidden" name="emailMode" value={emailMode} />

      <button
        type="button"
        onClick={() => setStep(accountType === 'general' ? 'role' : 'method')}
        className="inline-flex items-center gap-1 text-[13px] font-bold text-muted hover:text-ink"
      >
        <Icon name="back" size={16} />
        <span>Back</span>
      </button>

      {accountType !== 'general' && emailMode === 'personal' && (
        <Notice tone="info" title="School verification required for badge">
          You can join and chat right away with your personal email, but you&rsquo;ll still need to verify a university email later in Settings to get your university badge.
        </Notice>
      )}

      {accountType === 'general' && (
        <Notice tone="info" title="Regular account">
          You&rsquo;ll have full access to letters, Feed, and direct chats with a clean profile and no university badge.
        </Notice>
      )}

      <Field
        label={emailMode === 'school' ? 'School email' : 'Your email address'}
        error={state.error}
        hint={
          state.error
            ? undefined
            : emailMode === 'school'
            ? 'Use the university email your school gave you (e.g. name@school.edu.ng).'
            : 'Use any email you check (Gmail, Yahoo, Outlook, iCloud).'
        }
      >
        <input
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder={emailMode === 'school' ? 'yourname@school.edu.ng' : 'you@gmail.com'}
          className={`${inputCls(!!state.error)} h-[52px]`}
          aria-invalid={!!state.error}
        />
      </Field>

      <Submit>Send verification code</Submit>
    </form>
  );
}

export function VerifySchoolEmailForm({
  defaultRole = 'student',
}: {
  defaultRole?: 'student' | 'graduate';
}) {
  const [state, action] = useFormState(requestSchoolVerification, initial);
  const [role, setRole] = useState<'student' | 'graduate'>(defaultRole);

  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="accountType" value={role} />
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setRole('student')}
          className={`rounded-card border-[1.5px] px-3 py-3 text-[13px] font-bold transition ${
            role === 'student'
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-line bg-surface text-muted'
          }`}
        >
          University Student
        </button>
        <button
          type="button"
          onClick={() => setRole('graduate')}
          className={`rounded-card border-[1.5px] px-3 py-3 text-[13px] font-bold transition ${
            role === 'graduate'
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-line bg-surface text-muted'
          }`}
        >
          University Graduate
        </button>
      </div>

      <Field
        label="University email"
        error={state.error}
        hint="Enter your .edu.ng or official university email to verify your badge."
      >
        <input
          name="schoolEmail"
          type="email"
          inputMode="email"
          required
          placeholder="yourname@school.edu.ng"
          className={`${inputCls(!!state.error)} h-[52px]`}
        />
      </Field>

      {state.error && (
        <Notice tone="err" title="Could not verify">
          {state.error}
        </Notice>
      )}
      {state.success && (
        <Notice tone="ok" title="Check your school inbox">
          {state.success}
        </Notice>
      )}

      <Submit>Verify university email</Submit>
    </form>
  );
}

export function VerifyForm({ email, defaultToken = '' }: { email: string; defaultToken?: string }) {
  const [state, action] = useFormState(verifyCode, initial);
  const [token, setToken] = useState(defaultToken);
  const formRef = useRef<HTMLFormElement>(null);

  const handleTokenChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    setToken(digits);
    if (digits.length === 6 || digits.length === 8) {
      setTimeout(() => {
        formRef.current?.requestSubmit();
      }, 60);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      const match = clip.match(/\b\d{6,8}\b/);
      if (match) handleTokenChange(match[0]);
    } catch {
      // ignore if clipboard permission denied
    }
  };

  return (
    <form ref={formRef} action={action} className="space-y-4" noValidate>
      <input type="hidden" name="email" value={email} />
      <Field
        label="6-digit verification code"
        error={state.error}
        hint="Tap the suggested code above your keyboard or paste from Gmail — it verifies automatically."
      >
        <input
          name="token"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          maxLength={8}
          value={token}
          onChange={(e) => handleTokenChange(e.target.value)}
          required
          placeholder="123456"
          className={`${inputCls(!!state.error)} h-[60px] text-center font-display text-title tracking-[0.3em]`}
          aria-invalid={!!state.error}
        />
      </Field>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={handlePasteClipboard}
          className="text-label font-semibold text-primary underline"
        >
          Paste code from clipboard
        </button>
      </div>
      {state.error && (
        <Notice tone="err" title="That code didn't work">
          {state.error}
        </Notice>
      )}
      <Submit>Verify</Submit>
    </form>
  );
}

export function SetPasswordForm({ onSuccess }: { onSuccess?: () => void }) {
  const [state, action] = useFormState(async (prev: FormState, formData: FormData) => {
    const res = await setPassword(prev, formData);
    if (!res.error && onSuccess) onSuccess();
    return res;
  }, initial);

  return (
    <form action={action} className="space-y-4" noValidate>
      <Field label="New password" error={state.error} hint="At least 6 characters.">
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={6}
          placeholder="••••••••"
          className={`${inputCls(!!state.error)} h-[52px]`}
        />
      </Field>
      <Field label="Confirm password">
        <input
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={6}
          placeholder="••••••••"
          className={`${inputCls(!!state.error)} h-[52px]`}
        />
      </Field>
      {state.error && (
        <Notice tone="err" title="Error">
          {state.error}
        </Notice>
      )}
      {state.error === undefined && state !== initial && (
        <Notice tone="info" title="Success">
          Your password has been saved! You can now log in anytime without waiting for an OTP.
        </Notice>
      )}
      <Submit>Save password</Submit>
    </form>
  );
}

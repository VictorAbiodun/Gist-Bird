'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { allowedDomains } from '@/lib/supabase/env';
import { isSchoolEmailDomain } from '@/lib/schoolEmail';
import { friendlyError } from '@/lib/errors';
import type { AccountType } from '@/lib/types';

export interface FormState {
  error?: string;
  success?: string;
}

const emailSchema = z.string().trim().toLowerCase().email();
const accountTypeSchema = z.enum(['student', 'graduate', 'general']);

export async function requestCode(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'));
  const rawRole = String(formData.get('accountType') ?? 'student');
  const accountType: AccountType = accountTypeSchema.safeParse(rawRole).success
    ? (rawRole as AccountType)
    : 'student';
  const emailMode = String(formData.get('emailMode') ?? 'personal');

  if (!parsed.success) {
    return {
      error:
        emailMode === 'school'
          ? 'Enter your school email, like name@school.edu.ng.'
          : 'Enter a valid email address.',
    };
  }

  const email = parsed.data;
  const isSchool = isSchoolEmailDomain(email, allowedDomains());

  if (emailMode === 'school' && !isSchool) {
    return {
      error:
        "That doesn't look like a university email. Try your school email or choose 'Sign in without school email'.",
    };
  }

  const schoolVerified = accountType !== 'general' && isSchool;
  const supabase = createClient();
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${siteUrl}/auth/callback`,
      data: {
        account_type: accountType,
        school_verified: schoolVerified,
        ...(schoolVerified ? { verified_school_email: email } : {}),
      },
    },
  });

  if (error) {
    return {
      error: friendlyError(
        error.message,
        'We could not send the verification code. Please try again.'
      ),
    };
  }

  redirect(`/verify?email=${encodeURIComponent(email)}`);
}

export async function loginWithPassword(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'));
  if (!parsed.success) return { error: 'Enter your email address.' };
  const password = String(formData.get('password') ?? '');
  if (!password) return { error: 'Enter your password.' };

  const supabase = createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data,
    password,
  });

  if (error) {
    if (error.message.toLowerCase().includes('invalid login credentials')) {
      return {
        error:
          'Incorrect email or password. If you haven’t set a password yet, sign in with an email code.',
      };
    }
    return {
      error: friendlyError(error.message, 'Could not log in. Check your credentials and try again.'),
    };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', user!.id)
    .maybeSingle();
  redirect(profile ? '/home' : '/onboarding');
}

export async function setPassword(_: FormState, formData: FormData): Promise<FormState> {
  const password = String(formData.get('password') ?? '');
  const confirm = String(formData.get('confirm') ?? '');
  if (password.length < 8) return { error: 'Password must be at least 8 characters.' };
  if (password !== confirm) return { error: 'Passwords do not match.' };

  const supabase = createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: friendlyError(error.message, 'Could not update password.') };

  return { error: undefined };
}

export async function verifyCode(_: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const token = String(formData.get('token') ?? '').replace(/\D/g, '');
  if (token.length !== 6 && token.length !== 8) {
    return { error: 'Enter the verification code from your email.' };
  }
  const supabase = createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
  if (error) {
    return { error: "That code didn't work. It may have expired. Try again, or ask for a new one." };
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const isSchool = isSchoolEmailDomain(email, allowedDomains());
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const accountType = (meta.account_type as AccountType) || 'student';
    if (isSchool && accountType !== 'general') {
      const admin = createAdminClient();
      await admin
        .from('profiles')
        .update({ school_verified: true, verified_school_email: email })
        .eq('id', user.id);
    }
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', user!.id)
    .maybeSingle();
  redirect(profile ? '/home' : '/onboarding');
}

export async function requestSchoolVerification(
  _: FormState,
  formData: FormData
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('schoolEmail'));
  const rawRole = String(formData.get('accountType') ?? 'student');
  const accountType: AccountType =
    rawRole === 'graduate' ? 'graduate' : 'student';

  if (!parsed.success) {
    return { error: 'Enter a valid university email address.' };
  }

  const schoolEmail = parsed.data;
  if (!isSchoolEmailDomain(schoolEmail, allowedDomains())) {
    return {
      error:
        'That does not look like a university email (e.g. name@school.edu.ng or name@university.edu).',
    };
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'You are not signed in.' };

  const admin = createAdminClient();
  // If their current authenticated email is already this school email, verify immediately
  if (user.email?.toLowerCase() === schoolEmail) {
    await Promise.all([
      admin
        .from('profiles')
        .update({
          account_type: accountType,
          school_verified: true,
          verified_school_email: schoolEmail,
        })
        .eq('id', user.id),
      admin.auth.admin.updateUserById(user.id, {
        user_metadata: {
          ...(user.user_metadata ?? {}),
          account_type: accountType,
          school_verified: true,
          verified_school_email: schoolEmail,
        },
      }),
    ]);
    revalidatePath('/', 'layout');
    return { success: 'Your university email is verified! Your badge is now active.' };
  }

  // Save desired role & trigger Supabase email confirmation to the university email
  await admin.auth.admin.updateUserById(user.id, {
    user_metadata: {
      ...(user.user_metadata ?? {}),
      account_type: accountType,
      pending_school_email: schoolEmail,
    },
  });

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  const { error } = await supabase.auth.updateUser(
    { email: schoolEmail },
    { emailRedirectTo: `${siteUrl}/auth/callback` }
  );

  if (error) {
    return {
      error: friendlyError(
        error.message,
        'Could not send confirmation to that school email. Make sure it is not already used on another account.'
      ),
    };
  }

  return {
    success: `We sent a confirmation link to ${schoolEmail}. Open it to confirm your school email and unlock your badge!`,
  };
}

export async function signOut() {
  await createClient().auth.signOut();
  redirect('/welcome');
}

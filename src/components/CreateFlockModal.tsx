'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Avatar, Button, Field, inputCls, Notice } from './ui';
import { Icon } from './Icon';
import { VerifiedBadge } from './VerifiedBadge';
import { searchUsersByUsername } from '@/app/actions/directChat';
import { createFlock } from '@/app/actions/flocks';
import { trackEvent } from '@/lib/analytics';
import { SCARF_HEX, type AccountType, type Scarf, type UserSearchResult } from '@/lib/types';

export interface ExistingContactOption {
  id: string;
  display_name: string;
  user_tag: string | null;
  avatar: string | null;
  scarf: Scarf;
  account_type?: AccountType;
  school_verified?: boolean;
}

export function CreateFlockModal({
  open,
  onClose,
  existingContacts = [],
}: {
  open: boolean;
  onClose: () => void;
  existingContacts?: ExistingContactOption[];
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scarf, setScarf] = useState<Scarf>('green');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<ExistingContactOption[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const clean = query.trim().replace(/^@+/, '');
    if (!clean) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchUsersByUsername(clean);
        if (!cancelled) setResults(res);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open]);

  const resetAndClose = () => {
    if (submitting) return;
    setName('');
    setDescription('');
    setScarf('green');
    setQuery('');
    setResults([]);
    setSelected([]);
    setError(null);
    onClose();
  };

  const toggleSelect = (person: ExistingContactOption) => {
    setError(null);
    setSelected((prev) => {
      if (prev.some((p) => p.id === person.id)) {
        return prev.filter((p) => p.id !== person.id);
      }
      if (prev.length >= 49) return prev;
      return [...prev, person];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await createFlock({
        name: name.trim(),
        description: description.trim() || undefined,
        scarf,
        memberIds: selected.map((s) => s.id),
      });
      if (res.error || !res.flockId) {
        setError(res.error ?? 'Could not create Flock.');
        return;
      }
      trackEvent('flock_created', { member_count: selected.length + 1 });
      resetAndClose();
      router.push(`/flock/${res.flockId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const selectedIds = new Set(selected.map((s) => s.id));
  const candidates: ExistingContactOption[] = query.trim()
    ? results.map((u) => ({
        id: u.id,
        display_name: u.display_name,
        user_tag: u.user_tag,
        avatar: u.photo_url || u.avatar,
        scarf: u.scarf,
        account_type: u.account_type,
        school_verified: u.school_verified,
      }))
    : existingContacts;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Create a Flock"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={resetAndClose}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90dvh] w-full max-w-[440px] flex-col overflow-hidden rounded-t-[26px] border-t border-line bg-surface shadow-2xl sm:rounded-[26px] sm:border"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-full text-white shadow-xs"
                  style={{ background: SCARF_HEX[scarf] }}
                >
                  <Icon name="bird" size={18} />
                </span>
                <div>
                  <h2 className="font-display text-[18px] font-extrabold leading-tight text-ink">
                    New Flock
                  </h2>
                  <p className="text-[12px] text-muted">Start a group chat with your people</p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetAndClose}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition hover:bg-surface-alt hover:text-ink"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 overscroll-y-contain">
                {error && <Notice tone="err" title="Could not create Flock">{error}</Notice>}

                <Field label="Flock name">
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={48}
                    required
                    placeholder="e.g. CSC 300 Study Crew, Hostel 4..."
                    className={`${inputCls()} h-[48px]`}
                  />
                </Field>

                <Field label="Short description (optional)">
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={160}
                    placeholder="What is this Flock about?"
                    className={`${inputCls()} h-[44px] text-[14px]`}
                  />
                </Field>

                {/* Color Picker */}
                <div>
                  <span className="mb-1.5 block text-label font-semibold text-muted">
                    Flock color
                  </span>
                  <div className="flex gap-2.5">
                    {(Object.keys(SCARF_HEX) as Scarf[]).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setScarf(s)}
                        aria-label={`Color ${s}`}
                        className={`h-8 w-8 rounded-full border-2 transition-transform active:scale-90 ${
                          scarf === s ? 'scale-110 border-ink' : 'border-transparent'
                        }`}
                        style={{ background: SCARF_HEX[s] }}
                      />
                    ))}
                  </div>
                </div>

                {/* Selected member pills */}
                {selected.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[12px] font-bold text-primary">
                      Added to Flock ({selected.length})
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {selected.map((person) => (
                        <button
                          key={person.id}
                          type="button"
                          onClick={() => toggleSelect(person)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[12px] font-bold text-ink transition active:scale-95"
                        >
                          <span>{person.display_name}</span>
                          <Icon name="close" size={12} className="text-muted" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Member Picker / @username Search */}
                <div className="space-y-2">
                  <span className="block text-label font-semibold text-muted">
                    Add people by @username
                  </span>
                  <div className="flex items-center gap-2 rounded-full border border-line bg-bg px-3 py-2 focus-within:border-primary">
                    <Icon name="search" size={15} className="shrink-0 opacity-75" />
                    <input
                      type="search"
                      enterKeyHint="search"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search @username or name…"
                      className="min-w-0 flex-1 bg-transparent text-[14.5px] text-ink placeholder:text-muted focus:outline-none"
                    />
                  </div>

                  {searching ? (
                    <p className="py-3 text-center text-[12.5px] text-muted">Searching…</p>
                  ) : candidates.length === 0 ? (
                    <p className="py-3 text-center text-[12.5px] text-muted">
                      {query.trim()
                        ? `No people found matching "${query.trim()}"`
                        : 'Type a @username above to invite anyone on Gist Bird.'}
                    </p>
                  ) : (
                    <ul className="max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-line/70 bg-bg/50 p-1.5">
                      {candidates.map((person) => {
                        const checked = selectedIds.has(person.id);
                        return (
                          <li key={person.id}>
                            <button
                              type="button"
                              onClick={() => toggleSelect(person)}
                              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                                checked ? 'bg-primary/10' : 'hover:bg-surface-alt/50'
                              }`}
                            >
                              <Avatar
                                name={person.display_name}
                                scarf={person.scarf}
                                avatar={person.avatar}
                                size={36}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1">
                                  <span className="truncate font-display text-[14px] font-bold text-ink">
                                    {person.display_name}
                                  </span>
                                  <VerifiedBadge
                                    accountType={person.account_type}
                                    verified={person.school_verified}
                                    size={13}
                                  />
                                </div>
                                {person.user_tag && (
                                  <p className="truncate text-[11.5px] text-muted">
                                    @{person.user_tag}
                                  </p>
                                )}
                              </div>
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${
                                  checked
                                    ? 'border-primary bg-primary text-on-primary'
                                    : 'border-line bg-surface'
                                }`}
                              >
                                {checked && <Icon name="check" size={12} />}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>

              <div className="border-t border-line bg-surface px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
                <Button
                  type="submit"
                  disabled={submitting || name.trim().length < 2 || selected.length === 0}
                  className="w-full"
                >
                  {submitting
                    ? 'Creating Flock…'
                    : `Create Flock${selected.length > 0 ? ` (${selected.length + 1})` : ''}`}
                </Button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

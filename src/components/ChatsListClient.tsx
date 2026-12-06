'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { useOnlineUserIds } from '@/lib/presenceStore';
import { Avatar, Empty, LinkButton } from './ui';
import { Icon } from './Icon';
import { VerifiedBadge } from './VerifiedBadge';
import { UniversityLogo } from './UniversityLogo';
import { ProfilePreviewModal, type ProfilePreviewData } from './ProfilePreviewModal';
import { CreateFlockModal, type ExistingContactOption } from './CreateFlockModal';
import { fetchFriendProfilePreview } from '@/app/actions/profilePreview';
import { searchUsersByUsername, startOrOpenDirectChat } from '@/app/actions/directChat';
import { findUniversity } from '@/lib/universities';
import { trackEvent } from '@/lib/analytics';
import {
  decryptText,
  deriveChatKey,
  ensureDeviceKeypair,
  formatVoiceDuration,
  isE2eePayload,
  parseVoicePayload,
} from '@/lib/e2ee';
import { SCARF_HEX, type ChatRow, type FlockRow, type UserSearchResult } from '@/lib/types';

function formatWhatsAppTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const msgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((today.getTime() - msgDay.getTime()) / 86400000);

  if (diffDays === 0) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  return d.toLocaleDateString('en-GB');
}

export function ChatsListClient({
  chats: initialChats,
  flocks: initialFlocks = [],
  previews = {},
  unreadByChat: initialUnreadByChat = {},
  unreadByFlock: initialUnreadByFlock = {},
  userId,
}: {
  chats: ChatRow[];
  flocks?: FlockRow[];
  previews?: Record<string, ProfilePreviewData>;
  unreadByChat?: Record<string, number>;
  unreadByFlock?: Record<string, number>;
  userId?: string;
}) {
  const router = useRouter();
  const [chats, setChats] = useState<ChatRow[]>(initialChats);
  const [flocks, setFlocks] = useState<FlockRow[]>(initialFlocks);
  const [unreadByChat, setUnreadByChat] = useState<Record<string, number>>(initialUnreadByChat);
  const [unreadByFlock, setUnreadByFlock] = useState<Record<string, number>>(initialUnreadByFlock);
  const [tab, setTab] = useState<'all' | 'direct' | 'flocks'>('all');
  const [createFlockOpen, setCreateFlockOpen] = useState(false);
  const [previewCache, setPreviewCache] = useState<Record<string, ProfilePreviewData>>(previews);
  const [selectedPreview, setSelectedPreview] = useState<ProfilePreviewData | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [peopleResults, setPeopleResults] = useState<UserSearchResult[]>([]);
  const [searchingPeople, setSearchingPeople] = useState(false);
  const [startingChatUserId, setStartingChatUserId] = useState<string | null>(null);
  const [dmError, setDmError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [e2eeVersion, setE2eeVersion] = useState(0);
  const [decryptedLastMap, setDecryptedLastMap] = useState<Record<string, string>>({});
  const onlineUsers = useOnlineUserIds();

  useEffect(() => {
    setMounted(true);
    const onE2eeReady = () => setE2eeVersion((v) => v + 1);
    window.addEventListener('gistbird:e2ee-ready', onE2eeReady);
    return () => window.removeEventListener('gistbird:e2ee-ready', onE2eeReady);
  }, []);

  useEffect(() => {
    setChats(initialChats);
  }, [initialChats]);

  useEffect(() => {
    setFlocks(initialFlocks);
  }, [initialFlocks]);

  // Decrypt E2EE last message previews cleanly on device
  useEffect(() => {
    if (!userId || chats.length === 0) return;
    const targets = chats.filter(
      (c) => c.last && isE2eePayload(c.last) && c.other_e2ee_public_key
    );
    if (targets.length === 0) return;
    let cancelled = false;

    (async () => {
      try {
        const kp = await ensureDeviceKeypair(userId);
        const updates: Record<string, string> = {};
        await Promise.all(
          targets.map(async (c) => {
            try {
              const key = await deriveChatKey(kp.privateKey, c.other_e2ee_public_key!, c.id);
              const res = await decryptText(key, c.last!);
              if (res.ok) updates[c.id] = res.plaintext;
            } catch {
              // ignore individual chat key mismatch
            }
          })
        );
        if (!cancelled && Object.keys(updates).length > 0) {
          setDecryptedLastMap((prev) => ({ ...prev, ...updates }));
        }
      } catch {
        // ignore if Web Crypto unavailable
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chats, userId, e2eeVersion]);

  const formatChatPreview = useCallback(
    (c: ChatRow): string => {
      if (!c.last) return 'Say hi!';
      const resolved = isE2eePayload(c.last)
        ? decryptedLastMap[c.id] ?? '🔒 Encrypted message'
        : c.last;
      const voice = parseVoicePayload(resolved);
      if (voice) {
        return `🎤 Voice note (${formatVoiceDuration(voice.durationSec)})`;
      }
      return resolved;
    },
    [decryptedLastMap]
  );

  useEffect(() => {
    setUnreadByChat(initialUnreadByChat);
  }, [initialUnreadByChat]);

  useEffect(() => {
    setUnreadByFlock(initialUnreadByFlock);
  }, [initialUnreadByFlock]);

  const formatFlockPreview = useCallback((f: FlockRow): string => {
    if (!f.last) return `${f.member_count} members · Say hi to the flock!`;
    const voice = parseVoicePayload(f.last);
    const body = voice ? `🎤 Voice note (${formatVoiceDuration(voice.durationSec)})` : f.last;
    return f.last_sender_name ? `${f.last_sender_name}: ${body}` : body;
  }, []);

  // Live Realtime updates on the Chats list when a new DM/Flock message arrives or is marked read
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();

    const syncUnreadBreakdown = async () => {
      try {
        const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
        const { data } = await supabase
          .from('notifications')
          .select('data')
          .eq('user_id', userId)
          .eq('kind', 'new_message')
          .is('read_at', null)
          .gte('created_at', cutoff)
          .limit(1000);
        if (!data) return;
        const nextChats: Record<string, number> = {};
        const nextFlocks: Record<string, number> = {};
        for (const row of data) {
          const d = (row.data ?? {}) as { chat_id?: string; flock_id?: string };
          if (d.chat_id) nextChats[d.chat_id] = (nextChats[d.chat_id] ?? 0) + 1;
          else if (d.flock_id) nextFlocks[d.flock_id] = (nextFlocks[d.flock_id] ?? 0) + 1;
        }
        setUnreadByChat(nextChats);
        setUnreadByFlock(nextFlocks);
      } catch {
        // ignore transient network errors
      }
    };

    const channel = supabase
      .channel(`chats-list:${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (payload.eventType === 'UPDATE' || payload.eventType === 'DELETE') {
            void syncUnreadBreakdown();
            return;
          }
          const row = payload.new as {
            kind?: string;
            body?: string;
            created_at?: string;
            data?: { chat_id?: string; flock_id?: string; sender_name?: string; body?: string };
          };
          if (row.kind !== 'new_message') return;
          const nextBody = row.data?.body ?? row.body ?? 'New message';
          const nextTime = row.created_at ?? new Date().toISOString();

          const chatId = row.data?.chat_id;
          if (chatId) {
            setChats((prev) => {
              const idx = prev.findIndex((c) => c.id === chatId);
              if (idx === -1) {
                router.refresh();
                return prev;
              }
              const updated: ChatRow = {
                ...prev[idx],
                last: nextBody,
                last_at: nextTime,
              };
              return [updated, ...prev.filter((c) => c.id !== chatId)];
            });
            setUnreadByChat((prev) => ({
              ...prev,
              [chatId]: (prev[chatId] ?? 0) + 1,
            }));
            // Refresh in background so encrypted previews decrypt cleanly from real message body
            if (nextBody.includes('Encrypted message')) {
              router.refresh();
            }
            return;
          }

          const flockId = row.data?.flock_id;
          if (flockId) {
            const rawSender = row.data?.sender_name?.split(' · ')[0] ?? null;
            setFlocks((prev) => {
              const idx = prev.findIndex((f) => f.id === flockId);
              if (idx === -1) {
                router.refresh();
                return prev;
              }
              const updated: FlockRow = {
                ...prev[idx],
                last: nextBody,
                last_sender_name: rawSender,
                last_at: nextTime,
              };
              return [updated, ...prev.filter((f) => f.id !== flockId)];
            });
            setUnreadByFlock((prev) => ({
              ...prev,
              [flockId]: (prev[flockId] ?? 0) + 1,
            }));
          }
        }
      )
      .subscribe();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncUnreadBreakdown();
        router.refresh();
      }
    };
    const handleUnreadSync = () => {
      void syncUnreadBreakdown();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('gistbird:unread-sync', handleUnreadSync);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('gistbird:unread-sync', handleUnreadSync);
      supabase.removeChannel(channel);
    };
  }, [userId, router]);

  // Debounced Instagram-style global @username search
  useEffect(() => {
    const clean = query.trim().replace(/^@+/, '');
    if (!clean) {
      setPeopleResults([]);
      setSearchingPeople(false);
      return;
    }

    let cancelled = false;
    setSearchingPeople(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchUsersByUsername(clean);
        if (!cancelled) setPeopleResults(results);
      } finally {
        if (!cancelled) setSearchingPeople(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const handleOpenPreview = async (targetId: string) => {
    const cached = previewCache[targetId];
    if (cached) {
      setSelectedPreview(cached);
      return;
    }
    setLoadingPreviewId(targetId);
    try {
      const data = await fetchFriendProfilePreview(targetId);
      if (data) {
        setPreviewCache((prev) => ({ ...prev, [targetId]: data }));
        setSelectedPreview(data);
      }
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleStartDirectChat = async (targetUser: UserSearchResult) => {
    if (startingChatUserId) return;
    setDmError(null);
    setStartingChatUserId(targetUser.id);
    try {
      const res = await startOrOpenDirectChat(targetUser.id);
      if (res.error || !res.chatId) {
        setDmError(res.error ?? 'Could not open chat.');
        return;
      }
      trackEvent('direct_chat_started', { source: 'chats_search' });
      router.push(`/chat/${res.chatId}`);
    } finally {
      setStartingChatUserId(null);
    }
  };

  const existingChatByOtherId = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of chats) map.set(c.other_id, c.id);
    return map;
  }, [chats]);

  const filteredChats = useMemo(() => {
    const q = query.trim().replace(/^@+/, '').toLowerCase();
    if (!q) return chats;
    return chats.filter(
      (c) =>
        c.other_name.toLowerCase().includes(q) ||
        (c.other_user_tag && c.other_user_tag.toLowerCase().includes(q)) ||
        formatChatPreview(c).toLowerCase().includes(q)
    );
  }, [chats, query, formatChatPreview]);

  const filteredFlocks = useMemo(() => {
    const q = query.trim().replace(/^@+/, '').toLowerCase();
    if (!q) return flocks;
    return flocks.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        formatFlockPreview(f).toLowerCase().includes(q)
    );
  }, [flocks, query, formatFlockPreview]);

  type CombinedItem =
    | { kind: 'chat'; sortAt: number; chat: ChatRow }
    | { kind: 'flock'; sortAt: number; flock: FlockRow };

  const visibleItems = useMemo<CombinedItem[]>(() => {
    const chatItems: CombinedItem[] =
      tab === 'flocks'
        ? []
        : filteredChats.map((chat) => ({
            kind: 'chat',
            sortAt: new Date(chat.last_at).getTime() || 0,
            chat,
          }));
    const flockItems: CombinedItem[] =
      tab === 'direct'
        ? []
        : filteredFlocks.map((flock) => ({
            kind: 'flock',
            sortAt: new Date(flock.last_at).getTime() || 0,
            flock,
          }));
    return [...chatItems, ...flockItems].sort((a, b) => b.sortAt - a.sortAt);
  }, [tab, filteredChats, filteredFlocks]);

  const existingContacts = useMemo<ExistingContactOption[]>(() => {
    const seen = new Set<string>();
    const list: ExistingContactOption[] = [];
    for (const c of chats) {
      if (seen.has(c.other_id)) continue;
      seen.add(c.other_id);
      list.push({
        id: c.other_id,
        display_name: c.other_name,
        user_tag: c.other_user_tag ?? null,
        avatar: c.other_avatar ?? null,
        scarf: c.other_scarf,
        account_type: c.other_account_type,
        school_verified: c.other_school_verified,
      });
    }
    return list;
  }, [chats]);

  const totalFlockUnread = useMemo(
    () => flocks.reduce((acc, f) => acc + (unreadByFlock[f.id] ?? 0), 0),
    [flocks, unreadByFlock]
  );

  const isSearching = query.trim().length > 0;

  return (
    <>
      {/* Instagram-style Search by @username + New Flock CTA */}
      <div className="px-4 pb-2 pt-2">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2.5 shadow-2xs focus-within:border-primary transition-colors">
            <Icon name="search" size={16} className="shrink-0 opacity-75" />
            <input
              type="search"
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setDmError(null);
              }}
              placeholder="Search @username, flocks, messages…"
              aria-label="Search people by username, flocks, or messages"
              className="min-w-0 flex-1 bg-transparent text-[16px] sm:text-[14.5px] text-ink placeholder:text-muted focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="text-muted hover:text-ink"
              >
                <Icon name="close" size={15} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setCreateFlockOpen(true)}
            aria-label="Create a new Flock group chat"
            className="inline-flex h-[42px] shrink-0 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[12.5px] font-bold text-on-primary shadow-xs transition active:scale-95"
          >
            <span className="text-[15px] leading-none">+</span>
            <span>Flock</span>
          </button>
        </div>

        {/* Filter tabs: All | Direct | Flocks */}
        <div className="mt-2.5 flex items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'direct', label: 'Direct' },
              { id: 'flocks', label: 'Flocks' },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-bold transition active:scale-95 ${
                  active
                    ? 'bg-ink text-bg'
                    : 'border border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                <span>{item.label}</span>
                {item.id === 'flocks' && flocks.length > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                      active ? 'bg-bg/20 text-bg' : 'bg-surface-alt text-ink'
                    }`}
                  >
                    {flocks.length}
                  </span>
                )}
                {item.id === 'flocks' && totalFlockUnread > 0 && !active && (
                  <span className="h-2 w-2 rounded-full bg-primary" />
                )}
              </button>
            );
          })}
        </div>

        {dmError && (
          <p className="mt-1.5 px-2 text-[12px] font-semibold text-danger">{dmError}</p>
        )}
      </div>

      {/* People Search Results (Instagram DM style) */}
      {isSearching && (
        <section className="mb-3 border-b border-line/70 pb-2">
          <p className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">
            People on Gist Bird
          </p>
          {searchingPeople ? (
            <div className="space-y-2 px-4 py-2">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 py-1.5">
                  <div className="h-11 w-11 animate-pulse rounded-full bg-surface-alt" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 w-28 animate-pulse rounded bg-surface-alt" />
                    <div className="h-3 w-20 animate-pulse rounded bg-line/50" />
                  </div>
                </div>
              ))}
            </div>
          ) : peopleResults.length === 0 ? (
            <p className="px-4 py-3 text-[13px] text-muted">
              No users found matching &ldquo;{query.trim()}&rdquo;
            </p>
          ) : (
            <ul>
              {peopleResults.map((u) => {
                const isOnline = onlineUsers.has(u.id);
                const existingChatId = existingChatByOtherId.get(u.id);
                const uni = u.university ? findUniversity(u.university) : null;
                const handle = `@${(u.user_tag || u.display_name).toLowerCase().replace(/[^a-z0-9_]/g, '')}`;
                const starting = startingChatUserId === u.id;

                return (
                  <li
                    key={u.id}
                    className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-alt/40"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenPreview(u.id)}
                      className="relative shrink-0 rounded-full transition active:scale-95"
                    >
                      <Avatar
                        name={u.display_name}
                        scarf={u.scarf}
                        avatar={u.photo_url || u.avatar}
                        size={46}
                      />
                      {isOnline && (
                        <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-[#25D366] ring-2 ring-bg" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate font-display text-[15px] font-bold text-ink">
                          {u.display_name}
                        </p>
                        <VerifiedBadge
                          accountType={u.account_type}
                          verified={u.school_verified}
                          size={14}
                        />
                      </div>
                      <div className="flex items-center gap-1.5 text-[12.5px] text-muted">
                        <span className="truncate">{handle}</span>
                        {u.school_verified && u.university && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 truncate text-primary font-semibold">
                              <UniversityLogo university={u.university} size={12} />
                              <span className="truncate">{uni?.shortName || u.university}</span>
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {existingChatId ? (
                      <Link
                        href={`/chat/${existingChatId}`}
                        className="shrink-0 rounded-full border border-line bg-surface px-3.5 py-1.5 text-[12.5px] font-bold text-ink transition active:scale-95"
                      >
                        Open
                      </Link>
                    ) : (
                      <button
                        type="button"
                        disabled={starting}
                        onClick={() => handleStartDirectChat(u)}
                        className="shrink-0 rounded-full bg-primary px-3.5 py-1.5 text-[12.5px] font-bold text-on-primary shadow-xs transition active:scale-95 disabled:opacity-50"
                      >
                        {starting ? 'Opening…' : 'Message'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Existing Conversations & Flocks */}
      {visibleItems.length === 0 && !isSearching ? (
        tab === 'flocks' ? (
          <Empty
            pose="cool"
            title="No Flocks yet"
            action={
              <button
                type="button"
                onClick={() => setCreateFlockOpen(true)}
                className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-btn bg-primary px-5 text-body font-bold text-on-primary transition active:scale-[0.97]"
              >
                + Create a Flock
              </button>
            }
          >
            Gather your campus friends or study group in one Flock. Messages auto-clear every 48 hours.
          </Empty>
        ) : (
          <Empty
            pose="wave"
            title="No chats yet"
            action={
              <div className="space-y-2.5">
                <LinkButton href="/home" className="w-full">
                  Check the tree
                </LinkButton>
                <button
                  type="button"
                  onClick={() => setCreateFlockOpen(true)}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-btn border border-line bg-surface px-5 text-body font-bold text-ink transition active:scale-[0.97]"
                >
                  + Start a Flock group
                </button>
              </div>
            }
          >
            Search someone by @username above, create a Flock group, or accept a random paper from the tree.
          </Empty>
        )
      ) : visibleItems.length === 0 && isSearching ? (
        <p className="px-5 py-6 text-center text-[13px] text-muted">
          No existing chats or flocks matching &ldquo;{query}&rdquo;
        </p>
      ) : (
        <>
          {isSearching && (
            <p className="px-4 py-1 text-[11px] font-bold uppercase tracking-wider text-muted">
              Your Chats &amp; Flocks
            </p>
          )}
          <ul className="pt-0.5">
            {visibleItems.map((item, idx) => {
              if (item.kind === 'flock') {
                const f = item.flock;
                const unread = unreadByFlock[f.id] ?? 0;
                return (
                  <motion.li
                    key={`flock-${f.id}`}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      delay: Math.min(idx * 0.025, 0.18),
                      duration: 0.2,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  >
                    <Link
                      href={`/flock/${f.id}`}
                      onClick={() => {
                        if (unread > 0) {
                          setUnreadByFlock((prev) => ({ ...prev, [f.id]: 0 }));
                        }
                      }}
                      className="flex items-center gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-surface-alt/40 active:bg-surface-alt/70"
                    >
                      <div className="relative flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full text-white shadow-xs" style={{ background: SCARF_HEX[f.scarf] }}>
                        <Icon name="bird" size={24} />
                        <span className="absolute -bottom-0.5 -right-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full border-2 border-bg bg-ink px-1 text-[10px] font-extrabold text-bg">
                          {f.member_count}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <p className="truncate font-display text-[16px] font-bold leading-snug text-ink">
                              {f.name}
                            </p>
                            <span className="shrink-0 rounded-full bg-surface-alt px-2 py-0.5 text-[10px] font-bold text-primary">
                              Flock
                            </span>
                          </div>
                          <span
                            className={`shrink-0 text-[11.5px] font-medium ${unread > 0 ? 'font-bold text-primary' : 'text-muted'}`}
                          >
                            {mounted ? formatWhatsAppTime(f.last_at) : ''}
                          </span>
                        </div>

                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p
                            className={`truncate text-[13.5px] leading-snug ${unread > 0 ? 'font-semibold text-ink' : 'text-muted'}`}
                          >
                            {formatFlockPreview(f)}
                          </p>
                          {unread > 0 && (
                            <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-none text-on-primary">
                              {unread > 99 ? '99+' : unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </Link>
                  </motion.li>
                );
              }

              const c = item.chat;
              const unread = unreadByChat[c.id] ?? 0;
              const isLoadingPreview = loadingPreviewId === c.other_id;
              const isOnline = onlineUsers.has(c.other_id);

              return (
                <motion.li
                  key={c.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    delay: Math.min(idx * 0.025, 0.18),
                    duration: 0.2,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  <div className="flex items-center gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-surface-alt/40 active:bg-surface-alt/70">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleOpenPreview(c.other_id);
                      }}
                      disabled={isLoadingPreview}
                      aria-label={`View ${c.other_name}'s profile`}
                      className={`relative shrink-0 rounded-full transition active:scale-95 ${isLoadingPreview ? 'opacity-60 animate-pulse' : ''
                        }`}
                    >
                      <Avatar
                        name={c.other_name}
                        scarf={c.other_scarf}
                        avatar={c.other_avatar}
                        size={52}
                      />
                      {isOnline && (
                        <span
                          title="Online"
                          className="absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-[#25D366] ring-2 ring-bg"
                        />
                      )}
                    </button>

                    <Link
                      href={`/chat/${c.id}`}
                      onClick={() => {
                        if (unread > 0) {
                          setUnreadByChat((prev) => ({ ...prev, [c.id]: 0 }));
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 py-0.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <p className="truncate font-display text-[16px] font-bold leading-snug text-ink">
                              {c.other_name}
                            </p>
                            <VerifiedBadge
                              accountType={c.other_account_type}
                              verified={c.other_school_verified}
                              size={14}
                            />
                          </div>
                          <span
                            className={`shrink-0 text-[11.5px] font-medium ${unread > 0 ? 'font-bold text-primary' : 'text-muted'
                              }`}
                          >
                            {mounted ? formatWhatsAppTime(c.last_at) : ''}
                          </span>
                        </div>

                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p
                            className={`truncate text-[13.5px] leading-snug ${unread > 0 ? 'font-semibold text-ink' : 'text-muted'
                              }`}
                          >
                            {formatChatPreview(c)}
                          </p>

                          {unread > 0 && (
                            <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-none text-on-primary">
                              {unread > 99 ? '99+' : unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </Link>
                  </div>
                </motion.li>
              );
            })}
          </ul>
        </>
      )}

      {selectedPreview && (
        <ProfilePreviewModal
          open={Boolean(selectedPreview)}
          onClose={() => setSelectedPreview(null)}
          data={selectedPreview}
        />
      )}

      <CreateFlockModal
        open={createFlockOpen}
        onClose={() => setCreateFlockOpen(false)}
        existingContacts={existingContacts}
      />
    </>
  );
}

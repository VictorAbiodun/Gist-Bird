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
import type { ChatRow, UserSearchResult } from '@/lib/types';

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
  previews = {},
  unreadByChat: initialUnreadByChat = {},
  userId,
}: {
  chats: ChatRow[];
  previews?: Record<string, ProfilePreviewData>;
  unreadByChat?: Record<string, number>;
  userId?: string;
}) {
  const router = useRouter();
  const [chats, setChats] = useState<ChatRow[]>(initialChats);
  const [unreadByChat, setUnreadByChat] = useState<Record<string, number>>(initialUnreadByChat);
  const [previewCache, setPreviewCache] = useState<Record<string, ProfilePreviewData>>(previews);
  const [selectedPreview, setSelectedPreview] = useState<ProfilePreviewData | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [peopleResults, setPeopleResults] = useState<UserSearchResult[]>([]);
  const [searchingPeople, setSearchingPeople] = useState(false);
  const [startingChatUserId, setStartingChatUserId] = useState<string | null>(null);
  const [dmError, setDmError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const [decryptedLastMap, setDecryptedLastMap] = useState<Record<string, string>>({});
  const onlineUsers = useOnlineUserIds();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setChats(initialChats);
  }, [initialChats]);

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
  }, [chats, userId]);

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

  // Live Realtime updates on the Chats list when a new message arrives
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`chats-list:${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as {
            kind?: string;
            body?: string;
            created_at?: string;
            data?: { chat_id?: string; body?: string };
          };
          if (row.kind !== 'new_message') return;
          const chatId = row.data?.chat_id;
          if (!chatId) return;
          const nextBody = row.data?.body ?? row.body ?? 'New message';
          const nextTime = row.created_at ?? new Date().toISOString();

          setChats((prev) => {
            const idx = prev.findIndex((c) => c.id === chatId);
            if (idx === -1) return prev;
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
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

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

  const isSearching = query.trim().length > 0;

  return (
    <>
      {/* Instagram-style Search by @username or conversation */}
      <div className="px-4 pb-2 pt-2">
        <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2.5 shadow-2xs focus-within:border-primary transition-colors">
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
            placeholder="Search @username or messages…"
            aria-label="Search people by username or messages"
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

      {/* Existing Conversations */}
      {chats.length === 0 && !isSearching ? (
        <Empty
          pose="wave"
          title="No chats yet"
          action={
            <LinkButton href="/home" className="w-full">
              Check the tree
            </LinkButton>
          }
        >
          Search someone by @username above to start texting right away, or accept a random paper from the tree.
        </Empty>
      ) : filteredChats.length === 0 && isSearching ? (
        <p className="px-5 py-6 text-center text-[13px] text-muted">
          No existing chats matching &ldquo;{query}&rdquo;
        </p>
      ) : (
        <>
          {isSearching && (
            <p className="px-4 py-1 text-[11px] font-bold uppercase tracking-wider text-muted">
              Your Chats
            </p>
          )}
          <ul className="pt-0.5">
            {filteredChats.map((c, idx) => {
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
    </>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { useOnlineUserIds } from '@/lib/presenceStore';
import { Avatar } from './ui';
import { Icon } from './Icon';
import { ProfilePreviewModal, type ProfilePreviewData } from './ProfilePreviewModal';
import { fetchFriendProfilePreview } from '@/app/actions/profilePreview';
import type { ChatRow } from '@/lib/types';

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
  const [chats, setChats] = useState<ChatRow[]>(initialChats);
  const [unreadByChat, setUnreadByChat] = useState<Record<string, number>>(initialUnreadByChat);
  const [previewCache, setPreviewCache] = useState<Record<string, ProfilePreviewData>>(previews);
  const [selectedPreview, setSelectedPreview] = useState<ProfilePreviewData | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [mounted, setMounted] = useState(false);
  const onlineUsers = useOnlineUserIds();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setChats(initialChats);
  }, [initialChats]);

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

  const handleOpenPreview = async (chat: ChatRow) => {
    const cached = previewCache[chat.other_id];
    if (cached) {
      setSelectedPreview(cached);
      return;
    }
    setLoadingPreviewId(chat.other_id);
    try {
      const data = await fetchFriendProfilePreview(chat.other_id);
      if (data) {
        setPreviewCache((prev) => ({ ...prev, [chat.other_id]: data }));
        setSelectedPreview(data);
      }
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const filteredChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter(
      (c) =>
        c.other_name.toLowerCase().includes(q) ||
        (c.last && c.last.toLowerCase().includes(q))
    );
  }, [chats, query]);

  return (
    <>
      {chats.length >= 2 && (
        <div className="px-4 pb-1 pt-2">
          <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2">
            <Icon name="search" size={15} className="shrink-0 opacity-75" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats…"
              aria-label="Search chats"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-muted focus:outline-none"
            />
          </div>
        </div>
      )}

      {filteredChats.length === 0 ? (
        <p className="px-5 py-10 text-center text-[13px] text-muted">
          No chats matching &ldquo;{query}&rdquo;
        </p>
      ) : (
        <ul className="pt-1">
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
                      handleOpenPreview(c);
                    }}
                    disabled={isLoadingPreview}
                    aria-label={`View ${c.other_name}'s profile`}
                    className={`relative shrink-0 rounded-full transition active:scale-95 ${
                      isLoadingPreview ? 'opacity-60 animate-pulse' : ''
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
                        <p className="truncate font-display text-[16px] font-bold leading-snug text-ink">
                          {c.other_name}
                        </p>
                        <span
                          className={`shrink-0 text-[11.5px] font-medium ${
                            unread > 0 ? 'font-bold text-primary' : 'text-muted'
                          }`}
                        >
                          {mounted ? formatWhatsAppTime(c.last_at) : ''}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={`truncate text-[13.5px] leading-snug ${
                            unread > 0 ? 'font-semibold text-ink' : 'text-muted'
                          }`}
                        >
                          {c.last ?? 'Say hi!'}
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

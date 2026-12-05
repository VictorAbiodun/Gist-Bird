'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { MotionConfig } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { touchLastSeen } from '@/app/actions/presence';
import { setOnlineUserIds } from '@/lib/presenceStore';
import { TabBar } from './TabBar';
import { InstallPrompt } from './InstallPrompt';
import { PushNotificationManager } from './PushNotificationManager';
import { PermissionsModalHost } from './PermissionsModalHost';
import { E2eeKeySync } from './E2eeKeySync';
import { initNavDirectionListener } from '@/lib/navDirection';

const HIDE_BAR = ['/chat/', '/flock/', '/feed/', '/write', '/flight/', '/paper/', '/report', '/me/edit', '/settings/'];

export function AppShell({
  inbox = 0,
  chats = 0,
  userId,
  children,
}: {
  inbox?: number;
  chats?: number;
  userId?: string;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const hide = HIDE_BAR.some((h) => path.startsWith(h));
  const lastTouchRef = useRef(0);
  const [liveInbox, setLiveInbox] = useState(inbox);
  const [liveChats, setLiveChats] = useState(chats);

  useEffect(() => {
    setLiveInbox(inbox);
  }, [inbox]);

  useEffect(() => {
    setLiveChats(chats);
  }, [chats]);

  // Live Realtime TabBar badge increments when a message or paper arrives
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    const badgeChannel = supabase
      .channel(`tabbar-badges:${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = payload.new as { kind?: string; data?: { chat_id?: string; flock_id?: string } };
          if (row.kind === 'new_message') {
            const activeChatId = row.data?.chat_id;
            const activeFlockId = row.data?.flock_id;
            const viewingThisRoom =
              (activeChatId && path === `/chat/${activeChatId}`) ||
              (activeFlockId && path === `/flock/${activeFlockId}`);
            if (!viewingThisRoom) {
              setLiveChats((c) => c + 1);
            }
          } else if (row.kind === 'paper_landed') {
            setLiveInbox((n) => n + 1);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(badgeChannel);
    };
  }, [userId, path]);

  useEffect(() => {
    initNavDirectionListener();
  }, []);

  // Broadcast live presence & persist accurate last_seen_at
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();

    const pingLastSeen = (force = false) => {
      const now = Date.now();
      if (!force && now - lastTouchRef.current < 45_000) return;
      lastTouchRef.current = now;
      touchLastSeen().catch(() => {});
    };

    const presenceChannel = supabase.channel('online-users', {
      config: { presence: { key: userId } },
    });

    const syncPresence = () => {
      try {
        const state = presenceChannel.presenceState();
        setOnlineUserIds(new Set(Object.keys(state)));
      } catch {
        // ignore
      }
    };

    presenceChannel
      .on('presence', { event: 'sync' }, syncPresence)
      .on('presence', { event: 'join' }, syncPresence)
      .on('presence', { event: 'leave' }, syncPresence)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED' && document.visibilityState === 'visible') {
          presenceChannel.track({ userId, onlineAt: new Date().toISOString() }).catch(() => {});
          pingLastSeen(true);
        }
      });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        presenceChannel.track({ userId, onlineAt: new Date().toISOString() }).catch(() => {});
        pingLastSeen(false);
      } else {
        presenceChannel.untrack().catch(() => {});
        pingLastSeen(true);
      }
    };

    const handlePageHide = () => {
      presenceChannel.untrack().catch(() => {});
      pingLastSeen(true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      presenceChannel.untrack().catch(() => {});
      supabase.removeChannel(presenceChannel);
    };
  }, [userId]);

  return (
    <MotionConfig reducedMotion="user">
      <div className={`relative flex flex-1 flex-col w-full ${hide ? 'min-h-dvh' : 'min-h-dvh pb-[88px]'}`}>
        <E2eeKeySync userId={userId} />
        <PushNotificationManager userId={userId} />
        <PermissionsModalHost userId={userId} />
        <InstallPrompt />
        {children}
        {!hide && <TabBar inbox={liveInbox} chats={liveChats} />}
      </div>
    </MotionConfig>
  );
}

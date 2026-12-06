'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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
  const pathRef = useRef(path);
  pathRef.current = path;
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

  const syncUnreadChatCount = useCallback(async () => {
    if (!userId) return;
    try {
      const supabase = createClient();
      const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      const { count, error } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('kind', 'new_message')
        .is('read_at', null)
        .gte('created_at', cutoff);
      if (!error && typeof count === 'number') {
        setLiveChats(count);
      }
    } catch {
      // ignore transient network errors
    }
  }, [userId]);

  // Re-sync exact unread count on client route transitions & focus return
  useEffect(() => {
    void syncUnreadChatCount();
  }, [path, syncUnreadChatCount]);

  // Live Realtime TabBar badge updates on INSERT, UPDATE (read_at), and DELETE
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    const badgeChannel = supabase
      .channel(`tabbar-badges:${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const row = (payload.new || payload.old) as {
            kind?: string;
            read_at?: string | null;
            data?: { chat_id?: string; flock_id?: string };
          };
          if (payload.eventType === 'INSERT' && row.kind === 'paper_landed') {
            setLiveInbox((n) => n + 1);
            return;
          }
          if (row.kind === 'new_message' || payload.eventType === 'UPDATE' || payload.eventType === 'DELETE') {
            void syncUnreadChatCount();
          }
        }
      )
      .subscribe();

    const handleLocalSync = () => {
      void syncUnreadChatCount();
    };
    window.addEventListener('gistbird:unread-sync', handleLocalSync);

    return () => {
      window.removeEventListener('gistbird:unread-sync', handleLocalSync);
      supabase.removeChannel(badgeChannel);
    };
  }, [userId, syncUnreadChatCount]);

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
        void syncUnreadChatCount();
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
  }, [userId, syncUnreadChatCount]);

  return (
    <MotionConfig reducedMotion="user">
      <div className={`relative flex flex-1 flex-col w-full ${hide ? 'min-h-dvh' : 'min-h-dvh pb-[88px]'}`}>
        <E2eeKeySync userId={userId} />
        <PushNotificationManager userId={userId} />
        <PermissionsModalHost userId={userId} />
        {!hide && <InstallPrompt />}
        {children}
        {!hide && <TabBar inbox={liveInbox} chats={liveChats} />}
      </div>
    </MotionConfig>
  );
}

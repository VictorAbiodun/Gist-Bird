import { getChats, getNotifications, getProfile } from '@/lib/data';
import { getFlocks } from '@/lib/flockData';
import { Header } from '@/components/ui';
import { ChatsListClient } from '@/components/ChatsListClient';
import { PullToRefresh } from '@/components/PullToRefresh';

export default async function Chats() {
  const [chats, flocks, notes, profile] = await Promise.all([
    getChats(),
    getFlocks(),
    getNotifications(),
    getProfile(),
  ]);

  const unreadByChat: Record<string, number> = {};
  const unreadByFlock: Record<string, number> = {};
  for (const n of notes) {
    if (n.kind === 'new_message' && !n.read_at) {
      if (n.data.chat_id) {
        unreadByChat[n.data.chat_id] = (unreadByChat[n.data.chat_id] ?? 0) + 1;
      } else if (n.data.flock_id) {
        unreadByFlock[n.data.flock_id] = (unreadByFlock[n.data.flock_id] ?? 0) + 1;
      }
    }
  }

  return (
    <PullToRefresh>
      <main className="min-h-[calc(100dvh-88px)] bg-bg">
        <Header title="Chats" />
        <ChatsListClient
          chats={chats}
          flocks={flocks}
          unreadByChat={unreadByChat}
          unreadByFlock={unreadByFlock}
          userId={profile?.id}
        />
      </main>
    </PullToRefresh>
  );
}

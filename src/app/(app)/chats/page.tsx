import { getChats, getNotifications, getProfile } from '@/lib/data';
import { Header } from '@/components/ui';
import { ChatsListClient } from '@/components/ChatsListClient';
import { PullToRefresh } from '@/components/PullToRefresh';

export default async function Chats() {
  const [chats, notes, profile] = await Promise.all([getChats(), getNotifications(), getProfile()]);

  const unreadByChat: Record<string, number> = {};
  for (const n of notes) {
    if (n.kind === 'new_message' && !n.read_at && n.data.chat_id) {
      unreadByChat[n.data.chat_id] = (unreadByChat[n.data.chat_id] ?? 0) + 1;
    }
  }

  return (
    <PullToRefresh>
      <main className="min-h-[calc(100dvh-88px)] bg-bg">
        <Header title="Chats" />
        <ChatsListClient chats={chats} unreadByChat={unreadByChat} userId={profile?.id} />
      </main>
    </PullToRefresh>
  );
}

import { getChats, getProfile, getUnreadChatStats } from '@/lib/data';
import { getFlocks } from '@/lib/flockData';
import { Header } from '@/components/ui';
import { ChatsListClient } from '@/components/ChatsListClient';
import { PullToRefresh } from '@/components/PullToRefresh';

export const dynamic = 'force-dynamic';

export default async function Chats() {
  const [chats, flocks, profile] = await Promise.all([
    getChats(),
    getFlocks(),
    getProfile(),
  ]);
  const unreadStats = await getUnreadChatStats(profile?.id);

  return (
    <PullToRefresh>
      <main className="min-h-[calc(100dvh-88px)] bg-bg">
        <Header title="Chats" />
        <ChatsListClient
          chats={chats}
          flocks={flocks}
          unreadByChat={unreadStats.byChat}
          unreadByFlock={unreadStats.byFlock}
          userId={profile?.id}
        />
      </main>
    </PullToRefresh>
  );
}

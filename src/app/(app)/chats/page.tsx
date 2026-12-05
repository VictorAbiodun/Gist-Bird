import { getChats, getNotifications, getProfile } from '@/lib/data';
import { Empty, Header, LinkButton } from '@/components/ui';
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
        {chats.length === 0 ? (
          <Empty pose="wave" title="No chats yet" action={<LinkButton href="/home" className="w-full">Check the tree</LinkButton>}>When someone accepts your paper, or you accept one from the tree, the chat starts here.</Empty>
        ) : (
          <ChatsListClient chats={chats} unreadByChat={unreadByChat} userId={profile?.id} />
        )}
      </main>
    </PullToRefresh>
  );
}

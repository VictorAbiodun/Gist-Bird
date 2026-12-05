import { notFound } from 'next/navigation';
import { getChat, getChatMessageMeta, getChatReadReceipt, getChats, getFriendProfilePreview, getMessageReactions, getMessageReplies, getUserLastSeen } from '@/lib/data';
import { createClient } from '@/lib/supabase/server';
import { ChatThread } from '@/components/ChatThread';
import { MESSAGE_TTL_MS } from '@/lib/security';
import type { Message } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function ChatPage({ params }: { params: { id: string } }) {
  const chat = await getChat(params.id);
  if (!chat) notFound();
  const cutoffIso = new Date(Date.now() - MESSAGE_TTL_MS).toISOString();
  const [{ data }, otherLastReadAt, otherLastSeenAt, reactions, replies, otherProfilePreview, messageMeta, allChats] = await Promise.all([
    createClient()
      .from('messages')
      .select('*')
      .eq('chat_id', chat.id)
      .gte('created_at', cutoffIso)
      .order('id', { ascending: false })
      .limit(250),
    getChatReadReceipt(chat.id, chat.other_id),
    getUserLastSeen(chat.other_id),
    getMessageReactions(chat.id),
    getMessageReplies(chat.id),
    getFriendProfilePreview(chat.other_id),
    getChatMessageMeta(chat.id, chat.me),
    getChats(),
  ]);
  const latestMessages = ((data ?? []) as Message[]).slice().reverse();

  return (
    <main className="relative flex flex-1 flex-col overflow-hidden">
      <ChatThread
        chatId={chat.id}
        me={chat.me}
        otherId={chat.other_id}
        initial={latestMessages}
        otherStarter={chat.other_starter}
        otherName={chat.other_name}
        otherUserTag={chat.other_user_tag}
        otherAccountType={chat.other_account_type}
        otherSchoolVerified={chat.other_school_verified}
        otherE2eePublicKey={chat.other_e2ee_public_key}
        otherScarf={chat.other_scarf}
        otherAvatar={chat.other_avatar}
        paperBody={chat.paper_body}
        blocked={chat.blocked}
        initialOtherLastReadAt={otherLastReadAt}
        initialOtherLastSeenAt={otherLastSeenAt}
        initialReactions={reactions}
        initialReplies={replies}
        initialMeta={messageMeta}
        forwardTargets={allChats.filter((c) => c.id !== chat.id)}
        otherProfilePreview={otherProfilePreview}
      />
    </main>
  );
}

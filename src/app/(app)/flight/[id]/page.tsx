import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getPaper, getProfile } from '@/lib/data';
import { createAdminClient } from '@/lib/supabase/admin';
import { Card, Header, Notice, LinkButton } from '@/components/ui';
import { Mascot } from '@/components/Mascot';
import { getBirdStats } from '@/lib/bird';
import { getSpot } from '@/lib/campus';

export default async function Flight({ params }: { params: { id: string } }) {
  const p = await getPaper(params.id);

  let origin = p?.origin || 'sapetro';
  let state = p?.state || 'landed';
  let chatId = p?.chat_id;

  if (!p) {
    const admin = createAdminClient();
    const { data: paper } = await admin
      .from('papers')
      .select('id, origin_spot, state')
      .eq('id', params.id)
      .maybeSingle();

    if (!paper) notFound();

    origin = paper.origin_spot;
    state = paper.state;

    const { data: chat } = await admin
      .from('chats')
      .select('id')
      .eq('paper_id', paper.id)
      .maybeSingle();
    if (chat) chatId = chat.id;
  }

  if (state === 'returned') {
    return (
      <main>
        <Header back="/sent" />
        <div className="flex flex-col items-center gap-4 px-5 pt-6 text-center">
          <Mascot pose="curious" size={210} />
          <h1 className="text-[28px] leading-[34px]">Nobody picked it up yet</h1>
          <Notice tone="gentle" title="It happens">
            Papers are read one person at a time, and some days campus is quiet. This is not about you.
          </Notice>
          <LinkButton href={`/write?from=${params.id}`} icon="refresh" className="w-full">
            Edit and send it again
          </LinkButton>
        </div>
      </main>
    );
  }

  const profile = await getProfile();
  const birdStats = getBirdStats(profile?.created_at, profile?.papers_used ?? 0, profile?.bird_name);
  const originName = getSpot(origin)?.name ?? 'Campus';

  return (
    <main className="min-h-dvh bg-bg pb-10">
      <Header title="Paper Delivered" back="/home" />
      <div className="flex flex-col items-center gap-4 px-5 pt-4 text-center">
        {chatId && (
          <Notice tone="ok" title="Someone accepted your paper!">
            You started a chat together.{' '}
            <Link href={`/chat/${chatId}`} className="font-bold underline">
              Open Chat →
            </Link>
          </Notice>
        )}

        <Mascot pose="cool" size={190} priority />

        <div className="space-y-1.5">
          <h1 className="font-display text-[26px] font-extrabold leading-tight text-ink">
            Delivered right away!
          </h1>
          <p className="text-label text-muted">
            Sent from {originName} via {birdStats.name}
          </p>
        </div>

        <Card className="w-full text-left">
          <Notice tone="ok" title="Dropped on someone's tree">
            {birdStats.name} delivered your paper immediately. We will notify you the moment they open it and start a chat.
          </Notice>
        </Card>

        <div className="flex w-full flex-col gap-2.5 pt-2">
          <LinkButton href="/write" icon="paper" className="w-full">
            Write another paper
          </LinkButton>
          <LinkButton href="/home" variant="outline" className="w-full">
            Back home
          </LinkButton>
        </div>
      </div>
    </main>
  );
}

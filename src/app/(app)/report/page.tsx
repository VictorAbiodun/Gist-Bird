import { notFound } from 'next/navigation';
import { Header } from '@/components/ui';
import { ReportForm } from '@/components/ReportForm';

const uuid = /^[0-9a-f-]{36}$/i;

export default function ReportPage({ searchParams }: { searchParams: { paper?: string; chat?: string; post?: string } }) {
  const paper = searchParams.paper && uuid.test(searchParams.paper) ? searchParams.paper : null;
  const chat = searchParams.chat && uuid.test(searchParams.chat) ? searchParams.chat : null;
  const post = searchParams.post && uuid.test(searchParams.post) ? searchParams.post : null;
  if (!paper && !chat && !post) notFound();
  const back = chat ? `/chat/${chat}` : post ? `/feed/${post}` : `/paper/${paper}`;
  return (
    <main>
      <Header title="Report" back={back} />
      <ReportForm paperId={paper} chatId={chat} postId={post} back={back} />
    </main>
  );
}

import { notFound } from 'next/navigation';
import { getFlockDetail } from '@/lib/flockData';
import { FlockThread } from '@/components/FlockThread';

export const dynamic = 'force-dynamic';

export default async function FlockPage({ params }: { params: { id: string } }) {
  const detail = await getFlockDetail(params.id);
  if (!detail) notFound();

  return (
    <main className="relative flex flex-1 flex-col overflow-hidden">
      <FlockThread detail={detail} />
    </main>
  );
}

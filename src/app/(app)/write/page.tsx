import { getPaper, getProfile, papersLeft } from '@/lib/data';
import { WriteForm } from '@/components/WriteForm';
import { Header } from '@/components/ui';
import { isPickable, getSpot } from '@/lib/campus';

export default async function Write({ searchParams }: { searchParams: { from?: string } }) {
  const [profile, left, prev] = await Promise.all([getProfile(), papersLeft(), searchParams.from ? getPaper(searchParams.from) : null]);
  const fav = profile?.favourite_spot;
  const origin = prev?.origin ?? (fav && getSpot(fav) && isPickable(getSpot(fav)!) ? fav : 'gate');
  return (
    <main className="min-h-dvh bg-bg">
      <Header
        title="Write a paper"
        back="/home"
        right={
          <span className="rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-bold text-ink">
            {left} {left === 1 ? 'paper' : 'papers'} left
          </span>
        }
      />
      <WriteForm
        initialBody={prev?.role === 'author' ? prev.body ?? '' : ''}
        defaultOrigin={origin}
        left={left}
        authorName={profile?.display_name ?? 'You'}
      />
    </main>
  );
}

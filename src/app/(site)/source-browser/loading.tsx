import { SourceBrowserContentSkeleton } from './_components/SourceBrowserSkeleton';

export default function SourceBrowserLoading() {
  return (
    <div className='max-w-7xl mx-auto px-4 md:px-6 py-4 md:py-5'>
      <SourceBrowserContentSkeleton />
    </div>
  );
}

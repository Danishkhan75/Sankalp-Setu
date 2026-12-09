'use client';

import dynamic from 'next/dynamic';

const App = dynamic(() => import('../App'), {
  ssr: false,
  loading: () => (
    <div className="min-h-screen flex items-center justify-center">
      Loading SankalpSetu...
    </div>
  ),
});

export default function Home() {
  return <App />;
}

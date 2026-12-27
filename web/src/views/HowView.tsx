import { lazy, Suspense } from 'react';
import type { Theme } from '../lib/theme';
import { LoadingSheet } from '../components/Status';

// The HMM explainer is its own component (src/explainer). Its code loads only when this section opens.
const HowItWorks = lazy(() => import('../explainer'));

export default function HowView({ theme }: { theme: Theme }) {
  return (
    <div className="page page-how">
      <Suspense fallback={<LoadingSheet label="Loading the explainer" />}>
        <HowItWorks theme={theme} />
      </Suspense>
    </div>
  );
}

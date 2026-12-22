import type { Metadata } from 'next';
import { OperationsBoard } from '@/components/OperationsBoard';
import { PageHeader } from '@/components/shell/PageHeader';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Health | RockyGPT Dev',
  description: 'Readiness, release version, vector/embedding status, and health.',
};

export default function HealthPage() {
  return (
    <>
      <PageHeader
        title="Health"
        subtitle="Readiness, release version, vector/embedding status, and liveness from the Brain"
      />
      <main className="min-w-0 px-6 py-6">
        <OperationsBoard />
      </main>
    </>
  );
}

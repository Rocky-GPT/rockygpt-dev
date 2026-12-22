import type { Metadata } from 'next';
import { OperationsBoard } from '@/components/OperationsBoard';
import { PageHeader } from '@/components/shell/PageHeader';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Health | RockyGPT Dev',
  description: 'If the test Brain is up, and if it is the same as the live one.',
};

export default function HealthPage() {
  return (
    <>
      <PageHeader
        title="Health"
        subtitle="If the test Brain is up, and if it is the same as the live one"
      />
      <main className="min-w-0 px-6 py-6">
        <OperationsBoard />
      </main>
    </>
  );
}

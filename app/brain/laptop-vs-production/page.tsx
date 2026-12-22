import type { Metadata } from 'next';
import { LaptopVsProduction } from '@/components/dev/LaptopVsProduction';
import { PageHeader } from '@/components/shell/PageHeader';

export const metadata: Metadata = {
  title: 'Compare | RockyGPT Dev',
  description: 'Ask the laptop Brain and Cloud Run production the same question, side by side.',
};

export default function LaptopVsProductionPage() {
  return (
    <>
      <PageHeader
        title="Compare"
        subtitle="The same question to the laptop Brain and Cloud Run production, side by side"
      />
      <main className="min-w-0 px-6 py-6">
        <LaptopVsProduction />
      </main>
    </>
  );
}

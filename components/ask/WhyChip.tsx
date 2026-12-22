import type { Tone, Why } from '@/lib/answer-story';

export const TONE_STYLE: Record<Tone, string> = {
  good: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  caution: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  bad: 'border-red-500/40 bg-red-500/10 text-red-300',
  neutral: 'border-white/10 bg-white/[0.04] text-muted-foreground',
};

/** Why an answer came out the way it did, in a few words. */
export function WhyChip({ why, className = '' }: { why: Why; className?: string }) {
  return (
    <span
      title={why.text}
      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_STYLE[why.tone]} ${className}`}
    >
      {why.label}
    </span>
  );
}

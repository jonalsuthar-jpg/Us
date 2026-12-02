import type { Metadata, Viewport } from 'next';

/** Isle for anyone (/islegame): its own name and room colour, nothing of Us. */
export const metadata: Metadata = {
  title: { absolute: 'Isle' },
  description: 'Settle an island, trade with friends and bots, and be first to ten points.',
};

export const viewport: Viewport = { themeColor: '#140B06' };

export default function IsleGameLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-dvh bg-[#140B06] text-[#FBEFD5]">{children}</div>;
}

/** The dark room with a turning ring, while the island gets ready. */
export function Spinner({ label }: { label: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#140B06]">
      <span className="h-10 w-10 animate-spin rounded-full border-4 border-white/40 border-t-white" aria-label={label} />
    </div>
  );
}

export default function PanelLoading() {
  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-32 animate-pulse">
      <div className="h-64 w-full rounded-lg bg-[#131110] border border-[#2a2520]" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="h-24 rounded-lg bg-[#131110] border border-[#2a2520]" />
        <div className="h-24 rounded-lg bg-[#131110] border border-[#2a2520]" />
        <div className="h-24 rounded-lg bg-[#131110] border border-[#2a2520]" />
      </div>
      <div className="h-72 w-full rounded-lg bg-[#131110] border border-[#2a2520]" />
    </div>
  );
}

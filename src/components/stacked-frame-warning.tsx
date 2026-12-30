import { STACKED_FRAME_WARNING } from "@/lib/stacked-frame";

export function StackedFrameWarning({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <span className="rounded-full bg-red-700 px-2 py-0.5 text-[11px] font-semibold text-white">
        Stacked frame — measure
      </span>
    );
  }
  return (
    <p className="rounded-md border border-red-700 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
      {STACKED_FRAME_WARNING}
    </p>
  );
}

export function StackedFrameNote() {
  return <p className="text-sm font-semibold text-red-700">{STACKED_FRAME_WARNING}</p>;
}

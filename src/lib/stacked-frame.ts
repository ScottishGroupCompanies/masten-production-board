import { FRAME_KINDS } from "./stock";
import type { MaterialKind } from "@/data/board-schema";

export const STACKED_FRAME_WARNING = "This may be a stacked frame. Please measure before ordering";

function isFrameKind(kind: string): boolean {
  return FRAME_KINDS.has(kind as MaterialKind);
}

/** More than one frame/moulding line, or a frame plus a fillet. Customer-provided frames still count. */
export function mayBeStackedFrame(lines: { kind: string }[]): boolean {
  const frames = lines.filter((line) => isFrameKind(line.kind)).length;
  const fillets = lines.filter((line) => line.kind === "fillet").length;
  return frames > 1 || (frames >= 1 && fillets >= 1);
}

export function stackedWarningForLine(kind: string, lines: { kind: string }[]): boolean {
  if (!mayBeStackedFrame(lines)) return false;
  return isFrameKind(kind) || kind === "fillet";
}

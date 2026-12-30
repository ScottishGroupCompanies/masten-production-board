import { FRAME_KINDS } from "./stock";
import type { MaterialKind } from "@/data/board-schema";

export type MetalFrameInput = {
  kind: string;
  itemCode: string;
  vendor?: string | null;
  description?: string | null;
  /** null or undefined means use detection. 1 forces metal. 0 forces not metal. */
  metalOverride?: number | boolean | null;
};

const METAL_WORDS = /\b(metal|aluminum|aluminium|nielsen)\b/i;

export function isFrameKind(kind: string): boolean {
  return FRAME_KINDS.has(kind as MaterialKind);
}

/** Larson-Juhl Nielsen metal codes start with LN, such as LN65429. */
export function looksLikeMetalFrame(input: MetalFrameInput): boolean {
  if (!isFrameKind(input.kind)) return false;
  if (input.metalOverride === true || input.metalOverride === 1) return true;
  if (input.metalOverride === false || input.metalOverride === 0) return false;
  const code = input.itemCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.startsWith("LN")) return true;
  const text = `${input.vendor ?? ""} ${input.description ?? ""} ${input.itemCode}`;
  return METAL_WORDS.test(text);
}

export function metalHereLabel(status: string, metal: boolean): string | null {
  if (!metal) return null;
  if (status === "here" || status === "here_metal") return "Here (metal, pre-joined)";
  return null;
}

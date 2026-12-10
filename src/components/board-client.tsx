"use client";

import dynamic from "next/dynamic";
import type { BoardData } from "@/lib/board-types";

const BoardView = dynamic(() => import("@/components/board-view").then((mod) => mod.BoardView), {
  ssr: false,
});

export function BoardClient({
  data,
  userId,
  canEdit,
  initialCardId = null,
}: {
  data: BoardData;
  userId: string;
  canEdit: boolean;
  initialCardId?: string | null;
}) {
  return <BoardView data={data} userId={userId} canEdit={canEdit} initialCardId={initialCardId} />;
}

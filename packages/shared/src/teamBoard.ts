import type { TeamBoard, TeamBoardMove } from "@t3tools/contracts";

/** The board after a move, so a drop shows before GitHub answers. */
export function moveTeamBoardItem(board: TeamBoard, move: Omit<TeamBoardMove, "type">): TeamBoard {
  const item = board.items.find(({ id }) => id === move.itemId);
  if (item === undefined || move.beforeItemId === move.itemId) return board;
  const items = board.items.filter(({ id }) => id !== move.itemId);
  const before = items.findIndex(({ id }) => id === move.beforeItemId);
  const index =
    before >= 0 ? before : items.findLastIndex(({ columnId }) => columnId === move.columnId) + 1;
  items.splice(index, 0, { ...item, columnId: move.columnId });
  return { ...board, items };
}

import "server-only";
import { ObjectId } from "mongodb";
import type { PointHistory, WorldCode } from "../../shared/api-types.ts";
import { levelProgress } from "../account/me.ts";
import type { Player } from "../auth/player.ts";
import type { Data } from "../data/table.ts";
import { invalid } from "../http/errors.ts";

const PAGE = 50;

/** Newest first. The cursor is the time and id of the last entry shown. */
export async function pointHistory(data: Data, player: Player, cursor: string | null, now: Date): Promise<PointHistory> {
  let filter = {};
  if (cursor) {
    const parts = /^(\d{1,15})_([0-9a-f]{24})$/.exec(cursor);
    if (!parts) throw invalid("cursor ไม่ถูกต้อง");
    const at = new Date(Number(parts[1]));
    filter = { $or: [{ effective_at: { $lt: at } }, { effective_at: at, _id: { $lt: new ObjectId(parts[2]) } }] };
  }
  const rows = await data.owned("point_ledger", player.id).find(filter, { sort: { effective_at: -1, _id: -1 }, limit: PAGE + 1 });
  const page = rows.slice(0, PAGE);
  const attemptOf = (key: string) => /^attempt:([0-9a-f]{24}):/.exec(key)?.[1];
  const attemptIds = page.flatMap((row) => attemptOf(row.source_key) ?? []).map((id) => new ObjectId(id));
  const [worlds, attempts, progress] = await Promise.all([
    data.table("world").withDeleted().find(),
    data.owned("attempt", player.id).withDeleted().find({ _id: { $in: attemptIds } }, { projection: { stage_id: 1 } }),
    levelProgress(data, player, now),
  ]);
  const last = page.at(-1);
  return {
    ...progress,
    entries: page.map((row) => {
      const attemptId = attemptOf(row.source_key);
      return {
        id: row._id.toHexString(), points: row.points, at: row.effective_at.toISOString(), source_type: row.source_type,
        world: (worlds.find((world) => row.world_id?.equals(world._id))?.code as WorldCode | undefined) ?? null,
        stage_id: attemptId
          ? (attempts.find((attempt) => attempt._id.toHexString() === attemptId)?.stage_id.toHexString() ?? null)
          : (/:stage:([0-9a-f]{24}):/.exec(row.source_key)?.[1] ?? null),
      };
    }),
    next_cursor: rows.length > PAGE && last ? `${last.effective_at.getTime()}_${last._id}` : null,
  };
}

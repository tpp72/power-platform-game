import "server-only";
import { ObjectId } from "mongodb";
import type { Data } from "./table.ts";

/** The game keeps no emails of its own. These are the only reads of Better Auth's accounts. */
export async function emailsOf(data: Data, authUserIds: string[]): Promise<Map<string, string>> {
  const ids = authUserIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  const users = await data.db.collection("user").find({ _id: { $in: ids } }, { projection: { email: 1 }, session: data.session }).toArray();
  return new Map(users.map((user) => [String(user._id), String(user.email)]));
}
export async function findByEmail(data: Data, email: string): Promise<string | null> {
  const user = await data.db.collection("user").findOne({ email }, { projection: { _id: 1 }, session: data.session });
  return user ? String(user._id) : null;
}

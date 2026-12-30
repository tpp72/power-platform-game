import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where dev:local notes the address of its temporary database, for admin:grant:local. */
export const LOCAL_DB_FILE = join(tmpdir(), "power-platform-game-local-db.txt");

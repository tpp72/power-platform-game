import { publicConfig } from "@/server/auth/config";
import { route } from "@/server/http/route";

export const GET = route({ access: "public" }, async () => publicConfig());

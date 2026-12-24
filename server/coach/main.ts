import * as path from "path";
import { CoachServer_create } from "./coachServer";
import { CoachFileStore } from "./coachStore";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
const dataDir = process.env.STATE_DIRECTORY ?? path.join(process.cwd(), "data");

CoachServer_create({
  store: new CoachFileStore(path.join(dataDir, "coach.json")),
  appKey: process.env.COACH_APP_KEY ?? "",
  mcpKey: process.env.COACH_MCP_KEY ?? "",
}).listen(port, host, () => console.log(`Coach server on ${host}:${port}`));

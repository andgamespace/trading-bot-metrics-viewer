import { mkdirSync } from "node:fs";

// `wrangler dev` requires the assets directory to exist. Keep dev usable on a
// fresh clone before the first `npm run build`.
mkdirSync("dist", { recursive: true });

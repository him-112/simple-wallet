import "dotenv/config";
import { Pool } from "pg";
import { createApp } from "./app.js";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const port = Number(process.env.PORT ?? 3000);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
/** Logs when the HTTP listener is ready to accept requests. */
function onListening() {
  console.log(`Wallet API listening on port ${port}`);
}

const server = createApp(pool).listen(port, onListening);

/** Stops accepting requests and closes database connections during process shutdown. */
async function shutdown() {
  server.close();
  await pool.end();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

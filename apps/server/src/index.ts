import { pathToFileURL } from "node:url";
import type { EngineState } from "@decko/engine";
import { ClientIntentSchema } from "@decko/shared";
import { RoomManager } from "./room-manager.js";
import { createDeckoServer } from "./ws-server.js";

export const SERVER_CONTRACT_VERSION = "0.1.0";

export function validateRawIntent(raw: unknown) {
  return ClientIntentSchema.safeParse(raw);
}

export type ActiveRoomRecord = {
  roomId: string;
  state: EngineState;
};

export { RoomManager, createDeckoServer };

const entryPath = process.argv[1];
if (entryPath !== undefined && import.meta.url === pathToFileURL(entryPath).href) {
  const port = Number(process.env.PORT ?? 8787);
  void createDeckoServer({ port })
    .start()
    .then(({ port: listeningPort }) => {
      process.stdout.write(`DECKO server listening on http://localhost:${listeningPort}\n`);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Failed to start DECKO server: ${message}\n`);
      process.exitCode = 1;
    });
}

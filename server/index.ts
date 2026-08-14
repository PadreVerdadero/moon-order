import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { Game } from "../shared/engine.ts";
import type { ClientMessage } from "../shared/types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8788);
const IS_PROD = process.env.NODE_ENV === "production";
const DIST = path.resolve(__dirname, "../dist");

const rooms = new Map<string, Game>();
const sockets = new Map<WebSocket, { playerId: string; roomCode: string; controllingId: string }>();
const aiTimers = new Map<string, ReturnType<typeof setTimeout>>();
const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;

function keepRoom(code: string) {
  const t = idleTimers.get(code);
  if (t) clearTimeout(t);
  idleTimers.delete(code);
}

function scheduleRoomCleanup(code: string) {
  keepRoom(code);
  idleTimers.set(
    code,
    setTimeout(() => {
      idleTimers.delete(code);
      const t = aiTimers.get(code);
      if (t) clearTimeout(t);
      aiTimers.delete(code);
      rooms.delete(code);
    }, ROOM_IDLE_MS),
  );
}

function code(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let s = "";
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(s) ? code() : s;
}

function send(ws: WebSocket, data: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

function kickAi(game: Game) {
  const prev = aiTimers.get(game.code);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    aiTimers.delete(game.code);
    if (!rooms.has(game.code)) return;
    try {
      if (!game.takeAiAction()) return;
      broadcast(game);
      kickAi(game);
    } catch (err) {
      console.error("AI action failed:", err);
    }
  }, 550);
  aiTimers.set(game.code, timer);
}

function broadcast(game: Game) {
  for (const [ws, meta] of sockets) {
    if (meta.roomCode !== game.code) continue;
    const isAdmin = meta.playerId === game.hostId;
    if (!game.players.some((p) => p.id === meta.controllingId)) {
      meta.controllingId = meta.playerId;
    }
    try {
      send(ws, { type: "view", view: game.viewFor(meta.controllingId, isAdmin, meta.playerId) });
    } catch {
      /* player may have left */
    }
  }
}

function handle(ws: WebSocket, msg: ClientMessage) {
  if (msg.type === "create_room") {
    const name = msg.name.trim().slice(0, 18);
    if (!name) throw new Error("Enter a name.");
    const roomCode = code();
    const playerId = crypto.randomUUID();
    const game = new Game(roomCode, playerId);
    game.addPlayer(playerId, name);
    rooms.set(roomCode, game);
    keepRoom(roomCode);
    sockets.set(ws, { playerId, roomCode, controllingId: playerId });
    send(ws, { type: "welcome", playerId, roomCode });
    broadcast(game);
    return;
  }

  if (msg.type === "join_room") {
    const name = msg.name.trim().slice(0, 18);
    if (!name) throw new Error("Enter a name.");
    const roomCode = msg.code.trim().toUpperCase();
    const game = rooms.get(roomCode);
    if (!game) throw new Error("No room with that code.");
    keepRoom(roomCode);
    const playerId = game.addPlayer(msg.playerId ?? crypto.randomUUID(), name);
    sockets.set(ws, { playerId, roomCode, controllingId: playerId });
    send(ws, { type: "welcome", playerId, roomCode });
    broadcast(game);
    return;
  }

  const meta = sockets.get(ws);
  if (!meta) throw new Error("Join or create a room first.");
  const game = rooms.get(meta.roomCode);
  if (!game) throw new Error("Room vanished.");
  const isAdmin = meta.playerId === game.hostId;
  const actingId = meta.controllingId;

  switch (msg.type) {
    case "add_puppets":
      if (!isAdmin) throw new Error("Only the host can add test ninjas.");
      game.addPuppets({ count: msg.count, fillTo: msg.fillTo, ai: msg.ai });
      break;
    case "remove_puppet":
      if (!isAdmin) throw new Error("Only the host can remove test ninjas.");
      game.removePuppet(msg.playerId);
      if (meta.controllingId === msg.playerId) meta.controllingId = meta.playerId;
      break;
    case "control":
      if (!isAdmin) throw new Error("Only the host can jump between seats.");
      if (!game.players.some((p) => p.id === msg.playerId)) throw new Error("No such player.");
      meta.controllingId = msg.playerId;
      break;
    case "start_game":
      game.start(meta.playerId);
      break;
    case "draft_pick":
      game.draftPick(actingId, msg.cardId);
      break;
    case "play_card":
      game.playCard(actingId, msg.cardId);
      break;
    case "pass":
      game.pass(actingId);
      break;
    case "choose_player":
      game.choosePlayer(actingId, msg.playerId);
      break;
    case "choose_two":
      game.chooseTwo(actingId, msg.playerIds);
      break;
    case "yes_no":
      game.yesNo(actingId, msg.yes);
      break;
    case "gravedigger":
      game.gravedigger(actingId, msg.cardId, msg.playNow);
      break;
    case "merchant":
      game.merchant(actingId, msg.swap, msg.giveId, msg.takeId);
      break;
    case "react":
      game.react(actingId, msg.cardId);
      break;
    case "ack":
      game.ack(actingId);
      break;
    case "chat":
      game.chatMessage(actingId, msg.text);
      break;
    case "next_round":
      game.nextRound(meta.playerId);
      break;
    case "play_again":
      game.playAgain(meta.playerId);
      break;
    case "set_claim":
      game.setClaim(meta.playerId, msg.playerId, msg.claim);
      break;
    default:
      throw new Error("Unknown action.");
  }
  broadcast(game);
  kickAi(game);
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".ico": "image/x-icon",
};

const server = createServer(async (req, res) => {
  if (!IS_PROD) {
    res.writeHead(200).end("Moon Order");
    return;
  }
  let file = req.url?.split("?")[0] || "/";
  if (file === "/") file = "/index.html";
  const full = path.normalize(path.join(DIST, file));
  if (!full.startsWith(DIST)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(existsSync(full) ? full : path.join(DIST, "index.html"));
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] ?? "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404).end("Not found");
  }
});

const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws) => {
  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(String(raw)) as ClientMessage;
      handle(ws, msg);
    } catch (err) {
      send(ws, { type: "error", message: err instanceof Error ? err.message : "Something went wrong." });
    }
  });
  ws.on("close", () => {
    const meta = sockets.get(ws);
    sockets.delete(ws);
    if (!meta) return;
    const game = rooms.get(meta.roomCode);
    if (!game) return;
    game.disconnect(meta.playerId);
    const stillHere = [...sockets.values()].some((m) => m.roomCode === game.code);
    if (!stillHere) {
      scheduleRoomCleanup(game.code);
      return;
    }
    broadcast(game);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Moon Order server on port ${PORT} (${IS_PROD ? "prod" : "dev"})`);
});

import type { ClientMessage, ClientView, HouseCard, HouseName, NinjaCard, NinjaKind, Prompt, PublicPlayer, SeatClaim, ServerMessage, TableFx, TricksterName } from "@shared/types";
import {
  claimHouseLabel,
  claimIsEmpty,
  houseLabel,
  houseRankMax,
  ninjaClaimName,
  NINJA_CLAIM_KINDS,
  NINJA_KIND_LABEL,
  sortByActivation,
  STEP_LABEL,
  TRICKSTER_CLAIMS,
} from "@shared/cards";
import { cardTheme, currentGuideId, currentGuideTheme, NIGHT_GUIDE, REACT_GUIDE, stepStatus } from "./guide";
import { isMuted, play, setMuted, sfxForCard, unlock } from "./sfx";

const app = document.querySelector("#app") as HTMLElement;
const saved = {
  name: localStorage.getItem("notn-name") ?? "",
  playerId: localStorage.getItem("notn-id") ?? "",
  room: localStorage.getItem("notn-room") ?? "",
};

let ws: WebSocket | null = null;
let view: ClientView | null = null;
let error = "";
let twoPick: string[] = [];
let graveCard: string | null = null;
let giveToken: string | null = null;
let takeToken: string | null = null;
let chatDraft = "";
let followAction = true;
let pendingFill = 0;
let prevSnap: WorldSnap | null = null;
let claimTarget: string | null = null;
let hideLeft = localStorage.getItem("notn-hide-left") === "1";
let hideRight = localStorage.getItem("notn-hide-right") === "1";
const savedMobile = localStorage.getItem("notn-mobile");
let mobileUi =
  savedMobile === "1" || (savedMobile !== "0" && window.matchMedia("(max-width: 720px)").matches);
let mobileLayer: "table" | "hand" = "table";
let mobileLayerLocked = false;
let mobileLayerKey = "";
let guideOpen: string | null = null;
let guideHoverTimer = 0;

interface WorldSnap {
  phase: string;
  nightStep: string | null;
  logLen: number;
  lastLog: string;
  chatLen: number;
  peek: boolean;
  gameOver: boolean;
  fxId: number;
  players: { id: string; alive: boolean; honor: number; played: number; lastPlayed?: string; lastPlayedName?: string }[];
}

function connect(): Promise<void> {
  return new Promise((resolve, reject) => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${proto}//${location.host}/ws`);
    socket.onopen = () => {
      ws = socket;
      resolve();
    };
    socket.onerror = () => reject(new Error("Could not reach the server."));
    socket.onclose = () => {
      ws = null;
      error = "Disconnected. Refresh to rejoin.";
      render();
    };
    socket.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as ServerMessage;
      if (msg.type === "error") {
        error = msg.message;
        render();
        return;
      }
      if (msg.type === "welcome") {
        saved.playerId = msg.playerId;
        saved.room = msg.roomCode;
        localStorage.setItem("notn-id", msg.playerId);
        localStorage.setItem("notn-room", msg.roomCode);
      }
      if (msg.type === "view") {
        view = msg.view;
        error = "";
        twoPick = [];
        graveCard = null;
        if (pendingFill && view.phase === "lobby" && view.isAdmin) {
          const fillTo = pendingFill;
          pendingFill = 0;
          send({ type: "add_puppets", fillTo });
          return;
        }
        if (followAction && view.isAdmin && view.prompt?.kind === "wait") {
          const youId = view.youId;
          const next = view.adminSeats.find((s) => s.needsAction && !s.ai && s.id !== youId);
          if (next) {
            send({ type: "control", playerId: next.id });
            return;
          }
        }
      }
      render();
    };
  });
}

function send(msg: ClientMessage) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    error = "Not connected.";
    render();
    return;
  }
  ws.send(JSON.stringify(msg));
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function houseMark(house: HouseName, mini = false): string {
  const cls = mini ? "mini-mark" : "house-mark";
  if (house === "crane") {
    return `<div class="${cls}" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none">
      <path d="M8 40c10-2 16-10 18-18 2 8 8 14 18 16-8 2-14 8-16 18-2-10-10-16-20-16z" fill="#c44536"/>
      <path d="M26 24c8-10 18-14 30-12-8 6-12 14-12 22-8-4-14-6-18-10z" fill="#e8a598"/>
      <circle cx="44" cy="18" r="2" fill="#1a1020"/>
      <path d="M48 16l10-6" stroke="#e8d5a3" stroke-width="2"/>
    </svg></div>`;
  }
  if (house === "lotus") {
    return `<div class="${cls}" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none">
      <path d="M32 52c-10-6-18-16-18-24 8 4 14 8 18 16 4-8 10-12 18-16 0 8-8 18-18 24z" fill="#2a6d7a"/>
      <path d="M32 48c-8-12-8-22 0-30 8 8 8 18 0 30z" fill="#3d8b9c"/>
      <path d="M18 28c6 2 10 6 14 14-8-2-14-6-18-12 2-2 4-2 4-2z" fill="#7ec8d4"/>
      <path d="M46 28c-6 2-10 6-14 14 8-2 14-6 18-12-2-2-4-2-4-2z" fill="#7ec8d4"/>
      <circle cx="32" cy="22" r="4" fill="#e8d5a3"/>
    </svg></div>`;
  }
  return `<div class="${cls}" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none">
    <circle cx="32" cy="32" r="20" stroke="#d4b36a" stroke-width="3"/>
    <path d="M22 40l10-22 10 22" stroke="#d4b36a" stroke-width="3" fill="none"/>
    <path d="M26 34h12" stroke="#d4b36a" stroke-width="3"/>
  </svg></div>`;
}

function renderLanding() {
  app.innerHTML = `
    <div class="landing">
      <div class="landing-card">
        <div class="moon"></div>
        <h1>Moon Order</h1>
        <p class="sub">A table for friends. Create a room, share the code, and play in the same night.</p>
        <input id="name" placeholder="Your name" maxlength="18" value="${esc(saved.name)}" />
        <div class="row">
          <button id="create">Create room</button>
        </div>
        <div class="row">
          <input id="code" placeholder="Room code" maxlength="4" value="${esc(saved.room)}" style="text-transform:uppercase" />
          <button id="join">Join</button>
        </div>
        <div class="row">
          <button id="test" class="ghost">Test table — 4 admin seats</button>
        </div>
        <p class="error">${esc(error)}</p>
        <p class="hint">Host creates a room and shares the four-letter code. Anyone with the link can join.</p>
        <p class="fan-note">Unofficial fan table. Not affiliated with Brotherwise Games.</p>
      </div>
    </div>`;
  app.querySelector("#create")?.addEventListener("click", async () => {
    const name = (app.querySelector("#name") as HTMLInputElement).value.trim();
    saved.name = name;
    localStorage.setItem("notn-name", name);
    try {
      if (!ws) await connect();
      send({ type: "create_room", name });
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to connect.";
      render();
    }
  });
  app.querySelector("#join")?.addEventListener("click", async () => {
    const name = (app.querySelector("#name") as HTMLInputElement).value.trim();
    const code = (app.querySelector("#code") as HTMLInputElement).value.trim();
    saved.name = name;
    localStorage.setItem("notn-name", name);
    try {
      if (!ws) await connect();
      send({
        type: "join_room",
        name,
        code,
        playerId: saved.playerId || undefined,
      });
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to connect.";
      render();
    }
  });
  app.querySelector("#test")?.addEventListener("click", async () => {
    const name = (app.querySelector("#name") as HTMLInputElement).value.trim() || "Tester";
    saved.name = name;
    localStorage.setItem("notn-name", name);
    pendingFill = 4;
    try {
      if (!ws) await connect();
      send({ type: "create_room", name });
    } catch (e) {
      pendingFill = 0;
      error = e instanceof Error ? e.message : "Failed to connect.";
      render();
    }
  });
}

function ninjaCard(c: NinjaCard, selected = false, queued = false): string {
  return `<article class="ninja-card ${cardTheme(c.kind)} ${selected ? "selected" : ""} ${queued ? "queued" : ""}" data-card="${esc(c.id)}">
    <div class="card-top">${cardGlyph(c.kind)}<div class="kind">${esc(c.kind.replaceAll("_", " "))} ${c.number || ""}</div></div>
    <h4>${esc(c.name)}</h4>
    <p>${esc(c.text)}</p>
  </article>`;
}

function flyCardHtml(c: { name: string; kind: string; number?: number }): string {
  return `<article class="ninja-card fly-card ${cardTheme(c.kind)}">
    <div class="card-top">${cardGlyph(c.kind)}<div class="kind">${esc(c.kind.replaceAll("_", " "))} ${c.number || ""}</div></div>
    <h4>${esc(c.name)}</h4>
  </article>`;
}

function cardGlyph(kind: string): string {
  const svg = (inner: string) =>
    `<span class="card-glyph" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none">${inner}</svg></span>`;
  switch (kind) {
    case "spy":
      return svg(
        `<path d="M4 16c4-7 8-10 12-10s8 3 12 10c-4 7-8 10-12 10S8 23 4 16z" stroke="currentColor" stroke-width="2"/>
         <circle cx="16" cy="16" r="4" fill="currentColor"/>`,
      );
    case "mystic":
      return svg(
        `<path d="M18 6c-7 2-12 9-12 16 8 0 14-6 16-13-2 1-3 2-4 3 0-3 0-5 0-6z" fill="currentColor"/>
         <circle cx="22" cy="8" r="2" fill="currentColor"/>`,
      );
    case "trickster":
      return svg(
        `<circle cx="11" cy="14" r="7" stroke="currentColor" stroke-width="2"/>
         <circle cx="21" cy="14" r="7" stroke="currentColor" stroke-width="2"/>
         <path d="M8 14h6M18 14h6" stroke="currentColor" stroke-width="2"/>`,
      );
    case "blind_assassin":
      return svg(
        `<path d="M7 25l14-14 3 3-14 14-4-1 1-2z" fill="currentColor"/>
         <path d="M19 9l4 4 3-7-7 3z" fill="currentColor"/>`,
      );
    case "shinobi":
      return svg(
        `<path d="M16 4l3 9 9 3-9 3-3 9-3-9-9-3 9-3 3-9z" fill="currentColor"/>`,
      );
    case "mirror_monk":
      return svg(
        `<rect x="8" y="6" width="16" height="20" rx="3" stroke="currentColor" stroke-width="2"/>
         <path d="M12 10l8 12" stroke="currentColor" stroke-width="2"/>`,
      );
    case "martyr":
      return svg(
        `<path d="M16 5c4 6 8 8 8 13a8 8 0 11-16 0c0-5 4-7 8-13z" fill="currentColor"/>`,
      );
    case "mastermind":
      return svg(
        `<path d="M6 20l4-10 6 6 6-6 4 10H6z" fill="currentColor"/>
         <path d="M8 22h16" stroke="currentColor" stroke-width="2"/>`,
      );
    case "gather":
      return svg(
        `<circle cx="16" cy="13" r="8" stroke="currentColor" stroke-width="2"/>
         <path d="M8 26c2-4 5-6 8-6s6 2 8 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
      );
    case "draft":
      return svg(
        `<rect x="6" y="8" width="12" height="16" rx="2" stroke="currentColor" stroke-width="2"/>
         <rect x="12" y="6" width="12" height="16" rx="2" stroke="currentColor" stroke-width="2"/>
         <rect x="18" y="4" width="12" height="16" rx="2" stroke="currentColor" stroke-width="2"/>`,
      );
    case "reveal":
      return svg(
        `<circle cx="16" cy="16" r="5" fill="currentColor"/>
         <path d="M16 4v4M16 24v4M4 16h4M24 16h4M7 7l3 3M22 22l3 3M25 7l-3 3M10 22l-3 3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
      );
    default:
      return svg(`<circle cx="16" cy="16" r="8" stroke="currentColor" stroke-width="2"/>`);
  }
}

function guideGlyph(theme: string): string {
  if (theme === "react") return cardGlyph("mirror_monk");
  if (theme === "special") return cardGlyph("mastermind");
  return cardGlyph(theme);
}

function closedEye(): string {
  return `<div class="closed-eye" aria-hidden="true"><svg viewBox="0 0 64 40" fill="none">
    <path d="M8 22c8-10 16-14 24-14s16 4 24 14" stroke="#e8d5a3" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M14 18c3 4 8 7 18 7s15-3 18-7" stroke="#9aa3b5" stroke-width="2" stroke-linecap="round"/>
    <path d="M20 12l-3-6M32 10l0-7M44 12l3-6" stroke="#e8d5a3" stroke-width="2" stroke-linecap="round"/>
  </svg></div>`;
}

function houseCard(h: HouseCard | null, canLook: boolean): string {
  if (!h || !canLook) {
    return `<div class="house-card sealed">
      <div class="kind">House</div>
      ${closedEye()}
      <h4>Hidden</h4>
    </div>`;
  }
  return `<div class="house-card ${h.house}">
    <div class="kind">${h.house === "ronin" ? "Wanderer" : "House"}</div>
    ${houseMark(h.house)}
    <div class="rank">${h.house === "ronin" ? "×" : h.rank}</div>
    <div>${esc(houseLabel(h))}</div>
  </div>`;
}

function houseTag(h: HouseCard): string {
  return `<span class="house-tag ${h.house}">${houseMark(h.house, true)}${esc(houseLabel(h))}</span>`;
}

function claimHouseTag(claim: SeatClaim): string {
  const label = claimHouseLabel(claim);
  if (!label) return "";
  if (claim.house) {
    return `<span class="house-tag ${claim.house}">${houseMark(claim.house, true)}${esc(label)}</span>`;
  }
  return `<span class="house-tag rank-only">${esc(label)}</span>`;
}

function applyClaimPatch(cur: SeatClaim | null, el: HTMLElement): SeatClaim | null {
  const next: SeatClaim = { ...(cur ?? {}) };
  const clear = el.dataset.claimClear;
  if (clear === "all") return null;
  if (clear === "house") {
    delete next.house;
    delete next.rank;
    return claimIsEmpty(next) ? null : next;
  }
  if (clear === "ninja") {
    delete next.ninja;
    return claimIsEmpty(next) ? null : next;
  }
  if (el.dataset.house) {
    const house = el.dataset.house as HouseName;
    if (next.house === house) delete next.house;
    else next.house = house;
    if (next.house === "ronin") delete next.rank;
    return claimIsEmpty(next) ? null : next;
  }
  if (el.dataset.rank) {
    const rank = Number(el.dataset.rank);
    if (next.rank === rank) delete next.rank;
    else next.rank = rank;
    if (next.house === "ronin") delete next.house;
    return claimIsEmpty(next) ? null : next;
  }
  if (el.dataset.trickster) {
    const t = TRICKSTER_CLAIMS.find((x) => x.trickster === (el.dataset.trickster as TricksterName));
    if (!t) return cur;
    if (next.ninja?.trickster === t.trickster) delete next.ninja;
    else next.ninja = { kind: "trickster", trickster: t.trickster, number: t.number, name: t.name };
    return next;
  }
  if (el.dataset.ninjaKind) {
    const kind = el.dataset.ninjaKind as NinjaKind;
    if (next.ninja?.kind === kind && next.ninja.number == null && !next.ninja.trickster) delete next.ninja;
    else next.ninja = { kind, name: ninjaClaimName({ kind }) };
    return claimIsEmpty(next) ? null : next;
  }
  if (el.dataset.ninjaNum) {
    const number = Number(el.dataset.ninjaNum);
    const kind = next.ninja?.kind;
    if (!kind || kind === "mirror_monk" || kind === "martyr" || kind === "mastermind") return cur;
    if (kind === "trickster") {
      const t = TRICKSTER_CLAIMS.find((x) => x.number === number);
      if (t) next.ninja = { kind: "trickster", trickster: t.trickster, number, name: t.name };
      return next;
    }
    if (next.ninja?.number === number) next.ninja = { kind, name: ninjaClaimName({ kind }) };
    else next.ninja = { kind, number, name: ninjaClaimName({ kind, number }) };
    return next;
  }
  return claimIsEmpty(next) ? null : next;
}

function guideSheet(id: string): string {
  if (id === "reacts") {
    return `<div class="guide-sheet special">
      <button type="button" class="guide-close" data-guide-close aria-label="Close">×</button>
      <div class="guide-sheet-top">${guideGlyph("react")}<div>
        <div class="num">Anytime</div>
        <h2>Reacts</h2>
      </div></div>
      <p>These cards can answer a kill at any phase.</p>
      <ul class="subcards">${REACT_GUIDE.map((r) => `<li><strong>${esc(r.name)}:</strong> ${esc(r.text)}</li>`).join("")}</ul>
    </div>`;
  }
  const step = NIGHT_GUIDE.find((s) => s.id === id);
  if (!step) return "";
  const cards = step.cards
    ? `<ul class="subcards">${step.cards.map((c) => `<li><strong>${esc(c.name)}:</strong> ${esc(c.text)}</li>`).join("")}</ul>`
    : "";
  return `<div class="guide-sheet ${step.theme}">
    <button type="button" class="guide-close" data-guide-close aria-label="Close">×</button>
    <div class="guide-sheet-top">${guideGlyph(step.theme)}<div>
      ${step.number ? `<div class="num">${esc(step.number)}</div>` : ""}
      <h2>${esc(step.name)}</h2>
    </div></div>
    <p>${esc(step.text)}</p>
    ${cards}
  </div>`;
}

function nightChip(id: string, name: string, theme: string, number: string, status: string): string {
  return `<button type="button" class="night-chip ${status} ${theme}${guideOpen === id ? " open" : ""}" data-guide="${esc(id)}">
    <span class="night-num">${esc(number)}</span>
    ${guideGlyph(theme)}
    <span class="night-name">${esc(name)}</span>
  </button>`;
}

function phaseGuide(v: ClientView): string {
  const current = currentGuideId(v);
  const steps = NIGHT_GUIDE.map((step) =>
    nightChip(
      step.id,
      step.name,
      step.theme,
      step.number ?? "·",
      stepStatus(step.id, current, v.phase, v.nightStep),
    ),
  ).join("");
  return `<nav class="night-order" aria-label="Night order">
    <div class="night-kicker">Night order</div>
    <label class="mobile-check"><input type="checkbox" data-mobile-ui ${mobileUi ? "checked" : ""} /> Mobile</label>
    ${steps}
    ${nightChip("reacts", "Reacts", "react", "R", "later")}
  </nav>`;
}

function closeGuide() {
  window.clearTimeout(guideHoverTimer);
  guideOpen = null;
  const overlay = app.querySelector(".guide-overlay") as HTMLElement | null;
  if (overlay) {
    overlay.hidden = true;
    overlay.innerHTML = "";
  }
  app.querySelectorAll(".night-chip.open").forEach((el) => el.classList.remove("open"));
}

function paintGuide() {
  const overlay = app.querySelector(".guide-overlay") as HTMLElement | null;
  if (!overlay) return;
  app.querySelectorAll(".night-chip[data-guide]").forEach((el) => {
    el.classList.toggle("open", (el as HTMLElement).dataset.guide === guideOpen);
  });
  if (!guideOpen) {
    overlay.hidden = true;
    overlay.innerHTML = "";
    return;
  }
  overlay.hidden = false;
  overlay.innerHTML = guideSheet(guideOpen);
  overlay.querySelector("[data-guide-close]")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeGuide();
  });
}

function openGuide(id: string) {
  window.clearTimeout(guideHoverTimer);
  guideOpen = id;
  paintGuide();
}

function recapHtml(v: ClientView): string {
  const r = v.recap;
  if (!r) return "";
  const showScores = v.scoresRevealed;
  const rows = r.seats
    .map(
      (s) => `<tr class="${s.alive ? "" : "fallen"}${s.id === r.mastermindId ? " mastermind-row" : ""}">
      <td>${s.house?.rank ?? "—"}</td>
      <td>${esc(s.name)}${s.id === r.mastermindId ? ` <span class="mm-tag">Mastermind</span>` : ""}</td>
      <td>${s.alive ? "alive" : "fallen"}</td>
      <td>${s.house ? houseTag(s.house) : `<span class="muted">unknown</span>`}</td>
      <td>${s.played.length ? s.played.map((n) => esc(n)).join(", ") : "—"}</td>
      <td>${s.held?.length ? s.held.map((n) => esc(n)).join(", ") : "—"}</td>
      ${showScores ? `<td>${s.honorCount ?? "—"}</td><td>${s.points ?? "—"}</td>` : ""}
    </tr>`,
    )
    .join("");
  const events = r.events.map((e) => `<li>${esc(e)}</li>`).join("");
  const roninAlive = r.seats.some((s) => s.alive && s.house?.house === "ronin");
  const winCls = [
    `win-${r.winner ?? "tie"}`,
    r.byMastermind ? "by-mastermind" : "",
    r.roninAlso ? "ronin-also" : "",
    roninAlive ? "ronin-alive" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<div class="recap">
    <div class="recap-win ${winCls}">
      <p class="recap-kicker">Night ${r.night} result</p>
      <h2>${esc(r.headline)}</h2>
      <p class="recap-how">${esc(r.how)}</p>
    </div>
    ${r.youDrewHonor && !showScores ? `<p class="recap-scored">You drew a hidden Honor token.</p>` : ""}
    <table class="recap-table">
      <thead><tr><th>#</th><th>Player</th><th></th><th>House</th><th>Played</th><th>Held</th>${showScores ? "<th>Honor</th><th>Pts</th>" : ""}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <h3>What happened</h3>
    <ul class="recap-events">${events || "<li>The night passed in silence.</li>"}</ul>
  </div>`;
}

function promptHtml(p: Prompt, hideCards = false): string {
  const showPromptCards = !hideCards || p.kind === "gravedigger";
  const picking = p.kind === "choose_player" || p.kind === "choose_two_players";
  const cards = showPromptCards
    ? sortByActivation(p.cards ?? []).map((c) => ninjaCard(c, c.id === graveCard)).join("")
    : "";
  const players = picking
    ? ""
    : p.players
        ?.map(
          (pl) =>
            `<button data-player="${esc(pl.id)}" ${pl.disabled ? "disabled" : ""} class="${twoPick.includes(pl.id) ? "" : "ghost"}">${esc(pl.name)}</button>`,
        )
        .join("") ?? "";

  let extra = "";
  if (picking) {
    extra = `<p class="pick-hint">${p.kind === "choose_two_players" ? "Tap two players on the circle." : "Tap a player on the circle."}${twoPick.length ? ` Picked: ${twoPick.length}/2` : ""}</p>`;
  }
  if (p.kind === "play_or_pass") extra = `<button class="ghost" data-act="pass">${p.queuedIds?.length ? "Keep the rest hidden" : "Keep hidden"}</button>`;
  if (p.kind === "start") extra = `<button data-act="start">Begin the Night</button>`;
  if (p.kind === "next_round") extra = `<button data-act="next">Next night</button>`;
  if (p.kind === "play_again") extra = `<button data-act="again">Play again</button>`;
  if (p.kind === "ack") extra = `<button data-act="ack">I understand</button>`;
  if (p.kind === "yes_no") {
    extra = `<button data-act="yes">${esc(p.yesLabel ?? "Yes")}</button>
             <button class="ghost" data-act="no">${esc(p.noLabel ?? "No")}</button>`;
  }
  if (p.kind === "react") extra = `<button class="danger" data-act="no-react">Accept death</button>`;
  if (p.kind === "gravedigger") {
    extra = `<button data-act="grave-now" ${graveCard ? "" : "disabled"}>Play now</button>
             <button class="ghost" data-act="grave-keep" ${graveCard ? "" : "disabled"}>Keep for later</button>`;
  }
  if (p.kind === "merchant" && p.merchant) {
    extra = `
      ${p.merchant.house ? houseCard(p.merchant.house, true) : ""}
      <div>Your tokens</div>
      <div class="tokens" data-side="give">${p.merchant.yourTokens.map((t) => `<div class="star ${giveToken === t.id ? "" : "dim"}" data-token="${t.id}">${t.value}</div>`).join("") || "none"}</div>
      <div>Their tokens</div>
      <div class="tokens" data-side="take">${p.merchant.theirTokens.map((t) => `<div class="star ${takeToken === t.id ? "" : "dim"}" data-token="${t.id}">${t.value}</div>`).join("") || "none"}</div>
      <button data-act="swap" ${giveToken && takeToken ? "" : "disabled"}>Swap</button>
      <button class="ghost" data-act="no-swap">Done</button>`;
  }

  return `<div class="prompt">
    <h2>${esc(p.title)}</h2>
    <p>${esc(p.body)}</p>
    ${cards ? `<div class="hand">${cards}</div>` : ""}
    <div class="actions">${players}${extra}</div>
  </div>`;
}

function peekModal(v: ClientView): string {
  const peek = v.peek;
  if (!peek || v.prompt?.kind === "merchant") return "";
  const house = peek.house ? houseCard(peek.house, true) : "";
  const houses = peek.houses?.map((h) => houseCard(h, true)).join("") ?? "";
  const ninja = peek.ninja ? ninjaCard(peek.ninja) : "";
  const token = peek.token ? `<div class="star">${peek.token.value}</div>` : "";
  const p = v.prompt;
  let actions = "";
  if (p?.kind === "ack") actions = `<button data-act="ack">Close</button>`;
  if (p?.kind === "yes_no") {
    actions = `<div class="actions">
      <button data-act="yes">${esc(p.yesLabel ?? "Yes")}</button>
      <button class="ghost" data-act="no">${esc(p.noLabel ?? "No")}</button>
    </div>`;
  }
  if (!actions) return "";
  return `<div class="modal"><div class="modal-card">
    <h2 class="serif">${esc(peek.title)}</h2>
    <p>${p?.kind === "yes_no" ? esc(p.body) : "This is only visible to you."}</p>
    <div class="hand" style="margin:1rem 0">${house}${houses}${ninja}${token}</div>
    ${actions}
  </div></div>`;
}

function adminBar(v: ClientView): string {
  if (!v.isAdmin) return "";
  const seats = v.adminSeats
    .map((s) => {
      const active = s.id === v.youId;
      return `<button class="seat ${active ? "active" : ""} ${s.needsAction ? "waiting" : ""}" data-control="${esc(s.id)}" title="${esc(s.promptTitle)}">
        ${s.needsAction ? '<span class="dot"></span>' : ""}${esc(s.name)}${s.ai ? " · AI" : s.puppet ? " · test" : ""}
        ${v.phase === "lobby" && s.puppet ? `<span class="x" data-remove="${esc(s.id)}">×</span>` : ""}
      </button>`;
    })
    .join("");
  const lobbyBtns =
    v.phase === "lobby"
      ? `<button class="ghost" data-act="add-one">+ test ninja</button>
         <button class="ghost" data-act="add-ai">+ AI</button>
         <button class="ghost" data-act="fill-4">Fill to 4</button>
         <button class="ghost" data-act="fill-6">Fill to 6</button>
         <button class="ghost" data-act="fill-ai-4">Fill 4 AI</button>
         <button class="ghost" data-act="fill-ai-6">Fill 6 AI</button>
         <button data-act="start">Begin night</button>`
      : "";
  const next =
    v.phase === "between_rounds" ? `<button data-act="next">Next night</button>` : "";
  const again = v.phase === "game_over" ? `<button data-act="again">Play again</button>` : "";
  const jump = `<button class="ghost" data-act="next-waiting">Next waiting seat</button>`;
  return `<div class="admin">
    <span class="admin-label">Admin seats</span>
    <div class="admin-seats">${seats}</div>
    <div class="admin-actions">${lobbyBtns}${next}${again}${jump}</div>
    <label class="follow"><input type="checkbox" id="follow" ${followAction ? "checked" : ""} /> Follow action</label>
  </div>`;
}

function knownSeatHouse(p: PublicPlayer, v: ClientView): HouseCard | null {
  if (p.revealedHouse) return p.revealedHouse;
  if (p.isYou && v.yourHouse) return v.yourHouse;
  if (p.intel?.house && !p.intel.houseStale) return p.intel.house;
  return null;
}

function honorDots(count: number): string {
  if (count <= 0) return "";
  const shown = Math.min(count, 8);
  const extra = count > 8 ? `<span class="honor-more">${count}</span>` : "";
  return `<div class="honor-dots" title="${count} Honor token${count === 1 ? "" : "s"}" aria-label="${count} Honor tokens">${Array.from({ length: shown }, () => `<span class="honor-dot"></span>`).join("")}${extra}</div>`;
}

function intelBlock(p: PublicPlayer, v: ClientView): { notes: string; claim: string } {
  const bits: string[] = [];
  if (!p.revealedHouse && p.intel?.house) {
    bits.push(
      `<div class="note-row ${p.intel.houseStale ? "stale" : ""}"><span class="note-lab">${p.intel.houseStale ? "moved" : "seen"}</span>${houseTag(p.intel.house)}</div>`,
    );
  }
  if (!p.isYou && p.intel?.ninja) {
    bits.push(
      `<div class="note-row"><span class="note-lab">seen</span><span class="chip ${cardTheme(p.intel.ninja.kind)}">${esc(p.intel.ninja.name)}</span></div>`,
    );
  }
  const open = claimTarget === p.id;
  const c = p.claim;
  const houseBit = c && (c.house || c.rank) ? claimHouseTag(c) : "";
  const ninjaBit = c?.ninja ? `<span class="chip ${cardTheme(c.ninja.kind)}">${esc(c.ninja.name)}</span>` : "";
  const hasClaim = !!(houseBit || ninjaBit);
  const claimSummary = hasClaim
    ? `${houseBit ? `<div class="note-row"><span class="note-lab">claim</span>${houseBit}</div>` : ""}${ninjaBit ? `<div class="note-row"><span class="note-lab">claim</span>${ninjaBit}</div>` : ""}`
    : `<span class="claim-empty">Claim…</span>`;
  const claimBtn = `<button type="button" class="claim-btn ${hasClaim ? "has-claim" : ""}" data-claim-open="${esc(p.id)}">${claimSummary}</button>`;
  const ranks = Array.from({ length: houseRankMax(v.players.length) }, (_, i) => i + 1);
  const ronin = v.players.length % 2 === 1;
  const ninjaKind = c?.ninja?.kind;
  const numbered =
    ninjaKind === "spy" ||
    ninjaKind === "mystic" ||
    ninjaKind === "trickster" ||
    ninjaKind === "blind_assassin" ||
    ninjaKind === "shinobi";
  const picker = open
    ? `<div class="claim-picker">
        <div class="claim-sec">House</div>
        <div class="claim-row">
          <button type="button" class="${c?.house === "crane" ? "" : "ghost"}" data-claim-patch="${esc(p.id)}" data-house="crane">Crane</button>
          <button type="button" class="${c?.house === "lotus" ? "" : "ghost"}" data-claim-patch="${esc(p.id)}" data-house="lotus">Lotus</button>
          ${ronin ? `<button type="button" class="${c?.house === "ronin" ? "" : "ghost"}" data-claim-patch="${esc(p.id)}" data-house="ronin">Ronin</button>` : ""}
        </div>
        <div class="claim-row">
          ${ranks.map((n) => `<button type="button" class="${c?.rank === n ? "" : "ghost"}" data-claim-patch="${esc(p.id)}" data-rank="${n}">${n}</button>`).join("")}
        </div>
        <div class="claim-sec">Ninja</div>
        <div class="claim-row">
          ${NINJA_CLAIM_KINDS.map(
            (k) =>
              `<button type="button" class="${ninjaKind === k.kind ? "" : "ghost"}" data-claim-patch="${esc(p.id)}" data-ninja-kind="${k.kind}">${esc(NINJA_KIND_LABEL[k.kind])}</button>`,
          ).join("")}
        </div>
        ${
          numbered
            ? `<div class="claim-row">${[1, 2, 3, 4, 5, 6]
                .map(
                  (n) =>
                    `<button type="button" class="${c?.ninja?.number === n ? "" : "ghost"}" data-claim-patch="${esc(p.id)}" data-ninja-num="${n}">${n}</button>`,
                )
                .join("")}</div>`
            : ""
        }
        ${
          ninjaKind === "trickster"
            ? `<div class="claim-row">${TRICKSTER_CLAIMS.map(
                (t) =>
                  `<button type="button" class="${c?.ninja?.trickster === t.trickster ? "" : "ghost"}" data-claim-patch="${esc(p.id)}" data-trickster="${t.trickster}">${esc(t.name)}</button>`,
              ).join("")}</div>`
            : ""
        }
        <div class="claim-foot">
          <button type="button" class="ghost" data-claim-patch="${esc(p.id)}" data-claim-clear="house">Clear house</button>
          <button type="button" class="ghost" data-claim-patch="${esc(p.id)}" data-claim-clear="ninja">Clear ninja</button>
          <button type="button" class="ghost" data-claim-patch="${esc(p.id)}" data-claim-clear="all">Clear</button>
          <button type="button" data-claim-done>Done</button>
        </div>
      </div>`
    : "";
  const notes = bits.join("");
  return {
    notes: notes ? `<div class="intel-stack">${notes}</div>` : "",
    claim: `<div class="claim-wrap">${claimBtn}${picker}</div>`,
  };
}

function desiredMobileLayer(v: ClientView): "table" | "hand" {
  const k = v.prompt?.kind;
  if (v.recap) return "hand";
  if (v.phase === "draft1" || v.phase === "draft2") return "hand";
  if (k === "draft" || k === "play_or_pass" || k === "react" || k === "gravedigger" || k === "merchant") {
    return "hand";
  }
  return "table";
}

function syncMobileLayer(v: ClientView) {
  const key = `${v.phase}|${v.prompt?.kind ?? ""}|${v.recap ? "r" : ""}|${v.focus?.verb ?? ""}`;
  if (key !== mobileLayerKey) {
    mobileLayerKey = key;
    mobileLayerLocked = false;
  }
  if (!mobileLayerLocked) mobileLayer = desiredMobileLayer(v);
}

function seatRing(index: number, total: number, youIndex: number): { x: number; y: number } {
  const n = Math.max(total, 1);
  const angle = Math.PI / 2 + ((index - youIndex) / n) * Math.PI * 2;
  const rx = mobileUi ? (n >= 8 ? 42 : 40) : 37;
  const ry = mobileUi ? (n >= 8 ? 35 : 33) : 39;
  const cy = mobileUi ? 56 : 50;
  return {
    x: 50 + Math.cos(angle) * rx,
    y: cy + Math.sin(angle) * ry,
  };
}

function seatStyle(index: number, total: number, youIndex: number): string {
  const { x, y } = seatRing(index, total, youIndex);
  return `--sx:${x}%; --sy:${y}%;`;
}

function seatPickClass(p: PublicPlayer, v: ClientView): string {
  const prompt = v.prompt;
  if (prompt?.kind !== "choose_player" && prompt?.kind !== "choose_two_players") return "";
  const opt = prompt.players?.find((x) => x.id === p.id);
  if (!opt || opt.disabled) return "";
  return twoPick.includes(p.id) ? "pickable picked" : "pickable";
}

function seatClaimDir(index: number, total: number, youIndex: number): string {
  const { x, y } = seatRing(index, total, youIndex);
  const bits: string[] = [];
  if (y >= 55) bits.push("claim-up");
  if (x <= 32) bits.push("claim-in-right");
  else if (x >= 68) bits.push("claim-in-left");
  return bits.join(" ");
}

function seatFocusClass(p: PublicPlayer, v: ClientView): string {
  const f = v.focus;
  if (!f) return "";
  if (f.actorId === p.id) return f.verb === "strike" ? "is-actor striking" : "is-actor";
  if (f.targetIds.includes(p.id)) return f.verb === "strike" ? "is-target struck" : "is-target";
  return "";
}

function visibleHand(v: ClientView): NinjaCard[] {
  if (v.phase === "draft1" || v.phase === "draft2") return sortByActivation(v.draftHand);
  return sortByActivation(v.yourHand);
}

function renderGame(v: ClientView) {
  if (mobileUi) syncMobileLayer(v);
  const phase =
    v.phase === "night" && v.nightStep
      ? STEP_LABEL[v.nightStep]
      : v.phase === "draft1" || v.phase === "draft2"
        ? "Draft"
        : v.phase === "lobby"
          ? "Lobby"
          : v.phase === "between_rounds"
            ? "Dawn"
            : v.phase === "game_over"
              ? "Victory"
              : v.phase;
  const promptBlock = v.prompt ? promptHtml(v.prompt, true) : "";
  const showHandPrompt = !mobileUi || mobileLayer === "hand";
  const showTablePrompt = mobileUi && mobileLayer === "table" && !!(v.prompt || error);

  app.innerHTML = `
    <div class="game${mobileUi ? ` mobile layer-${mobileLayer}` : ""}">
      ${phaseGuide(v)}
      <div class="layout${hideLeft ? " hide-left" : ""}${hideRight ? " hide-right" : ""}">
        <aside class="side chrome-side">
          <div class="brand-block">
            <div class="brand">Moon Order</div>
            <div class="phase-pill ${currentGuideTheme(v)}">${esc(phase)}${v.round ? ` · Night ${v.round}` : ""}</div>
            <div class="room-line">
              <button class="mute ghost" data-act="mute">${isMuted() ? "Sound off" : "Sound on"}</button>
              <label class="mobile-check"><input type="checkbox" data-mobile-ui ${mobileUi ? "checked" : ""} /> Mobile</label>
              <span>Room <span class="code">${esc(v.roomCode)}</span></span>
            </div>
          </div>
          ${adminBar(v)}
        </aside>
        <section class="table-wrap">
          <button type="button" class="rail-toggle left" data-act="toggle-left">${hideLeft ? "Show menu" : "Hide menu"}</button>
          <button type="button" class="rail-toggle right" data-act="toggle-right">${hideRight ? "Show log" : "Hide log"}</button>
          <div class="table" data-count="${v.players.length}">
            <div class="hand-stage${v.recap ? " with-recap" : ""}" id="table-stage">
              ${recapHtml(v)}
              <div class="you-row">
                ${houseCard(v.yourHouse, v.canLookAtHouse)}
                <div class="hand-main">
                  <div class="hand-label">Hand</div>
                  <div class="hand">${visibleHand(v)
                    .map((c) =>
                      ninjaCard(
                        c,
                        c.id === graveCard || (v.prompt?.kind === "play_or_pass" && v.prompt.cards?.some((x) => x.id === c.id)),
                        v.prompt?.queuedIds?.includes(c.id) ?? false,
                      ),
                    )
                    .join("")}</div>
                  ${showHandPrompt ? promptBlock : ""}
                  <div class="meta">${esc(v.youName)} · your honor (hidden from the table) · ${v.yourPoints} pts</div>
                  <div class="tokens">${v.yourHonor.map((t) => `<div class="star">${t.value}</div>`).join("")}</div>
                  ${showHandPrompt && error ? `<p class="error">${esc(error)}</p>` : ""}
                </div>
              </div>
            </div>
            ${
              mobileUi
                ? `<div class="mobile-dock">
              <div class="mobile-layers">
                <button type="button" class="${mobileLayer === "table" ? "" : "ghost"}" data-act="mobile-table">Players</button>
                <button type="button" class="${mobileLayer === "hand" ? "" : "ghost"}" data-act="mobile-hand">Hand</button>
              </div>
              ${showTablePrompt ? `<div class="mobile-prompt-bar">${promptBlock}${error ? `<p class="error">${esc(error)}</p>` : ""}</div>` : ""}
            </div>`
                : ""
            }
            ${v.players
              .map((p, i) => {
                const youIndex = Math.max(0, v.players.findIndex((x) => x.isYou));
                const metaBits = [
                  p.alive ? "" : "fallen",
                  v.scoresRevealed ? `${p.honorCount} honor` : "",
                  p.connected ? "" : "away",
                ].filter(Boolean);
                const intel = intelBlock(p, v);
                const house = knownSeatHouse(p, v);
                const houseCls = house ? ` shown ${house.house}` : "";
                return `<article class="player ${p.isYou ? "you" : ""} ${p.alive ? "" : "dead"} ${p.connected ? "" : "offline"} ${seatFocusClass(p, v)} ${seatPickClass(p, v)} ${seatClaimDir(i, v.players.length, youIndex)}${houseCls}" data-pid="${esc(p.id)}" style="${seatStyle(i, v.players.length, youIndex)}" ${v.isAdmin ? `data-control="${esc(p.id)}"` : ""}>
              <div class="seat-face">
                ${p.alive ? "" : `<div class="fallen-banner">Fallen</div>`}
                ${p.revealedHouse && v.phase === "night" ? `<div class="revealed-banner">Revealed</div>` : ""}
                ${
                  house
                    ? `<div class="seat-house">${houseMark(house.house)}<div class="seat-rank">${house.house === "ronin" ? "×" : house.rank}</div></div>`
                    : `<div class="standee"></div>`
                }
                <div class="name">${esc(p.name)}${p.isHost ? " ★" : ""}</div>
                <div class="meta">${esc(metaBits.join(" · ")) || ""}</div>
                ${intel.notes}
                <div class="played-mini">${p.played.map((c, ci) => `<span class="chip ${cardTheme(c.kind)}" data-chip="${esc(p.id)}-${ci}">${cardGlyph(c.kind)}${esc(c.name)}</span>`).join("")}${(p.held ?? []).map((c, ci) => `<span class="chip held ${cardTheme(c.kind)}" data-chip="${esc(p.id)}-h${ci}">${cardGlyph(c.kind)}${esc(c.name)}</span>`).join("")}</div>
              </div>
              ${honorDots(p.honorCount)}
              ${intel.claim}
            </article>`;
              })
              .join("")}
          </div>
        </section>
        <aside class="side">
          <div class="panel">
            <h3>Night log</h3>
            <div class="log">${v.log.map((l) => `<p>${esc(l)}</p>`).join("") || "<p>Silence.</p>"}</div>
          </div>
          <div class="panel">
            <h3>Table talk</h3>
            <div class="chat-log">${v.chat.map((c) => `<p><strong>${esc(c.from)}:</strong> ${esc(c.text)}</p>`).join("")}</div>
            <form class="chat-form"><input name="chat" maxlength="240" placeholder="Whisper, lie, rally…" value="${esc(chatDraft)}" /><button>Send</button></form>
          </div>
        </aside>
      </div>
      <div class="guide-overlay" hidden></div>
      ${peekModal(v)}
    </div>`;

  app.querySelector(".chat-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = app.querySelector('input[name="chat"]') as HTMLInputElement;
    chatDraft = "";
    send({ type: "chat", text: input.value });
  });

  app.querySelectorAll("[data-card]").forEach((el) => {
    el.addEventListener("click", () => {
      const cardId = (el as HTMLElement).dataset.card!;
      const kind = v.prompt?.kind;
      if (kind === "draft") {
        play("draft");
        send({ type: "draft_pick", cardId });
      } else if (kind === "play_or_pass") {
        if (v.prompt?.queuedIds?.includes(cardId)) return;
        send({ type: "play_card", cardId });
      }
      else if (kind === "react") send({ type: "react", cardId });
      else if (kind === "gravedigger") {
        graveCard = cardId;
        render();
      }
    });
  });

  app.querySelectorAll("[data-player]").forEach((el) => {
    el.addEventListener("click", () => {
      const playerId = (el as HTMLElement).dataset.player!;
      if (v.prompt?.kind === "choose_two_players") {
        if (!twoPick.includes(playerId)) twoPick.push(playerId);
        if (twoPick.length >= 2) {
          send({ type: "choose_two", playerIds: [twoPick[0], twoPick[1]] });
          twoPick = [];
        } else render();
        return;
      }
      play("click");
      send({ type: "choose_player", playerId });
    });
  });

  app.querySelectorAll("[data-act]").forEach((el) => {
    el.addEventListener("click", () => {
      const act = (el as HTMLElement).dataset.act;
      if (act === "pass") {
        play("click");
        send({ type: "pass" });
      }
      if (act === "start") send({ type: "start_game" });
      if (act === "next") send({ type: "next_round" });
      if (act === "again") send({ type: "play_again" });
      if (act === "ack") send({ type: "ack" });
      if (act === "yes") send({ type: "yes_no", yes: true });
      if (act === "no") send({ type: "yes_no", yes: false });
      if (act === "no-react") send({ type: "react", cardId: null });
      if (act === "grave-now" && graveCard) send({ type: "gravedigger", cardId: graveCard, playNow: true });
      if (act === "grave-keep" && graveCard) send({ type: "gravedigger", cardId: graveCard, playNow: false });
      if (act === "swap") send({ type: "merchant", swap: true, giveId: giveToken ?? undefined, takeId: takeToken ?? undefined });
      if (act === "no-swap") send({ type: "merchant", swap: false });
      if (act === "add-one") send({ type: "add_puppets", count: 1 });
      if (act === "add-ai") send({ type: "add_puppets", count: 1, ai: true });
      if (act === "fill-4") send({ type: "add_puppets", fillTo: 4 });
      if (act === "fill-6") send({ type: "add_puppets", fillTo: 6 });
      if (act === "fill-ai-4") send({ type: "add_puppets", fillTo: 4, ai: true });
      if (act === "fill-ai-6") send({ type: "add_puppets", fillTo: 6, ai: true });
      if (act === "next-waiting") {
        const next =
          v.adminSeats.find((s) => s.needsAction && !s.ai && s.id !== v.youId) ??
          v.adminSeats.find((s) => s.needsAction && !s.ai);
        if (next) send({ type: "control", playerId: next.id });
      }
      if (act === "mute") {
        setMuted(!isMuted());
        unlock();
        play("click");
        render();
      }
      if (act === "toggle-left") {
        hideLeft = !hideLeft;
        localStorage.setItem("notn-hide-left", hideLeft ? "1" : "0");
        render();
      }
      if (act === "toggle-right") {
        hideRight = !hideRight;
        localStorage.setItem("notn-hide-right", hideRight ? "1" : "0");
        render();
      }
      if (act === "mobile-table") {
        mobileLayer = "table";
        mobileLayerLocked = true;
        render();
      }
      if (act === "mobile-hand") {
        mobileLayer = "hand";
        mobileLayerLocked = true;
        render();
      }
    });
  });

  app.querySelectorAll("[data-guide]").forEach((el) => {
    const id = (el as HTMLElement).dataset.guide!;
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      play("click");
      openGuide(id);
    });
    el.addEventListener("mouseenter", () => {
      window.clearTimeout(guideHoverTimer);
      if (guideOpen) {
        openGuide(id);
        return;
      }
      guideHoverTimer = window.setTimeout(() => openGuide(id), 280);
    });
    el.addEventListener("mouseleave", () => {
      if (guideOpen) return;
      window.clearTimeout(guideHoverTimer);
    });
  });
  paintGuide();

  app.querySelectorAll("[data-claim-open]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = (el as HTMLElement).dataset.claimOpen!;
      claimTarget = claimTarget === id ? null : id;
      render();
    });
  });
  app.querySelectorAll(".claim-picker").forEach((el) => {
    el.addEventListener("click", (e) => e.stopPropagation());
  });
  app.querySelectorAll("[data-claim-patch]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const playerId = (el as HTMLElement).dataset.claimPatch!;
      const seat = v.players.find((pl) => pl.id === playerId);
      send({ type: "set_claim", playerId, claim: applyClaimPatch(seat?.claim ?? null, el as HTMLElement) });
    });
  });
  app.querySelectorAll("[data-claim-done]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      claimTarget = null;
      render();
    });
  });
  app.querySelectorAll("[data-control]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("[data-remove], [data-claim-open], .claim-picker")) return;
      if ((el as HTMLElement).classList.contains("player")) return;
      const playerId = (el as HTMLElement).dataset.control!;
      if (!playerId || playerId === v.youId) return;
      send({ type: "control", playerId });
    });
  });
  app.querySelectorAll(".player").forEach((el) => {
    el.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("[data-claim-open], .claim-picker")) return;
      const playerId = (el as HTMLElement).dataset.pid!;
      const pickable = el.classList.contains("pickable");
      if (v.prompt?.kind === "choose_two_players") {
        if (!pickable) return;
        if (!twoPick.includes(playerId)) twoPick.push(playerId);
        if (twoPick.length >= 2) {
          send({ type: "choose_two", playerIds: [twoPick[0], twoPick[1]] });
          twoPick = [];
        } else render();
        return;
      }
      if (v.prompt?.kind === "choose_player") {
        if (!pickable) return;
        play("click");
        send({ type: "choose_player", playerId });
        return;
      }
      claimTarget = claimTarget === playerId ? null : playerId;
      render();
    });
  });
  app.querySelectorAll("[data-remove]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      send({ type: "remove_puppet", playerId: (el as HTMLElement).dataset.remove! });
    });
  });
  app.querySelector("#follow")?.addEventListener("change", (e) => {
    followAction = (e.target as HTMLInputElement).checked;
  });
  app.querySelectorAll("[data-mobile-ui]").forEach((el) => {
    el.addEventListener("change", (e) => {
      mobileUi = (e.target as HTMLInputElement).checked;
      localStorage.setItem("notn-mobile", mobileUi ? "1" : "0");
      if (mobileUi) {
        hideLeft = true;
        hideRight = true;
        localStorage.setItem("notn-hide-left", "1");
        localStorage.setItem("notn-hide-right", "1");
      }
      render();
    });
  });

  app.querySelectorAll(".tokens[data-side] .star").forEach((el) => {
    el.addEventListener("click", () => {
      const id = (el as HTMLElement).dataset.token!;
      const side = (el.parentElement as HTMLElement).dataset.side;
      if (side === "give") giveToken = id;
      else takeToken = id;
      render();
    });
  });
}

function snapshot(v: ClientView): WorldSnap {
  return {
    phase: v.phase,
    nightStep: v.nightStep,
    logLen: v.log.length,
    lastLog: v.log[v.log.length - 1] ?? "",
    chatLen: v.chat.length,
    peek: !!v.peek,
    gameOver: v.phase === "game_over",
    fxId: v.tableFx?.id ?? 0,
    players: v.players.map((p) => ({
      id: p.id,
      alive: p.alive,
      honor: p.honorCount,
      played: p.played.length,
      lastPlayed: p.played[p.played.length - 1]?.kind,
      lastPlayedName: p.played[p.played.length - 1]?.name,
    })),
  };
}

function spawnFx(html: string, ttl = 900) {
  const root = document.querySelector("#fx");
  if (!root) return;
  const wrap = document.createElement("div");
  wrap.innerHTML = html;
  const node = wrap.firstElementChild as HTMLElement | null;
  if (!node) return;
  root.appendChild(node);
  window.setTimeout(() => node.remove(), ttl);
}

function rectFor(pid: string): DOMRect | null {
  return document.querySelector(`[data-pid="${pid}"]`)?.getBoundingClientRect() ?? null;
}

function centerOf(pid: string): { x: number; y: number } | null {
  const r = rectFor(pid);
  if (!r) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function beam(fromId: string, toId: string, cls: string, ttl = 2200) {
  const a = centerOf(fromId);
  const b = centerOf(toId);
  if (!a || !b) return;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  spawnFx(
    `<div class="fx-beam ${cls}" style="left:${a.x}px;top:${a.y}px;width:${len}px;transform:rotate(${ang}deg)"></div>`,
    ttl,
  );
}

function flyGlyph(fromId: string, toId: string, kind: string, delay = 0, duration = 1800) {
  const from = centerOf(fromId);
  const to = centerOf(toId);
  if (!from || !to) return;
  const node = document.createElement("div");
  node.className = `fx-glyph ${cardTheme(kind)}`;
  node.innerHTML = cardGlyph(kind);
  node.style.left = `${from.x}px`;
  node.style.top = `${from.y}px`;
  node.style.transitionDuration = `${duration}ms`;
  if (delay) node.style.opacity = "0";
  document.querySelector("#fx")?.appendChild(node);
  window.setTimeout(() => {
    node.style.opacity = "1";
    requestAnimationFrame(() => {
      node.style.left = `${to.x}px`;
      node.style.top = `${to.y}px`;
      node.classList.add("landed");
    });
  }, delay);
  window.setTimeout(() => node.remove(), duration + delay + 400);
}

function playTableFx(fx: TableFx) {
  if (fx.label) banner(fx.label);
  const kind = fx.cardKind || (fx.kind === "look" ? "spy" : fx.kind === "honor" ? "mastermind" : "blind_assassin");
  if (fx.kind === "look" && fx.fromId) {
    play("peek");
    fx.toIds.forEach((to, i) => {
      beam(fx.fromId!, to, "look", 2200);
      flyGlyph(fx.fromId!, to, kind, i * 180, 1800);
    });
    return;
  }
  if (fx.kind === "strike" && fx.fromId) {
    play("kill");
    fx.toIds.forEach((to) => {
      beam(fx.fromId!, to, "strike", 2200);
      flyGlyph(fx.fromId!, to, kind, 0, 1600);
    });
    return;
  }
  if (fx.kind === "kill" && fx.fromId) {
    play("kill");
    fx.toIds.forEach((to) => {
      beam(fx.fromId!, to, "kill", 2000);
      flyGlyph(fx.fromId!, to, kind, 0, 1600);
      window.setTimeout(() => slash(to), 900);
    });
    return;
  }
  if (fx.kind === "honor") {
    play("honor");
    fx.toIds.forEach((id) => honorBurst(id));
  }
}

function slash(pid: string) {
  const r = rectFor(pid);
  if (!r) return;
  spawnFx(
    `<div class="fx-slash" style="left:${r.left + 8}px;top:${r.top + r.height / 2}px;width:${r.width - 16}px;--rot:-32deg"></div>`,
    450,
  );
}

function eye(pid?: string) {
  const r = pid ? rectFor(pid) : null;
  const x = r ? r.left + r.width / 2 : window.innerWidth / 2;
  const y = r ? r.top + 28 : window.innerHeight * 0.28;
  spawnFx(`<div class="fx-eye" style="left:${x}px;top:${y}px"></div>`, 800);
}

function honorBurst(pid: string) {
  const r = rectFor(pid);
  if (!r) return;
  const cx = r.left + r.width / 2;
  const cy = r.top + 24;
  for (let i = 0; i < 5; i++) {
    const dx = (Math.random() - 0.5) * 80;
    const dy = -30 - Math.random() * 50;
    spawnFx(`<div class="fx-burst" style="left:${cx}px;top:${cy}px;--dx:${dx}px;--dy:${dy}px"></div>`, 750);
  }
}

function flyCard(fromPid: string | null, html: string, toPid?: string, delay = 0) {
  const from = fromPid ? rectFor(fromPid) : null;
  const to =
    (toPid ? rectFor(toPid) : null) ??
    document.querySelector("#table-stage")?.getBoundingClientRect() ??
    null;
  if (!to) return;
  const start = from ?? to;
  const node = document.createElement("div");
  node.className = "fx-fly";
  node.innerHTML = html;
  node.style.left = `${start.left + start.width / 2 - 74}px`;
  node.style.top = `${start.top + 8}px`;
  node.style.opacity = delay ? "0" : "1";
  document.querySelector("#fx")?.appendChild(node);
  window.setTimeout(() => {
    node.style.opacity = "1";
    requestAnimationFrame(() => {
      node.style.left = `${to.left + to.width / 2 - 74 + (delay ? 18 : 0)}px`;
      node.style.top = `${to.top + to.height / 2 - 50}px`;
      node.classList.add("landed");
    });
  }, delay);
  window.setTimeout(() => node.remove(), 1600 + delay);
}

function flyPeek(v: ClientView) {
  const peek = v.peek;
  if (!peek) return;
  const named = v.players.find((pl) => peek.title.includes(pl.name));
  const fromIds = peek.fromIds?.length ? peek.fromIds : named ? [named.id] : [];
  const bits: { html: string; from: string | null }[] = [];
  if (peek.houses?.length) {
    peek.houses.forEach((h, i) => bits.push({ html: houseCard(h, true), from: fromIds[i] ?? fromIds[0] ?? null }));
  } else if (peek.house) {
    bits.push({ html: houseCard(peek.house, true), from: fromIds[0] ?? null });
  }
  if (peek.ninja) bits.push({ html: ninjaCard(peek.ninja), from: fromIds[0] ?? null });
  if (peek.token) bits.push({ html: `<div class="star">${peek.token.value}</div>`, from: fromIds[0] ?? null });
  if (!bits.length) bits.push({ html: flyCardHtml({ name: "Secret", kind: "spy" }), from: fromIds[0] ?? null });
  bits.forEach((b, i) => flyCard(b.from, b.html, undefined, i * 140));
}

function banner(text: string) {
  spawnFx(`<div class="fx-banner">${esc(text)}</div>`, 1800);
}

function runFx(prev: WorldSnap | null, v: ClientView) {
  const snap = snapshot(v);
  if (!prev) {
    prevSnap = snap;
    return;
  }

  if (prev.phase === "lobby" && snap.phase !== "lobby") {
    play("start");
    banner("The Night begins");
  } else if (prev.nightStep !== snap.nightStep && snap.nightStep) {
    play("phase");
    banner(STEP_LABEL[snap.nightStep] ?? snap.nightStep);
  } else if (prev.phase !== snap.phase && snap.phase === "between_rounds") {
    play("phase");
    banner("Reveal");
  }

  if (snap.gameOver && !prev.gameOver) {
    play("victory");
    banner("Dawn");
  }

  if (snap.fxId > prev.fxId && v.tableFx) playTableFx(v.tableFx);

  if (snap.peek && !prev.peek && v.tableFx?.kind !== "look") {
    play("peek");
    flyPeek(v);
  }

  if (snap.chatLen > prev.chatLen) play("chat");

  if (snap.logLen > prev.logLen) {
    const line = snap.lastLog.toLowerCase();
    if (line.includes("swapped")) play("swap");
    if (line.includes("draft") || line.includes("keep")) play("draft");
  }

  for (const n of snap.players) {
    const p = prev.players.find((x) => x.id === n.id);
    if (!p) continue;
    const el = document.querySelector(`[data-pid="${n.id}"]`);
    if (p.alive && !n.alive) {
      el?.classList.add("just-died");
      if (!(v.tableFx?.kind === "kill" && snap.fxId > prev.fxId)) {
        play("kill");
        slash(n.id);
      }
    }
    if (n.honor > p.honor) {
      el?.classList.add("just-honor");
      if (!(v.tableFx?.kind === "honor" && snap.fxId > prev.fxId)) {
        play("honor");
        honorBurst(n.id);
      }
    }
    if (n.played > p.played) {
      const kind = n.lastPlayed ?? "";
      play(sfxForCard(kind));
      flyCard(n.id, flyCardHtml({ name: n.lastPlayedName ?? "Ninja", kind }));
      const chip = el?.querySelector(".chip:last-child");
      chip?.classList.add("fresh");
    }
  }

  if (v.phase === "draft1" || v.phase === "draft2") {
    if (prev.logLen < snap.logLen && snap.lastLog.toLowerCase().includes("draft")) play("draft");
  }

  const here = document.querySelector(".night-chip.now");
  if (prev.phase !== snap.phase || prev.nightStep !== snap.nightStep) {
    here?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }
  prevSnap = snap;
}

function render() {
  if (!view) renderLanding();
  else renderGame(view);
  const log = app.querySelector(".log");
  const chat = app.querySelector(".chat-log");
  if (log) log.scrollTop = log.scrollHeight;
  if (chat) chat.scrollTop = chat.scrollHeight;
  if (view) runFx(prevSnap, view);
}

document.addEventListener("pointerdown", () => unlock(), { capture: true });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !guideOpen) return;
  closeGuide();
});

render();

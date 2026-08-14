import { claimIsEmpty, houseDeck, houseLabel, houseRankMax, honorBag, ninjaClaimName, ninjaDeck, NIGHT_ORDER, shuffle, STEP_LABEL } from "./cards.ts";
import type {
  AdminSeat,
  ClientView,
  HonorToken,
  HouseCard,
  NightRecap,
  NightStep,
  NinjaCard,
  Phase,
  PrivatePeek,
  Prompt,
  PublicPlayer,
  SeatClaim,
  SeatIntel,
  TableFocus,
  TableFx,
} from "./types.ts";

const PUPPET_NAMES = ["Aiko", "Kenji", "Yuki", "Ren", "Hana", "Sora", "Mei", "Jin", "Taro", "Niko"];

export interface Player {
  id: string;
  name: string;
  connected: boolean;
  puppet: boolean;
  ai: boolean;
  house: HouseCard | null;
  hand: NinjaCard[];
  draft: NinjaCard[];
  kept: NinjaCard[];
  played: NinjaCard[];
  honor: HonorToken[];
  alive: boolean;
  canLookAtHouse: boolean;
  revealedHouse: boolean;
}

type Waiting =
  | { kind: "draft" }
  | { kind: "play_or_pass"; step: NightStep }
  | { kind: "target"; actorId: string; card: NinjaCard; mode: TargetMode }
  | { kind: "two_targets"; actorId: string; card: NinjaCard }
  | { kind: "shapeshift_confirm"; actorId: string; a: string; b: string; houses: [HouseCard, HouseCard] }
  | { kind: "kill_confirm"; actorId: string; card: NinjaCard; targetId: string; peekHouse: boolean }
  | { kind: "reveal_confirm"; actorId: string; targetId: string }
  | { kind: "thief"; actorId: string }
  | { kind: "gravedigger"; actorId: string; options: NinjaCard[] }
  | { kind: "merchant"; actorId: string; targetId: string; look: "house" | "honor" }
  | { kind: "merchant_look"; actorId: string; targetId: string }
  | { kind: "react"; actorId: string; targetId: string; card: NinjaCard }
  | { kind: "ack"; actorId: string }
  | { kind: "next_round" }
  | { kind: "play_again" };

type TargetMode =
  | "spy"
  | "mystic"
  | "troublemaker"
  | "merchant"
  | "thief"
  | "judge"
  | "assassin"
  | "shinobi";

export class Game {
  code: string;
  hostId: string;
  players: Player[] = [];
  phase: Phase = "lobby";
  nightStep: NightStep | null = null;
  round = 0;
  log: string[] = [];
  chat: { id: string; from: string; text: string }[] = [];
  honor: HonorToken[] = honorBag();
  draftDiscard: NinjaCard[] = [];
  setAside: NinjaCard[] = [];
  winners: { name: string; points: number }[] | null = null;
  waiting: Waiting | null = null;
  responses = new Map<string, string | "pass">();
  resolveQueue: { playerId: string; card: NinjaCard }[] = [];
  peeks = new Map<string, PrivatePeek>();
  twoPick = new Map<string, string[]>();
  merchantLook = new Map<string, "house" | "honor">();
  intel = new Map<string, Map<string, SeatIntel>>();
  claims = new Map<string, Map<string, SeatClaim>>();
  stepPlays = new Map<string, string[]>();
  stepDone = new Set<string>();
  recap: NightRecap | null = null;
  tableFx: TableFx | null = null;
  private fxSeq = 0;
  private roundLogAt = 0;
  private honorDrew = new Set<string>();

  constructor(code: string, hostId: string) {
    this.code = code;
    this.hostId = hostId;
  }

  addPlayer(id: string, name: string, puppet = false, ai = false): string {
    const existing = this.players.find((p) => p.id === id);
    if (existing) {
      existing.connected = true;
      existing.name = name;
      return existing.id;
    }
    const byName = this.players.find(
      (p) => p.name.toLowerCase() === name.toLowerCase() && !p.connected && !p.puppet,
    );
    if (byName && this.phase !== "lobby") {
      byName.connected = true;
      return byName.id;
    }
    if (this.phase !== "lobby") throw new Error("The night has already begun.");
    if (this.players.length >= 11) throw new Error("This room is full (11 players).");
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new Error("That name is already taken.");
    }
    this.players.push({
      id,
      name,
      connected: true,
      puppet,
      ai,
      house: null,
      hand: [],
      draft: [],
      kept: [],
      played: [],
      honor: [],
      alive: true,
      canLookAtHouse: true,
      revealedHouse: false,
    });
    this.logPublic(
      ai ? `${name} (AI) joined the clan.` : puppet ? `${name} (test ninja) joined the clan.` : `${name} joined the clan.`,
    );
    return id;
  }

  addPuppets(opts: { count?: number; fillTo?: number; ai?: boolean }) {
    if (this.phase !== "lobby") throw new Error("Can only add test ninjas in the lobby.");
    const fillTo = opts.fillTo ?? this.players.length + (opts.count ?? 1);
    const target = Math.min(11, Math.max(this.players.length, fillTo));
    let n = 1;
    while (this.players.length < target) {
      const taken = new Set(this.players.map((p) => p.name.toLowerCase()));
      const name = PUPPET_NAMES.find((nm) => !taken.has(nm.toLowerCase())) ?? `Ninja ${n++}`;
      if (taken.has(name.toLowerCase())) {
        n += 1;
        continue;
      }
      this.addPlayer(crypto.randomUUID(), name, true, !!opts.ai);
    }
  }

  removePuppet(playerId: string) {
    if (this.phase !== "lobby") throw new Error("Can only remove test ninjas in the lobby.");
    const p = this.require(playerId);
    if (!p.puppet) throw new Error("That player is a real person.");
    if (p.id === this.hostId) throw new Error("The host cannot be removed.");
    this.players = this.players.filter((x) => x.id !== playerId);
    this.logPublic(`${p.name} left the test table.`);
  }

  disconnect(id: string) {
    const p = this.player(id);
    if (p?.puppet) return;
    if (p) p.connected = false;
  }

  start(byId: string) {
    if (byId !== this.hostId) throw new Error("Only the host can start.");
    if (this.players.length < 2) throw new Error("Need at least 2 players.");
    this.beginRound();
  }

  nextRound(byId: string) {
    if (this.phase !== "between_rounds") return;
    if (byId !== this.hostId) throw new Error("Only the host can start the next night.");
    this.beginRound();
  }

  playAgain(byId: string) {
    if (byId !== this.hostId) throw new Error("Only the host can start a new game.");
    if (this.phase !== "game_over") throw new Error("Finish this game first.");
    this.round = 0;
    this.winners = null;
    this.honor = honorBag();
    this.waiting = null;
    this.peeks.clear();
    this.tableFx = null;
    for (const p of this.players) p.honor = [];
    this.logPublic("A new game begins. Honor is reset.");
    this.beginRound();
  }

  chatMessage(id: string, text: string) {
    const p = this.player(id);
    if (!p) return;
    const trimmed = text.trim().slice(0, 240);
    if (!trimmed) return;
    this.chat.push({ id: `${Date.now()}-${Math.random()}`, from: p.name, text: trimmed });
    this.chat = this.chat.slice(-80);
  }

  setClaim(observerId: string, subjectId: string, claim: SeatClaim | null) {
    this.require(observerId);
    this.require(subjectId);
    const map = this.claimMap(observerId);
    if (!claim || claimIsEmpty(claim)) {
      map.delete(subjectId);
      return;
    }
    const next: SeatClaim = {};
    if (claim.house === "crane" || claim.house === "lotus" || claim.house === "ronin") {
      next.house = claim.house;
    }
    const maxRank = houseRankMax(this.players.length);
    if (claim.rank && claim.rank >= 1 && claim.rank <= maxRank && next.house !== "ronin") {
      next.rank = claim.rank;
    }
    if (claim.ninja?.kind) {
      next.ninja = {
        kind: claim.ninja.kind,
        number: claim.ninja.number,
        trickster: claim.ninja.trickster,
        name: ninjaClaimName(claim.ninja),
      };
    }
    if (claimIsEmpty(next)) map.delete(subjectId);
    else map.set(subjectId, next);
  }

  private beginRound() {
    this.round += 1;
    this.winners = null;
    this.draftDiscard = [];
    this.peeks.clear();
    this.responses.clear();
    this.resolveQueue = [];
    this.twoPick.clear();
    this.stepPlays.clear();
    this.stepDone.clear();
    this.intel.clear();
    this.claims.clear();
    this.recap = null;
    this.honorDrew.clear();
    this.tableFx = null;
    const houses = houseDeck(this.players.length);
    const deck = ninjaDeck();
    this.players.forEach((p, i) => {
      p.house = houses[i];
      p.canLookAtHouse = true;
      p.alive = true;
      p.revealedHouse = false;
      p.played = [];
      p.kept = [];
      p.hand = [];
      p.draft = deck.slice(i * 3, i * 3 + 3);
    });
    this.setAside = deck.slice(this.players.length * 3);
    this.phase = "draft1";
    this.nightStep = null;
    this.waiting = { kind: "draft" };
    this.logPublic(`Night ${this.round}: House cards shuffled and dealt. Draft your Ninja.`);
    this.roundLogAt = this.log.length - 1;
  }

  draftPick(id: string, cardId: string) {
    if (this.waiting?.kind !== "draft") throw new Error("It is not time to draft.");
    const p = this.require(id);
    const from = this.phase === "draft1" ? p.draft : p.draft;
    const card = from.find((c) => c.id === cardId);
    if (!card) throw new Error("That card is not in your draft.");
    if (this.phase === "draft1") {
      if (p.kept.length) throw new Error("You already picked.");
      p.kept = [card];
      p.draft = p.draft.filter((c) => c.id !== cardId);
      if (this.players.every((pl) => pl.kept.length === 1)) this.passDraft();
    } else if (this.phase === "draft2") {
      if (p.hand.length) throw new Error("You already picked.");
      p.hand = [...p.kept, card];
      const leftover = p.draft.filter((c) => c.id !== cardId);
      this.draftDiscard.push(...leftover);
      p.draft = [];
      p.kept = [];
      if (this.players.every((pl) => pl.hand.length === 2)) this.startNight();
    }
  }

  private passDraft() {
    const passing = this.players.map((p) => p.draft);
    this.players.forEach((p, i) => {
      const from = (i - 1 + this.players.length) % this.players.length;
      p.draft = passing[from];
    });
    this.phase = "draft2";
    this.logPublic("Second pick — keep one, discard the rest.");
  }

  private startNight() {
    this.phase = "night";
    this.logPublic("The Night begins. Speak freely — truth and lies are both weapons.");
    this.beginStep("spy");
  }

  private beginStep(step: NightStep) {
    this.nightStep = step;
    this.responses.clear();
    this.stepPlays.clear();
    this.stepDone.clear();
    if (step === "mastermind") {
      const holder = this.players.find(
        (p) => p.alive && p.hand.some((c) => c.kind === "mastermind"),
      );
      if (holder) {
        const card = holder.hand.find((c) => c.kind === "mastermind")!;
        holder.hand = holder.hand.filter((c) => c.id !== card.id);
        holder.played.push(card);
        this.scrubNinjaIntel();
        this.logPublic(`${holder.name} is still alive with the Mastermind.`);
      }
      this.finishRound(holder ?? null);
      return;
    }
    const eligible = this.eligibleFor(step);
    if (!eligible.length) {
      this.logPublic(`No ${STEP_LABEL[step]}s this night.`);
      this.advanceStep();
      return;
    }
    this.waiting = { kind: "play_or_pass", step };
    this.logPublic(`${STEP_LABEL[step]}s — play or stay hidden.`);
  }

  private eligibleFor(step: NightStep): Player[] {
    return this.players.filter(
      (p) => p.alive && p.hand.some((c) => this.cardMatchesStep(c, step)),
    );
  }

  private cardMatchesStep(card: NinjaCard, step: NightStep): boolean {
    if (step === "mastermind") return card.kind === "mastermind";
    return card.kind === step;
  }

  playCard(id: string, cardId: string) {
    if (this.waiting?.kind !== "play_or_pass") throw new Error("You cannot play a card now.");
    const p = this.requireAlive(id);
    if (this.stepFinished(p, this.waiting.step)) throw new Error("You already chose.");
    const queued = this.stepPlays.get(id) ?? [];
    if (queued.includes(cardId)) return;
    const card = p.hand.find((c) => c.id === cardId);
    if (!card || !this.cardMatchesStep(card, this.waiting.step)) {
      throw new Error("That card cannot be played in this phase.");
    }
    queued.push(cardId);
    this.stepPlays.set(id, queued);
    if (this.stepFinished(p, this.waiting.step)) this.stepDone.add(id);
    this.maybeResolvePlays();
  }

  pass(id: string) {
    if (this.waiting?.kind === "play_or_pass") {
      if (this.stepDone.has(id)) throw new Error("You already chose.");
      this.stepDone.add(id);
      this.maybeResolvePlays();
    }
  }

  private remainingStepCards(p: Player, step: NightStep): NinjaCard[] {
    const queued = this.stepPlays.get(p.id) ?? [];
    return p.hand.filter((c) => this.cardMatchesStep(c, step) && !queued.includes(c.id));
  }

  private stepFinished(p: Player, step: NightStep): boolean {
    return this.stepDone.has(p.id) || this.remainingStepCards(p, step).length === 0;
  }

  private maybeResolvePlays() {
    if (this.waiting?.kind !== "play_or_pass") return;
    const step = this.waiting.step;
    const eligible = this.eligibleFor(step);
    if (!eligible.every((p) => this.stepFinished(p, step))) return;
    const played: { playerId: string; card: NinjaCard }[] = [];
    for (const p of eligible) {
      const ids = this.stepPlays.get(p.id) ?? [];
      for (const cardId of ids) {
        const card = p.hand.find((c) => c.id === cardId);
        if (!card) continue;
        p.hand = p.hand.filter((c) => c.id !== card.id);
        p.played.push(card);
        played.push({ playerId: p.id, card });
      }
    }
    this.scrubNinjaIntel();
    played.sort((a, b) => a.card.number - b.card.number || a.card.name.localeCompare(b.card.name));
    if (!played.length) {
      this.logPublic(`No ${STEP_LABEL[step]} revealed.`);
      this.advanceStep();
      return;
    }
    this.resolveQueue = played;
    this.resolveNext();
  }

  private resolveNext() {
    const next = this.resolveQueue.shift();
    if (!next) {
      this.advanceStep();
      return;
    }
    const actor = this.player(next.playerId);
    if (!actor?.alive) {
      this.logPublic(`${actor?.name ?? "A ninja"} died before their card could resolve.`);
      this.resolveNext();
      return;
    }
    this.startCard(actor, next.card);
  }

  private startCard(actor: Player, card: NinjaCard) {
    this.logPublic(`${actor.name} revealed ${card.name}.`);
    if (card.kind === "spy") {
      this.waiting = { kind: "target", actorId: actor.id, card, mode: "spy" };
      return;
    }
    if (card.kind === "mystic") {
      this.waiting = { kind: "target", actorId: actor.id, card, mode: "mystic" };
      return;
    }
    if (card.trickster === "shapeshifter") {
      this.waiting = { kind: "two_targets", actorId: actor.id, card };
      return;
    }
    if (card.trickster === "gravedigger") {
      const options = shuffle(this.draftDiscard).slice(0, 2);
      if (!options.length) {
        this.logPublic("The discard pile is empty.");
        this.resolveNext();
        return;
      }
      this.peeks.set(actor.id, { title: "Discarded Ninja cards", ninja: options[0] });
      this.waiting = { kind: "gravedigger", actorId: actor.id, options };
      return;
    }
    if (card.trickster === "troublemaker") {
      this.waiting = { kind: "target", actorId: actor.id, card, mode: "troublemaker" };
      return;
    }
    if (card.trickster === "spirit_merchant") {
      this.waiting = { kind: "target", actorId: actor.id, card, mode: "merchant" };
      return;
    }
    if (card.trickster === "thief") {
      actor.revealedHouse = true;
      this.logPublic(`${actor.name} reveals ${houseLabel(actor.house!)}!`);
      if (actor.house) this.noteHousePublic(actor.id, actor.house);
      this.waiting = { kind: "thief", actorId: actor.id };
      return;
    }
    if (card.trickster === "judge") {
      actor.revealedHouse = true;
      this.logPublic(`${actor.name} reveals ${houseLabel(actor.house!)} as Judge.`);
      if (actor.house) this.noteHousePublic(actor.id, actor.house);
      this.waiting = { kind: "target", actorId: actor.id, card, mode: "judge" };
      return;
    }
    if (card.kind === "blind_assassin") {
      this.waiting = { kind: "target", actorId: actor.id, card, mode: "assassin" };
      return;
    }
    if (card.kind === "shinobi") {
      this.waiting = { kind: "target", actorId: actor.id, card, mode: "shinobi" };
      return;
    }
    this.resolveNext();
  }

  choosePlayer(id: string, targetId: string) {
    const w = this.waiting;
    if (!w) throw new Error("Nothing to choose.");
    if (w.kind === "thief") {
      if (id !== w.actorId) throw new Error("Not your action.");
      const actor = this.require(id);
      if (targetId === id) {
        this.logPublic(`${actor.name} stole nothing.`);
        this.resolveNext();
        return;
      }
      this.stealHonor(actor, this.require(targetId));
      this.resolveNext();
      return;
    }
    if (w.kind === "two_targets") {
      if (id !== w.actorId) throw new Error("Not your action.");
      const picks = this.twoPick.get(id) ?? [];
      if (picks.includes(targetId)) return;
      picks.push(targetId);
      this.twoPick.set(id, picks);
      if (picks.length < 2) return;
      const a = this.require(picks[0]);
      const b = this.require(picks[1]);
      if (!a.house || !b.house) throw new Error("Missing house cards.");
      this.peeks.set(id, { title: "Two Houses", houses: [a.house, b.house], fromIds: [a.id, b.id] });
      this.noteHouse(id, a.id, a.house);
      this.noteHouse(id, b.id, b.house);
      this.pulseFx("look", id, [a.id, b.id], `${this.require(id).name} looks at two Houses`, "trickster");
      this.waiting = {
        kind: "shapeshift_confirm",
        actorId: id,
        a: a.id,
        b: b.id,
        houses: [a.house, b.house],
      };
      this.twoPick.delete(id);
      return;
    }
    if (w.kind !== "target" || w.actorId !== id) throw new Error("Not your action.");
    const target = this.require(targetId);
    const actor = this.require(id);
    switch (w.mode) {
      case "spy":
        this.peeks.set(id, { title: `${target.name}'s House`, house: target.house ?? undefined, fromIds: [target.id] });
        if (target.house) this.noteHouse(id, target.id, target.house);
        this.pulseFx("look", actor.id, [target.id], `${actor.name} studies ${target.name}`, "spy");
        this.logPublic(`${actor.name} studied ${target.name}'s House.`);
        this.waiting = { kind: "ack", actorId: id };
        break;
      case "mystic": {
        const ninja = target.hand.length
          ? target.hand[Math.floor(Math.random() * target.hand.length)]
          : undefined;
        this.peeks.set(id, {
          title: `${target.name}'s secrets`,
          house: target.house ?? undefined,
          ninja,
          fromIds: [target.id],
        });
        if (target.house) this.noteHouse(id, target.id, target.house);
        if (ninja) this.noteNinja(id, target.id, ninja);
        this.pulseFx("look", actor.id, [target.id], `${actor.name} reads ${target.name}`, "mystic");
        this.logPublic(`${actor.name} read ${target.name}'s House and a Ninja card.`);
        this.waiting = { kind: "ack", actorId: id };
        break;
      }
      case "merchant":
        this.peeks.set(id, {
          title: `${target.name}`,
          house: target.house ?? undefined,
          token: target.honor[0],
          fromIds: [target.id],
        });
        if (target.house) this.noteHouse(id, target.id, target.house);
        this.pulseFx("look", actor.id, [target.id], `${actor.name} bargains with ${target.name}`, "trickster");
        this.logPublic(`${actor.name} bargains with ${target.name}.`);
        this.waiting = { kind: "merchant", actorId: id, targetId, look: "house" };
        break;
      case "troublemaker":
        this.peeks.set(id, { title: `${target.name}'s House`, house: target.house ?? undefined, fromIds: [target.id] });
        if (target.house) this.noteHouse(id, target.id, target.house);
        this.pulseFx("look", actor.id, [target.id], `${actor.name} inspects ${target.name}`, "trickster");
        this.waiting = { kind: "reveal_confirm", actorId: id, targetId };
        break;
      case "thief":
        this.stealHonor(actor, target);
        this.resolveNext();
        break;
      case "judge":
        this.kill(target, actor, { reacts: false, reason: "Judge", cardKind: "trickster" });
        this.resolveNext();
        break;
      case "assassin":
        this.tryKill(actor, target, w.card);
        break;
      case "shinobi":
        this.peeks.set(id, { title: `${target.name}'s House`, house: target.house ?? undefined, fromIds: [target.id] });
        if (target.house) this.noteHouse(id, target.id, target.house);
        this.pulseFx("look", actor.id, [target.id], `${actor.name} inspects ${target.name}`, "shinobi");
        this.waiting = { kind: "kill_confirm", actorId: id, card: w.card, targetId, peekHouse: true };
        break;
    }
  }

  chooseTwo(id: string, playerIds: [string, string]) {
    this.twoPick.set(id, []);
    this.choosePlayer(id, playerIds[0]);
    this.choosePlayer(id, playerIds[1]);
  }

  yesNo(id: string, yes: boolean) {
    const w = this.waiting;
    if (!w) throw new Error("No question pending.");
    if (w.kind === "shapeshift_confirm" && w.actorId === id) {
      const a = this.require(w.a);
      const b = this.require(w.b);
      if (yes) {
        const tmp = a.house;
        a.house = b.house;
        b.house = tmp;
        a.canLookAtHouse = false;
        b.canLookAtHouse = false;
        a.revealedHouse = false;
        b.revealedHouse = false;
        this.logPublic(`${this.require(id).name} used Shapeshifter.`);
        if (a.house) this.noteHouse(id, a.id, a.house);
        if (b.house) this.noteHouse(id, b.id, b.house);
      } else {
        this.logPublic(`${this.require(id).name} used Shapeshifter.`);
      }
      this.peeks.delete(id);
      this.resolveNext();
      return;
    }
    if (w.kind === "kill_confirm" && w.actorId === id) {
      const target = this.require(w.targetId);
      if (yes) this.tryKill(this.require(id), target, w.card);
      else {
        this.logPublic(`${this.require(id).name} spared ${target.name}.`);
        this.peeks.delete(id);
        this.resolveNext();
      }
      return;
    }
    if (w.kind === "reveal_confirm" && w.actorId === id) {
      const target = this.require(w.targetId);
      if (yes && target.house) {
        target.revealedHouse = true;
        this.logPublic(`${target.name} is ${houseLabel(target.house)}!`);
        this.noteHousePublic(target.id, target.house);
      } else {
        this.logPublic(`${this.require(id).name} kept ${target.name}'s House secret.`);
      }
      this.peeks.delete(id);
      this.resolveNext();
      return;
    }
  }

  setMerchantLook(id: string, look: "house" | "honor") {
    this.merchantLook.set(id, look);
  }

  merchant(id: string, swap: boolean, giveId?: string, takeId?: string) {
    const w = this.waiting;
    if (w?.kind !== "merchant" || w.actorId !== id) throw new Error("Not merchant timing.");
    const actor = this.require(id);
    const target = this.require(w.targetId);
    if (swap && giveId && takeId) {
      const give = actor.honor.find((t) => t.id === giveId);
      const take = target.honor.find((t) => t.id === takeId);
      if (give && take) {
        actor.honor = actor.honor.filter((t) => t.id !== giveId);
        target.honor = target.honor.filter((t) => t.id !== takeId);
        actor.honor.push(take);
        target.honor.push(give);
        this.logPublic(`${actor.name} swapped an Honor token with ${target.name}.`);
      }
    } else {
      this.logPublic(`${actor.name} finished dealing with ${target.name}.`);
    }
    this.peeks.delete(id);
    this.merchantLook.delete(id);
    this.resolveNext();
  }

  gravedigger(id: string, cardId: string, playNow: boolean) {
    const w = this.waiting;
    if (w?.kind !== "gravedigger" || w.actorId !== id) throw new Error("Not Gravedigger timing.");
    const actor = this.require(id);
    const card = w.options.find((c) => c.id === cardId);
    if (!card) throw new Error("That card is not among the discarded.");
    this.draftDiscard = this.draftDiscard.filter((c) => c.id !== card.id);
    this.peeks.delete(id);
    if (playNow) {
      actor.played.push(card);
      this.logPublic(`${actor.name} immediately plays ${card.name} from the graves.`);
      this.resolveQueue.unshift({ playerId: id, card });
    } else {
      actor.hand.push(card);
      this.logPublic(`${actor.name} kept a discarded Ninja for later.`);
    }
    this.resolveNext();
  }

  react(id: string, cardId: string | null) {
    const w = this.waiting;
    if (w?.kind !== "react" || w.targetId !== id) throw new Error("You cannot react now.");
    const target = this.require(id);
    const actor = this.require(w.actorId);
    if (cardId) {
      const card = target.hand.find((c) => c.id === cardId);
      if (!card || (card.kind !== "mirror_monk" && card.kind !== "martyr")) {
        throw new Error("That is not a react card.");
      }
      target.hand = target.hand.filter((c) => c.id !== card.id);
      target.played.push(card);
      this.scrubNinjaIntel();
      if (card.kind === "mirror_monk") {
        this.logPublic(`${target.name} is Mirror Monk! ${actor.name} is cut down instead.`);
        this.kill(actor, target, { reacts: false, reason: "Mirror Monk", cardKind: "mirror_monk" });
        this.resolveNext();
        return;
      }
      this.logPublic(`${target.name} is a Martyr and claims Honor in death.`);
      this.giveHonor(target);
      this.kill(target, actor, { reacts: false, reason: w.card.name, cardKind: w.card.kind });
      this.resolveNext();
      return;
    }
    this.kill(target, actor, { reacts: false, reason: w.card.name, cardKind: w.card.kind });
    this.resolveNext();
  }

  ack(id: string) {
    if (this.waiting?.kind !== "ack" || this.waiting.actorId !== id) return;
    this.peeks.delete(id);
    this.resolveNext();
  }

  private tryKill(actor: Player, target: Player, card: NinjaCard) {
    const reacts = target.hand.filter((c) => c.kind === "mirror_monk" || c.kind === "martyr");
    if (reacts.length && actor.id !== target.id) {
      this.waiting = { kind: "react", actorId: actor.id, targetId: target.id, card };
      this.pulseFx("strike", actor.id, [target.id], `${actor.name} strikes at ${target.name}`, card.kind);
      this.logPublic(`${actor.name} strikes at ${target.name}…`);
      return;
    }
    this.kill(target, actor, { reacts: false, reason: card.name, cardKind: card.kind });
    this.peeks.delete(actor.id);
    this.resolveNext();
  }

  private kill(target: Player, by: Player, opts: { reacts: boolean; reason: string; cardKind?: string }) {
    if (!target.alive) return;
    target.alive = false;
    this.pulseFx("kill", by.id, [target.id], `${target.name} falls`, opts.cardKind);
    this.logPublic(`${target.name} falls to ${opts.reason} (${by.name}).`);
  }

  private stealHonor(actor: Player, target: Player) {
    const a = this.points(actor);
    const t = this.points(target);
    if (t <= a || !target.honor.length) {
      this.logPublic(`${actor.name} could not steal from ${target.name}.`);
      return;
    }
    const token = target.honor[Math.floor(Math.random() * target.honor.length)];
    target.honor = target.honor.filter((h) => h.id !== token.id);
    actor.honor.push(token);
    this.honorDrew.add(actor.id);
    this.logPublic(`${actor.name} stole an Honor token from ${target.name}.`);
  }

  private giveHonor(p: Player) {
    if (!this.honor.length) this.honor = honorBag();
    const token = this.honor.pop();
    if (!token) return;
    p.honor.push(token);
    this.honorDrew.add(p.id);
  }

  private points(p: Player): number {
    return p.honor.reduce((s, t) => s + t.value, 0);
  }

  private advanceStep() {
    if (this.nightStep === "mastermind") {
      this.finishRound();
      return;
    }
    const idx = NIGHT_ORDER.indexOf(this.nightStep as (typeof NIGHT_ORDER)[number]);
    if (idx < 0 || idx === NIGHT_ORDER.length - 1) {
      this.beginStep("mastermind");
      return;
    }
    this.beginStep(NIGHT_ORDER[idx + 1]);
  }

  private finishRound(mastermind: Player | null = null) {
    this.peeks.clear();
    this.nightStep = null;
    this.honorDrew.clear();
    for (const p of this.players) {
      p.revealedHouse = true;
      if (p.house) this.noteHousePublic(p.id, p.house);
    }
    let headline: string;
    let how: string;
    let winnerHouse: "crane" | "lotus" | "ronin" | "tie" = "tie";
    if (mastermind) {
      const house = mastermind.house;
      const who = house ? `${mastermind.name} (${houseLabel(house)})` : mastermind.name;
      this.logPublic(`${who} was still alive with Mastermind.`);
      if (house?.house === "ronin") {
        winnerHouse = "ronin";
        headline = "No House wins";
        how = `Mastermind: ${who} was still alive, so no House claims the night. Ranks do not count. A surviving Ronin still draws Honor.`;
        this.logPublic("The Ronin Mastermind — ranks do not count, and no House claims the night.");
        this.awardRoninOnly();
      } else {
        const label = house?.house === "lotus" ? "Lotus" : "Crane";
        winnerHouse = house?.house === "lotus" ? "lotus" : "crane";
        headline = `House ${label} wins`;
        how = `Mastermind: ${who} was still alive, so House ${label} wins. Ranks do not count.`;
        this.awardHouse(house?.house === "lotus" ? "lotus" : "crane");
      }
    } else {
      const result = this.awardByRanks();
      headline = result.headline;
      how = result.how;
      winnerHouse = result.winner;
    }
    const livingRonin = this.players.some((p) => p.alive && p.house?.house === "ronin");
    const livingHouse = this.players.some((p) => p.alive && p.house && p.house.house !== "ronin");
    if (winnerHouse === "tie" && livingRonin && !livingHouse) winnerHouse = "ronin";
    const roninAlso = livingRonin && (winnerHouse === "crane" || winnerHouse === "lotus");
    const scored = [...this.honorDrew];
    if (scored.length) this.pulseFx("honor", null, scored, "Honor");
    this.recap = {
      night: this.round,
      headline,
      how,
      outcome: `${headline}. ${how}`,
      youDrewHonor: false,
      winner: winnerHouse,
      byMastermind: !!mastermind,
      roninAlso,
      mastermindId: mastermind?.id ?? null,
      seats: this.sortRecapSeats(
        this.players.map((p) => ({
          id: p.id,
          name: p.name,
          alive: p.alive,
          house: p.house,
          played: p.played.map((c) => c.name),
          held: p.hand.map((c) => c.name),
          honorCount: p.honor.length,
          points: this.points(p),
        })),
        winnerHouse,
        mastermind?.id ?? null,
      ),
      events: this.log.slice(this.roundLogAt),
    };
    const reached = this.players
      .map((p) => ({ p, points: this.points(p) }))
      .filter((x) => x.points >= 10)
      .sort((a, b) => b.points - a.points);
    if (reached.length) {
      const top = reached[0].points;
      const winners = reached.filter((x) => x.points === top);
      this.winners = winners.map((w) => ({ name: w.p.name, points: w.points }));
      this.phase = "game_over";
      this.waiting = { kind: "play_again" };
      this.logPublic(
        winners.length > 1
          ? `Shared victory: ${winners.map((w) => w.p.name).join(" & ")} with ${top} Honor.`
          : `${winners[0].p.name} claims victory with ${top} Honor!`,
      );
      if (this.recap) {
        this.recap.events = this.log.slice(this.roundLogAt);
        this.recap.how += this.winners.length > 1
          ? ` Shared victory: ${this.winners.map((w) => w.name).join(" & ")}.`
          : ` ${this.winners[0].name} wins the game.`;
        this.recap.outcome = `${this.recap.headline}. ${this.recap.how}`;
      }
      return;
    }
    this.phase = "between_rounds";
    this.waiting = { kind: "next_round" };
  }

  private awardByRanks(): { headline: string; how: string; winner: "crane" | "lotus" | "tie" } {
    const living = this.players.filter((p) => p.alive && p.house && p.house.house !== "ronin");
    const crane = living
      .filter((p) => p.house!.house === "crane")
      .map((p) => p.house!.rank!)
      .sort((a, b) => a - b);
    const lotus = living
      .filter((p) => p.house!.house === "lotus")
      .map((p) => p.house!.rank!)
      .sort((a, b) => a - b);
    let winner: "crane" | "lotus" | "tie" = "tie";
    let how = "Every living rank matched.";
    const n = Math.max(crane.length, lotus.length);
    for (let i = 0; i < n; i++) {
      const c = crane[i];
      const l = lotus[i];
      if (c == null && l != null) {
        winner = "lotus";
        how = `Lotus ${l} stood; Crane had no matching rank.`;
        break;
      }
      if (l == null && c != null) {
        winner = "crane";
        how = `Crane ${c} stood; Lotus had no matching rank.`;
        break;
      }
      if (c < l) {
        winner = "crane";
        how = `Crane ${c} beat Lotus ${l}.`;
        break;
      }
      if (l < c) {
        winner = "lotus";
        how = `Lotus ${l} beat Crane ${c}.`;
        break;
      }
    }
    if (winner === "tie") {
      this.logPublic("The Houses are tied. Every survivor takes Honor.");
      for (const p of this.players.filter((pl) => pl.alive)) this.giveHonor(p);
      return { headline: "The Houses are tied", how: "Every survivor draws Honor.", winner: "tie" as const };
    }
    this.awardHouse(winner);
    const label = winner === "crane" ? "Crane" : "Lotus";
    return { headline: `House ${label} wins`, how: `${how} Every ${label} draws Honor.`, winner };
  }

  private awardHouse(house: "crane" | "lotus" | "ronin") {
    if (house === "ronin") {
      this.awardRoninOnly();
      return;
    }
    const label = house === "crane" ? "Crane" : "Lotus";
    this.logPublic(`House ${label} wins the night. Every member draws Honor.`);
    for (const p of this.players) {
      if (p.house?.house === house) this.giveHonor(p);
    }
    this.awardRoninOnly();
  }

  private awardRoninOnly() {
    for (const p of this.players) {
      if (p.alive && p.house?.house === "ronin") {
        this.giveHonor(p);
        this.logPublic(`${p.name} (Ronin) survived and takes Honor.`);
      }
    }
  }

  viewFor(id: string, isAdmin = id === this.hostId, claimOwnerId = id): ClientView {
    const you = this.require(id);
    const claimOwner = this.player(claimOwnerId)?.id ?? you.id;
    return {
      roomCode: this.code,
      phase: this.phase,
      nightStep: this.nightStep,
      round: this.round,
      youId: you.id,
      youName: you.name,
      isHost: you.id === this.hostId,
      players: this.players.map((p) => this.publicPlayer(p, you.id, claimOwner)),
      yourHouse: you.canLookAtHouse ? you.house : null,
      canLookAtHouse: you.canLookAtHouse,
      yourHand: you.hand,
      yourHonor: you.honor,
      yourPoints: this.points(you),
      draftHand: you.draft,
      prompt: this.promptFor(you),
      peek: this.peeks.get(you.id) ?? null,
      log: this.log.slice(-40),
      chat: this.chat,
      winners: this.phase === "game_over" ? this.winners : null,
      minPlayers: 2,
      maxPlayers: 11,
      isAdmin,
      adminSeats: isAdmin ? this.adminSeats() : [],
      recap: this.recapFor(you.id),
      scoresRevealed: this.phase === "game_over",
      tableFx: this.tableFx,
      focus: this.focusFor(),
    };
  }

  adminSeats(): AdminSeat[] {
    return this.players.map((p) => {
      const prompt = this.promptFor(p);
      return {
        id: p.id,
        name: p.name,
        puppet: p.puppet,
        ai: p.ai,
        needsAction: !!prompt && prompt.kind !== "wait",
        promptTitle: prompt?.title ?? "",
      };
    });
  }

  private publicPlayer(p: Player, youId: string, claimOwnerId = youId): PublicPlayer {
    return {
      id: p.id,
      name: p.name,
      connected: p.connected,
      alive: p.alive,
      isHost: p.id === this.hostId,
      puppet: p.puppet,
      ai: p.ai,
      honorCount: p.honor.length,
      played: p.played,
      held: this.phase === "between_rounds" || this.phase === "game_over" ? p.hand : [],
      revealedHouse: p.revealedHouse && p.house ? p.house : null,
      isYou: p.id === youId,
      intel: this.intelFor(youId, p),
      claim: this.claims.get(claimOwnerId)?.get(p.id) ?? null,
    };
  }

  private intelMap(observerId: string): Map<string, SeatIntel> {
    let map = this.intel.get(observerId);
    if (!map) {
      map = new Map();
      this.intel.set(observerId, map);
    }
    return map;
  }

  private intelFor(observerId: string, subject: Player): SeatIntel | null {
    const note = this.intel.get(observerId)?.get(subject.id);
    if (!note) return null;
    const ninja = note.ninja && subject.hand.some((c) => c.id === note.ninja!.id) ? note.ninja : undefined;
    const house = note.house;
    if (!house && !ninja) return null;
    return { house, houseStale: note.houseStale, ninja };
  }

  private noteHouse(observerId: string, subjectId: string, house: HouseCard) {
    const map = this.intelMap(observerId);
    const cur = map.get(subjectId) ?? {};
    map.set(subjectId, { ...cur, house, houseStale: false });
  }

  private noteNinja(observerId: string, subjectId: string, ninja: NinjaCard) {
    const map = this.intelMap(observerId);
    const cur = map.get(subjectId) ?? {};
    map.set(subjectId, { ...cur, ninja });
  }

  private noteHousePublic(subjectId: string, house: HouseCard) {
    for (const p of this.players) this.noteHouse(p.id, subjectId, house);
  }

  private claimMap(observerId: string): Map<string, SeatClaim> {
    let map = this.claims.get(observerId);
    if (!map) {
      map = new Map();
      this.claims.set(observerId, map);
    }
    return map;
  }

  private markHousesMoved(exceptObserverId: string, movedIds: string[]) {
    for (const [obs, map] of this.intel) {
      if (obs === exceptObserverId) continue;
      for (const sub of movedIds) {
        const note = map.get(sub);
        if (!note?.house) continue;
        map.set(sub, { ...note, houseStale: true });
      }
    }
  }

  private scrubNinjaIntel() {
    for (const [, map] of this.intel) {
      for (const [sub, note] of map) {
        if (!note.ninja) continue;
        const p = this.player(sub);
        if (!p?.hand.some((c) => c.id === note.ninja!.id)) {
          const next = { ...note };
          delete next.ninja;
          map.set(sub, next);
        }
      }
    }
  }

  private clearNinjaIntel() {
    for (const [, map] of this.intel) {
      for (const [sub, note] of map) {
        if (!note.ninja) continue;
        const next = { ...note };
        delete next.ninja;
        map.set(sub, next);
      }
    }
  }

  takeAiAction(): boolean {
    for (const p of this.players) {
      if (!p.ai) continue;
      const prompt = this.promptFor(p);
      if (!prompt || prompt.kind === "wait" || prompt.kind === "start" || prompt.kind === "next_round" || prompt.kind === "play_again") continue;
      try {
        this.applyAiPrompt(p, prompt);
        return true;
      } catch {
        continue;
      }
    }
    return false;
  }

  private applyAiPrompt(p: Player, prompt: Prompt) {
    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
    const yes = Math.random() < 0.5;
    if (prompt.kind === "draft") {
      const cards = prompt.cards ?? p.draft;
      if (cards.length) this.draftPick(p.id, pick(cards).id);
      return;
    }
    if (prompt.kind === "play_or_pass") {
      const cards = prompt.cards ?? [];
      if (cards.length && Math.random() < (prompt.queuedIds?.length ? 0.45 : 0.75)) {
        this.playCard(p.id, pick(cards).id);
      } else this.pass(p.id);
      return;
    }
    if (prompt.kind === "choose_player") {
      const opts = (prompt.players ?? []).filter((pl) => !pl.disabled);
      if (opts.length) this.choosePlayer(p.id, pick(opts).id);
      return;
    }
    if (prompt.kind === "choose_two_players") {
      const picked = this.twoPick.get(p.id) ?? [];
      const opts = (prompt.players ?? []).filter((pl) => !pl.disabled && !picked.includes(pl.id));
      if (picked.length && opts.length) {
        this.choosePlayer(p.id, pick(opts).id);
        return;
      }
      if (opts.length >= 2) {
        const a = pick(opts);
        const b = pick(opts.filter((pl) => pl.id !== a.id));
        this.chooseTwo(p.id, [a.id, b.id]);
      }
      return;
    }
    if (prompt.kind === "yes_no") {
      this.yesNo(p.id, yes);
      return;
    }
    if (prompt.kind === "gravedigger") {
      const cards = prompt.cards ?? [];
      if (cards.length) this.gravedigger(p.id, pick(cards).id, Math.random() < 0.5);
      return;
    }
    if (prompt.kind === "merchant") {
      const give = prompt.merchant?.yourTokens ?? [];
      const take = prompt.merchant?.theirTokens ?? [];
      if (give.length && take.length && Math.random() < 0.4) {
        this.merchant(p.id, true, pick(give).id, pick(take).id);
      } else this.merchant(p.id, false);
      return;
    }
    if (prompt.kind === "react") {
      const cards = prompt.cards ?? [];
      this.react(p.id, cards.length && Math.random() < 0.6 ? pick(cards).id : null);
      return;
    }
    if (prompt.kind === "ack") this.ack(p.id);
  }

  private promptFor(you: Player): Prompt | null {
    const w = this.waiting;
    if (this.phase === "lobby") {
      if (you.id === this.hostId) {
        return {
          kind: "start",
          title: "Waiting in the courtyard",
          body:
            this.players.length < 2
              ? "Need at least 2 players (4–11 is the full game)."
              : `${this.players.length} ninjas are ready. Official play is 4–11.`,
        };
      }
      return { kind: "wait", title: "Waiting for the host", body: "The host will begin the night." };
    }
    if (!w) return { kind: "wait", title: "…", body: "A moment of stillness." };

    if (w.kind === "draft") {
      if (this.phase === "draft1" && you.kept.length) {
        return { kind: "wait", title: "Card kept", body: "Waiting for the rest of the clan to pick." };
      }
      if (this.phase === "draft2" && you.hand.length) {
        return { kind: "wait", title: "Draft complete", body: "Waiting for others to discard." };
      }
      return {
        kind: "draft",
        title: this.phase === "draft1" ? "Draft — keep one" : "Draft — keep one, discard the rest",
        body:
          this.phase === "draft1"
            ? "Choose a Ninja to keep. The other two pass left."
            : "Choose a second Ninja. The leftover is discarded face down.",
        cards: you.draft,
      };
    }

    if (w.kind === "play_or_pass") {
      if (!you.alive) {
        return { kind: "wait", title: "You have fallen", body: "You may still speak and advise your House." };
      }
      if (this.stepFinished(you, w.step)) {
        return { kind: "wait", title: "Choice locked", body: "Waiting for other ninjas." };
      }
      const cards = this.remainingStepCards(you, w.step);
      const queued = this.stepPlays.get(you.id) ?? [];
      if (!cards.length) {
        return {
          kind: "wait",
          title: `${STEP_LABEL[w.step]} phase`,
          body: "You have no card for this phase.",
        };
      }
      return {
        kind: "play_or_pass",
        title: `${STEP_LABEL[w.step]} phase`,
        body: queued.length
          ? "Play another matching card, or keep the rest hidden."
          : cards.length > 1
            ? "You may play each matching card. They resolve in number order."
            : "Play a matching card, or keep it hidden (you cannot play it later).",
        cards,
        queuedIds: queued,
      };
    }

    if (w.kind === "target" && w.actorId === you.id) {
      return {
        kind: "choose_player",
        title: w.card.name,
        body: this.targetPrompt(w.mode),
        players: this.playerChoices(
          you.id,
          true,
          w.mode === "judge" || w.mode === "assassin",
        ),
      };
    }
    if (w.kind === "target") {
      const verb =
        w.mode === "assassin" || w.mode === "judge"
          ? "choosing who to kill"
          : w.mode === "shinobi"
            ? "choosing who to inspect — then may kill"
            : "choosing who to look at";
      return { kind: "wait", title: w.card.name, body: `${this.require(w.actorId).name} is ${verb}.` };
    }

    if (w.kind === "two_targets" && w.actorId === you.id) {
      const picked = this.twoPick.get(you.id) ?? [];
      return {
        kind: "choose_two_players",
        title: "Shapeshifter",
        body: picked.length ? "Choose the second player." : "Choose two players whose Houses you will inspect.",
        players: this.playerChoices(you.id, true),
      };
    }
    if (w.kind === "two_targets") {
      return { kind: "wait", title: "Shapeshifter", body: `${this.require(w.actorId).name} picks two Houses.` };
    }

    if (w.kind === "shapeshift_confirm" && w.actorId === you.id) {
      return {
        kind: "yes_no",
        title: "Swap these Houses?",
        body: `${this.require(w.a).name} is ${houseLabel(w.houses[0])}. ${this.require(w.b).name} is ${houseLabel(w.houses[1])}.`,
        yesLabel: "Swap them",
        noLabel: "Leave them",
      };
    }
    if (w.kind === "shapeshift_confirm") {
      return {
        kind: "wait",
        title: "Shapeshifter",
        body: `${this.require(w.actorId).name} looked at two Houses.`,
      };
    }

    if (w.kind === "kill_confirm" && w.actorId === you.id) {
      const t = this.require(w.targetId);
      return {
        kind: "yes_no",
        title: `Kill ${t.name}?`,
        body: t.house ? `They are ${houseLabel(t.house)}.` : "You have seen their House.",
        yesLabel: "Kill",
        noLabel: "Spare",
      };
    }
    if (w.kind === "kill_confirm") {
      const actor = this.require(w.actorId);
      const t = this.require(w.targetId);
      return {
        kind: "wait",
        title: "Shinobi",
        body: `${actor.name} looked at ${t.name}'s House and may strike.`,
      };
    }

    if (w.kind === "reveal_confirm" && w.actorId === you.id) {
      const t = this.require(w.targetId);
      return {
        kind: "yes_no",
        title: `Reveal ${t.name}?`,
        body: t.house ? `They are ${houseLabel(t.house)}.` : "",
        yesLabel: "Reveal to everyone",
        noLabel: "Keep secret",
      };
    }
    if (w.kind === "reveal_confirm") {
      const actor = this.require(w.actorId);
      const t = this.require(w.targetId);
      return {
        kind: "wait",
        title: "Troublemaker",
        body: `${actor.name} looked at ${t.name}'s House.`,
      };
    }

    if (w.kind === "thief" && w.actorId === you.id) {
      const youPts = this.points(you);
      return {
        kind: "choose_player",
        title: "Thief",
        body: "Take an Honor token from someone with more points than you — or pick yourself to skip.",
        players: this.players.map((p) => ({
          id: p.id,
          name:
            p.id === you.id
              ? `${p.name} (skip)`
              : this.points(p) > youPts && p.honor.length
                ? `${p.name} (higher honor)`
                : p.name,
        })),
      };
    }
    if (w.kind === "thief") {
      return { kind: "wait", title: "Thief", body: `${this.require(w.actorId).name} hunts Honor.` };
    }

    if (w.kind === "gravedigger" && w.actorId === you.id) {
      return {
        kind: "gravedigger",
        title: "Gravedigger",
        body: "Pick a discarded Ninja. Play it immediately or keep it for a later phase.",
        cards: w.options,
      };
    }
    if (w.kind === "gravedigger") {
      return { kind: "wait", title: "Gravedigger", body: `${this.require(w.actorId).name} searches the discard.` };
    }

    if (w.kind === "merchant_look" && w.actorId === you.id) {
      return {
        kind: "choose_player",
        title: "Spirit Merchant",
        body: "Choose a player, then you will see a House or Honor token.",
        players: this.playerChoices(you.id, true),
      };
    }

    if (w.kind === "merchant" && w.actorId === you.id) {
      const t = this.require(w.targetId);
      return {
        kind: "merchant",
        title: "Spirit Merchant",
        body: `Swap one Honor token with ${t.name}, or walk away.`,
        merchant: {
          house: t.house,
          token: this.peeks.get(you.id)?.token ?? null,
          yourTokens: you.honor,
          theirTokens: t.honor,
        },
        yesLabel: "Swap",
        noLabel: "Done",
      };
    }
    if (w.kind === "merchant") {
      return {
        kind: "wait",
        title: "Spirit Merchant",
        body: `${this.require(w.actorId).name} bargains with ${this.require(w.targetId).name}.`,
      };
    }

    if (w.kind === "react" && w.targetId === you.id) {
      const cards = you.hand.filter((c) => c.kind === "mirror_monk" || c.kind === "martyr");
      return {
        kind: "react",
        title: "You are about to die",
        body: `${this.require(w.actorId).name} strikes with ${w.card.name}. Play a react, or accept the cut.`,
        cards,
      };
    }
    if (w.kind === "react") {
      return {
        kind: "wait",
        title: "A blade falls",
        body: `${this.require(w.actorId).name} strikes at ${this.require(w.targetId).name} — they may still have a hidden react.`,
      };
    }

    if (w.kind === "ack" && w.actorId === you.id) {
      const peek = this.peeks.get(you.id);
      return {
        kind: "ack",
        title: peek?.title ?? "You have seen enough",
        body: "This information is only for you. Close it when you are ready — then the Night continues.",
      };
    }
    if (w.kind === "ack") {
      const peek = this.peeks.get(w.actorId);
      const names = (peek?.fromIds ?? [])
        .map((id) => this.player(id)?.name)
        .filter(Boolean)
        .join(" and ");
      return {
        kind: "wait",
        title: "Secrets",
        body: names
          ? `${this.require(w.actorId).name} is looking at ${names}.`
          : `${this.require(w.actorId).name} is reading a hidden card.`,
      };
    }

    if (w.kind === "next_round") {
      if (you.id === this.hostId) {
        return {
          kind: "next_round",
          title: "The sun almost rises",
          body: "Read the recap, then start the next night. Houses will be shuffled again.",
        };
      }
      return { kind: "wait", title: "Between nights", body: "Waiting for the host to begin the next night." };
    }

    if (w.kind === "play_again") {
      const names = this.winners?.map((w) => `${w.name} (${w.points})`).join(" & ");
      if (you.id === this.hostId) {
        return {
          kind: "play_again",
          title: "Victory",
          body: names
            ? `${names} won the game. Play again at this table? Honor tokens reset.`
            : "Play again at this table? Honor tokens reset.",
        };
      }
      return {
        kind: "wait",
        title: "Victory",
        body: names ? `${names} won. Waiting for the host to play again.` : "Waiting for the host to play again.",
      };
    }

    return { kind: "wait", title: this.phase, body: "The Night unfolds." };
  }

  private targetPrompt(mode: TargetMode): string {
    switch (mode) {
      case "spy":
        return "Whose House will you look at?";
      case "mystic":
        return "Whose House and Ninja card will you look at?";
      case "troublemaker":
        return "Whose House will you inspect — and maybe expose?";
      case "judge":
        return "The Judge's word is death. Choose a player.";
      case "assassin":
        return "Strike blindly. Choose who dies.";
      case "shinobi":
        return "Choose a player to inspect. You may kill them after you look.";
      case "merchant":
        return "Choose a player. You will see their House, then you may swap Honor.";
      default:
        return "Choose a player.";
    }
  }

  private playerChoices(youId: string, allowSelf: boolean, onlyAlive = false) {
    return this.players
      .filter((p) => (allowSelf || p.id !== youId) && (!onlyAlive || p.alive))
      .map((p) => ({
        id: p.id,
        name: p.name + (p.id === youId ? " (you)" : "") + (p.alive ? "" : " — fallen"),
        disabled: onlyAlive && !p.alive,
      }));
  }

  private pulseFx(kind: TableFx["kind"], fromId: string | null, toIds: string[], label?: string, cardKind?: string) {
    this.fxSeq += 1;
    this.tableFx = { id: this.fxSeq, kind, fromId, toIds, label, cardKind };
  }

  private focusFor(): TableFocus | null {
    const w = this.waiting;
    if (!w) return null;
    if (w.kind === "target") {
      return {
        actorId: w.actorId,
        targetIds: [],
        verb: w.mode === "assassin" || w.mode === "judge" ? "strike" : "choose",
      };
    }
    if (w.kind === "two_targets") {
      return { actorId: w.actorId, targetIds: this.twoPick.get(w.actorId) ?? [], verb: "look" };
    }
    if (w.kind === "shapeshift_confirm") {
      return { actorId: w.actorId, targetIds: [w.a, w.b], verb: "look" };
    }
    if (w.kind === "kill_confirm") {
      return { actorId: w.actorId, targetIds: [w.targetId], verb: "strike" };
    }
    if (w.kind === "reveal_confirm" || w.kind === "merchant") {
      return { actorId: w.actorId, targetIds: [w.targetId], verb: "look" };
    }
    if (w.kind === "ack") {
      return { actorId: w.actorId, targetIds: this.peeks.get(w.actorId)?.fromIds ?? [], verb: "look" };
    }
    if (w.kind === "react") {
      return { actorId: w.actorId, targetIds: [w.targetId], verb: "strike" };
    }
    if (w.kind === "thief") return { actorId: w.actorId, targetIds: [], verb: "choose" };
    return null;
  }

  private recapFor(youId: string): NightRecap | null {
    if (!this.recap) return null;
    const open = this.phase === "game_over";
    return {
      ...this.recap,
      youDrewHonor: this.honorDrew.has(youId),
      seats: this.recap.seats.map((s) => ({
        ...s,
        honorCount: open ? s.honorCount : null,
        points: open ? s.points : null,
      })),
    };
  }

  private sortRecapSeats<T extends { id: string; alive: boolean; house: HouseCard | null }>(
    seats: T[],
    winner: "crane" | "lotus" | "ronin" | "tie",
    mastermindId: string | null,
  ): T[] {
    const team = (house: HouseCard | null) => {
      if (!house || house.house === "ronin") return 2;
      if (winner === "lotus") return house.house === "lotus" ? 0 : 1;
      if (winner === "crane") return house.house === "crane" ? 0 : 1;
      return house.house === "crane" ? 0 : 1;
    };
    return [...seats].sort((a, b) => {
      if (mastermindId) {
        if (a.id === mastermindId) return -1;
        if (b.id === mastermindId) return 1;
      }
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      const ra = a.house?.house === "ronin" || !a.house ? 99 : a.house.rank ?? 99;
      const rb = b.house?.house === "ronin" || !b.house ? 99 : b.house.rank ?? 99;
      if (ra !== rb) return ra - rb;
      return team(a.house) - team(b.house);
    });
  }

  private logPublic(line: string) {
    this.log.push(line);
  }

  private player(id: string) {
    return this.players.find((p) => p.id === id);
  }

  private require(id: string): Player {
    const p = this.player(id);
    if (!p) throw new Error("You are not in this room.");
    return p;
  }

  private requireAlive(id: string): Player {
    const p = this.require(id);
    if (!p.alive) throw new Error("The dead cannot play cards.");
    return p;
  }
}

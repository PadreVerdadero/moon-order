import type { ClientView, NightStep, Phase } from "@shared/types";

export interface GuideStep {
  id: string;
  name: string;
  text: string;
  number?: string;
  theme: string;
  cards?: { name: string; text: string }[];
}

export const NIGHT_GUIDE: GuideStep[] = [
  {
    id: "lobby",
    name: "Gather",
    text: "Players join. The host starts the night when everyone is ready.",
    theme: "gather",
  },
  {
    id: "draft",
    name: "Draft",
    number: "00",
    theme: "draft",
    text: "Each player is dealt 3 Ninja cards. Keep one, pass two left, keep a second, discard the last face down.",
  },
  {
    id: "spy",
    name: "Spy",
    number: "01",
    theme: "spy",
    text: "Look at another player's House card. If several Spies appear, lower numbers resolve first. You may hide the card instead, but then it is gone for the night.",
  },
  {
    id: "mystic",
    name: "Mystic",
    number: "02",
    theme: "mystic",
    text: "Look at a player's House card and one random Ninja still in their hand.",
  },
  {
    id: "trickster",
    name: "Trickster",
    number: "03",
    theme: "trickster",
    text: "Each Trickster is unique. They resolve in number order, starting at 1.",
    cards: [
      { name: "Shapeshifter 1", text: "Look at two Houses and secretly swap them. Those players may not peek at their new Houses." },
      { name: "Gravedigger 2", text: "Look at two discarded Ninjas. Play one now or keep it for later." },
      { name: "Troublemaker 3", text: "Look at a House. You may reveal it to everyone." },
      { name: "Spirit Merchant 4", text: "Look at a House or Honor token. You may swap one Honor token with that player." },
      { name: "Thief 5", text: "Reveal your House. You may steal Honor from someone with more points." },
      { name: "Judge 6", text: "Reveal your House and kill a player. Mirror Monk and Martyr do not work." },
    ],
  },
  {
    id: "blind_assassin",
    name: "Blind Assassin",
    number: "04",
    theme: "blind_assassin",
    text: "Choose a player and kill them. You do not see their House first.",
  },
  {
    id: "shinobi",
    name: "Shinobi",
    number: "05",
    theme: "shinobi",
    text: "Choose a player, look at their House, then decide whether to kill them.",
  },
  {
    id: "mastermind",
    name: "Mastermind",
    number: "06",
    theme: "special",
    text: "If you are still alive at Reveal, your House wins the round — ranks do not count. If you are the Ronin, no House wins.",
  },
  {
    id: "reveal",
    name: "Reveal",
    number: "07",
    theme: "reveal",
    text: "Living and fallen Houses are revealed. Rank 1 is best. Crane sorts above Lotus, Ronin last. The winning House — dead or alive — each draws a hidden Honor token (2–4). Scores stay secret until someone reaches 10. A surviving Ronin also scores. Next night, House cards are shuffled and dealt again.",
  },
];

export const REACT_GUIDE = [
  { name: "Mirror Monk", text: "React if a Shinobi or Blind Assassin would kill you: they die instead." },
  { name: "Martyr", text: "React if they would kill you: you still fall, but you gain an Honor token." },
];

export function currentGuideId(v: ClientView): string {
  if (v.phase === "lobby") return "lobby";
  if (v.phase === "draft1" || v.phase === "draft2") return "draft";
  if (v.phase === "night" && v.nightStep) return v.nightStep;
  if (v.phase === "between_rounds" || v.phase === "game_over") return "reveal";
  return "lobby";
}

export function stepStatus(id: string, current: string, phase: Phase, night: NightStep | null): "done" | "now" | "later" {
  const order = NIGHT_GUIDE.map((s) => s.id);
  if (phase === "lobby") {
    if (id === "lobby") return "now";
    return "later";
  }
  const ci = order.indexOf(current);
  const i = order.indexOf(id);
  if (i === ci) return "now";
  if (phase === "game_over" && id === "reveal") return "now";
  if (i < ci) return "done";
  if (night && id === "lobby") return "done";
  return "later";
}

export function cardTheme(kind: string): string {
  if (kind === "mirror_monk" || kind === "martyr" || kind === "mastermind") return "special";
  return kind;
}

export function currentGuideTheme(v: ClientView): string {
  return NIGHT_GUIDE.find((s) => s.id === currentGuideId(v))?.theme ?? "gather";
}

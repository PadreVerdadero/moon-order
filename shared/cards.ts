import type { HouseCard, HouseName, HonorToken, NinjaCard, NinjaKind, TricksterName } from "./types.ts";

export function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function houseIdentities(playerCount: number): HouseCard[] {
  const pairs = Math.floor(playerCount / 2);
  const cards: HouseCard[] = [];
  for (let rank = 1; rank <= pairs; rank++) {
    cards.push({ id: `crane-${rank}`, house: "crane", rank });
    cards.push({ id: `lotus-${rank}`, house: "lotus", rank });
  }
  if (playerCount % 2 === 1) {
    cards.push({ id: "ronin", house: "ronin", rank: null });
  }
  return cards;
}

export function houseDeck(playerCount: number): HouseCard[] {
  return shuffle(houseIdentities(playerCount));
}

export function ninjaDeck(): NinjaCard[] {
  const spies: NinjaCard[] = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `spy-${n}`,
    kind: "spy",
    number: n,
    name: `Spy ${n}`,
    text: "Look at another player's House card.",
  }));

  const mystics: NinjaCard[] = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `mystic-${n}`,
    kind: "mystic",
    number: n,
    name: `Mystic ${n}`,
    text: "Look at another player's House card and one of their Ninja cards.",
  }));

  const tricksters: NinjaCard[] = [
    {
      id: "shapeshifter",
      kind: "trickster",
      number: 1,
      name: "Shapeshifter 1",
      trickster: "shapeshifter",
      text: "Look at two players' House cards. You may secretly swap them. Those players may not look at their new Houses.",
    },
    {
      id: "gravedigger",
      kind: "trickster",
      number: 2,
      name: "Gravedigger 2",
      trickster: "gravedigger",
      text: "Look at two discarded Ninja cards and pick one. Play it now or keep it for later.",
    },
    {
      id: "troublemaker",
      kind: "trickster",
      number: 3,
      name: "Troublemaker 3",
      trickster: "troublemaker",
      text: "Look at another player's House card. You may reveal it.",
    },
    {
      id: "spirit-merchant",
      kind: "trickster",
      number: 4,
      name: "Spirit Merchant 4",
      trickster: "spirit_merchant",
      text: "Look at another player's Honor token or House card. You may swap one Honor token with them.",
    },
    {
      id: "thief",
      kind: "trickster",
      number: 5,
      name: "Thief 5",
      trickster: "thief",
      text: "Reveal your House card. You may take one Honor token from a player who has more points than you.",
    },
    {
      id: "judge",
      kind: "trickster",
      number: 6,
      name: "Judge 6",
      trickster: "judge",
      text: "Reveal your House card. Choose a player and kill them. Mirror Monk and Martyr do not work.",
    },
  ];

  const assassins: NinjaCard[] = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `assassin-${n}`,
    kind: "blind_assassin",
    number: n,
    name: `Blind Assassin ${n}`,
    text: "Choose a player and kill them.",
  }));

  const shinobi: NinjaCard[] = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `shinobi-${n}`,
    kind: "shinobi",
    number: n,
    name: `Shinobi ${n}`,
    text: "Choose a player. Look at their House card. You may kill them.",
  }));

  const specials: NinjaCard[] = [
    {
      id: "mirror-monk",
      kind: "mirror_monk",
      number: 0,
      name: "Mirror Monk",
      text: "React: if a Shinobi or Blind Assassin would kill you, kill them instead.",
    },
    {
      id: "martyr",
      kind: "martyr",
      number: 0,
      name: "Martyr",
      text: "React: if a Shinobi or Blind Assassin would kill you, gain an Honor token.",
    },
    {
      id: "mastermind",
      kind: "mastermind",
      number: 0,
      name: "Mastermind",
      text: "If you are still alive at Reveal, your House wins the round. If you are the Ronin, no House wins.",
    },
  ];

  return shuffle([...spies, ...mystics, ...tricksters, ...assassins, ...shinobi, ...specials]);
}

export function honorBag(): HonorToken[] {
  const values: (2 | 3 | 4)[] = [
    ...Array(15).fill(2),
    ...Array(13).fill(3),
    ...Array(7).fill(4),
  ];
  return shuffle(values.map((value, i) => ({ id: `honor-${i}`, value })));
}

export function houseRankMax(playerCount: number): number {
  return Math.floor(playerCount / 2);
}

export function houseLabel(card: HouseCard): string {
  if (card.house === "ronin") return "Ronin";
  const name = card.house === "crane" ? "Crane" : "Lotus";
  return `${name} ${card.rank}`;
}

export const HOUSE_NAME_LABEL: Record<string, string> = {
  crane: "Crane",
  lotus: "Lotus",
  ronin: "Ronin",
};

export const NINJA_KIND_LABEL: Record<string, string> = {
  spy: "Spy",
  mystic: "Mystic",
  trickster: "Trickster",
  blind_assassin: "Blind Assassin",
  shinobi: "Shinobi",
  mirror_monk: "Mirror Monk",
  martyr: "Martyr",
  mastermind: "Mastermind",
};

export const NINJA_CLAIM_KINDS: { kind: NinjaKind; numbered?: boolean }[] = [
  { kind: "spy", numbered: true },
  { kind: "mystic", numbered: true },
  { kind: "trickster", numbered: true },
  { kind: "blind_assassin", numbered: true },
  { kind: "shinobi", numbered: true },
  { kind: "mirror_monk" },
  { kind: "martyr" },
  { kind: "mastermind" },
];

export const TRICKSTER_CLAIMS: { trickster: TricksterName; number: number; name: string }[] = [
  { trickster: "shapeshifter", number: 1, name: "Shapeshifter 1" },
  { trickster: "gravedigger", number: 2, name: "Gravedigger 2" },
  { trickster: "troublemaker", number: 3, name: "Troublemaker 3" },
  { trickster: "spirit_merchant", number: 4, name: "Spirit Merchant 4" },
  { trickster: "thief", number: 5, name: "Thief 5" },
  { trickster: "judge", number: 6, name: "Judge 6" },
];

export function ninjaClaimName(n: { kind: NinjaKind; number?: number; trickster?: TricksterName }): string {
  if (n.trickster) {
    return TRICKSTER_CLAIMS.find((t) => t.trickster === n.trickster)?.name ?? "Trickster";
  }
  const label = NINJA_KIND_LABEL[n.kind] ?? n.kind;
  return n.number ? `${label} ${n.number}` : label;
}

export function claimHouseLabel(claim: { house?: HouseName; rank?: number }): string {
  if (claim.house === "ronin") return "Ronin";
  if (claim.house && claim.rank) return `${HOUSE_NAME_LABEL[claim.house]} ${claim.rank}`;
  if (claim.house) return HOUSE_NAME_LABEL[claim.house] ?? claim.house;
  if (claim.rank) return String(claim.rank);
  return "";
}

export function claimIsEmpty(claim: { house?: HouseName; rank?: number; ninja?: unknown } | null): boolean {
  return !claim || (!claim.house && claim.rank == null && !claim.ninja);
}

export const NIGHT_ORDER: Array<"spy" | "mystic" | "trickster" | "blind_assassin" | "shinobi"> = [
  "spy",
  "mystic",
  "trickster",
  "blind_assassin",
  "shinobi",
];

export const STEP_LABEL: Record<string, string> = {
  spy: "Spy",
  mystic: "Mystic",
  trickster: "Trickster",
  blind_assassin: "Blind Assassin",
  shinobi: "Shinobi",
  mastermind: "Mastermind",
};

const KIND_ORDER = [
  "spy",
  "mystic",
  "trickster",
  "blind_assassin",
  "shinobi",
  "mirror_monk",
  "martyr",
  "mastermind",
];

export function activationRank(card: NinjaCard): number {
  const kind = KIND_ORDER.indexOf(card.kind);
  return (kind < 0 ? 90 : kind) * 10 + (card.number || 0);
}

export function sortByActivation(cards: NinjaCard[]): NinjaCard[] {
  return [...cards].sort((a, b) => activationRank(a) - activationRank(b) || a.name.localeCompare(b.name));
}

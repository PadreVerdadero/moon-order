export type HouseName = "crane" | "lotus" | "ronin";

export type NinjaKind =
  | "spy"
  | "mystic"
  | "trickster"
  | "blind_assassin"
  | "shinobi"
  | "mirror_monk"
  | "martyr"
  | "mastermind";

export type TricksterName =
  | "shapeshifter"
  | "gravedigger"
  | "troublemaker"
  | "spirit_merchant"
  | "thief"
  | "judge";

export type NightStep =
  | "spy"
  | "mystic"
  | "trickster"
  | "blind_assassin"
  | "shinobi"
  | "mastermind";

export type Phase =
  | "lobby"
  | "draft1"
  | "draft2"
  | "night"
  | "between_rounds"
  | "game_over";

export interface HouseCard {
  id: string;
  house: HouseName;
  rank: number | null;
}

export interface NinjaCard {
  id: string;
  kind: NinjaKind;
  number: number;
  name: string;
  trickster?: TricksterName;
  text: string;
}

export interface HonorToken {
  id: string;
  value: 2 | 3 | 4;
}

export interface SeatClaim {
  house?: HouseName;
  rank?: number;
  ninja?: NinjaClaim;
}

export interface NinjaClaim {
  kind: NinjaKind;
  number?: number;
  trickster?: TricksterName;
  name: string;
}

export interface SeatIntel {
  house?: HouseCard;
  houseStale?: boolean;
  ninja?: NinjaCard;
}

export interface PublicPlayer {
  id: string;
  name: string;
  connected: boolean;
  alive: boolean;
  isHost: boolean;
  puppet: boolean;
  ai: boolean;
  honorCount: number;
  played: NinjaCard[];
  held: NinjaCard[];
  revealedHouse: HouseCard | null;
  isYou: boolean;
  intel: SeatIntel | null;
  claim: SeatClaim | null;
}

export interface AdminSeat {
  id: string;
  name: string;
  puppet: boolean;
  ai: boolean;
  needsAction: boolean;
  promptTitle: string;
}

export type PromptKind =
  | "draft"
  | "play_or_pass"
  | "choose_player"
  | "choose_two_players"
  | "yes_no"
  | "gravedigger"
  | "merchant"
  | "react"
  | "ack"
  | "wait"
  | "start"
  | "next_round"
  | "play_again";

export interface Prompt {
  kind: PromptKind;
  title: string;
  body: string;
  cards?: NinjaCard[];
  queuedIds?: string[];
  players?: { id: string; name: string; disabled?: boolean }[];
  yesLabel?: string;
  noLabel?: string;
  merchant?: {
    house: HouseCard | null;
    token: HonorToken | null;
    yourTokens: HonorToken[];
    theirTokens: HonorToken[];
  };
}

export interface PrivatePeek {
  title: string;
  house?: HouseCard;
  ninja?: NinjaCard;
  token?: HonorToken;
  houses?: HouseCard[];
  fromIds?: string[];
}

export interface NightRecap {
  night: number;
  headline: string;
  how: string;
  outcome: string;
  youDrewHonor: boolean;
  winner: "crane" | "lotus" | "ronin" | "tie";
  byMastermind: boolean;
  roninAlso: boolean;
  mastermindId: string | null;
  seats: {
    id: string;
    name: string;
    alive: boolean;
    house: HouseCard | null;
    played: string[];
    held: string[];
    honorCount: number | null;
    points: number | null;
  }[];
  events: string[];
}

export interface TableFx {
  id: number;
  kind: "look" | "kill" | "strike" | "honor";
  fromId: string | null;
  toIds: string[];
  label?: string;
  cardKind?: string;
}

export interface TableFocus {
  actorId: string;
  targetIds: string[];
  verb: "look" | "strike" | "choose";
}

export interface ClientView {
  roomCode: string;
  phase: Phase;
  nightStep: NightStep | null;
  round: number;
  youId: string;
  youName: string;
  isHost: boolean;
  players: PublicPlayer[];
  yourHouse: HouseCard | null;
  canLookAtHouse: boolean;
  yourHand: NinjaCard[];
  yourHonor: HonorToken[];
  yourPoints: number;
  draftHand: NinjaCard[];
  prompt: Prompt | null;
  peek: PrivatePeek | null;
  log: string[];
  chat: { id: string; from: string; text: string }[];
  winners: { name: string; points: number }[] | null;
  minPlayers: number;
  maxPlayers: number;
  isAdmin: boolean;
  adminSeats: AdminSeat[];
  recap: NightRecap | null;
  scoresRevealed: boolean;
  tableFx: TableFx | null;
  focus: TableFocus | null;
}

export type ClientMessage =
  | { type: "create_room"; name: string }
  | { type: "join_room"; code: string; name: string; playerId?: string }
  | { type: "add_puppets"; count?: number; fillTo?: number; ai?: boolean }
  | { type: "remove_puppet"; playerId: string }
  | { type: "control"; playerId: string }
  | { type: "start_game" }
  | { type: "draft_pick"; cardId: string }
  | { type: "play_card"; cardId: string }
  | { type: "pass" }
  | { type: "choose_player"; playerId: string }
  | { type: "choose_two"; playerIds: [string, string] }
  | { type: "yes_no"; yes: boolean }
  | { type: "gravedigger"; cardId: string; playNow: boolean }
  | { type: "merchant"; swap: boolean; giveId?: string; takeId?: string }
  | { type: "react"; cardId: string | null }
  | { type: "ack" }
  | { type: "chat"; text: string }
  | { type: "next_round" }
  | { type: "play_again" }
  | { type: "set_claim"; playerId: string; claim: SeatClaim | null };

export type ServerMessage =
  | { type: "welcome"; playerId: string; roomCode: string }
  | { type: "view"; view: ClientView }
  | { type: "error"; message: string };

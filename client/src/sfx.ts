export type SfxKind =
  | "click"
  | "draft"
  | "phase"
  | "spy"
  | "mystic"
  | "trickster"
  | "assassin"
  | "shinobi"
  | "kill"
  | "react"
  | "honor"
  | "peek"
  | "swap"
  | "start"
  | "victory"
  | "chat";

const MUTE_KEY = "notn-mute";

let ctx: AudioContext | null = null;
let muted = localStorage.getItem(MUTE_KEY) === "1";

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean) {
  muted = value;
  localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  if (!value) unlock();
}

export function unlock() {
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
}

function now(): number {
  unlock();
  return ctx!.currentTime;
}

function osc(
  freq: number,
  dur: number,
  type: OscillatorType,
  peak = 0.09,
  slide?: number,
  delay = 0,
) {
  if (!ctx || muted) return;
  const t = now() + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.018);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, peak = 0.05, highpass = 800) {
  if (!ctx || muted) return;
  const t = now();
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = highpass;
  const g = ctx.createGain();
  g.gain.setValueAtTime(peak, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(g).connect(ctx.destination);
  src.start(t);
}

export function play(kind: SfxKind) {
  if (muted) return;
  unlock();
  switch (kind) {
    case "click":
      osc(920, 0.05, "square", 0.04);
      break;
    case "draft":
      osc(480, 0.08, "triangle", 0.07);
      osc(720, 0.1, "triangle", 0.04, undefined, 0.04);
      break;
    case "phase":
      osc(140, 0.22, "sine", 0.1);
      osc(220, 0.18, "triangle", 0.05, undefined, 0.05);
      break;
    case "spy":
      noise(0.18, 0.04, 1200);
      osc(880, 0.25, "sine", 0.06, 1400);
      break;
    case "mystic":
      osc(523, 0.22, "sine", 0.07);
      osc(659, 0.28, "sine", 0.06, undefined, 0.08);
      osc(784, 0.35, "triangle", 0.04, undefined, 0.16);
      break;
    case "trickster":
      osc(300, 0.2, "sawtooth", 0.045, 520);
      osc(520, 0.16, "square", 0.03, 240, 0.08);
      break;
    case "assassin":
      osc(90, 0.16, "sawtooth", 0.1, 50);
      noise(0.08, 0.05, 400);
      break;
    case "shinobi":
      noise(0.2, 0.035, 1800);
      osc(210, 0.2, "triangle", 0.07, 90);
      break;
    case "kill":
      osc(70, 0.28, "sawtooth", 0.12, 40);
      osc(420, 0.08, "square", 0.06);
      noise(0.12, 0.06, 300);
      break;
    case "react":
      osc(640, 0.12, "square", 0.07, 980);
      osc(320, 0.2, "triangle", 0.06, undefined, 0.06);
      break;
    case "honor":
      osc(784, 0.18, "sine", 0.08);
      osc(1046, 0.28, "sine", 0.07, undefined, 0.07);
      break;
    case "peek":
      noise(0.14, 0.045, 900);
      osc(640, 0.16, "sine", 0.05);
      break;
    case "swap":
      osc(400, 0.15, "triangle", 0.06, 700);
      osc(700, 0.15, "triangle", 0.05, 380, 0.08);
      break;
    case "start":
      osc(110, 0.35, "sine", 0.12);
      osc(165, 0.3, "triangle", 0.07, undefined, 0.08);
      osc(220, 0.4, "sine", 0.05, undefined, 0.16);
      break;
    case "victory":
      osc(523, 0.2, "triangle", 0.08);
      osc(659, 0.22, "triangle", 0.08, undefined, 0.12);
      osc(784, 0.28, "triangle", 0.09, undefined, 0.24);
      osc(1046, 0.45, "sine", 0.08, undefined, 0.38);
      break;
    case "chat":
      osc(660, 0.06, "sine", 0.035);
      break;
  }
}

export function sfxForCard(kind: string): SfxKind {
  if (kind === "spy") return "spy";
  if (kind === "mystic") return "mystic";
  if (kind === "trickster") return "trickster";
  if (kind === "blind_assassin") return "assassin";
  if (kind === "shinobi") return "shinobi";
  if (kind === "mirror_monk" || kind === "martyr") return "react";
  if (kind === "mastermind") return "mystic";
  return "click";
}

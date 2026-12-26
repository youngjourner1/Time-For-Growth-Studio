/**
 * Cinematic looks and storytelling rules adapted from Moh4696/cinematic-skill
 * (https://github.com/Moh4696/cinematic-skill — MIT License).
 */
export type CinematicLookId =
  | "wall"
  | "slate"
  | "studio"
  | "charcoal"
  | "blueprint"
  | "paper"
  | "night";

export type CinematicLook = {
  id: CinematicLookId;
  name: string;
  bestFor: string;
  imageGrade: "bw" | "sepia" | "natural";
  typicalItems: string[];
  colorGrade: {
    preset: string;
    brightness: number;
    contrast: number;
    saturation: number;
    warmth: number;
  };
  captionStyle: "gold" | "box" | "plain";
  accentHex: string;
};

export const CINEMATIC_LOOKS: CinematicLook[] = [
  {
    id: "wall",
    name: "Evidence Wall",
    bestFor: "History, true crime, investigation",
    imageGrade: "bw",
    typicalItems: ["Prints", "Torn clippings", "Stamps", "Red string"],
    colorGrade: { preset: "Evidence Wall", brightness: 94, contrast: 120, saturation: 28, warmth: 16 },
    captionStyle: "gold",
    accentHex: "#f59e0b",
  },
  {
    id: "slate",
    name: "Dark Slate",
    bestFor: "Documentaries, mystery, essays",
    imageGrade: "bw",
    typicalItems: ["Archive photos", "Type blocks", "Spotlight"],
    colorGrade: { preset: "Dark Slate", brightness: 90, contrast: 124, saturation: 35, warmth: -10 },
    captionStyle: "box",
    accentHex: "#94a3b8",
  },
  {
    id: "studio",
    name: "Light Studio",
    bestFor: "Product launch, brand & founder stories",
    imageGrade: "natural",
    typicalItems: ["Clean cards", "Big numbers", "Counters", "Arrows"],
    colorGrade: { preset: "Light Studio", brightness: 108, contrast: 106, saturation: 105, warmth: -2 },
    captionStyle: "box",
    accentHex: "#3b82f6",
  },
  {
    id: "charcoal",
    name: "Charcoal",
    bestFor: "Executive briefings, founder deep-dives",
    imageGrade: "natural",
    typicalItems: ["Cards", "Counters", "Clean callouts"],
    colorGrade: { preset: "Charcoal", brightness: 96, contrast: 114, saturation: 88, warmth: 0 },
    captionStyle: "gold",
    accentHex: "#eab308",
  },
  {
    id: "blueprint",
    name: "Blueprint",
    bestFor: "Science, engineering, how it works",
    imageGrade: "natural",
    typicalItems: ["Diagrams", "Counters", "Pen marks", "Maps"],
    colorGrade: { preset: "Blueprint", brightness: 98, contrast: 115, saturation: 110, warmth: -22 },
    captionStyle: "box",
    accentHex: "#38bdf8",
  },
  {
    id: "paper",
    name: "Warm Paper",
    bestFor: "Literature, psychology, storytelling",
    imageGrade: "sepia",
    typicalItems: ["Typeset quotes", "Highlighter swipes", "Pen circles"],
    colorGrade: { preset: "Warm Paper", brightness: 102, contrast: 104, saturation: 82, warmth: 24 },
    captionStyle: "gold",
    accentHex: "#d97706",
  },
  {
    id: "night",
    name: "Night Space",
    bestFor: "Tech, space, trailers, future forecasts",
    imageGrade: "natural",
    typicalItems: ["Big type", "Counters", "Routes", "Glow cards"],
    colorGrade: { preset: "Night Space", brightness: 88, contrast: 128, saturation: 120, warmth: -16 },
    captionStyle: "plain",
    accentHex: "#818cf8",
  },
];

export const CINEMATIC_STORY_RULES = [
  "One hero per line: keep the spotlight on a single visual focus for every narration beat.",
  "Hits land on the spoken word: trigger stamps, callouts, and numbers right on the key word.",
  "Show a phrase one way: either big typed text on screen or a real document quote, never both.",
  "Time moves forward after the cold open: use one bridge line, then stay strictly chronological.",
  "Phone-readable type: keep on-screen labels large, condensed, and scannable in one second.",
  "Less is more: dim previous items and fade connecting lines after their beat finishes.",
  "Strict provenance: credit real archive photos and never present AI stills as documentary evidence.",
] as const;

export const CINEMATIC_SKILL_INSTALL_CMD = "npx skills add Moh4696/cinematic-skill";

export type RenderVisualFinish =
  | "standard"
  | "minimal_crisp"
  | "warm_paper"
  | "retro_tv"
  | "survival_noir";

export interface VisualStylePreset {
  id: string;
  name: string;
  badge: string;
  shortDescription: string;
  goodFor: string;
  promptGuide: string;
  negativePromptAdditions: string;
  renderFinish: RenderVisualFinish;
}

export const VISUAL_STYLE_PRESETS: VisualStylePreset[] = [
  {
    id: "minimal-line-art",
    name: "Minimal Line Art",
    badge: "B1",
    shortDescription: "Simple ink drawings on a clean off-white canvas with bold visual metaphors.",
    goodFor: "Educational explainers, psychology, self-improvement, productivity",
    promptGuide:
      "Minimalist 2D hand-drawn storytelling illustration, clean smooth black ink outlines, clean off-white paper canvas (#FDFDFC), uncluttered composition, expressive character silhouette, subtle spot shading",
    negativePromptAdditions: "photorealistic, 3D render, cluttered background, neon gradients, watermark",
    renderFinish: "minimal_crisp",
  },
  {
    id: "colorful-handdrawn",
    name: "Colorful Hand-Drawn",
    badge: "B2",
    shortDescription: "Warm cream backgrounds, fine ink lines, and expressive pastel storybook color.",
    goodFor: "Habits, sleep, everyday psychology, lifestyle storytelling",
    promptGuide:
      "Warm colorful 2D hand-drawn illustration, fine ink outlines, cozy cream-toned paper backdrop (#F4F0E5), soft muted pastel accents, charming everyday environments, gentle editorial book feel",
    negativePromptAdditions: "photorealistic, harsh neon, sterile 3D, dark horror shadows, watermark",
    renderFinish: "warm_paper",
  },
  {
    id: "retro-tv",
    name: "Retro TV & Midnight Facts",
    badge: "B3",
    shortDescription: "Dark moody screens, glowing chalk/neon outlines, and subtle CRT broadcast glow.",
    goodFor: "Curious facts, animal behavior, space, late-night mysteries",
    promptGuide:
      "Moody dark slate studio backdrop (#111316), crisp luminous chalk-white and electric cyan/amber accents, vintage cathode-ray educational broadcast aesthetic, dramatic spotlighting, high contrast silhouettes",
    negativePromptAdditions: "bright white background, cheerful pastel, photorealistic stock photo, watermark",
    renderFinish: "retro_tv",
  },
  {
    id: "survival-thriller",
    name: "Survival & Mystery Noir",
    badge: "B4",
    shortDescription: "Stark dramatic light and shadow turning ordinary spaces into high-stakes tension.",
    goodFor: "Survival rules, urban legends, true stories, high-stakes explainers",
    promptGuide:
      "Graphic novel noir 2D illustration, stark chiaroscuro lighting, deep charcoal shadows, selective warm amber or crimson emergency highlights, tense cinematic framing, atmospheric dust and depth",
    negativePromptAdditions: "cheerful cartoon, bright pastel, flat clip-art, photorealistic selfie, watermark",
    renderFinish: "survival_noir",
  },
  {
    id: "avatar-explainer",
    name: "Avatar Explainer",
    badge: "B5",
    shortDescription: "A recurring illustrated host anchored on stage beside bold visual metaphors.",
    goodFor: "Host-led explainers, business breakdowns, tech, pop culture",
    promptGuide:
      "Clean modern 2D editorial vector-ink illustration, recurring expressive host character positioned clearly in frame beside large visual metaphor props or diagrams, clean studio backdrop, crisp outlines",
    negativePromptAdditions: "photorealistic, crowded crowd scenes, tiny unreadable text, watermark",
    renderFinish: "standard",
  },
  {
    id: "meme-story",
    name: "Dynamic Meme Story",
    badge: "B6",
    shortDescription: "Exaggerated expressions, snappy comedic framing, and chaotic visual punchlines.",
    goodFor: "Strange history, internet stories, scam breakdowns, comedy commentary",
    promptGuide:
      "Expressive comedic 2D cartoon storytelling art, exaggerated facial reactions, bold dynamic poses, punchy comic-strip framing, lively props, vibrant high-readability colors",
    negativePromptAdditions: "stiff corporate clip-art, photorealistic, muted boring gray, watermark",
    renderFinish: "standard",
  },
  {
    id: "pixel-theater",
    name: "Pixel Theater",
    badge: "B7",
    shortDescription: "Crisp 16-bit pixel art characters acting inside nostalgic game-inspired stages.",
    goodFor: "Gaming lore, life-as-a-game fables, coding, dark comedy",
    promptGuide:
      "Detailed 16-bit pixel art scene, crisp pixel grid geometry, expressive retro RPG character sprites, atmospheric parallax diorama environment, cohesive palette, nostalgic indie game cinematography",
    negativePromptAdditions: "smooth vector curves, blurry airbrush, photorealistic, 3D CGI, watermark",
    renderFinish: "retro_tv",
  },
  {
    id: "greek-mythology",
    name: "Mythic Painted Story",
    badge: "B8",
    shortDescription: "Warm golden light, painted mythic worlds, and monumental heroic framing.",
    goodFor: "History, mythology, philosophy, epics about power and fate",
    promptGuide:
      "Hand-painted 2D mythic animation keyframe, warm golden-hour Mediterranean light, ancient stone temples and dramatic skies, expressive classical character silhouettes, rich painterly textures",
    negativePromptAdditions: "modern smartphones, neon sci-fi, cheap plastic 3D, watermark",
    renderFinish: "warm_paper",
  },
];

export function findVisualStylePreset(idOrName?: string | null): VisualStylePreset | undefined {
  if (!idOrName) return undefined;
  const q = idOrName.trim().toLowerCase();
  return VISUAL_STYLE_PRESETS.find(
    (p) => p.id === q || p.badge.toLowerCase() === q || p.name.toLowerCase() === q,
  );
}

export function inferRenderFinish(visualStyle?: string | null, presetId?: string | null): RenderVisualFinish {
  const byId = findVisualStylePreset(presetId);
  if (byId) return byId.renderFinish;
  const text = (visualStyle ?? "").toLowerCase();
  if (!text) return "standard";
  if (text.includes("retro tv") || text.includes("crt") || text.includes("pixel") || text.includes("scanline")) {
    return "retro_tv";
  }
  if (text.includes("noir") || text.includes("thriller") || text.includes("survival") || text.includes("chiaroscuro")) {
    return "survival_noir";
  }
  if (text.includes("minimal") || text.includes("line art") || text.includes("off-white") || text.includes("hand-drawn")) {
    return "minimal_crisp";
  }
  if (text.includes("warm") || text.includes("myth") || text.includes("golden") || text.includes("cream") || text.includes("pastel")) {
    return "warm_paper";
  }
  return "standard";
}

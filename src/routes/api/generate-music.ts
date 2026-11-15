import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { extractLyriaAudio } from "@/lib/music-generation";

const RequestBody = z.object({ projectId: z.string().uuid() });
const MAX_RESPONSE_BYTES = 28 * 1024 * 1024;

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

async function readJsonBodyLimited(request: Request, maxBytes: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("empty_request");

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RangeError("request_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const all = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(all));
}

async function readJsonResponseLimited(response: Response, maxBytes: number): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new RangeError("response_too_large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("empty_response");

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RangeError("response_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const all = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(all));
}

function describeProviderError(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "Gemini could not generate music. Check the Gemini key and try again.";
  }
  const error = (payload as Record<string, unknown>)["error"];
  if (error && typeof error === "object" && !Array.isArray(error)) {
    const message = (error as Record<string, unknown>)["message"];
    if (typeof message === "string" && message.length < 500) return `Gemini: ${message}`;
  }
  return "Gemini could not generate music. Check the Gemini key and try again.";
}

export const Route = createFileRoute("/api/generate-music")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const contentLength = request.headers.get("content-length");
        if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > 8_000)) {
          return jsonError("Request body is too large.", 413);
        }

        const authorization = request.headers.get("authorization") ?? "";
        const token = /^Bearer ([^\s,]+)$/.exec(authorization)?.[1];
        if (!token) return jsonError("Sign in before generating music.", 401);

        const supabaseUrl = process.env["SUPABASE_URL"];
        const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
        if (!supabaseUrl || !publishableKey) {
          return jsonError("Authentication is not configured on the server.", 503);
        }

        const authClient = createClient<Database>(supabaseUrl, publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: userData, error: userError } = await authClient.auth.getUser(token);
        const userId = userData?.user?.id;
        if (userError || typeof userId !== "string") {
          return jsonError("Your session is invalid or expired. Sign in again.", 401);
        }

        let body: unknown;
        try {
          body = await readJsonBodyLimited(request, 8_000);
        } catch (error) {
          if (error instanceof RangeError) return jsonError("Request body is too large.", 413);
          return jsonError("Request body must be valid JSON.", 400);
        }
        const parsed = RequestBody.safeParse(body);
        if (!parsed.success) return jsonError("A valid project is required.", 400);

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin;
        const { data: project, error: projectError } = await admin
          .from("projects")
          .select("id,user_id,title,topic")
          .eq("id", parsed.data.projectId)
          .maybeSingle();
        if (projectError) return jsonError("Could not load the requested project.", 500);
        if (!project || project.user_id !== userId) {
          return jsonError("That project was not found in your account.", 404);
        }

        const [{ data: settings, error: settingsError }, { data: scenes, error: scenesError }] =
          await Promise.all([
            admin.from("user_settings").select("prefs").eq("user_id", userId).maybeSingle(),
            admin
              .from("scenes")
              .select("narration")
              .eq("project_id", parsed.data.projectId)
              .order("scene_number"),
          ]);
        if (settingsError) return jsonError("Could not load your AI provider settings.", 500);
        if (scenesError) return jsonError("Could not load the project narration.", 500);

        const prefs =
          settings?.prefs && typeof settings.prefs === "object" && !Array.isArray(settings.prefs)
            ? (settings.prefs as Record<string, unknown>)
            : {};
        const savedKeys = Array.isArray(prefs["custom_ai_keys"]) ? prefs["custom_ai_keys"] : [];
        const geminiKey = savedKeys.find(
          (item): item is Record<string, unknown> =>
            Boolean(item) &&
            typeof item === "object" &&
            !Array.isArray(item) &&
            (item as Record<string, unknown>)["provider"] === "gemini" &&
            (item as Record<string, unknown>)["enabled"] !== false &&
            typeof (item as Record<string, unknown>)["apiKey"] === "string" &&
            Boolean(((item as Record<string, unknown>)["apiKey"] as string).trim()),
        );
        const apiKey = geminiKey?.["apiKey"];
        if (typeof apiKey !== "string" || !apiKey.trim()) {
          return jsonError("Add an enabled Gemini API key in Settings to generate music.", 503);
        }

        const minuteLimit = await admin.rpc("consume_api_rate_limit", {
          _user_id: userId,
          _action: "music_generation_minute",
          _limit: 3,
          _window_seconds: 60,
        });
        if (minuteLimit.error) {
          console.error("[generate-music] Persistent rate limiter is unavailable.");
          return jsonError("Music generation is temporarily unavailable.", 503);
        }
        if (minuteLimit.data !== true) {
          return jsonError(
            "Music generation rate limit reached. Wait a minute and try again.",
            429,
          );
        }
        const dayLimit = await admin.rpc("consume_api_rate_limit", {
          _user_id: userId,
          _action: "music_generation_day",
          _limit: 20,
          _window_seconds: 86_400,
        });
        if (dayLimit.error) {
          console.error("[generate-music] Daily rate limiter is unavailable.");
          return jsonError("Music generation is temporarily unavailable.", 503);
        }
        if (dayLimit.data !== true) {
          return jsonError("Your daily music generation limit has been reached.", 429);
        }

        const narration = (scenes ?? [])
          .map((scene: { narration?: string | null }) => scene.narration?.trim() ?? "")
          .filter(Boolean)
          .join(" ")
          .slice(0, 1_800);
        const topic = String(project.topic ?? project.title ?? "personal growth").slice(0, 240);
        const prompt = [
          "Create a 30-second instrumental background music clip for a YouTube video.",
          `Video topic: ${topic}.`,
          narration ? `Narration context: ${narration}` : "",
          "Mood: thoughtful, uplifting, cinematic and warm; gentle piano with subtle ambient textures and a light pulse.",
          "Instrumental only: no singing, vocals, lyrics, spoken words or sound effects.",
          "Keep it supportive and unobtrusive under spoken narration, with even dynamics and a clean, loop-friendly ending.",
          "Create original music; do not imitate a known song, artist, or soundtrack.",
        ]
          .filter(Boolean)
          .join("\n");

        let upstream: Response;
        try {
          upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Api-Revision": "2026-05-20",
              "x-goog-api-key": apiKey.trim(),
            },
            body: JSON.stringify({ model: "lyria-3-clip-preview", input: prompt }),
            signal: AbortSignal.timeout(240_000),
          });
        } catch {
          return jsonError(
            "Gemini could not be reached. Try generating the soundtrack again.",
            502,
          );
        }

        let payload: unknown;
        try {
          payload = await readJsonResponseLimited(upstream, MAX_RESPONSE_BYTES);
        } catch (error) {
          if (error instanceof RangeError) {
            return jsonError("The generated music response exceeded the size limit.", 502);
          }
          return jsonError("Gemini returned an invalid music response.", 502);
        }
        if (!upstream.ok) {
          return jsonError(describeProviderError(payload), upstream.status === 429 ? 429 : 502);
        }

        let generated;
        try {
          generated = extractLyriaAudio(payload);
        } catch (error) {
          return jsonError(
            error instanceof Error ? error.message : "Gemini returned invalid music audio.",
            502,
          );
        }

        const { error: usageError } = await admin.from("api_usage").insert({
          user_id: userId,
          project_id: parsed.data.projectId,
          kind: "music_generation",
          provider: "Google Gemini",
          model: "lyria-3-clip-preview",
          success: true,
        });
        if (usageError) console.error("[generate-music] Could not record generation usage.");

        const extension = generated.contentType === "audio/wav" ? "wav" : "mp3";
        return new Response(
          generated.audio.buffer.slice(
            generated.audio.byteOffset,
            generated.audio.byteOffset + generated.audio.byteLength,
          ) as ArrayBuffer,
          {
            headers: {
              "Content-Type": generated.contentType,
              "Content-Disposition": `inline; filename="ai-background-music.${extension}"`,
              "Cache-Control": "no-store",
              "X-Music-Duration-Seconds": "30",
            },
          },
        );
      },
    },
  },
});

# AI providers and short-form production

## Provider order

The writing pipeline tries user-saved custom keys first, then configured Gemini keys, configured OpenRouter models, and the optional local Ollama endpoint. The default OpenRouter model is `google/gemma-3-27b-it`, which may incur charges. Set `OPENROUTER_MODELS` to select other model slugs supported by your OpenRouter account. OpenAI is **not used automatically**: set `AI_ALLOW_PAID_FALLBACK=true` only if you explicitly want paid OpenAI fallback requests. The default is `false`; `AI_DISABLE_PAID_FALLBACK=true` is a kill switch that takes precedence. The app does not send requests to Lovable AI.

Configure `GEMINI_API_KEY` and/or `OPENROUTER_API_KEY` in the server environment. Gemini defaults to `gemini-3.8-flash`; override it with `GEMINI_MODEL` if needed. Configure `OPENAI_API_KEY` only if you accept OpenAI billing and have enabled paid fallback. Keep all provider keys server-side; never use `VITE_` or `NEXT_PUBLIC_` prefixes.

Custom provider keys saved in Settings are stored per user and loaded by the backend for both long-form and standalone-short generation. They are tried before server-configured providers, using each saved model ID; raw keys are not returned by the workspace settings endpoint. Gemini keys can select from Google's live content-generation catalog and be latency-tested. For a saved OpenRouter key, choose a text model from the live catalog (or enter its ID), test its latency, then save the model without re-entering the key. Tests send short requests and may use provider credits. Choose models explicitly marked free in the provider catalog if you want to avoid model charges. Availability and rate limits still depend on the provider account.

## OpenRouter image and voice generation

Settings lets you select an enabled saved OpenRouter key and an image-output model and an audio-output model. Image generation uses OpenRouter's Images API only; there is no Lovable fallback. The selected image model receives the project scene or thumbnail prompt, and generated images remain private project assets.

In the Render tab, **Generate with OpenRouter** reads the saved scene narration, streams audio from the selected audio-output model, stores the WAV privately with the project, and loads it into the render workflow. Choose one of the model-supported preset voices before generating. Image and audio generation may incur OpenRouter charges. Apply `drizzle/migrations/0005_generated_voiceover_audio.sql` after the existing migrations so the private asset bucket accepts generated WAV files.

OpenRouter's audio-output API offers preset voices, not voice cloning. Local reference-voice cloning would require a dedicated local TTS runtime reachable from the backend host; it is not included in this app yet. A local service on the developer's computer is not reachable from a remote hosted backend by default.

## AI video polish

The Render tab can generate a 30-second instrumental background track through Gemini's Lyria clip model using an enabled Gemini key saved in Settings. The generated clip is previewable before rendering and is looped, ducked under narration, and faded to the video duration. Music generation may incur Gemini charges and is rate-limited.

Audio cleanup, loudness balancing, music ducking, fades, and subtle image contrast/sharpness adjustments run locally through FFmpeg. Optional AI motion graphics asks the configured writing provider to select a few narration moments and create concise scene-specific callouts; the renderer animates and overlays them. These AI graphics requests may incur provider charges, so the option is user-controlled. New renders use unique output filenames and do not replace earlier exports.

### Ollama fallback

1. Install Ollama on the same computer or network as the backend.
2. Pull a compatible instruction model, for example `ollama pull qwen2.5:7b` (choose a model your hardware can run).
3. Configure `OLLAMA_BASE_URL=http://127.0.0.1:11434` and `OLLAMA_MODEL=qwen2.5:7b` in the backend environment.
4. Restart the backend and test a small generation.

`127.0.0.1` refers to the backend host, not the visitor's browser. If the website is hosted in a remote cloud, a local Ollama instance on your personal computer is not reachable from that cloud by default. To use local fallback in production, run the backend on the same host as Ollama or configure a secure private-network URL. Do not expose Ollama's port directly to the public internet.

Provider pricing, free availability, rate limits, and model access vary by account and can change. A free-tier key does not guarantee that every model is free or that requests will not be rate-limited. Check provider billing before enabling paid models or fallbacks.

## Three short-form packages per long-form project

After the long-form YouTube metadata stage, the pipeline creates exactly three short-form packages from the saved long-form script. Each package contains a standalone voiceover script, hook, CTA, title, description, hashtags, estimated duration, and 4-7 vertical scene prompts with negative prompts and camera-motion instructions. They are saved in the project's pipeline JSON and can be downloaded individually from the **Shorts** tab or included in the CapCut asset ZIP.

The project workflow can create scene images and voiceovers when the corresponding OpenRouter model is configured. The prompts are production instructions, not a guarantee that an external image model will preserve character identity perfectly.

If you edit the long-form script, dependent stages (including shorts) are invalidated and should be regenerated from the new script.

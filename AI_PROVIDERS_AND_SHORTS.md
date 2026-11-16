# AI providers and short-form production

## Provider order

The writing pipeline tries configured Groq models first, then Gemini, OpenRouter, other saved providers, and optional local Ollama. Each configured text provider is retried with exponential backoff for transient failures before the pipeline moves to the next provider. Groq defaults to `openai/gpt-oss-20b`; set `GROQ_MODEL=openai/gpt-oss-120b` for heavier tasks. OpenRouter defaults to `openrouter/free`, which selects an available free model and enables provider failover. Set `OPENROUTER_MODELS` to a comma-separated list of model slugs if you need to choose specific models. Requests include OpenRouter attribution headers; set `OPENROUTER_HTTP_REFERER` and `OPENROUTER_APP_TITLE` to your deployed site's URL and display name. Structured text requests use temperature 0.2 and an 8192-token output limit. OpenAI is **not used automatically**: set `AI_ALLOW_PAID_FALLBACK=true` only if you explicitly want paid OpenAI fallback requests. The default is `false`; `AI_DISABLE_PAID_FALLBACK=true` is a kill switch that takes precedence. The app does not send requests to Lovable AI.

Configure `GROQ_API_KEY`, `GEMINI_API_KEY`, and/or `OPENROUTER_API_KEY` in the server environment. Gemini defaults to `gemini-3.8-flash`; override it with `GEMINI_MODEL` if needed. Configure `OPENAI_API_KEY` only if you accept OpenAI billing and have enabled paid fallback. Keep all provider keys server-side; never use `VITE_` or `NEXT_PUBLIC_` prefixes.

Custom provider keys saved in Settings are stored per user and loaded by the backend for both long-form and standalone-short generation. They are tried before server-configured providers, using each saved model ID; raw keys are not returned by the workspace settings endpoint. Settings loads live model catalogs for saved Groq, Gemini, OpenRouter, OpenAI, DeepSeek, and Mistral keys. Custom/local endpoints remain manually configurable. Choose from the catalog or enter an ID manually, test its latency, then save the model without re-entering the key. Tests send short requests and may use provider credits. Catalogs may include models that are incompatible with a particular feature; a model ID does not guarantee support for every task. Choose models explicitly marked free if you want to avoid model charges. Availability and rate limits still depend on the provider account.

## Image, voice, and music generation

Settings lets you select an enabled saved OpenRouter or Gemini key for image generation and voiceover generation. Images use OpenRouter's Images API or Gemini's Interactions API; there is no Lovable fallback. The selected model receives the project scene or thumbnail prompt, and generated images remain private project assets.

In the Render tab, **Generate with Gemini** uses a selected Gemini TTS model and preset voice. **Generate with OpenRouter** uses a selected audio-output model and OpenRouter preset voice. Both read saved scene narration, run as server-side background tasks, store the generated audio privately with the project, and load it into the render workflow. Image and audio generation may incur provider charges. Apply `drizzle/migrations/0005_generated_voiceover_audio.sql` after the existing migrations so the private asset bucket accepts generated audio files.

Gemini TTS and OpenRouter audio generation offer preset voices, not voice cloning. A local reference-voice clone requires a separate local TTS runtime reachable from the backend host; it is not included in this app. A local service on the developer's computer is not reachable from a remote hosted backend by default.

## AI video polish

The Render tab can generate a 30-second instrumental background track through the selected Gemini Lyria model and saved Gemini key in Settings. The generated clip is previewable before rendering and is looped, ducked under narration, and faded to the video duration. Music generation may incur Gemini charges and is rate-limited.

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

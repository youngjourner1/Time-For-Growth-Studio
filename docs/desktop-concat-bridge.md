# Windows Concat desktop bridge

The Windows desktop host uses WebView2 for the Hub and embeds the actual Concat
window in the Render Video workspace. It does not replace Concat's editor or
timeline. `npm run dev` starts the existing Hub server and its single scheduler,
then launches the host. `npm run dev:web` remains the browser-only path. The
existing server-side production pipeline and FFmpeg renderer are unchanged.

## Editing workflow

1. In the desktop host, open a production's Render Video tab and create or select
   a Concat edit. Edit records are separate from production records, so one
   production can have multiple alternatives.
2. The Hub checks the signed-in user's access, resolves only private
   `generated-assets` references belonging to that production, and sends an
   asset manifest to the Windows host. The host downloads each asset through the
   authenticated Hub endpoint into that edit's local folder.
3. The host starts Concat's documented headless MCP API to create or open a
   native project, imports the staged assets, and confirms a native save. It
   then launches Concat with that project and parents the actual Concat window
   into the workspace.
4. The timeline source of truth is Concat's native `concat.json` project and
   media files under
   `%LOCALAPPDATA%\TimeForGrowth\ConcatEdits\<edit-id>`. The Hub database
   stores project/edit references, manifest metadata, state, and timestamps; it
   does not reconstruct the timeline.

The edit list and manifest require migration
`drizzle/migrations/0017_concat_edit_projects.sql`. Apply it to Supabase before
using this workflow.

`npm run dev` launches the local desktop workflow. The host can load a deployed
Hub URL with `dotnet run --project .\desktop-host\desktop-host.csproj -- --url
https://your-hub.example/`. This repository does not yet provide a signed
Windows installer or auto-updater.

## Save and export

Concat's documented API can confirm an explicit native `project_save` request.
The **Save native project** action uses Concat's `--mcp window` mode and records
`last_saved_at` only after Concat acknowledges the save. Enable **Settings >
Automation > Scripts and apps** in Concat for this window-connected API.

The integration cannot reliably detect every unsaved UI edit or infer that the
user pressed Concat's own Save command. Use the Hub save action when a confirmed
save timestamp is needed. A failure to connect to the documented save API is
shown; the Hub does not claim that save succeeded.

**Export to Hub** starts the native Concat export job through its documented
window API, polls the job status, uploads the finished MP4 to the private
`generated-assets` bucket using a short-lived signed URL, then registers it as
a production `media_assets` record. It uses Concat's active native timeline.
Enable the same Concat automation setting for this flow. The standard Concat
export UI remains available, but exports made there are not automatically
registered by the Hub. The Hub supports exports up to 5 GB; Supabase's project
plan and storage settings must also allow that object size.

## Recovery and limitations

- Each edit has an independent local folder. Reopening an edit reuses its
  native project and reimports the current authorized asset paths.
- If an asset is missing or outside private project storage, the Hub reports the
  issue and marks the edit for recovery instead of silently substituting media.
- A failed export leaves the native project and any local output in the edit
  folder. Retry from the Hub after resolving the reported failure.
- If Concat or the Hub closes unexpectedly, the native project remains on disk.
  Changes not saved by Concat or confirmed through the Hub save action may be
  lost. A project open in a detached Concat window must be closed before the
  headless setup can reopen its folder.
- The bridge requires Windows, the .NET 10 Windows Desktop Runtime, WebView2,
  and a separately installed Concat release with the MCP interface. Concat is
  not bundled or redistributed.
- Native child-window embedding is built but not verified on this machine
  against a real Concat installation. GPU rendering, DPI behavior, keyboard
  focus, native dialogs, and Concat lifecycle still require an interactive
  Windows test. A successful host build alone does not establish those runtime
  behaviors.

The bridge communicates with Concat through its documented MCP API and does not
link or copy Concat source code. Concat is licensed under AGPL-3.0-or-later;
review its current license and obtain legal advice before distributing a
combined product or modified Concat build.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const REPO = "youngjourner1/Time-For-Growth-Studio";
const ALLOWED_DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;

export type StudioUpdateCheckResult = {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  publishedAt: string | null;
  releaseNotes: string;
  error?: string;
};

function parseSemverParts(version: string): [number, number, number] {
  const clean = version.trim().replace(/^v/i, "").split("-")[0] ?? "0.0.0";
  const parts = clean.split(".").map((p) => {
    const n = parseInt(p, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function isNewerVersion(latest: string, current: string): boolean {
  const a = parseSemverParts(latest);
  const b = parseSemverParts(current);
  for (let i = 0; i < 3; i++) {
    if (a[i]! > b[i]!) return true;
    if (a[i]! < b[i]!) return false;
  }
  return false;
}

async function readCurrentVersion(): Promise<string> {
  try {
    const [{ default: fs }, { default: path }] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
    ]);
    const pkgPath = path.resolve(process.cwd(), "package.json");
    const raw = await fs.readFile(pkgPath, "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.version.trim().replace(/^v/i, "");
    }
  } catch {
    // Fallback below
  }
  return "1.4.0";
}

export const checkForStudioUpdates = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<StudioUpdateCheckResult> => {
    const currentVersion = await readCurrentVersion();
    const fallbackUrl = `https://github.com/${REPO}/releases`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "Time-For-Growth-Studio-Updater",
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        return {
          currentVersion,
          latestVersion: currentVersion,
          updateAvailable: false,
          releaseName: `v${currentVersion}`,
          releaseUrl: fallbackUrl,
          downloadUrl: null,
          assetName: null,
          publishedAt: null,
          releaseNotes: "",
          error: `GitHub returned HTTP ${res.status} while checking for updates.`,
        };
      }

      const rel = (await res.json()) as {
        tag_name?: string;
        name?: string;
        html_url?: string;
        published_at?: string;
        body?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };

      const latestTag = (rel.tag_name ?? `v${currentVersion}`).trim();
      const latestVersion = latestTag.replace(/^v/i, "");
      const winAsset = (rel.assets ?? []).find(
        (a) =>
          typeof a.name === "string" &&
          a.name.toLowerCase().endsWith("-win-x64.zip") &&
          typeof a.browser_download_url === "string" &&
          a.browser_download_url.startsWith(ALLOWED_DOWNLOAD_PREFIX),
      );

      return {
        currentVersion,
        latestVersion,
        updateAvailable: isNewerVersion(latestVersion, currentVersion),
        releaseName: rel.name || latestTag,
        releaseUrl: rel.html_url || fallbackUrl,
        downloadUrl: winAsset?.browser_download_url ?? null,
        assetName: winAsset?.name ?? null,
        publishedAt: rel.published_at ?? null,
        releaseNotes: (rel.body ?? "").slice(0, 1200),
      };
    } catch (err) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
        releaseName: `v${currentVersion}`,
        releaseUrl: fallbackUrl,
        downloadUrl: null,
        assetName: null,
        publishedAt: null,
        releaseNotes: "",
        error: err instanceof Error ? err.message : "Could not reach GitHub Releases.",
      };
    }
  });

export const applyStudioUpdateAndRestart = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        downloadUrl: z.string().url(),
        port: z.number().int().min(1024).max(65535).default(8080),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    if (process.platform !== "win32") {
      throw new Error("Automatic desktop self-update is currently supported on Windows only.");
    }
    if (!data.downloadUrl.startsWith(ALLOWED_DOWNLOAD_PREFIX)) {
      throw new Error("Update URL must come from the official Time-For-Growth-Studio GitHub Releases.");
    }

    const [{ spawn }, { default: fs }, { default: os }, { default: path }] = await Promise.all([
      import("node:child_process"),
      import("node:fs/promises"),
      import("node:os"),
      import("node:path"),
    ]);

    const appRoot = process.cwd();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tfg-update-"));
    const zipPath = path.join(tmpDir, "update.zip");
    const helperPath = path.join(tmpDir, "apply-update.ps1");

    const script = `
$ErrorActionPreference = "Stop"
$AppRoot = ${JSON.stringify(appRoot)}
$DownloadUrl = ${JSON.stringify(data.downloadUrl)}
$ZipPath = ${JSON.stringify(zipPath)}
$ExtractDir = ${JSON.stringify(path.join(tmpDir, "extracted"))}
$Port = ${data.port}

Start-Sleep -Seconds 2
Write-Host "Downloading Time-For-Growth-Studio update..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $DownloadUrl -OutFile $ZipPath -UseBasicParsing

Write-Host "Stopping running server on port $Port..." -ForegroundColor Yellow
Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2

New-Item -ItemType Directory -Force -Path $ExtractDir | Out-Null
Expand-Archive -Path $ZipPath -DestinationPath $ExtractDir -Force

# Preserve user .env and local node_modules while updating app files
Copy-Item -Path (Join-Path $ExtractDir "*") -Destination $AppRoot -Recurse -Force -Exclude ".env"

$Launcher = Join-Path $AppRoot "Start-TimeForGrowth-Studio.bat"
if (Test-Path $Launcher) {
  Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", $Launcher) -WorkingDirectory $AppRoot
}
`;
    await fs.writeFile(helperPath, script, "utf8");

    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", helperPath],
      { detached: true, stdio: "ignore", windowsHide: false },
    );
    child.unref();

    return {
      ok: true,
      message: "Update download started. The studio will close, install the update, and restart automatically.",
    };
  });

export const installDesktopShortcut = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    if (process.platform !== "win32") {
      throw new Error("Desktop shortcuts can only be auto-created on Windows.");
    }
    const [{ spawn }, { existsSync }, { default: path }] = await Promise.all([
      import("node:child_process"),
      import("node:fs"),
      import("node:path"),
    ]);
    const appRoot = process.cwd();
    const batPath = path.join(appRoot, "Start-TimeForGrowth-Studio.bat");
    if (!existsSync(batPath)) {
      throw new Error("Start-TimeForGrowth-Studio.bat was not found in the app folder.");
    }

    const ps = `
$WshShell = New-Object -ComObject WScript.Shell
$Targets = @(
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "Time-For-Growth-Studio.lnk"),
  (Join-Path ([Environment]::GetFolderPath("Programs")) "Time-For-Growth-Studio.lnk")
)
foreach ($Lnk in $Targets) {
  $Sc = $WshShell.CreateShortcut($Lnk)
  $Sc.TargetPath = ${JSON.stringify(batPath)}
  $Sc.WorkingDirectory = ${JSON.stringify(appRoot)}
  $Sc.Description = "Launch Time-For-Growth-Studio Desktop Host"
  $Sc.Save()
}
`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
        { stdio: "ignore", windowsHide: true },
      );
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(`Shortcut creation failed (exit ${code}).`)),
      );
    });

    return {
      ok: true,
      message: "Desktop and Start Menu shortcuts installed!",
    };
  });

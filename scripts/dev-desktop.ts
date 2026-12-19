import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

type ChildExit = { code: number | null; error?: Error };

const root = process.cwd();
const viteEntrypoint = resolve(root, "node_modules/vite/bin/vite.js");
const hostProject = resolve(root, "desktop-host/desktop-host.csproj");
const hubUrl = "http://127.0.0.1:8080/";
const vite = spawn(
  process.execPath,
  [viteEntrypoint, "dev", "--host", "127.0.0.1", "--port", "8080", "--strictPort"],
  { cwd: root, stdio: "inherit", windowsHide: true },
);

function waitForExit(child: ChildProcess): Promise<ChildExit> {
  return new Promise((resolveExit) => {
    child.once("error", (error) => resolveExit({ code: null, error }));
    child.once("exit", (code) => resolveExit({ code }));
  });
}

async function waitForHub(): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (vite.exitCode !== null) throw new Error("Vite exited before the Hub became available.");
    try {
      const response = await fetch(hubUrl);
      if (response.ok) return;
    } catch {
      // Vite is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  throw new Error("Timed out waiting for the local Hub server.");
}

async function main(): Promise<void> {
  const viteExit = waitForExit(vite);
  if (process.platform !== "win32" || !existsSync(hostProject)) {
    console.info("Windows desktop host unavailable; running the existing web development server.");
    await viteExit;
    return;
  }

  try {
    await waitForHub();
  } catch (error) {
    console.error(error);
    vite.kill();
    await viteExit;
    process.exitCode = 1;
    return;
  }

  const host = spawn("dotnet", ["run", "--project", hostProject, "--", "--url", hubUrl], {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
  });
  const hostExit = await waitForExit(host);

  if (hostExit.error || hostExit.code !== 0) {
    console.error(
      `Desktop host could not start${hostExit.error ? `: ${hostExit.error.message}` : ` (exit ${hostExit.code})`}.`,
    );
    console.info("The Hub web server is still running at http://127.0.0.1:8080/.");
    await viteExit;
    process.exitCode = 1;
    return;
  }

  vite.kill();
  await viteExit;
}

void main();

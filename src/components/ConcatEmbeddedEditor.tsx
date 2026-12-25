import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Film, Loader2, MonitorPlay, Plus, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  createConcatEditProject,
  getConcatEditAssetManifest,
  listConcatEditProjects,
  recordConcatEditSave,
  setConcatEditProjectStatus,
} from "@/lib/concat-edit.functions";

type DesktopMessage = {
  type: string;
  status?:
    | "connected"
    | "connecting"
    | "disconnected"
    | "error"
    | "saving"
    | "saved"
    | "save_error"
    | "exporting"
    | "exported"
    | "export_error";
  detail?: string;
  editId?: string;
  projectId?: string;
  requestId?: string;
};

type DesktopBridge = {
  postMessage: (message: unknown) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent) => void) => void;
  removeEventListener: (type: "message", listener: (event: MessageEvent) => void) => void;
};

type WindowWithWebView = Window & {
  chrome?: { webview?: DesktopBridge };
};

function getDesktopBridge(): DesktopBridge | null {
  return (window as WindowWithWebView).chrome?.webview ?? null;
}

function messageFromError(error: unknown): string {
  return error instanceof Error ? error.message : "The Concat edit operation failed.";
}

export function ConcatEmbeddedEditor({
  projectId,
  projectTitle,
  isShort,
}: {
  projectId: string;
  projectTitle: string;
  isShort: boolean;
}) {
  const editorBoundsRef = useRef<HTMLDivElement>(null);
  const [desktopBridge, setDesktopBridge] = useState<DesktopBridge | null>(null);
  const [selectedEditId, setSelectedEditId] = useState("");
  const [connectedEditId, setConnectedEditId] = useState("");
  const [newEditName, setNewEditName] = useState("");
  const [status, setStatus] = useState<"disconnected" | "connecting" | "connected" | "error">(
    "disconnected",
  );
  const [errorMessage, setErrorMessage] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [assetIssues, setAssetIssues] = useState<
    Array<{ id: string; kind: string; reason: string }>
  >([]);
  const [isCreating, setIsCreating] = useState(false);

  const loadEdits = useServerFn(listConcatEditProjects);
  const createEdit = useServerFn(createConcatEditProject);
  const loadAssetManifest = useServerFn(getConcatEditAssetManifest);
  const updateEditStatus = useServerFn(setConcatEditProjectStatus);
  const recordEditSave = useServerFn(recordConcatEditSave);
  const {
    data: edits,
    error: editsError,
    isLoading: isLoadingEdits,
    refetch: refetchEdits,
  } = useQuery({
    queryKey: ["concat-edit-projects", projectId],
    queryFn: () => loadEdits({ data: { projectId } }),
  });

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;

    setDesktopBridge(bridge);
    const onMessage = (event: MessageEvent<DesktopMessage>) => {
      const message = event.data;
      if (message?.type === "concat-auth-request" && message.requestId) {
        void supabase.auth
          .getSession()
          .then(({ data, error }) => {
            bridge.postMessage({
              type: "concat-auth-response",
              requestId: message.requestId,
              accessToken: error ? "" : (data.session?.access_token ?? ""),
            });
          })
          .catch(() => {
            bridge.postMessage({
              type: "concat-auth-response",
              requestId: message.requestId,
              accessToken: "",
            });
          });
        return;
      }
      if (message?.type !== "concat-status") return;
      if (message.status === "disconnected" && message.editId === connectedEditId) {
        setConnectedEditId("");
        if (message.editId === selectedEditId && status !== "connecting") {
          setStatus("disconnected");
        }
        return;
      }
      if (message.status === "connected" && message.editId) {
        setConnectedEditId(message.editId);
      }
      if (message.editId && message.editId !== selectedEditId) return;
      if (message.status === "saving") {
        setSaveNotice(message.detail ?? "Saving native Concat project…");
        return;
      }
      if (message.status === "save_error") {
        setSaveNotice("");
        setErrorMessage(message.detail ?? "Concat could not confirm the save.");
        return;
      }
      if (message.status === "saved") {
        setStatus("connected");
        setErrorMessage("");
        setSaveNotice(message.detail ?? "Native Concat project save confirmed.");
        if (message.editId) {
          void recordEditSave({ data: { id: message.editId, projectId } })
            .then(() => refetchEdits())
            .catch((error: unknown) => setErrorMessage(messageFromError(error)));
        }
        return;
      }
      if (message.status === "exporting") {
        setStatus("connected");
        setIsExporting(true);
        setExportNotice(message.detail ?? "Concat is exporting the native timeline…");
        return;
      }
      if (message.status === "exported") {
        setStatus("connected");
        setIsExporting(false);
        setErrorMessage("");
        setExportNotice(message.detail ?? "Concat export registered in the production.");
        void refetchEdits();
        return;
      }
      if (message.status === "export_error") {
        setStatus("connected");
        setIsExporting(false);
        setExportNotice("");
        setErrorMessage(message.detail ?? "Concat export failed.");
        return;
      }
      setStatus(message.status ?? "disconnected");
      setErrorMessage(message.detail ?? "");

      if (message.status === "connected" && message.editId) {
        void updateEditStatus({
          data: { id: message.editId, projectId, status: "ready" },
        })
          .then((result) => {
            setAssetIssues(result.issues);
            return refetchEdits();
          })
          .catch((error: unknown) => {
            setStatus("error");
            setErrorMessage(messageFromError(error));
          });
      } else if (message.status === "error" && message.editId) {
        void updateEditStatus({
          data: { id: message.editId, projectId, status: "recovery_required" },
        })
          .then(() => refetchEdits())
          .catch((error: unknown) => setErrorMessage(messageFromError(error)));
      }
    };
    bridge.addEventListener("message", onMessage);

    const updateBounds = () => {
      const bounds = editorBoundsRef.current?.getBoundingClientRect();
      if (!bounds) return;
      bridge.postMessage({
        type: "concat-layout",
        x: bounds.left,
        y: bounds.top,
        width: bounds.width,
        height: bounds.height,
        scale: window.devicePixelRatio || 1,
      });
    };
    const observer = new ResizeObserver(updateBounds);
    if (editorBoundsRef.current) observer.observe(editorBoundsRef.current);
    window.addEventListener("resize", updateBounds);
    window.addEventListener("scroll", updateBounds, true);
    updateBounds();

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateBounds);
      window.removeEventListener("scroll", updateBounds, true);
      bridge.removeEventListener("message", onMessage);
      bridge.postMessage({ type: "concat-hide" });
    };
  }, [
    connectedEditId,
    projectId,
    recordEditSave,
    refetchEdits,
    selectedEditId,
    status,
    updateEditStatus,
  ]);

  useEffect(() => {
    if (edits?.length && !edits.some((edit) => edit.id === selectedEditId)) {
      setSelectedEditId(edits[edits.length - 1]?.id ?? "");
    }
  }, [edits, selectedEditId]);

  if (!desktopBridge) {
    return (
      <section className="overflow-hidden rounded-xl border border-primary/30 bg-card p-5">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
          <MonitorPlay className="h-5 w-5 text-primary" />
          Edit in Concat
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The actual Concat interface is available through the Windows Time-For-Growth-Studio host, not
          in a regular browser tab.
        </p>
        <div className="mt-4 rounded-md border border-border bg-muted/30 p-4 text-sm">
          <p className="font-semibold">Open the Windows desktop host</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>Keep the Hub server running.</li>
            <li>
              Run <code>npm run dev</code> in this project, or launch the desktop host executable.
            </li>
            <li>Sign in in the desktop Hub window, open this project, then choose Render Video.</li>
            <li>Create or select an edit and choose Open selected edit.</li>
          </ol>
        </div>
      </section>
    );
  }

  const selectedEdit = edits?.find((edit) => edit.id === selectedEditId);
  const editorMatchesSelection = Boolean(selectedEdit && connectedEditId === selectedEdit.id);
  const isBusy = isCreating || status === "connecting" || isExporting;

  const createProject = async () => {
    setIsCreating(true);
    setErrorMessage("");
    try {
      const name = newEditName.trim() || `${projectTitle} - Edit ${(edits?.length ?? 0) + 1}`;
      const edit = await createEdit({ data: { projectId, name } });
      setNewEditName("");
      setSelectedEditId(edit.id);
      await refetchEdits();
    } catch (error) {
      setErrorMessage(messageFromError(error));
    } finally {
      setIsCreating(false);
    }
  };

  const openSelectedEdit = async () => {
    if (!desktopBridge || !selectedEdit) return;
    setStatus("connecting");
    setErrorMessage("");
    setSaveNotice("");
    setExportNotice("");
    setAssetIssues([]);
    try {
      const { data: session, error: sessionError } = await supabase.auth.getSession();
      if (sessionError)
        throw new Error(`Could not verify the sign-in session: ${sessionError.message}`);
      const accessToken = session.session?.access_token;
      if (!accessToken) throw new Error("Sign in again before opening a Concat edit.");

      await updateEditStatus({
        data: { id: selectedEdit.id, projectId, status: "preparing" },
      });
      const manifest = await loadAssetManifest({
        data: { id: selectedEdit.id, projectId },
      });
      setAssetIssues(manifest.issues);
      desktopBridge.postMessage({
        type: "prepare-concat",
        projectId,
        editId: selectedEdit.id,
        editName: selectedEdit.name,
        accessToken,
        isShort,
        assets: manifest.assets,
      });
    } catch (error) {
      setStatus("error");
      setErrorMessage(messageFromError(error));
    }
  };

  const closeEditor = () => {
    desktopBridge?.postMessage({ type: "concat-close" });
  };

  const saveNativeProject = () => {
    setSaveNotice("Requesting save confirmation from Concat…");
    setErrorMessage("");
    desktopBridge?.postMessage({ type: "concat-save" });
  };

  const exportNativeProject = async () => {
    if (!selectedEdit) return;
    setErrorMessage("");
    setExportNotice("Preparing Concat's native export…");
    setIsExporting(true);
    try {
      const { data: session, error: sessionError } = await supabase.auth.getSession();
      if (sessionError)
        throw new Error(`Could not verify the sign-in session: ${sessionError.message}`);
      const accessToken = session.session?.access_token;
      if (!accessToken) {
        throw new Error("Sign in again before exporting to the production.");
      }
      desktopBridge?.postMessage({
        type: "concat-export",
        projectId,
        editId: selectedEdit.id,
        accessToken,
      });
    } catch (error) {
      setIsExporting(false);
      setExportNotice("");
      setErrorMessage(messageFromError(error));
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-primary/30 bg-card">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border p-5">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <Film className="h-5 w-5 text-primary" />
            Edit in Concat
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Native Concat projects stay separate from production data. Each edit gets its own
            project and a private local copy of the production assets.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="New edit name"
            maxLength={120}
            value={newEditName}
            onChange={(event) => setNewEditName(event.target.value)}
            placeholder={`${projectTitle} - Edit ${(edits?.length ?? 0) + 1}`}
            disabled={isBusy}
            className="w-52 rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          <select
            aria-label="Select a Concat edit"
            value={selectedEditId}
            onChange={(event) => setSelectedEditId(event.target.value)}
            disabled={isLoadingEdits || !edits?.length || isBusy}
            className="max-w-64 rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            {!edits?.length && <option value="">Create an edit project</option>}
            {edits?.map((edit) => (
              <option key={edit.id} value={edit.id}>
                {edit.name}
                {edit.status === "recovery_required" ? " (recovery needed)" : ""}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void createProject()}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60"
          >
            {isCreating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            New edit
          </button>
          <button
            type="button"
            onClick={() => void openSelectedEdit()}
            disabled={!selectedEdit || isBusy}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {status === "connecting" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <MonitorPlay className="h-4 w-4" />
            )}
            {editorMatchesSelection ? "Reconnect editor" : "Open selected edit"}
          </button>
          {status === "connected" && editorMatchesSelection && (
            <>
              <button
                type="button"
                onClick={saveNativeProject}
                disabled={isExporting}
                className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted"
              >
                Save native project
              </button>
              <button
                type="button"
                onClick={() => void exportNativeProject()}
                disabled={isExporting}
                className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60"
              >
                {isExporting && <Loader2 className="h-4 w-4 animate-spin" />}
                Export to Hub
              </button>
              <button
                type="button"
                onClick={closeEditor}
                disabled={isExporting}
                className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted"
              >
                <X className="h-4 w-4" />
                Close editor
              </button>
            </>
          )}
        </div>
      </div>

      {selectedEdit && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-5 py-3 text-xs text-muted-foreground">
          <span>Selected edit: {selectedEdit.name}</span>
          {connectedEditId && (
            <span>
              Native editor:{" "}
              {edits?.find((edit) => edit.id === connectedEditId)?.name ?? "another edit"}
            </span>
          )}
          <span>Project status: {selectedEdit.status.replaceAll("_", " ")}</span>
          {selectedEdit.last_saved_at && (
            <span>Last saved: {new Date(selectedEdit.last_saved_at).toLocaleString()}</span>
          )}
          {isLoadingEdits && <span>Loading edit projects…</span>}
        </div>
      )}

      {status === "connected" && selectedEdit && !editorMatchesSelection && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-3 text-sm text-amber-700 dark:text-amber-300">
          Concat is open on another edit. Open the selected edit to switch; Concat will ask whether
          to save or discard the current project.
        </div>
      )}

      {(errorMessage || editsError) && (
        <div className="flex items-start gap-2 border-b border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMessage || messageFromError(editsError)}</span>
        </div>
      )}

      {saveNotice && (
        <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-5 py-3 text-sm text-emerald-700 dark:text-emerald-300">
          {saveNotice}
        </div>
      )}

      {exportNotice && (
        <div className="border-b border-primary/30 bg-primary/5 px-5 py-3 text-sm text-foreground">
          {exportNotice}
        </div>
      )}

      {assetIssues.length > 0 && (
        <div className="border-b border-amber-500/30 bg-amber-500/10 px-5 py-3 text-sm text-amber-700 dark:text-amber-300">
          Some production assets could not be staged. The edit is kept for recovery; check the
          production storage references before continuing.
          <ul className="mt-2 list-inside list-disc text-xs">
            {assetIssues.map((issue) => (
              <li key={`${issue.kind}-${issue.id}`}>{issue.reason}</li>
            ))}
          </ul>
        </div>
      )}

      <div
        ref={editorBoundsRef}
        className="relative min-h-[520px] overflow-hidden bg-muted/40"
        aria-label="Embedded Concat editor region"
      >
        {status !== "connected" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
            <MonitorPlay className="h-10 w-10 opacity-50" />
            {status === "connecting" ? (
              <span>
                Staging authorized production assets and preparing the native Concat project…
              </span>
            ) : (
              <span>Select or create an edit project, then open Concat in this workspace.</span>
            )}
          </div>
        )}
      </div>

      <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
        The existing FFmpeg renderer remains available below. Concat edits are stored on this
        Windows device. Enable Concat&apos;s Settings &gt; Automation &gt; Scripts and apps for
        Hub-confirmed saves and exports; the Hub does not detect every unsaved change made inside
        Concat.
      </p>
    </section>
  );
}

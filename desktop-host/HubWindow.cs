using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TimeForGrowth.Desktop;

internal sealed class HubWindow : Form
{
    private static readonly HttpClient HttpClient = new() { Timeout = Timeout.InfiniteTimeSpan };
    private readonly WebView2 webView = new() { Dock = DockStyle.Fill };
    private readonly Uri hubUrl;
    private readonly ConcurrentDictionary<string, TaskCompletionSource<string>> pendingAuthRequests = new();
    private Process? concatProcess;
    private string? concatExecutablePath;
    private string? activeEditId;
    private string? activeProjectId;
    private string? activeNativeProjectPath;
    private nint concatWindow;
    private nint originalParent;
    private nint originalStyle;
    private WindowBounds originalBounds;
    private Rectangle? concatBounds;

    internal HubWindow(Uri hubUrl)
    {
        this.hubUrl = hubUrl;
        Text = "Time-For-Growth-Studio";
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        Controls.Add(webView);
        Load += async (_, _) => await InitializeWebViewAsync();
        FormClosing += (_, _) => RestoreConcatWindow();
        Resize += (_, _) =>
        {
            try
            {
                ApplyConcatBounds();
            }
            catch (Exception error)
            {
                Debug.WriteLine($"Could not resize the embedded Concat window: {error}");
                SendStatus("error", error.Message);
            }
        };
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "TimeForGrowth",
                "WebView2");
            Directory.CreateDirectory(userDataFolder);
            var environment = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null,
                userDataFolder: userDataFolder);
            await webView.EnsureCoreWebView2Async(environment);
            webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
            webView.Source = hubUrl;
        }
        catch (Exception error)
        {
            Debug.WriteLine($"WebView2 initialization failed: {error}");
            MessageBox.Show(
                this,
                $"The Hub desktop host could not initialize WebView2.\n\n{error.Message}",
                "Time-For-Growth-Studio",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            Environment.ExitCode = 1;
            Close();
        }
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        try
        {
            if (!Uri.TryCreate(args.Source, UriKind.Absolute, out var source) ||
                !string.Equals(
                    source.GetLeftPart(UriPartial.Authority),
                    hubUrl.GetLeftPart(UriPartial.Authority),
                    StringComparison.OrdinalIgnoreCase))
                return;

            using var message = JsonDocument.Parse(args.WebMessageAsJson);
            var root = message.RootElement;
            if (!root.TryGetProperty("type", out var typeElement))
                return;

            switch (typeElement.GetString())
            {
                case "prepare-concat":
                    await PrepareConcatAsync(root);
                    break;
                case "concat-layout":
                    UpdateConcatBounds(root);
                    break;
                case "concat-hide":
                    HideConcatWindow();
                    break;
                case "concat-detach":
                    RestoreConcatWindow();
                    break;
                case "concat-close":
                    CloseConcatWindow();
                    break;
                case "concat-save":
                    await SaveNativeProjectAsync();
                    break;
                case "concat-export":
                    await ExportNativeProjectAsync(root);
                    break;
                case "concat-auth-response":
                    CompleteAuthRequest(root);
                    break;
            }
        }
        catch (Exception error)
        {
            Debug.WriteLine($"Hub desktop message failed: {error}");
            SendStatus("error", error.Message);
        }
    }

    private async Task PrepareConcatAsync(JsonElement message)
    {
        var projectId = ReadString(message, "projectId");
        var editId = ReadString(message, "editId");
        var editName = ReadString(message, "editName");
        var accessToken = ReadString(message, "accessToken");
        if (!Guid.TryParse(projectId, out _) || !Guid.TryParse(editId, out _) ||
            string.IsNullOrWhiteSpace(editName) || string.IsNullOrWhiteSpace(accessToken))
            throw new InvalidOperationException("The selected Concat edit or sign-in session is invalid.");

        if (concatWindow != 0 && !ProcessHasExited())
        {
            if (string.Equals(activeEditId, editId, StringComparison.Ordinal))
            {
                ApplyConcatBounds();
                WindowsNativeMethods.SetForegroundWindow(concatWindow);
                WindowsNativeMethods.SetFocus(concatWindow);
                SendStatus("connected", null, editId, projectId);
                return;
            }

            await CloseCurrentProjectAsync();
        }
        if (concatProcess is not null)
            RestoreConcatWindow();

        SendStatus("connecting", "Preparing this edit's private media and native project.", editId, projectId);
        try
        {
            var assets = ReadAssets(message);
            var executable = LocateConcatExecutable();
            var editRoot = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "TimeForGrowth",
                "ConcatEdits",
                editId);
            Directory.CreateDirectory(editRoot);

            var video = new JsonObject
            {
                ["width"] = ReadBool(message, "isShort") ? 1080 : 1920,
                ["height"] = ReadBool(message, "isShort") ? 1920 : 1080,
                ["rateNum"] = 30,
                ["rateDen"] = 1,
            };
            string projectPath;
            using (var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(15)))
            await using (var mcp = await ConcatMcpClient.StartAsync(executable, editRoot, timeout.Token))
            {
                projectPath = await OpenOrCreateNativeProjectAsync(
                    mcp,
                    editRoot,
                    editName,
                    video,
                    timeout.Token);
                foreach (var asset in assets)
                {
                    var destination = GetSafeAssetPath(projectPath, asset.RelativePath);
                    Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                    await DownloadAssetAsync(
                        projectId,
                        editId,
                        asset,
                        accessToken,
                        destination,
                        timeout.Token);
                    await mcp.CallToolAsync(
                        "media_import",
                        new JsonObject
                        {
                            ["path"] = projectPath,
                            ["file"] = destination,
                        },
                        timeout.Token);
                }
                await mcp.CallToolAsync(
                    "project_save",
                    new JsonObject { ["path"] = projectPath },
                    timeout.Token);
            }
            if (!File.Exists(Path.Combine(projectPath, "concat.json")))
                throw new InvalidOperationException("Concat did not confirm a native project save.");

            activeNativeProjectPath = projectPath;
            var process = Process.Start(new ProcessStartInfo
            {
                FileName = executable,
                UseShellExecute = false,
                ArgumentList = { "--project", projectPath },
            }) ?? throw new InvalidOperationException("Windows did not start Concat.");
            concatProcess = process;
            activeEditId = editId;
            activeProjectId = projectId;
            process.EnableRaisingEvents = true;
            process.Exited += (_, _) =>
            {
                if (IsHandleCreated && !IsDisposed)
                    BeginInvoke(RestoreConcatWindow);
            };

            var window = await WaitForMainWindowAsync(process, TimeSpan.FromSeconds(45));
            AttachConcatWindow(window);
            SendStatus("connected", null, editId, projectId);
        }
        catch (Exception error)
        {
            Debug.WriteLine($"Could not prepare or embed Concat: {error}");
            RestoreConcatWindow();
            SendStatus("error", error.Message, editId, projectId);
        }
    }

    private string LocateConcatExecutable()
    {
        if (!string.IsNullOrWhiteSpace(concatExecutablePath) && File.Exists(concatExecutablePath))
            return concatExecutablePath;

        var candidates = new[]
        {
            Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "Concat",
                "concat.exe"),
            Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "Concat",
                "concat.exe"),
        };
        concatExecutablePath = candidates.FirstOrDefault(File.Exists);
        if (concatExecutablePath is not null)
            return concatExecutablePath;

        using var picker = new OpenFileDialog
        {
            Title = "Locate the Concat desktop application",
            Filter = "Concat application (concat.exe)|concat.exe|Windows applications (*.exe)|*.exe",
            CheckFileExists = true,
            Multiselect = false,
        };
        if (picker.ShowDialog(this) != DialogResult.OK)
            throw new InvalidOperationException("No Concat executable was selected.");
        concatExecutablePath = picker.FileName;
        return concatExecutablePath;
    }

    private static async Task<string> OpenOrCreateNativeProjectAsync(
        ConcatMcpClient mcp,
        string editRoot,
        string editName,
        JsonObject video,
        CancellationToken cancellationToken)
    {
        var bridgeMetadataPath = Path.Combine(editRoot, "bridge.json");
        string? projectPath = null;
        if (File.Exists(bridgeMetadataPath))
        {
            var metadata = JsonNode.Parse(await File.ReadAllTextAsync(bridgeMetadataPath, cancellationToken));
            projectPath = metadata?["nativeProjectPath"]?.GetValue<string>();
            if (projectPath is not null && !IsWithinDirectory(editRoot, projectPath))
                throw new InvalidOperationException("The saved native project path is outside this edit's folder.");
        }

        if (projectPath is not null && File.Exists(Path.Combine(projectPath, "concat.json")))
        {
            await mcp.CallToolAsync(
                "project_open",
                new JsonObject { ["path"] = projectPath },
                cancellationToken);
        }
        else
        {
            var nativeName = "NativeProject";
            var nativeProjectDirectory = Path.Combine(editRoot, nativeName);
            if (Directory.Exists(nativeProjectDirectory))
                nativeName = $"NativeProject-Recovery-{DateTime.UtcNow:yyyyMMddHHmmss}";
            await mcp.CallToolAsync(
                "project_create",
                new JsonObject
                {
                    ["location"] = editRoot,
                    ["name"] = nativeName,
                    ["video"] = video,
                },
                cancellationToken);
            projectPath = Path.Combine(editRoot, nativeName);
            await File.WriteAllTextAsync(
                bridgeMetadataPath,
                new JsonObject
                {
                    ["nativeProjectPath"] = projectPath,
                    ["editName"] = editName,
                    ["updatedAt"] = DateTimeOffset.UtcNow.ToString("O"),
                }.ToJsonString(),
                cancellationToken);
        }

        if (projectPath is null)
            throw new InvalidOperationException("Concat did not create a native project folder.");
        return projectPath;
    }

    private async Task DownloadAssetAsync(
        string projectId,
        string editId,
        ConcatAsset asset,
        string accessToken,
        string destination,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(hubUrl, "/api/concat-edit-asset"))
        {
            Content = JsonContent.Create(new
            {
                projectId,
                editId,
                assetId = asset.Id,
                kind = asset.Kind,
            }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var response = await HttpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            var responseText = await response.Content.ReadAsStringAsync(cancellationToken);
            var errorMessage = "The Hub could not download a production asset.";
            try
            {
                errorMessage = JsonNode.Parse(responseText)?["error"]?.GetValue<string>() ?? errorMessage;
            }
            catch (JsonException)
            {
                Debug.WriteLine("The asset endpoint returned a non-JSON error response.");
            }
            throw new InvalidOperationException(errorMessage);
        }

        await using var source = await response.Content.ReadAsStreamAsync(cancellationToken);
        await using var target = new FileStream(
            destination,
            FileMode.Create,
            FileAccess.Write,
            FileShare.None,
            bufferSize: 64 * 1024,
            useAsync: true);
        await source.CopyToAsync(target, cancellationToken);
    }

    private static string GetSafeAssetPath(string projectPath, string relativePath)
    {
        if (Path.IsPathRooted(relativePath))
            throw new InvalidOperationException("The Hub returned an invalid asset path.");
        var destination = Path.GetFullPath(
            Path.Combine(projectPath, relativePath.Replace('/', Path.DirectorySeparatorChar)));
        if (!IsWithinDirectory(projectPath, destination))
            throw new InvalidOperationException("The Hub returned an asset path outside this edit.");
        return destination;
    }

    private static bool IsWithinDirectory(string root, string path)
    {
        var fullRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) +
            Path.DirectorySeparatorChar;
        var fullPath = Path.GetFullPath(path);
        return fullPath.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase);
    }

    private static IReadOnlyList<ConcatAsset> ReadAssets(JsonElement message)
    {
        if (!message.TryGetProperty("assets", out var assetsElement) ||
            assetsElement.ValueKind != JsonValueKind.Array)
            throw new InvalidOperationException("The Hub did not provide an asset manifest.");

        return assetsElement.EnumerateArray().Select(asset =>
        {
            var id = ReadString(asset, "id");
            var kind = ReadString(asset, "kind");
            var relativePath = ReadString(asset, "relativePath");
            if (!Guid.TryParse(id, out _) ||
                kind is not ("scene" or "voiceover" or "media_asset") ||
                string.IsNullOrWhiteSpace(relativePath))
                throw new InvalidOperationException("The Hub returned an invalid asset manifest entry.");
            return new ConcatAsset(id, kind, relativePath);
        }).ToArray();
    }

    private static string ReadString(JsonElement element, string propertyName) =>
        element.TryGetProperty(propertyName, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString() ?? string.Empty
            : string.Empty;

    private static bool ReadBool(JsonElement element, string propertyName) =>
        element.TryGetProperty(propertyName, out var value) &&
        value.ValueKind == JsonValueKind.True;

    private static async Task<nint> WaitForMainWindowAsync(Process process, TimeSpan timeout)
    {
        var timer = Stopwatch.StartNew();
        while (timer.Elapsed < timeout)
        {
            if (process.HasExited)
                throw new InvalidOperationException("Concat closed before its editor window became available.");

            process.Refresh();
            if (process.MainWindowHandle != 0)
                return process.MainWindowHandle;

            await Task.Delay(250);
        }

        throw new TimeoutException("Timed out waiting for the Concat editor window.");
    }

    private void AttachConcatWindow(nint window)
    {
        originalParent = WindowsNativeMethods.GetParent(window);
        originalStyle = WindowsNativeMethods.GetWindowStyle(window);
        if (!WindowsNativeMethods.GetWindowRect(window, out originalBounds))
            throw new InvalidOperationException("Windows could not read the Concat window bounds.");

        concatWindow = window;
        var childStyle = (originalStyle.ToInt64() | WindowsNativeMethods.WsChild |
            WindowsNativeMethods.WsClipSiblings) & ~WindowsNativeMethods.WsPopup;
        WindowsNativeMethods.SetWindowStyle(window, new nint(childStyle));
        var styleMask = WindowsNativeMethods.WsChild | WindowsNativeMethods.WsPopup |
            WindowsNativeMethods.WsClipSiblings;
        if ((WindowsNativeMethods.GetWindowStyle(window).ToInt64() & styleMask) !=
            (childStyle & styleMask))
            throw new InvalidOperationException("Windows did not apply child-window styles to Concat.");
        WindowsNativeMethods.SetParent(window, Handle);

        if (WindowsNativeMethods.GetParent(window) != Handle)
            throw new InvalidOperationException("Windows did not attach the Concat window to the Hub.");

        EnsureWindowPosition(
            window,
            WindowsNativeMethods.HwndTop,
            0,
            0,
            0,
            0,
            WindowsNativeMethods.SwpNoActivate | WindowsNativeMethods.SwpFrameChanged);
        ApplyConcatBounds();
        WindowsNativeMethods.SetForegroundWindow(window);
        WindowsNativeMethods.SetFocus(window);
    }

    private void UpdateConcatBounds(JsonElement message)
    {
        if (!TryReadNumber(message, "x", out var x) ||
            !TryReadNumber(message, "y", out var y) ||
            !TryReadNumber(message, "width", out var width) ||
            !TryReadNumber(message, "height", out var height) ||
            !TryReadNumber(message, "scale", out var scale) ||
            width <= 0 || height <= 0 || scale <= 0 || scale > 4)
            return;

        concatBounds = new Rectangle(
            (int)Math.Round(x * scale),
            (int)Math.Round(y * scale),
            Math.Max(1, (int)Math.Round(width * scale)),
            Math.Max(1, (int)Math.Round(height * scale)));
        ApplyConcatBounds();
    }

    private void ApplyConcatBounds()
    {
        if (concatWindow == 0 || concatBounds is not { } bounds || ProcessHasExited())
            return;

        EnsureWindowPosition(
            concatWindow,
            WindowsNativeMethods.HwndTop,
            bounds.X,
            bounds.Y,
            bounds.Width,
            bounds.Height,
            WindowsNativeMethods.SwpNoActivate | WindowsNativeMethods.SwpShowWindow);
    }

    private void HideConcatWindow()
    {
        if (concatWindow != 0 && !ProcessHasExited())
            EnsureWindowPosition(concatWindow, 0, 0, 0, 0, 0, WindowsNativeMethods.SwpHideWindow);
    }

    private void RestoreConcatWindow()
    {
        string? restoreError = null;
        if (concatWindow != 0 && !ProcessHasExited())
        {
            try
            {
                WindowsNativeMethods.SetParent(concatWindow, originalParent);
                WindowsNativeMethods.SetWindowStyle(concatWindow, originalStyle);
                EnsureWindowPosition(
                    concatWindow,
                    WindowsNativeMethods.HwndTop,
                    originalBounds.Left,
                    originalBounds.Top,
                    originalBounds.Right - originalBounds.Left,
                    originalBounds.Bottom - originalBounds.Top,
                    WindowsNativeMethods.SwpNoActivate | WindowsNativeMethods.SwpShowWindow |
                    WindowsNativeMethods.SwpFrameChanged);
            }
            catch (Exception error)
            {
                restoreError = $"Could not detach the Concat window cleanly: {error.Message}";
                Debug.WriteLine(restoreError);
            }
        }

        concatWindow = 0;
        concatBounds = null;
        concatProcess?.Dispose();
        concatProcess = null;
        var editId = activeEditId;
        var projectId = activeProjectId;
        activeEditId = null;
        activeProjectId = null;
        activeNativeProjectPath = null;
        SendStatus(restoreError is null ? "disconnected" : "error", restoreError, editId, projectId);
    }

    private void CloseConcatWindow()
    {
        if (concatWindow == 0 || ProcessHasExited())
            return;
        if (!WindowsNativeMethods.PostMessage(concatWindow, WindowsNativeMethods.WmClose, 0, 0))
            throw new System.ComponentModel.Win32Exception(
                System.Runtime.InteropServices.Marshal.GetLastWin32Error());
    }

    private async Task SaveNativeProjectAsync()
    {
        if (concatWindow == 0 || ProcessHasExited() ||
            activeNativeProjectPath is null || activeEditId is null || activeProjectId is null)
        {
            SendStatus("save_error", "Open a Concat edit before requesting a save.");
            return;
        }

        SendStatus("saving", "Requesting save confirmation from Concat.", activeEditId, activeProjectId);
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(2));
            await using var mcp = await ConcatMcpClient.StartAsync(
                LocateConcatExecutable(),
                string.Empty,
                timeout.Token,
                mode: "window");
            await mcp.CallToolAsync(
                "project_save",
                new JsonObject { ["path"] = activeNativeProjectPath },
                timeout.Token);
            SendStatus("saved", "Concat confirmed the native project save.", activeEditId, activeProjectId);
        }
        catch (Exception error)
        {
            SendStatus(
                "save_error",
                $"Concat could not confirm the save. Enable Settings > Automation > Scripts and apps, then retry. {error.Message}",
                activeEditId,
                activeProjectId);
        }
    }

    private async Task ExportNativeProjectAsync(JsonElement message)
    {
        var editId = activeEditId;
        var projectId = activeProjectId;
        var projectPath = activeNativeProjectPath;
        var initialAccessToken = ReadString(message, "accessToken");
        if (concatWindow == 0 || ProcessHasExited() ||
            editId is null || projectId is null || projectPath is null ||
            string.IsNullOrWhiteSpace(initialAccessToken))
        {
            SendStatus("export_error", "Open a Concat edit and sign in before exporting.");
            return;
        }

        SendStatus("exporting", "Starting Concat's native export job.", editId, projectId);
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromHours(4));
            var exportId = Guid.NewGuid().ToString();
            var exportDirectory = Path.Combine(projectPath, "Exports");
            Directory.CreateDirectory(exportDirectory);
            var outputPath = Path.Combine(
                exportDirectory,
                $"HubExport-{DateTime.UtcNow:yyyyMMdd-HHmmss}-{exportId[..8]}.mp4");
            JsonObject statusData;
            await using (var mcp = await ConcatMcpClient.StartAsync(
                LocateConcatExecutable(),
                string.Empty,
                timeout.Token,
                mode: "window"))
            {
                await mcp.CallToolAsync(
                    "project_save",
                    new JsonObject { ["path"] = projectPath },
                    timeout.Token);
                SendStatus("saved", "Concat saved the native project before export.", editId, projectId);

                var startResult = await mcp.CallToolAsync(
                    "export_start",
                    new JsonObject
                    {
                        ["path"] = projectPath,
                        ["output"] = outputPath,
                    },
                    timeout.Token);
                var job = ConcatMcpClient.ReadToolData(startResult, "export_start")["job"]?.GetValue<string>();
                if (string.IsNullOrWhiteSpace(job))
                    throw new InvalidOperationException("Concat did not return an export job ID.");

                while (true)
                {
                    await Task.Delay(TimeSpan.FromSeconds(2), timeout.Token);
                    var statusResult = await mcp.CallToolAsync(
                        "export_status",
                        new JsonObject { ["job"] = job },
                        timeout.Token);
                    statusData = ConcatMcpClient.ReadToolData(statusResult, "export_status");
                    var state = statusData["state"]?.GetValue<string>();
                    if (string.IsNullOrWhiteSpace(state))
                        throw new InvalidOperationException("Concat returned no state for the export job.");
                    if (state is "done" or "completed" or "succeeded")
                        break;
                    if (state is "failed" or "cancelled" or "notFound")
                    {
                        var detail = statusData["error"]?["message"]?.GetValue<string>();
                        throw new InvalidOperationException(detail ?? $"Concat export ended with state '{state}'.");
                    }

                    var frame = statusData["frame"]?.GetValue<int>();
                    var total = statusData["total"]?.GetValue<int>();
                    var progress = frame is not null && total is not null && total > 0
                        ? $"Concat export: frame {frame} of {total}."
                        : "Concat is rendering the active native timeline.";
                    SendStatus("exporting", progress, editId, projectId);
                }
            }

            var outputInfo = new FileInfo(outputPath);
            if (!outputInfo.Exists || outputInfo.Length == 0)
                throw new InvalidOperationException("Concat reported completion but did not produce an export file.");
            if (outputInfo.Length > 5L * 1024 * 1024 * 1024)
                throw new InvalidOperationException("The export exceeds the Hub's 5 GB registration limit.");

            string accessToken;
            try
            {
                accessToken = await RequestAccessTokenAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                accessToken = initialAccessToken;
            }
            if (string.IsNullOrWhiteSpace(accessToken))
                accessToken = initialAccessToken;
            if (string.IsNullOrWhiteSpace(accessToken))
                throw new InvalidOperationException("Sign in again before registering the Concat export.");
            var signedUrl = await CreateSignedExportUploadAsync(
                projectId,
                editId,
                exportId,
                accessToken,
                timeout.Token);
            var checksum = await UploadExportAsync(outputPath, signedUrl, timeout.Token);
            var assetId = await RegisterExportAsync(
                projectId,
                editId,
                exportId,
                Path.GetFileName(outputPath),
                outputInfo.Length,
                checksum,
                accessToken,
                timeout.Token);
            SendStatus(
                "exported",
                "Concat export uploaded and registered in this production.",
                editId,
                projectId,
                assetId,
                Path.GetFileName(outputPath));
        }
        catch (Exception error)
        {
            Debug.WriteLine($"Concat export or Hub registration failed: {error}");
            SendStatus("export_error", error.Message, editId, projectId);
        }
    }

    private async Task<Uri> CreateSignedExportUploadAsync(
        string projectId,
        string editId,
        string exportId,
        string accessToken,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Post,
            new Uri(hubUrl, "/api/concat-edit-export-upload"))
        {
            Content = JsonContent.Create(new { projectId, editId, exportId }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var response = await HttpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException(ReadApiError(body, "The Hub could not prepare export upload."));

        var result = JsonNode.Parse(body) as JsonObject
            ?? throw new InvalidOperationException("The Hub returned an invalid export upload response.");
        var signedUrlText = result["signedUrl"]?.GetValue<string>();
        var storagePath = result["storagePath"]?.GetValue<string>();
        if (!Uri.TryCreate(signedUrlText, UriKind.Absolute, out var signedUrl) ||
            (signedUrl.Scheme != Uri.UriSchemeHttps && !(signedUrl.Scheme == Uri.UriSchemeHttp && signedUrl.IsLoopback)) ||
            string.IsNullOrWhiteSpace(storagePath))
            throw new InvalidOperationException("The Hub returned an invalid secure upload URL.");
        return signedUrl;
    }

    private static async Task<string> UploadExportAsync(
        string outputPath,
        Uri signedUrl,
        CancellationToken cancellationToken)
    {
        await using var file = new FileStream(
            outputPath,
            FileMode.Open,
            FileAccess.Read,
            FileShare.Read,
            bufferSize: 1024 * 1024,
            useAsync: true);
        var checksum = Convert.ToHexString(await SHA256.HashDataAsync(file, cancellationToken)).ToLowerInvariant();
        file.Position = 0;
        using var request = new HttpRequestMessage(HttpMethod.Put, signedUrl);
        request.Headers.TryAddWithoutValidation("x-upsert", "false");
        request.Content = new StreamContent(file);
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("video/mp4");
        using var response = await HttpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            throw new InvalidOperationException(ReadApiError(body, "Supabase Storage rejected the Concat export."));
        }
        return checksum;
    }

    private async Task<string> RegisterExportAsync(
        string projectId,
        string editId,
        string exportId,
        string fileName,
        long fileSize,
        string checksumSha256,
        string accessToken,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Post,
            new Uri(hubUrl, "/api/concat-edit-export-register"))
        {
            Content = JsonContent.Create(new
            {
                projectId,
                editId,
                exportId,
                fileName,
                fileSize,
                checksumSha256,
            }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        using var response = await HttpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException(ReadApiError(body, "The Hub could not register the Concat export."));
        var result = JsonNode.Parse(body) as JsonObject
            ?? throw new InvalidOperationException("The Hub returned an invalid export registration response.");
        return result["assetId"]?.GetValue<string>()
            ?? throw new InvalidOperationException("The Hub did not return a registered asset ID.");
    }

    private async Task<string> RequestAccessTokenAsync(CancellationToken cancellationToken)
    {
        var requestId = Guid.NewGuid().ToString("N");
        var completion = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        if (!pendingAuthRequests.TryAdd(requestId, completion))
            throw new InvalidOperationException("Could not request an up-to-date Hub session.");
        try
        {
            var message = JsonSerializer.Serialize(new { type = "concat-auth-request", requestId });
            webView.CoreWebView2.PostWebMessageAsJson(message);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            return await completion.Task.WaitAsync(timeout.Token);
        }
        finally
        {
            pendingAuthRequests.TryRemove(requestId, out _);
        }
    }

    private void CompleteAuthRequest(JsonElement message)
    {
        var requestId = ReadString(message, "requestId");
        var accessToken = ReadString(message, "accessToken");
        if (requestId.Length == 0)
            return;
        if (pendingAuthRequests.TryGetValue(requestId, out var completion))
            completion.TrySetResult(accessToken);
    }

    private static string ReadApiError(string body, string fallback)
    {
        try
        {
            var parsed = JsonNode.Parse(body);
            return parsed?["error"]?.GetValue<string>()
                ?? parsed?["message"]?.GetValue<string>()
                ?? fallback;
        }
        catch (JsonException)
        {
            return fallback;
        }
    }
    private async Task CloseCurrentProjectAsync()
    {
        var process = concatProcess;
        if (process is null || ProcessHasExited())
        {
            RestoreConcatWindow();
            return;
        }

        ApplyConcatBounds();
        WindowsNativeMethods.SetForegroundWindow(concatWindow);
        WindowsNativeMethods.SetFocus(concatWindow);
        if (!WindowsNativeMethods.PostMessage(concatWindow, WindowsNativeMethods.WmClose, 0, 0))
            throw new System.ComponentModel.Win32Exception(
                System.Runtime.InteropServices.Marshal.GetLastWin32Error());

        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(2));
        try
        {
            await process.WaitForExitAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            throw new InvalidOperationException(
                "Finish the save-or-close prompt in Concat before switching edit projects.");
        }
        RestoreConcatWindow();
    }

    private static void EnsureWindowPosition(
        nint window,
        nint insertAfter,
        int x,
        int y,
        int width,
        int height,
        uint flags)
    {
        if (!WindowsNativeMethods.SetWindowPos(window, insertAfter, x, y, width, height, flags))
            throw new System.ComponentModel.Win32Exception(
                System.Runtime.InteropServices.Marshal.GetLastWin32Error());
    }

    private bool ProcessHasExited()
    {
        if (concatProcess is null)
            return true;

        try
        {
            return concatProcess.HasExited;
        }
        catch (InvalidOperationException)
        {
            return true;
        }
    }

    private void SendStatus(
        string status,
        string? detail = null,
        string? editId = null,
        string? projectId = null,
        string? assetId = null,
        string? fileName = null)
    {
        if (webView.CoreWebView2 is null)
            return;

        var message = JsonSerializer.Serialize(new
        {
            type = "concat-status",
            status,
            detail,
            editId,
            projectId,
            assetId,
            fileName,
        });
        webView.CoreWebView2.PostWebMessageAsJson(message);
    }

    private static bool TryReadNumber(JsonElement message, string name, out double value)
    {
        value = 0;
        return message.TryGetProperty(name, out var element) && element.TryGetDouble(out value) &&
            double.IsFinite(value);
    }

    private sealed record ConcatAsset(string Id, string Kind, string RelativePath);
}

using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TimeForGrowth.Desktop;

internal sealed class ConcatMcpClient : IAsyncDisposable
{
    private readonly Process process;
    private int requestId;

    private ConcatMcpClient(Process process)
    {
        this.process = process;
        _ = process.StandardError.ReadToEndAsync();
    }

    internal static async Task<ConcatMcpClient> StartAsync(
        string executablePath,
        string allowedRoot,
        CancellationToken cancellationToken,
        string mode = "headless")
    {
        var startInfo = new ProcessStartInfo
        {
            FileName = executablePath,
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = Encoding.UTF8,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            CreateNoWindow = true,
        };
        startInfo.ArgumentList.Add("--mcp");
        startInfo.ArgumentList.Add(mode);
        if (mode == "headless")
            startInfo.Environment["CONCAT_MCP_ROOTS"] = allowedRoot;

        var process = Process.Start(startInfo)
            ?? throw new InvalidOperationException("Windows could not start Concat's local automation server.");
        var client = new ConcatMcpClient(process);
        try
        {
            await client.SendRequestAsync(
                "initialize",
                new JsonObject
                {
                    ["protocolVersion"] = "2025-03-26",
                    ["capabilities"] = new JsonObject(),
                    ["clientInfo"] = new JsonObject
                    {
                        ["name"] = "Time-For-Growth-Studio",
                        ["version"] = "1.0",
                    },
                },
                cancellationToken);
            await process.StandardInput.WriteLineAsync(
                """{"jsonrpc":"2.0","method":"notifications/initialized"}""".AsMemory(),
                cancellationToken);
            await process.StandardInput.FlushAsync(cancellationToken);
            return client;
        }
        catch
        {
            await client.DisposeAsync();
            throw;
        }
    }

    internal async Task<JsonObject> CallToolAsync(
        string name,
        JsonObject arguments,
        CancellationToken cancellationToken)
    {
        var response = await SendRequestAsync(
            "tools/call",
            new JsonObject
            {
                ["name"] = name,
                ["arguments"] = arguments,
            },
            cancellationToken);
        var result = response["result"] as JsonObject
            ?? throw new InvalidOperationException($"Concat returned no result for {name}.");
        if (result["isError"]?.GetValue<bool>() == true)
            throw new InvalidOperationException(ReadToolError(result));
        return result;
    }

    internal static JsonObject ReadToolData(JsonObject result, string toolName)
    {
        if (result["structuredContent"] is JsonObject structuredContent)
            return structuredContent;

        var content = result["content"] as JsonArray;
        var text = content?
            .Select(item => item?["text"]?.GetValue<string>())
            .FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));
        if (text is not null)
        {
            try
            {
                if (JsonNode.Parse(text) is JsonObject parsed)
                    return parsed;
            }
            catch (JsonException)
            {
                throw new InvalidOperationException($"Concat returned an unreadable result for {toolName}.");
            }
        }

        throw new InvalidOperationException($"Concat returned no structured data for {toolName}.");
    }

    private async Task<JsonObject> SendRequestAsync(
        string method,
        JsonObject parameters,
        CancellationToken cancellationToken)
    {
        var id = Interlocked.Increment(ref requestId);
        var request = new JsonObject
        {
            ["jsonrpc"] = "2.0",
            ["id"] = id,
            ["method"] = method,
            ["params"] = parameters,
        };
        await process.StandardInput.WriteLineAsync(request.ToJsonString().AsMemory(), cancellationToken);
        await process.StandardInput.FlushAsync(cancellationToken);

        while (true)
        {
            var line = await process.StandardOutput.ReadLineAsync(cancellationToken);
            if (line is null)
                throw new InvalidOperationException(
                    "Concat's automation server closed its output before completing a request.");
            var message = JsonNode.Parse(line) as JsonObject;
            if (message?["id"]?.GetValue<int>() != id)
                continue;
            if (message["error"] is JsonObject error)
            {
                var messageText = error["message"]?.GetValue<string>();
                throw new InvalidOperationException(messageText ?? $"Concat rejected {method}.");
            }
            return message;
        }
    }

    private static string ReadToolError(JsonObject result)
    {
        var content = result["content"] as JsonArray;
        var text = content?
            .Select(item => item?["text"]?.GetValue<string>())
            .FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));
        return text ?? "Concat refused the requested project operation.";
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            if (process.HasExited)
                return;

            try
            {
                process.StandardInput.Close();
            }
            catch (InvalidOperationException) when (process.HasExited)
            {
                return;
            }

            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            try
            {
                await process.WaitForExitAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                if (!process.HasExited)
                {
                    process.Kill(entireProcessTree: true);
                    await process.WaitForExitAsync();
                }
            }
        }
        finally
        {
            process.Dispose();
        }
    }
}

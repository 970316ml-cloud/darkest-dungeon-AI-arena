using System.Buffers.Binary;
using System.Diagnostics;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Win32.SafeHandles;

internal static class Program
{
    private const int MaxFrameBytes = 2 * 1024 * 1024;

    private readonly record struct ExecutableImage(int Pid, DateTime StartTimeUtc, string Path, long Length,
        DateTime LastWriteTimeUtc);

    private static (ExecutableImage Image, string Hash)? verifiedExecutable;

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint processId);

    private sealed class TownPipeTimeout(string stage, bool mayHaveDispatched, Dictionary<string, long> timings)
        : IOException($"TOWN_PIPE_TIMEOUT: stage={stage}; dispatch={(mayHaveDispatched ? "unknown" : "not_sent")}; timings_ms={JsonSerializer.Serialize(timings)}");

    private static async Task<JsonObject> Exchange(JsonObject request)
    {
        if (!OperatingSystem.IsWindows()) throw new InvalidOperationException("TOWN_PIPE_WINDOWS_REQUIRED");
        string? command = (string?)request["command"];
        if (command is not ("town_state" or "town_apply" or "town_receipt" or "town_treatment_quote" or "town_combat_options"))
            throw new InvalidDataException("UNSUPPORTED_TOWN_COMMAND");
        int pid = (int?)request["pid"] ?? 0;
        string expectedExe = (string?)request["expected_exe"] ?? "";
        string expectedSha = (string?)request["expected_sha256"] ?? "";
        int timeoutMs = (int?)request["timeout_ms"] ?? 5000;
        if (pid < 1 || !Path.IsPathFullyQualified(expectedExe) || expectedSha.Length != 64 ||
            !expectedSha.All(Uri.IsHexDigit) || timeoutMs < 1)
            throw new InvalidDataException("INVALID_TOWN_PIPE_BINDING");

        foreach (string field in new[] {"pid", "expected_exe", "expected_sha256", "timeout_ms"}) request.Remove(field);
        byte[] body = JsonSerializer.SerializeToUtf8Bytes(request);
        if (body.Length > MaxFrameBytes) throw new InvalidDataException("TOWN_PIPE_FRAME_TOO_LARGE");

        using var timeout = new CancellationTokenSource(timeoutMs);
        var token = timeout.Token;
        using var pipe = new NamedPipeClientStream(".", $"DDMCP.Town.v1.{pid}", PipeDirection.InOut, PipeOptions.Asynchronous);
        var timings = new Dictionary<string, long>();
        string stage = "connect";
        long stageStart = Stopwatch.GetTimestamp();
        void BeginStage(string nextStage)
        {
            timings.Add(stage, (long)Stopwatch.GetElapsedTime(stageStart).TotalMilliseconds);
            stageStart = Stopwatch.GetTimestamp();
            stage = nextStage;
        }
        try
        {
            await pipe.ConnectAsync(token);
            BeginStage("identity");
            if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle, out uint owner))
                throw new IOException($"TOWN_PIPE_OWNER_UNAVAILABLE: {Marshal.GetLastWin32Error()}");
            if (owner != pid) throw new InvalidDataException("TOWN_PIPE_OWNER_MISMATCH");
            using var process = Process.GetProcessById(pid);
            string? exe = process.MainModule?.FileName;
            string? imagePath = exe == null ? null : Path.GetFullPath(exe);
            if (imagePath == null || !StringComparer.OrdinalIgnoreCase.Equals(imagePath, Path.GetFullPath(expectedExe)))
                throw new InvalidDataException("TOWN_PIPE_EXE_PATH_MISMATCH");
            using var file = File.OpenRead(imagePath);
            var image = new ExecutableImage(pid, process.StartTime.ToUniversalTime(), imagePath, file.Length,
                File.GetLastWriteTimeUtc(file.SafeFileHandle));
            string hash = verifiedExecutable is { } cached && cached.Image == image ?
                cached.Hash : Convert.ToHexString(await SHA256.HashDataAsync(file, token));
            if (!StringComparer.OrdinalIgnoreCase.Equals(hash, expectedSha))
                throw new InvalidDataException("TOWN_PIPE_EXE_HASH_MISMATCH");
            verifiedExecutable = (image, hash);

            byte[] header = new byte[4];
            BinaryPrimitives.WriteInt32LittleEndian(header, body.Length);
            BeginStage("write_request");
            await pipe.WriteAsync(header, token);
            await pipe.WriteAsync(body, token);
            await pipe.FlushAsync(token);
            BeginStage("read_response");
            await pipe.ReadExactlyAsync(header, token);
            uint length = BinaryPrimitives.ReadUInt32LittleEndian(header);
            if (length == 0 || length > MaxFrameBytes) throw new InvalidDataException("TOWN_PIPE_INVALID_FRAME_LENGTH");
            byte[] payload = new byte[length];
            await pipe.ReadExactlyAsync(payload, token);
            timings.Add(stage, (long)Stopwatch.GetElapsedTime(stageStart).TotalMilliseconds);
            if (JsonNode.Parse(payload) is not JsonObject response || response["ok"] is not JsonValue ok ||
                !ok.TryGetValue<bool>(out bool success) ||
                (success ? !response.ContainsKey("result") : response["error"]?.GetValueKind() != JsonValueKind.String))
                throw new InvalidDataException("TOWN_PIPE_INVALID_RESPONSE");
            if (success && response["result"] is JsonObject result)
            {
                result["town_transport"] = JsonSerializer.SerializeToNode(new
                {
                    pid = owner,
                    exe_path = exe,
                    exe_sha256 = hash.ToLowerInvariant(),
                    timings_ms = timings
                });
            }
            return response;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
            timings.Add(stage, (long)Stopwatch.GetElapsedTime(stageStart).TotalMilliseconds);
            throw new TownPipeTimeout(stage, stage is "write_request" or "read_response", timings);
        }
    }

    public static async Task Main()
    {
        Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
        string? line;
        while ((line = await Console.In.ReadLineAsync()) != null)
        {
            try
            {
                var request = JsonNode.Parse(line)?.AsObject() ?? throw new InvalidDataException("INVALID_TOWN_REQUEST");
                Console.WriteLine(JsonSerializer.Serialize(await Exchange(request)));
            }
            catch (Exception error)
            {
                string detail = error switch
                {
                    EndOfStreamException => "TOWN_PIPE_TRUNCATED",
                    _ => error.Message
                };
                Console.WriteLine(JsonSerializer.Serialize(new {ok = false, error = detail}));
            }
        }
    }
}

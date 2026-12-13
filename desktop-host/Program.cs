namespace TimeForGrowth.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new HubWindow(ReadHubUrl(args)));
    }

    private static Uri ReadHubUrl(string[] args)
    {
        var url = "http://127.0.0.1:8080/";
        for (var index = 0; index < args.Length; index++)
        {
            if (args[index] == "--url" && index + 1 < args.Length)
                url = args[++index];
            else if (args[index].StartsWith("--url=", StringComparison.Ordinal))
                url = args[index]["--url=".Length..];
        }

        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            throw new ArgumentException("The Hub URL must use HTTP or HTTPS.", nameof(args));

        return uri;
    }
}
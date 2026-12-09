using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace VivaSocratesDesktop
{
    internal static class Program
    {
        private const string DefaultLocalUrl = "http://localhost:3001";
        private static string AppDir;
        private static string ProjectRoot;

        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            AppDir = Path.GetDirectoryName(Process.GetCurrentProcess().MainModule.FileName);
            DirectoryInfo parentDir = Directory.GetParent(AppDir);
            ProjectRoot = parentDir != null ? parentDir.FullName : AppDir;

            string targetUrl = ResolveTargetUrl(args);

            // If pointing at local server, auto-boot Node backend silently if not running
            if (IsLocalhostUrl(targetUrl) && !IsHealthOk(targetUrl))
            {
                TryStartLocalServer();
                for (int i = 0; i < 45; i++)
                {
                    Thread.Sleep(120);
                    if (IsHealthOk(targetUrl)) break;
                }
            }

            LaunchDesktopWindow(targetUrl);
        }

        private static string ResolveTargetUrl(string[] args)
        {
            // 1. CLI argument: --url=https://... or direct URL argument
            if (args != null)
            {
                foreach (string raw in args)
                {
                    if (string.IsNullOrWhiteSpace(raw)) continue;
                    string a = raw.Trim();
                    if (a.StartsWith("--url=", StringComparison.OrdinalIgnoreCase))
                    {
                        string v = a.Substring(6).Trim().Trim('"');
                        if (Uri.IsWellFormedUriString(v, UriKind.Absolute)) return v;
                    }
                    else if (a.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                             a.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                    {
                        return a;
                    }
                }
            }

            // 2. Environment variable: VIVA_URL
            string envUrl = Environment.GetEnvironmentVariable("VIVA_URL");
            if (!string.IsNullOrWhiteSpace(envUrl) &&
                Uri.IsWellFormedUriString(envUrl.Trim(), UriKind.Absolute))
            {
                return envUrl.Trim();
            }

            // 3. Sibling viva-config.json { "url": "https://..." }
            string configPath = Path.Combine(AppDir, "viva-config.json");
            if (File.Exists(configPath))
            {
                try
                {
                    string json = File.ReadAllText(configPath);
                    Match m = Regex.Match(json, "\"url\"\\s*:\\s*\"([^\"]+)\"", RegexOptions.IgnoreCase);
                    if (m.Success)
                    {
                        string cfgUrl = m.Groups[1].Value.Trim();
                        if (Uri.IsWellFormedUriString(cfgUrl, UriKind.Absolute))
                        {
                            return cfgUrl;
                        }
                    }
                }
                catch
                {
                    // Ignore malformed config and fall back cleanly
                }
            }

            // 4. Local server fallback
            return DefaultLocalUrl;
        }

        private static bool IsLocalhostUrl(string url)
        {
            try
            {
                var uri = new Uri(url);
                return uri.IsLoopback;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsHealthOk(string baseUrl)
        {
            try
            {
                string healthUrl = baseUrl.TrimEnd('/') + "/api/health";
                var req = (HttpWebRequest)WebRequest.Create(healthUrl);
                req.Timeout = 600;
                req.ReadWriteTimeout = 600;
                req.Method = "GET";
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void TryStartLocalServer()
        {
            string serverEntry = Path.Combine(ProjectRoot, "server", "index.js");
            if (!File.Exists(serverEntry)) return;

            string[] nodeCandidates = new[]
            {
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe",
                "node.exe"
            };

            string nodeBin = nodeCandidates.FirstOrDefault(p => p == "node.exe" || File.Exists(p));
            if (string.IsNullOrEmpty(nodeBin)) return;

            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = nodeBin,
                    Arguments = "\"" + serverEntry + "\"",
                    WorkingDirectory = ProjectRoot,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                Process.Start(psi);
            }
            catch
            {
                // Ignore; user may start server manually or point to deployed Vercel URL
            }
        }

        private static void LaunchDesktopWindow(string url)
        {
            string profileDir = Path.Combine(AppDir, "profile");
            Directory.CreateDirectory(profileDir);

            // Prefer Microsoft Edge (Chromium / WebView2 engine) or Chrome in dedicated standalone app-window mode.
            // Dedicated user-data-dir persists microphone permissions, voice settings, and local BYOK Gemini key.
            string[] candidates = new[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
            };

            string browser = candidates.FirstOrDefault(File.Exists);
            if (!string.IsNullOrEmpty(browser))
            {
                string arguments = string.Format(
                    "--app=\"{0}\" --user-data-dir=\"{1}\" --window-size=1440,920 --new-window --no-first-run --no-default-browser-check",
                    url,
                    profileDir
                );

                Process.Start(new ProcessStartInfo
                {
                    FileName = browser,
                    Arguments = arguments,
                    WorkingDirectory = AppDir,
                    UseShellExecute = true
                });
            }
            else
            {
                // Fallback to default system browser
                Process.Start(new ProcessStartInfo
                {
                    FileName = url,
                    UseShellExecute = true
                });
            }
        }
    }
}

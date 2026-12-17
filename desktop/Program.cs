using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Diagnostics;
using System.Text.Json;

namespace UniCalender.Desktop;

internal static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());
    }
}

internal sealed class MainForm : Form
{
    private readonly WebView2 _web = new() { Dock = DockStyle.Fill };
    private Process? _server;
    private readonly int _port;

    public MainForm()
    {
        Text = "UniCalender";
        Width = 1360;
        Height = 900;
        MinimumSize = new Size(980, 680);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(18, 18, 24);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;

        var iconPath = Path.Combine(AppContext.BaseDirectory, "app.ico");
        if (File.Exists(iconPath))
        {
            try { Icon = new Icon(iconPath); } catch { /* usar icono por defecto */ }
        }

        _port = LeerPuerto();
        Controls.Add(_web);
        Shown += async (_, _) => await IniciarAsync();
        FormClosed += (_, _) => DetenerServidor();
    }

    private async Task IniciarAsync()
    {
        try
        {
            string? serverExe = BuscarServidor();
            if (serverExe == null)
            {
                MostrarError("No se encontró UniCalender.Server.exe junto a la aplicación.\n\nColoca UniCalender.exe y UniCalender.Server.exe en la misma carpeta.");
                return;
            }

            if (!await ServidorSaludableAsync())
            {
                IniciarServidor(serverExe);
                bool listo = await EsperarServidorAsync(TimeSpan.FromSeconds(20));
                if (!listo)
                {
                    MostrarError("El servidor local no respondió a tiempo.\n\nRevisa que el puerto no esté ocupado y vuelve a abrir la app.");
                    return;
                }
            }

            var env = await CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(DirDatos(), "webview2"));
            await _web.EnsureCoreWebView2Async(env);
            _web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            _web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            _web.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _web.CoreWebView2.Settings.IsZoomControlEnabled = true;
            _web.CoreWebView2.Navigate($"http://127.0.0.1:{_port}/");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MostrarError("Falta el componente WebView2 de Microsoft.\n\nInstálalo desde: https://go.microsoft.com/fwlink/p/?LinkId=2124703");
        }
        catch (Exception ex)
        {
            MostrarError("No se pudo abrir UniCalender.\n\n" + ex.Message);
        }
    }

    private int LeerPuerto()
    {
        try
        {
            string ruta = Path.Combine(DirDatos(), "config.json");
            if (!File.Exists(ruta)) return 4271;
            using var doc = JsonDocument.Parse(File.ReadAllText(ruta));
            if (doc.RootElement.TryGetProperty("puerto", out var p) && p.TryGetInt32(out int puerto) && puerto > 0 && puerto < 65536)
                return puerto;
        }
        catch { /* usar puerto por defecto */ }
        return 4271;
    }

    private static string DirDatos()
    {
        string? env = Environment.GetEnvironmentVariable("UNICALENDER_DATA_DIR");
        if (!string.IsNullOrWhiteSpace(env)) return Path.GetFullPath(env);

        string portable = Path.Combine(AppContext.BaseDirectory, "data");
        if (Directory.Exists(portable)) return portable;

        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrWhiteSpace(appData)) appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "AppData", "Roaming");
        return Path.Combine(appData, "UniCalender");
    }

    private static string? BuscarServidor()
    {
        string[] candidatos =
        [
            Path.Combine(AppContext.BaseDirectory, "UniCalender.Server.exe"),
            Path.Combine(AppContext.BaseDirectory, "UniCalender.exe.server"),
            Path.Combine(Environment.CurrentDirectory, "UniCalender.Server.exe"),
        ];
        foreach (string c in candidatos)
        {
            if (File.Exists(c)) return c;
        }
        return null;
    }

    private void IniciarServidor(string serverExe)
    {
        var psi = new ProcessStartInfo
        {
            FileName = serverExe,
            Arguments = "--server",
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
            WorkingDirectory = AppContext.BaseDirectory,
        };
        psi.Environment["UNICALENDER_DATA_DIR"] = DirDatos();
        _server = Process.Start(psi);
    }

    private async Task<bool> ServidorSaludableAsync()
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMilliseconds(900) };
            var resp = await http.GetAsync($"http://127.0.0.1:{_port}/api/salud");
            return resp.IsSuccessStatusCode;
        }
        catch { return false; }
    }

    private async Task<bool> EsperarServidorAsync(TimeSpan timeout)
    {
        var fin = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < fin)
        {
            if (await ServidorSaludableAsync()) return true;
            await Task.Delay(250);
        }
        return false;
    }

    private void DetenerServidor()
    {
        try
        {
            if (_server != null && !_server.HasExited)
            {
                _server.Kill(entireProcessTree: true);
                _server.WaitForExit(3000);
            }
        }
        catch { /* el proceso ya pudo salir */ }
        finally
        {
            _server?.Dispose();
            _server = null;
        }
    }

    private void MostrarError(string mensaje)
    {
        var panel = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(18, 18, 24), Padding = new Padding(32) };
        var label = new Label
        {
            Dock = DockStyle.Fill,
            ForeColor = Color.FromArgb(232, 213, 163),
            Font = new Font("Segoe UI", 11f, FontStyle.Regular),
            Text = mensaje,
        };
        panel.Controls.Add(label);
        Controls.Add(panel);
        panel.BringToFront();
    }
}

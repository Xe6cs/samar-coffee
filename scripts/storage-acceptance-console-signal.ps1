$ErrorActionPreference = 'Stop'

# Run the CLI in a separate Windows console. Node's child.kill('SIGINT') on
# Windows terminates the process instead of delivering a console Ctrl+C event.
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class StorageAcceptanceConsole {
    private delegate bool ConsoleHandler(uint signal);
    private static readonly ConsoleHandler IgnoreHere = signal => signal == 0;
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool FreeConsole();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool AllocConsole();
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetConsoleCtrlHandler(ConsoleHandler handler, bool add);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GenerateConsoleCtrlEvent(uint signal, uint group);

    public static int Run(string executable, string arguments) {
        var input = new StreamReader(Console.OpenStandardInput());
        var output = Console.Out;
        var error = Console.Error;
        FreeConsole();
        if (!AllocConsole() || !SetConsoleCtrlHandler(null, false) || !SetConsoleCtrlHandler(IgnoreHere, true))
            throw new InvalidOperationException("Could not initialize the isolated console.");
        var settings = new ProcessStartInfo(executable, arguments) {
            UseShellExecute = false, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true
        };
        using (var child = new Process { StartInfo = settings }) {
            child.OutputDataReceived += (sender, line) => { if (line.Data != null) output.WriteLine(line.Data); };
            child.ErrorDataReceived += (sender, line) => { if (line.Data != null) error.WriteLine(line.Data); };
            child.Start();
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            var trigger = new Thread(() => {
                if (input.ReadLine() == "Ctrl+C")
                    error.WriteLine(GenerateConsoleCtrlEvent(0, 0)
                        ? "Sent isolated console Ctrl+C." : "Could not send isolated console Ctrl+C.");
            }) { IsBackground = true };
            trigger.Start();
            if (!child.WaitForExit(25000)) child.Kill();
            child.WaitForExit();
            return child.ExitCode;
        }
    }
}
'@

exit [StorageAcceptanceConsole]::Run($env:SAMAR_SIGNAL_NODE, $env:SAMAR_SIGNAL_ARGUMENTS)

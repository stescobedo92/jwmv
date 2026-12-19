using Jwmv.Cli.Commands;
using Jwmv.Core.Abstractions;
using Jwmv.Core.Models;
using NSubstitute;
using Spectre.Console.Cli;
using Spectre.Console.Testing;

namespace Jwmv.Tests;

public sealed class InstallCommandTests
{
    [Theory]
    [InlineData("install")]
    [InlineData("upgrade")]
    [InlineData("env")]
    public async Task CommandsShowTheIntegrityWarningOnce(string name)
    {
        using var console = new TestConsole();
        var manager = Substitute.For<ISdkVersionManager>();
        var installed = new InstalledSdkVersion
        {
            CandidateName = "gradle",
            Version = "9.5.1",
            Alias = "9.5.1",
            DisplayName = "Gradle",
            InstallDirectory = "gradle",
            HomeDirectory = "gradle",
            BinDirectory = "bin",
            HomeEnvironmentVariable = "GRADLE_HOME",
            PrimaryExecutableName = "gradle.bat",
            ArchiveType = "zip",
            PackageFileName = "gradle.zip",
            SourcePackageId = "gradle-9.5.1"
        };
        const string warning = "Integrity warning [test]";
        var result = new InstallSdkResult { InstalledVersion = installed, IntegrityWarning = warning };
        manager.GetConfigAsync(Arg.Any<CancellationToken>()).Returns(new AppConfig());
        manager.ListInstalledAsync("gradle", Arg.Any<CancellationToken>()).Returns(new[] { installed with { Version = "9.5.0", Alias = "9.5.0" } });
        manager.ListAvailableAsync(Arg.Any<SdkCatalogQuery>(), Arg.Any<CancellationToken>()).Returns(new[]
        {
            new SdkPackage
            {
                Id = installed.SourcePackageId,
                CandidateName = installed.CandidateName,
                Version = installed.Version,
                Alias = installed.Alias,
                DisplayName = installed.DisplayName,
                ArchiveType = installed.ArchiveType,
                FileName = installed.PackageFileName,
                DownloadUri = new Uri("https://example.invalid/gradle.zip")
            }
        });
        manager.InstallAsync(Arg.Any<InstallSdkRequest>(), Arg.Any<IProgress<InstallProgressUpdate>>(), Arg.Any<CancellationToken>()).Returns(result);
        manager.InstallProjectMissingAsync(null, false, Arg.Any<IProgress<InstallProgressUpdate>>(), Arg.Any<CancellationToken>()).Returns(new[] { result });

        (ICommand Command, CommandSettings Settings) invocation = name switch
        {
            "install" => (new InstallCommand(manager, console), new InstallCommand.Settings { CandidateOrVersion = "gradle", Version = "9.5.1" }),
            "upgrade" => (new UpgradeCommand(manager, console), new UpgradeCommand.Settings { CandidateOrVersion = "gradle" }),
            "env" => (new EnvCommand(manager, console), new EnvCommand.Settings { Action = "install" }),
            _ => throw new ArgumentOutOfRangeException(nameof(name))
        };
        var context = new CommandContext([], Substitute.For<IRemainingArguments>(), name, null);

        Assert.Equal(0, await invocation.Command.ExecuteAsync(context, invocation.Settings, CancellationToken.None));
        Assert.Single(console.Output.Split('\n'), line => line.Contains(warning, StringComparison.Ordinal));
    }
}

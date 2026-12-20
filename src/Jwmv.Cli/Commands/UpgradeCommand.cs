using Jwmv.Core.Abstractions;
using Jwmv.Core.Exceptions;
using Jwmv.Core.Models;
using Jwmv.Core.Utilities;
using Spectre.Console;
using Spectre.Console.Cli;

namespace Jwmv.Cli.Commands;

public sealed class UpgradeCommand(ISdkVersionManager manager, IAnsiConsole console) : AsyncCommand<UpgradeCommand.Settings>
{
    public sealed class Settings : CommandSettings
    {
        [CommandArgument(0, "[candidate-or-version]")]
        public string? CandidateOrVersion { get; init; }

        [CommandArgument(1, "[version]")]
        public string? Version { get; init; }
    }

    protected override async Task<int> ExecuteAsync(CommandContext context, Settings settings, CancellationToken cancellationToken)
    {
        var (candidateName, version) = CommandHelpers.ResolveCandidateAndVersion(settings.CandidateOrVersion, settings.Version);
        var candidateFilter = settings.CandidateOrVersion is null ? null : candidateName;
        var installedVersions = await manager.ListInstalledAsync(candidateFilter, cancellationToken);
        var targets = string.IsNullOrWhiteSpace(version)
            ? installedVersions
            : installedVersions.Where(item => MatchesTarget(item, version)).ToList();

        if (targets.Count == 0)
        {
            throw new JavaNotInstalledException(settings.CandidateOrVersion ?? "installed");
        }

        CommandHelpers.WriteHeader(console, "upgrade");
        var config = await manager.GetConfigAsync(cancellationToken);
        var catalog = await manager.ListAvailableAsync(new SdkCatalogQuery { CandidateName = candidateFilter, ForceRefresh = true }, cancellationToken);
        var newestFirst = Comparer<string>.Create(SdkIdentifier.CompareVersionsDescending);
        var available = catalog.ToLookup(item => $"{item.CandidateName}:{GetTrack(item.Version, item.DistributionAlias)}", StringComparer.OrdinalIgnoreCase);
        var tracks = targets.GroupBy(item => $"{item.CandidateName}:{GetTrack(item.Version, item.DistributionAlias)}", StringComparer.OrdinalIgnoreCase);
        foreach (var group in tracks)
        {
            var installed = group.MinBy(item => item.Version, newestFirst)!;
            var track = GetTrack(installed.Version, installed.DistributionAlias);
            var latest = available[group.Key].MinBy(item => item.Version, newestFirst);
            if (latest is null)
            {
                CommandHelpers.WriteWarning(console, $"No catalog entry for {installed.CandidateName} {track}. Keeping {installed.Alias}.");
                continue;
            }

            if (newestFirst.Compare(latest.Version, installed.Version) >= 0)
            {
                CommandHelpers.WriteInfo(console, $"{installed.CandidateName} {track} is up to date ({installed.Alias}).");
                continue;
            }

            var result = await CommandHelpers.RunInstallProgressAsync(
                console,
                $"Upgrading {installed.CandidateName} {track}",
                progress => manager.InstallAsync(new InstallSdkRequest
                {
                    CandidateName = installed.CandidateName,
                    Version = latest.Alias,
                    RequireExactAlias = true,
                    SetAsDefault = config.DefaultVersions.TryGetValue(installed.CandidateName, out var defaultAlias) &&
                        group.Any(item => string.Equals(defaultAlias, item.Alias, StringComparison.OrdinalIgnoreCase))
                }, progress, cancellationToken));

            if (result is null)
            {
                return -1;
            }

            if (result.AlreadyInstalled)
            {
                CommandHelpers.WriteInfo(console, $"{installed.CandidateName} {track} already points to the latest installed package ({result.InstalledVersion.Alias}).");
            }
            else
            {
                CommandHelpers.WriteSuccess(console, $"Upgraded {installed.CandidateName} {track} -> {result.InstalledVersion.Alias}");
            }

            CommandHelpers.WriteIntegrityWarning(console, result);
        }

        return 0;
    }

    private static bool MatchesTarget(InstalledSdkVersion item, string version) =>
        string.Equals(GetTrack(item.Version, item.DistributionAlias), version, StringComparison.OrdinalIgnoreCase)
        || (item.Alias.StartsWith(version, StringComparison.OrdinalIgnoreCase)
            && (item.Alias.Length == version.Length || item.Alias[version.Length] is '.' or '-' or '+'));

    private static string GetTrack(string version, string? distribution)
    {
        var digits = new string(version.TakeWhile(char.IsAsciiDigit).ToArray());
        var major = digits.Length == 0 ? version : digits;
        return string.IsNullOrWhiteSpace(distribution) ? major : $"{major}-{distribution}";
    }
}

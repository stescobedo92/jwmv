namespace Jwmv.Core.Models;

public sealed record InstallSdkResult
{
    public required InstalledSdkVersion InstalledVersion { get; init; }
    public bool AlreadyInstalled { get; init; }
    public bool DefaultWasUpdated { get; init; }

    /// <summary>
    /// Set when the caller explicitly allowed an installation without a published checksum.
    /// </summary>
    public string? IntegrityWarning { get; init; }
}

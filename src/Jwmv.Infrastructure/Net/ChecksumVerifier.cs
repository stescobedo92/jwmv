using System.Security.Cryptography;
using Jwmv.Core.Abstractions;
using Jwmv.Core.Exceptions;
using Jwmv.Core.Models;

namespace Jwmv.Infrastructure.Net;

public sealed class ChecksumVerifier : IChecksumVerifier
{
    public async Task<ChecksumVerificationResult> VerifyAsync(string filePath, string expectedChecksum, string checksumType, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(expectedChecksum);
        ArgumentException.ThrowIfNullOrWhiteSpace(checksumType);

        var normalizedType = checksumType.Trim().ToLowerInvariant() switch
        {
            "sha256" or "sha-256" => "sha256",
            "sha512" or "sha-512" => "sha512",
            _ => throw new IntegrityVerificationException($"Checksum type '{checksumType}' is not supported. Use SHA-256 or SHA-512.")
        };

        await using var stream = File.OpenRead(filePath);
        var hash = string.Equals(normalizedType, "sha256", StringComparison.Ordinal)
            ? await SHA256.HashDataAsync(stream, cancellationToken)
            : await SHA512.HashDataAsync(stream, cancellationToken);

        var actual = Convert.ToHexStringLower(hash);
        var expected = ExtractChecksumValue(expectedChecksum).ToLowerInvariant();
        return new ChecksumVerificationResult
        {
            IsValid = string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase),
            Expected = expected,
            Actual = actual,
            Algorithm = normalizedType
        };
    }

    private static string ExtractChecksumValue(string value) =>
        value.Trim().Split([' ', '\t', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries)[0];
}

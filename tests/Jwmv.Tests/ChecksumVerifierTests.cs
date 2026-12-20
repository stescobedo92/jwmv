using System.Security.Cryptography;
using System.Text;
using Jwmv.Core.Exceptions;
using Jwmv.Infrastructure.Net;

namespace Jwmv.Tests;

public sealed class ChecksumVerifierTests : IDisposable
{
    private readonly string _filePath = Path.Combine(Path.GetTempPath(), "jwmv-checksum-tests", Guid.NewGuid().ToString("n") + ".bin");
    private readonly byte[] _content = Encoding.UTF8.GetBytes("jwmv checksum fixture");

    public ChecksumVerifierTests()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_filePath)!);
        File.WriteAllBytes(_filePath, _content);
    }

    [Fact]
    public async Task VerifyAsync_AcceptsSha256InChecksumFileFormat()
    {
        var expected = Convert.ToHexString(SHA256.HashData(_content)).ToLowerInvariant();

        var result = await new ChecksumVerifier().VerifyAsync(_filePath, $"{expected} *archive.zip", "sha256", CancellationToken.None);

        Assert.True(result.IsValid);
        Assert.Equal("sha256", result.Algorithm);
    }

    [Fact]
    public async Task VerifyAsyncAcceptsSha512WithADash()
    {
        var expected = Convert.ToHexString(SHA512.HashData(_content));

        var result = await new ChecksumVerifier().VerifyAsync(_filePath, expected, "SHA-512", CancellationToken.None);

        Assert.True(result.IsValid);
        Assert.Equal("sha512", result.Algorithm);
    }

    [Fact]
    public async Task VerifyAsync_DetectsMismatch()
    {
        var result = await new ChecksumVerifier().VerifyAsync(_filePath, new string('0', 64), "SHA256", CancellationToken.None);

        Assert.False(result.IsValid);
    }

    [Theory]
    [InlineData("sha1")]
    [InlineData("SHA-1")]
    [InlineData("md5")]
    [InlineData("crc32")]
    public async Task VerifyAsyncRejectsUnsupportedAlgorithms(string algorithm)
    {
        await Assert.ThrowsAsync<IntegrityVerificationException>(() => new ChecksumVerifier().VerifyAsync(_filePath, "abc", algorithm, CancellationToken.None));
    }

    public void Dispose()
    {
        if (File.Exists(_filePath))
        {
            File.Delete(_filePath);
        }
    }
}

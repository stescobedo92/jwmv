using System.Text;
using Jwmv.Core.Exceptions;

namespace Jwmv.Infrastructure.Net;

/// <summary>Applies the client's timeout to each network read after ResponseHeadersRead completes.</summary>
internal sealed class HttpBodyReader(Stream stream, TimeSpan timeout, CancellationToken cancellationToken) : IDisposable
{
    private const int MaxVerificationBytes = 64 * 1024;
    private readonly CancellationTokenSource _readCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);

    public async ValueTask<int> ReadAsync(Memory<byte> buffer)
    {
        _readCancellation.CancelAfter(timeout);
        try
        {
            return await stream.ReadAsync(buffer, _readCancellation.Token);
        }
        catch (OperationCanceledException) when (_readCancellation.IsCancellationRequested && !cancellationToken.IsCancellationRequested)
        {
            throw new JwmvException($"Download timed out after {timeout.TotalSeconds} seconds without data.");
        }
        finally
        {
            // Disk writes and progress reporting must not consume the next read's time budget.
            _readCancellation.CancelAfter(Timeout.InfiniteTimeSpan);
        }
    }

    public static async Task<string> ReadVerificationTextAsync(HttpContent content, TimeSpan timeout, CancellationToken cancellationToken)
    {
        const string tooLarge = "Checksum or signature data exceeds the 64 KiB limit.";
        if (content.Headers.ContentLength is > MaxVerificationBytes)
        {
            throw new IntegrityVerificationException(tooLarge);
        }

        await using var stream = await content.ReadAsStreamAsync(cancellationToken);
        using var reader = new HttpBodyReader(stream, timeout, cancellationToken);
        var buffer = new byte[MaxVerificationBytes + 1];
        var total = 0;
        while (total < buffer.Length)
        {
            var read = await reader.ReadAsync(buffer.AsMemory(total));
            if (read == 0)
            {
                return Encoding.UTF8.GetString(buffer, 0, total).Trim();
            }

            total += read;
        }

        throw new IntegrityVerificationException(tooLarge);
    }

    public void Dispose() => _readCancellation.Dispose();
}

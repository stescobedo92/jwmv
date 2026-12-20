# Security Policy

We take the security of **jwmv** seriously. This document explains which versions receive security fixes and how to responsibly report a vulnerability.

## Supported versions

Security fixes are delivered in new versions. Use the [latest stable release](https://github.com/stescobedo92/jwmv/releases/latest). Self-contained Windows builds include their own runtime, so installing a newer .NET runtime on Windows does not update an existing executable.

We recommend always running the most recent release. You can check your installed version with `jwmv --version` and upgrade with `jwmv selfupdate`, which verifies the SHA-256 and Sigstore signature of the release asset before installing it.

## Release integrity

Every release asset (`jwmv-win-x64.zip`, `jwmv-win-arm64.zip`) is published together with:

- `<asset>.sha256` — SHA-256 checksum,
- `<asset>.sig` and `<asset>.pem` — cosign keyless signature and Fulcio certificate issued to the GitHub Actions release workflow of this repository,
- `<asset>.sigstore.json` — the Sigstore bundle.

`jwmv selfupdate` and the npm installer refuse assets that do not verify. You can verify a download manually with `cosign verify-blob` (see the README).

Verification runs offline against the Sigstore root embedded in the clients: they check the certificate chain, the code-signing usage, the identity of this repository's `release.yml` workflow and the GitHub Actions OIDC issuer, evaluated at the start of the certificate's validity window. They do not query the Rekor transparency log, so they cannot prove *when* a signature was produced; the published `.sigstore.json` bundles let you verify log inclusion yourself with `cosign verify-blob --bundle`.

## Security automation

- The release workflow runs the same .NET and Node.js checks as CI against the release commit before signing or publishing. The Windows ZIPs include the .NET 10 runtime. Rebuild and publish a new version to deliver runtime patches.
- The workflow verifies both archives, the signatures and all uploaded file digests before publishing a draft. A retry checks the original proofs and reuses matching files. If the commit or content changes, use a new version. WinGet receives the verified ZIP hashes.
- [Release immutability](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) protects new tags and assets after publication. The workflow requires GitHub to confirm immutability before distributing packages to NuGet, npm and WinGet. This setting does not apply retroactively to earlier releases.
- NuGet uses [trusted publishing](https://learn.microsoft.com/en-us/nuget/nuget-org/trusted-publishing) through `release.yml` and the `JWMV_PRODUCTION` environment. Set the environment variable `NUGET_USER` to the NuGet account name. Only the NuGet upload job requests a temporary NuGet key. It receives the packaged tool and symbols from a separate build job.
- To retry NuGet for an existing version, run `release.yml` from `main`, enter the version without the `v` prefix and enable `nuget_only`. The workflow verifies GitHub's release attestation, checks that the tag belongs to the history of `main`, then tests and packages the tagged commit. The retry leaves GitHub releases, npm and WinGet untouched.
- Changes to `main` require an up-to-date pull request, resolved review conversations, the .NET build, the Node.js test matrix and all three CodeQL jobs. The branch rules block deletion and force pushes.
- CodeQL analyses the C# sources, the npm installer and the GitHub Actions workflows on every pull request and on a weekly schedule.
- Dependabot alerts and security updates are enabled alongside scheduled updates for GitHub Actions, NuGet and npm dependencies. CI fails when a vulnerable NuGet package (including transitive ones) is detected.
- Every action used by the workflows is pinned to a commit SHA and runs with the minimum permissions it needs.

## Reporting a vulnerability

Please **do not** open public GitHub issues, discussions, or pull requests for security problems. Instead, use one of the private channels below:

1. **GitHub Private Vulnerability Reporting** — preferred.
   Go to [https://github.com/stescobedo92/jwmv/security/advisories/new](https://github.com/stescobedo92/jwmv/security/advisories/new) and submit a private advisory. This lets us discuss, patch, and coordinate disclosure in a single thread.
2. **Email** — send details to **stescobedo.31@gmail.com**. Use a clear subject line such as `[jwmv security] <short summary>`.

Please include, to the extent you can:

- A description of the issue and the impact you believe it has.
- Steps to reproduce, or a minimal proof of concept.
- The jwmv version (`jwmv --version`), Windows version, and architecture.
- Any suggested mitigations you've already identified.

## What to expect

- **Acknowledgement within 72 hours** of your initial report.
- An initial assessment (severity, affected versions, likely fix timeline) shortly after.
- Regular updates while we investigate and prepare a fix.
- Credit in the release notes and/or GitHub Security Advisory, unless you prefer to remain anonymous.

We aim to ship a fix, publish a coordinated advisory, and notify users via the release channel (GitHub Releases, winget, npm, NuGet) as quickly as responsibly possible.

## Disclosure policy

We follow a **coordinated disclosure** model:

- Please give us a reasonable window to ship a fix before any public disclosure. A 90-day window is a common baseline, but we'll work with you on the timeline based on severity and complexity.
- We will **not** accept or act on reports that are already public exploits, weaponized PoCs posted openly, or issues disclosed before we've had a chance to respond. Coordinated reports always get priority.
- Once a fix is released, we publish a GitHub Security Advisory describing the issue, affected versions, and remediation.

## Out of scope

The following are generally **not** considered security vulnerabilities in jwmv:

- Vulnerabilities in third-party JDK distributions installed by jwmv — report these upstream to the vendor.
- Social engineering, phishing, or physical attacks.
- Missing security headers on static documentation pages.
- Denial of service that requires local administrator access.

Thank you for helping keep jwmv and its users safe.

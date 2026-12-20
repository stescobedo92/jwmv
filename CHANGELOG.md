# Changelog

## [Unreleased]

## [2.0.0](https://github.com/stescobedo92/jwmv/releases/tag/v2.0.0)

### Changed

- Windows binaries now include .NET 10. The global tool requires the .NET 10 runtime. The npm installer supports Node.js 24 and 26 LTS.
- SDK installations now require SHA-256 or SHA-512. The explicit `--allow-unverified` option applies only to missing checksums. Older packages with only MD5 or SHA-1 are rejected.
- Releases must pass CI before signing. The workflow verifies draft assets and refuses to overwrite published files.
- Tests use xUnit v3 with the VSTest adapter and support cancellation by the test runner.
- The release workflow verifies the Cosign 3 bundle, checks the detached signature with the npm installer and requires GitHub to confirm immutability before publishing packages.

### Fixed

- All installation commands display integrity warnings consistently.
- Upgrades select a newer release for the same SDK, major version and distribution before checking whether it is installed.
- Catalog filtering checks prerelease markers without a regular expression timeout.
- The CLI cancels stalled response reads and cleans up partial downloads.
- Git preserves the signed npm test fixture on Windows.

import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { appendFileSync, createReadStream, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import installer from "../../npm/scripts/installer-core.js";

const architectures = ["x64", "arm64"];
const proofs = [".sig", ".pem", ".sigstore.json"];

function execute(tool, ...args) {
  return execFileSync(tool, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// The releases list includes drafts for callers with write access. A lookup error must stop publication.
function findRelease(run, repo, tag) {
  const id = run("gh", "api", "--paginate", repo + "/releases?per_page=100",
    "--jq", '.[] | select(.tag_name == "' + tag + '") | .id');
  if (!id) return null;
  if (!/^\d+$/.test(id)) throw new Error("Ambiguous release for " + tag);
  const release = JSON.parse(run("gh", "api", repo + "/releases/" + id));
  if (release.tag_name !== tag || String(release.id) !== id || typeof release.draft !== "boolean") {
    throw new Error("Release changed during lookup.");
  }
  return release;
}

function checkTag(run, tag, sha, manual, release) {
  const ref = "refs/tags/" + tag;
  const output = run("git", "ls-remote", "--tags", "origin", ref, ref + "^{}");
  // GitHub uses target_commitish only when creating a missing tag.
  if (!output && manual && (!release || release.draft)) {
    if (release && release.target_commitish !== sha) throw new Error("Draft targets a different commit.");
    return;
  }
  // Annotated tags include both the tag object and its peeled commit.
  const refs = new Map(output.split(/\r?\n/).map(line => line.split("\t").reverse()));
  if ((refs.get(ref + "^{}") ?? refs.get(ref)) !== sha) {
    throw new Error("Release tag does not resolve to the tested commit.");
  }
}

function checkAssets(release, files) {
  if (!Array.isArray(release?.assets) || release.assets.length !== files.size) throw new Error("Unexpected release asset set.");
  if (!release.draft && release.immutable !== true) {
    throw new Error("GitHub has not confirmed release immutability. Stopping package distribution.");
  }
  for (const [name, digest] of files) {
    const asset = release.assets.find(item => item.name === name);
    if (asset?.state !== "uploaded" || asset.digest !== "sha256:" + digest) {
      throw new Error("Release asset mismatch for " + name + ". Use a new version for different content.");
    }
  }
}

// Cosign 3 writes a bundle. Keep the detached files consumed by existing installations.
function exportDetachedProofs(file) {
  const bundle = JSON.parse(readFileSync(file + ".sigstore.json", "utf8"));
  const signature = bundle.messageSignature?.signature;
  const certificate = bundle.verificationMaterial?.certificate?.rawBytes;
  if (!signature || !certificate) throw new Error("Missing signature or certificate in Sigstore bundle.");
  const leaf = new X509Certificate(Buffer.from(certificate, "base64"));
  writeFileSync(file + ".sig", signature, { flag: "wx" });
  writeFileSync(file + ".pem", leaf.toString(), { flag: "wx" });
}

export async function publishRelease({ repository, tag, sha, event, dir }, run = execute, trustRoot = installer.SIGSTORE_TRUST_ROOT) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || !/^[0-9a-f]{40}$/.test(sha) || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error("Invalid release metadata.");
  }
  const repo = "repos/" + repository;
  const current = findRelease(run, repo, tag);
  const manual = event === "workflow_dispatch";
  checkTag(run, tag, sha, manual, current);

  const identity = [
    "--certificate-identity-regexp", "^https://github.com/" + repository.replaceAll(".", "\\.") + "/\\.github/workflows/release\\.yml@refs/",
    "--certificate-oidc-issuer", "https://token.actions.githubusercontent.com",
  ];
  const files = new Map();
  const hashes = {};
  for (const arch of architectures) {
    const name = "jwmv-win-" + arch + ".zip";
    const file = join(dir, name);
    const digest = await sha256(file);
    if (readFileSync(file + ".sha256", "utf8").trim() !== digest + " *" + name) {
      throw new Error("Invalid local checksum for " + name);
    }
    hashes[arch] = digest;
    files.set(name, digest);
    files.set(name + ".sha256", await sha256(file + ".sha256"));

    if (current) {
      // Keyless signatures differ between runs. Revalidate the original proofs, never replace them.
      run("gh", "release", "download", tag, "--dir", dir, ...proofs.flatMap(ext => ["--pattern", name + ext]));
    } else {
      run("cosign", "sign-blob", "--yes", "--bundle", file + ".sigstore.json", file);
    }
    run("cosign", "verify-blob", ...identity, "--bundle", file + ".sigstore.json", file);
    if (!current) exportDetachedProofs(file);
    installer.verifySignature(readFileSync(file), readFileSync(file + ".sig", "utf8"),
      readFileSync(file + ".pem", "utf8"), repository, trustRoot);
    for (const ext of proofs) files.set(name + ext, await sha256(file + ext));
  }

  if (!current) {
    run("gh", "release", "create", tag, "--draft", "--target", sha, "--title", "jwmv " + tag.slice(1),
      "--notes", "Automated release for jwmv " + tag.slice(1) + ".", ...Array.from(files.keys(), name => join(dir, name)));
  }
  const release = findRelease(run, repo, tag);
  checkAssets(release, files);
  if (current ? current.id !== release.id || current.draft !== release.draft : !release.draft) {
    throw new Error("Release changed during verification.");
  }
  if (release.draft) {
    checkTag(run, tag, sha, manual, release);
    const published = JSON.parse(run("gh", "api", repo + "/releases/" + release.id, "-X", "PATCH", "-F", "draft=false"));
    if (published.id !== release.id || published.draft !== false || published.tag_name !== tag) {
      throw new Error("Release publication failed.");
    }
    checkAssets(published, files);
  }
  checkTag(run, tag, sha, false, release);
  return hashes;
}

if (import.meta.main) {
  const hashes = await publishRelease({
    repository: process.env.GITHUB_REPOSITORY, tag: process.env.RELEASE_TAG,
    sha: process.env.GITHUB_SHA, event: process.env.GITHUB_EVENT_NAME, dir: "release-assets",
  });
  for (const [arch, hash] of Object.entries(hashes)) appendFileSync(process.env.GITHUB_OUTPUT, arch + "=" + hash + "\n");
}

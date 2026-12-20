import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { publishRelease } from "./release.mjs";

const sha = "a".repeat(40);
const tag = "v9.9.9";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const sample = name => readFileSync(new URL("../../npm/test/fixtures/sigstore/" + name, import.meta.url));
const blob = sample("blob.bin");
const trustRoot = {
  roots: [sample("test-root.pem").toString()],
  intermediates: [sample("test-intermediate.pem").toString()],
};

// Only local files are real. The runner never invokes Git, GitHub or the signing service.
function fixture(t, event = "push") {
  const dir = mkdtempSync(join(tmpdir(), "jwmv-release-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const options = { repository: "example-org/example-repo", tag, sha, event, dir };
  const remote = { commit: event === "push" ? sha : null, release: null, writes: [], verified: 0 };
  const uploaded = new Map();
  for (const arch of ["x64", "arm64"]) {
    const name = "jwmv-win-" + arch + ".zip";
    writeFileSync(join(dir, name), blob);
    writeFileSync(join(dir, name + ".sha256"), digest(blob) + " *" + name + "\r\n");
  }

  function run(tool, ...args) {
    if (tool === "git" && args[0] === "ls-remote") {
      return remote.commit ? "b".repeat(40) + "\trefs/tags/" + tag + "\n" + remote.commit + "\trefs/tags/" + tag + "^{}" : "";
    }
    if (tool === "cosign" && args[0] === "sign-blob") {
      const rawBytes = new X509Certificate(sample("leaf-ok.pem")).raw.toString("base64");
      assert.deepEqual(args.slice(0, 3), ["sign-blob", "--yes", "--bundle"]);
      writeFileSync(args[3], JSON.stringify({
        verificationMaterial: remote.missingCertificate ? {} : { certificate: { rawBytes } },
        messageSignature: { signature: sample("leaf-ok.sig").toString().trim() },
      }));
      return "";
    }
    if (tool === "cosign" && args[0] === "verify-blob") {
      assert.ok(args.includes("--bundle"));
      assert.ok(args.includes("--certificate-identity-regexp"));
      assert.ok(args.includes("--certificate-oidc-issuer"));
      if (remote.rejectSignature) throw new Error("Signature rejected");
      remote.verified++;
      return "";
    }
    assert.equal(tool, "gh");
    if (args[0] === "api" && args.includes("--paginate")) return remote.release ? "42" : "";
    if (args[0] === "api" && args[1].endsWith("/releases/42")) {
      if (args.includes("PATCH")) {
        assert.ok(args.includes("draft=false"));
        assert.ok(remote.release.draft);
        if (remote.interrupted) throw new Error("Publication interrupted");
        remote.writes.push("publish");
        remote.commit = sha;
        remote.release.draft = false;
        remote.release.immutable = !remote.mutable;
      }
      return JSON.stringify(remote.release);
    }
    if (args[0] === "release" && args[1] === "create") {
      assert.ok(args.includes("--draft"));
      assert.equal(args[args.indexOf("--target") + 1], sha);
      assert.equal(remote.verified, 2);
      remote.writes.push("draft");
      for (const path of args.slice(-10)) uploaded.set(basename(path), readFileSync(path));
      const assets = Array.from(uploaded, ([name, bytes]) => ({
        name, state: "uploaded", digest: "sha256:" + digest(bytes),
      }));
      if (remote.incomplete) assets.pop();
      remote.release = { id: 42, tag_name: tag, target_commitish: remote.commit ? "main" : sha, draft: true, assets };
      return "";
    }
    if (args[0] === "release" && args[1] === "download") {
      args.forEach((arg, i) => {
        if (arg === "--pattern") {
          const name = args[i + 1];
          const bytes = remote.badSignature && name.endsWith(".sig") ? sample("leaf-selfsigned.sig") : uploaded.get(name);
          writeFileSync(join(dir, name), bytes);
        }
      });
      return "";
    }
    assert.fail("Unexpected operation " + args.join(" "));
  }
  return { dir, remote, publish: () => publishRelease(options, run, trustRoot) };
}

for (const event of ["push", "workflow_dispatch"]) {
  test(event + " verifies both archives, publishes a complete draft and leaves a matching retry unchanged", async t => {
    const { remote, publish } = fixture(t, event);
    const expected = { x64: digest(blob), arm64: digest(blob) };
    assert.deepEqual(await publish(), expected);
    assert.deepEqual(remote.writes, ["draft", "publish"]);
    assert.deepEqual(await publish(), expected);
    assert.deepEqual(remote.writes, ["draft", "publish"]);
    assert.equal(remote.verified, 4);
  });
}

test("a different tag commit stops publication before signing", async t => {
  const { remote, publish } = fixture(t);
  remote.commit = "c".repeat(40);
  await assert.rejects(publish(), /tested commit/);
  assert.deepEqual(remote.writes, []);
});

test("a complete draft can be retried if the existing tag matches the tested commit", async t => {
  const { remote, publish } = fixture(t);
  remote.interrupted = true;
  await assert.rejects(publish(), /Publication interrupted/);
  remote.interrupted = false;
  await publish();
  assert.deepEqual(remote.writes, ["draft", "publish"]);
  assert.equal(remote.verified, 4);
});

test("manual publication rejects a draft for a different commit when no tag exists", async t => {
  const { remote, publish } = fixture(t, "workflow_dispatch");
  remote.interrupted = true;
  await assert.rejects(publish(), /Publication interrupted/);
  remote.release.target_commitish = "b".repeat(40);
  remote.interrupted = false;
  await assert.rejects(publish(), /different commit/);
  assert.deepEqual(remote.writes, ["draft"]);
});

test("a missing remote tag blocks retries of a published release even for manual runs", async t => {
  const { remote, publish } = fixture(t, "workflow_dispatch");
  await publish();
  remote.commit = null;
  await assert.rejects(publish(), /tested commit/);
  assert.deepEqual(remote.writes, ["draft", "publish"]);
});

test("a failed signature check prevents a draft", async t => {
  const { remote, publish } = fixture(t);
  remote.rejectSignature = true;
  await assert.rejects(publish(), /Signature rejected/);
  assert.deepEqual(remote.writes, []);
});

test("a missing asset leaves the release in draft", async t => {
  const { remote, publish } = fixture(t);
  remote.incomplete = true;
  await assert.rejects(publish(), /asset set/);
  assert.deepEqual(remote.writes, ["draft"]);
});

test("a bundle missing its certificate never reaches GitHub", async t => {
  const { remote, publish } = fixture(t);
  remote.missingCertificate = true;
  await assert.rejects(publish(), /Missing signature or certificate/);
  assert.deepEqual(remote.writes, []);
});

test("a retry rechecks the detached signature with the installer", async t => {
  const { remote, publish } = fixture(t);
  await publish();
  remote.badSignature = true;
  await assert.rejects(publish(), /signature does not match/);
  assert.deepEqual(remote.writes, ["draft", "publish"]);
});

test("a mutable release blocks the downstream packages on publication and on retry", async t => {
  const { remote, publish } = fixture(t);
  remote.mutable = true;
  await assert.rejects(publish(), /immutability/);
  await assert.rejects(publish(), /immutability/);
  assert.deepEqual(remote.writes, ["draft", "publish"]);
});

test("a retry cannot change published content", async t => {
  const { remote, publish } = fixture(t);
  await publish();
  remote.release.assets[0].digest = "sha256:" + digest("different");
  await assert.rejects(publish(), /asset mismatch/);
  assert.deepEqual(remote.writes, ["draft", "publish"]);
});

test("a wrong checksum stops publication", async t => {
  const { dir, remote, publish } = fixture(t);
  writeFileSync(join(dir, "jwmv-win-arm64.zip"), "different");
  await assert.rejects(publish(), /Invalid local checksum/);
  assert.deepEqual(remote.writes, []);
});

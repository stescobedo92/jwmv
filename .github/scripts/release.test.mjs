import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { publishRelease } from "./release.mjs";

const sha = "a".repeat(40);
const tag = "v1.2.3";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// Only local files are real. The runner never invokes Git, GitHub or the signing service.
function fixture(t, event = "push") {
  const dir = mkdtempSync(join(tmpdir(), "jwmv-release-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const options = { repository: "owner/jwmv", tag, sha, event, dir };
  const remote = { commit: event === "push" ? sha : null, release: null, writes: [], verified: 0 };
  for (const arch of ["x64", "arm64"]) {
    const name = "jwmv-win-" + arch + ".zip";
    writeFileSync(join(dir, name), arch);
    writeFileSync(join(dir, name + ".sha256"), digest(arch) + " *" + name + "\r\n");
  }

  function run(tool, ...args) {
    if (tool === "git" && args[0] === "ls-remote") {
      return remote.commit ? "b".repeat(40) + "\trefs/tags/" + tag + "\n" + remote.commit + "\trefs/tags/" + tag + "^{}" : "";
    }
    if (tool === "cosign" && args[0] === "sign-blob") {
      for (const ext of [".sig", ".pem", ".sigstore.json"]) writeFileSync(args.at(-1) + ext, "proof");
      return "";
    }
    if (tool === "cosign" && args[0] === "verify-blob") {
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
      }
      return JSON.stringify(remote.release);
    }
    if (args[0] === "release" && args[1] === "create") {
      assert.ok(args.includes("--draft"));
      assert.equal(args[args.indexOf("--target") + 1], sha);
      assert.equal(remote.verified, 4);
      remote.writes.push("draft");
      const assets = args.slice(-10).map(path => ({
        name: basename(path), state: "uploaded", digest: "sha256:" + digest(readFileSync(path)),
      }));
      if (remote.incomplete) assets.pop();
      remote.release = { id: 42, tag_name: tag, target_commitish: remote.commit ? "main" : sha, draft: true, assets };
      return "";
    }
    if (args[0] === "release" && args[1] === "download") {
      args.forEach((arg, i) => {
        if (arg === "--pattern") writeFileSync(join(dir, args[i + 1]), "proof");
      });
      return "";
    }
    assert.fail("Unexpected operation " + args.join(" "));
  }
  return { dir, remote, publish: () => publishRelease(options, run) };
}

for (const event of ["push", "workflow_dispatch"]) {
  test(event + " verifies both archives, publishes a complete draft and leaves a matching retry unchanged", async t => {
    const { remote, publish } = fixture(t, event);
    const expected = { x64: digest("x64"), arm64: digest("arm64") };
    assert.deepEqual(await publish(), expected);
    assert.deepEqual(remote.writes, ["draft", "publish"]);
    assert.deepEqual(await publish(), expected);
    assert.deepEqual(remote.writes, ["draft", "publish"]);
    assert.equal(remote.verified, 8);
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
  assert.equal(remote.verified, 8);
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

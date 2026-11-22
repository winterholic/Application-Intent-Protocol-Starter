import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const script = join(root, "scripts/verify-core.mjs");
const SHA = /^[0-9a-f]{40}$/;

let base: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "makeaip-verify-core-"));
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const read = async (path: string) => readFile(join(root, path), "utf8");

describe("core-pin.json", () => {
  it("Core 저장소와 40자 커밋을 가진다", async () => {
    const pin = JSON.parse(await read("core-pin.json"));
    expect(pin.repository).toBe("https://github.com/winterholic/Application-Intent-Protocol");
    expect(pin.sha).toMatch(SHA);
  });

  // 고정 커밋의 정본은 core-pin.json 하나다. 다른 파일이 같은 커밋을 베껴 두면 올릴 때 한쪽만 남는다.
  it.each([".github/workflows/ci.yml", "README.md", "docs/upstream.md", "docs/architecture.md", "packages/generator/src/templates.ts"])(
    "%s는 고정 커밋을 복사해 두지 않는다",
    async (file) => {
      const pin = JSON.parse(await read("core-pin.json"));
      expect(await read(file)).not.toContain(pin.sha.slice(0, 8));
    },
  );

  it("CI는 두 모드(pinned, main)를 모두 돌리고 고정 커밋을 core-pin.json에서 읽는다", async () => {
    const ci = await read(".github/workflows/ci.yml");
    expect(ci).toMatch(/core:\s*\[pinned, main\]/u);
    expect(ci).toContain("core-pin.json");
    expect(ci).toContain("scripts/verify-core.mjs");
  });
});

describe("scripts/verify-core.mjs", () => {
  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync("node", [script, ...args], { encoding: "utf8", env: { ...process.env, ...env } });

  it("모드 값이 잘못되면 실행하지 않는다", () => {
    const result = run(["--core", "latest"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--core 값이");
  });

  it("검증 대상 커밋과 다른 checkout이면 멈추고, 실패해도 어느 커밋이었는지 기록한다", async () => {
    const dir = join(base, "core");
    const git = (...args: string[]) =>
      spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: dir, encoding: "utf8" });
    spawnSync("git", ["init", "--quiet", dir]);
    git("commit", "--allow-empty", "--quiet", "-m", "x");
    const target = "a".repeat(40);
    const resultFile = join(base, "result.json");

    const result = run(["--core", target, "--core-dir", dir, "--result", resultFile]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("검증 대상 커밋");
    const record = JSON.parse(await readFile(resultFile, "utf8"));
    expect(record).toMatchObject({ mode: "sha", coreSha: target, coreShaSource: "--core", status: "fail" });
    expect(record.error).toContain(target);
  });

  it("pinned 모드는 core-pin.json의 커밋을 쓴다", async () => {
    const pin = JSON.parse(await read("core-pin.json"));
    const dir = join(base, "core");
    spawnSync("git", ["init", "--quiet", dir]);
    const resultFile = join(base, "result.json");
    run(["--core", "pinned", "--core-dir", dir, "--result", resultFile]);
    const record = JSON.parse(await readFile(resultFile, "utf8"));
    expect(record).toMatchObject({ mode: "pinned", coreSha: pin.sha, coreShaSource: "core-pin.json" });
  });
});

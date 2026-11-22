// 생성 프로젝트를 "어느 Core 커밋으로" 검증하는지 고정하고 기록하는 진입점.
//
//   node scripts/verify-core.mjs --core main          # Core origin/main 최신 커밋을 따라간다
//   node scripts/verify-core.mjs --core pinned        # core-pin.json의 커밋(재현 가능한 고정 모드)
//   node scripts/verify-core.mjs --core <40자 SHA>    # 임의의 커밋을 직접 고정
//
// 선택 인자
//   --core-dir <path>     이미 받아 둔 Core checkout. HEAD가 해석된 커밋과 다르거나 작업 트리가 더러우면 멈춘다(수정하지 않는다).
//                         없으면 $TMPDIR/makeaip-core/<sha>에 clone한다.
//   --core-sha <sha>      해석 단계를 건너뛰고 이 커밋을 쓴다. CI가 checkout한 커밋과 기록이 어긋나지 않게 할 때 쓴다.
//   --result <file>       결과 JSON 경로. 기본값 verify-result/<mode>-<sha 앞 12자>.json
//
// 환경 변수
//   AIP_E2E_DATABASE_URL  검증 전용으로 버려도 되는 PostgreSQL 17 (scripts/e2e-generated.mjs와 같다)
//
// 하는 일: 커밋 확정 → 그 커밋에서 `aip`와 SDK tarball 빌드 → scripts/e2e-generated.mjs(생성→check→DB 초기화→serve→SDK 호출) →
// 어느 커밋·바이너리·SDK로 돌렸는지와 통과 여부를 결과 JSON에 쓴다. 빌드를 이 스크립트가 직접 하므로 기록된 커밋과 실행한 엔진·SDK가
// 같은 checkout에서 나온 것임이 구조적으로 보장된다. 실패해도 결과 JSON은 남긴다. Core 저장소는 읽기만 한다(빌드 산출물은 Core의 target/에 쌓인다).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const starterRoot = resolve(here, "..");
const pin = JSON.parse(readFileSync(join(starterRoot, "core-pin.json"), "utf8"));
const SHA = /^[0-9a-f]{40}$/;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value === undefined) usage(`인자를 이해하지 못했다: ${key ?? ""}`);
    out[key.slice(2)] = value;
  }
  return out;
}
function usage(message) {
  console.error(`${message}\nusage: node scripts/verify-core.mjs --core <main|pinned|SHA> [--core-dir <path>] [--core-sha <sha>] [--result <file>]`);
  process.exit(2);
}

const args = parseArgs(process.argv.slice(2));
if (!args.core) usage("--core가 필요하다");
const mode = args.core === "main" ? "main" : args.core === "pinned" ? "pinned" : SHA.test(args.core) ? "sha" : usage(`--core 값이 main, pinned, 40자 SHA가 아니다: ${args.core}`);

// PG* 변수는 도구가 다른 서버로 접속하게 만들 수 있고, Core의 cargo test 안전장치도 이를 거부한다.
const cleanEnv = { ...process.env };
for (const name of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSERVICE"]) delete cleanEnv[name];

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", env: cleanEnv, maxBuffer: 1 << 28, ...options });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}
function must(command, commandArgs, options, label) {
  const result = run(command, commandArgs, options);
  if (result.status !== 0) throw new Error(`${label} 실패(exit ${result.status}): ${(result.stdout + result.stderr).trim().split("\n").slice(-5).join("\n")}`);
  return result.stdout.trim();
}
const log = (message) => console.log(`[verify-core] ${message}`);
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

const record = {
  schema: "makeaip-verify-core/1",
  mode,
  coreRepository: pin.repository,
  coreSha: null,
  coreShaSource: null,
  starter: { sha: null, dirty: null },
  aip: { version: null, sha256: null },
  sdk: { file: null, sha256: null },
  environment: { node: process.version, platform: `${process.platform}-${process.arch}`, postgres: null },
  startedAt: new Date().toISOString(),
  finishedAt: null,
  status: "fail",
  error: null,
  outputTail: [],
};
let resultPath = args.result;

function finish(exitCode) {
  record.finishedAt = new Date().toISOString();
  resultPath ??= join(starterRoot, "verify-result", `${mode}-${(record.coreSha ?? "unresolved").slice(0, 12)}.json`);
  mkdirSync(dirname(resultPath), { recursive: true });
  writeFileSync(resultPath, `${JSON.stringify(record, null, 2)}\n`);
  const line = `Core ${record.coreSha ?? "(미확정)"} · 모드 ${mode} · ${record.status.toUpperCase()}`;
  log(line);
  log(`결과 기록: ${resultPath}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### 생성 프로젝트 검증: ${mode}\n\n| 항목 | 값 |\n|---|---|\n| 결과 | **${record.status}** |\n| Core 커밋 | \`${record.coreSha}\` (${record.coreShaSource}) |\n| aip | ${record.aip.version} \`${record.aip.sha256?.slice(0, 16)}\` |\n| SDK | ${record.sdk.file} \`${record.sdk.sha256?.slice(0, 16)}\` |\n| Starter | \`${record.starter.sha}\`${record.starter.dirty ? " (작업 트리 변경 있음)" : ""} |\n| PostgreSQL | ${record.environment.postgres} |\n`,
    );
  }
  process.exit(exitCode);
}

try {
  // 1. 커밋 확정
  if (args["core-sha"]) {
    if (!SHA.test(args["core-sha"])) usage("--core-sha는 40자 SHA여야 한다");
    record.coreSha = args["core-sha"];
    record.coreShaSource = "--core-sha";
  } else if (mode === "sha") {
    record.coreSha = args.core;
    record.coreShaSource = "--core";
  } else if (mode === "pinned") {
    record.coreSha = pin.sha;
    record.coreShaSource = "core-pin.json";
  } else {
    const line = must("git", ["ls-remote", pin.repository, "refs/heads/main"], {}, "Core origin/main 조회").split("\t")[0];
    record.coreSha = line;
    record.coreShaSource = "git ls-remote origin refs/heads/main";
  }
  if (!SHA.test(record.coreSha)) throw new Error(`Core 커밋을 확정하지 못했다: ${record.coreSha}`);
  if (mode === "pinned" && !SHA.test(pin.sha)) throw new Error("core-pin.json의 sha가 40자가 아니다");
  log(`Core 커밋 ${record.coreSha} (${record.coreShaSource})`);

  const starterHead = run("git", ["rev-parse", "HEAD"], { cwd: starterRoot });
  record.starter.sha = starterHead.status === 0 ? starterHead.stdout.trim() : null;
  record.starter.dirty = starterHead.status === 0 ? run("git", ["status", "--porcelain"], { cwd: starterRoot }).stdout.trim() !== "" : null;

  // 2. Core checkout 준비 (읽기 전용으로 다룬다)
  let coreDir;
  if (args["core-dir"]) {
    coreDir = resolve(args["core-dir"]);
    const head = must("git", ["rev-parse", "HEAD"], { cwd: coreDir }, "core-dir HEAD 확인");
    if (head !== record.coreSha) throw new Error(`core-dir HEAD(${head})가 검증 대상 커밋(${record.coreSha})과 다르다. Core checkout을 직접 옮기지 않으므로 맞는 checkout을 지정한다.`);
    const dirty = must("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: coreDir }, "core-dir 상태 확인");
    if (dirty) throw new Error(`core-dir에 커밋되지 않은 변경이 있어 커밋 기록이 실제 소스와 다르다:\n${dirty.split("\n").slice(0, 5).join("\n")}`);
  } else {
    coreDir = join(tmpdir(), "makeaip-core", record.coreSha);
    if (!existsSync(join(coreDir, ".git"))) {
      mkdirSync(coreDir, { recursive: true });
      must("git", ["init", "--quiet"], { cwd: coreDir }, "git init");
      must("git", ["fetch", "--quiet", "--depth", "1", pin.repository, record.coreSha], { cwd: coreDir }, "Core 커밋 fetch");
      must("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"], { cwd: coreDir }, "Core checkout");
    }
    const head = must("git", ["rev-parse", "HEAD"], { cwd: coreDir }, "Core HEAD 확인");
    if (head !== record.coreSha) throw new Error(`캐시된 Core checkout(${head})이 ${record.coreSha}와 다르다: ${coreDir}`);
  }
  log(`Core checkout ${coreDir}`);

  // 3. 그 커밋에서 엔진과 SDK를 만든다
  log("cargo build -p aip-cli --release (Core)");
  must("cargo", ["build", "--locked", "-p", "aip-cli", "--release"], { cwd: coreDir, stdio: "pipe" }, "aip 빌드");
  const aipBin = join(coreDir, "target", "release", "aip");
  record.aip.version = must(aipBin, ["--version"], {}, "aip --version");
  record.aip.sha256 = sha256(aipBin);

  const work = mkdtempSync(join(tmpdir(), "makeaip-verify-"));
  log("SDK tarball 빌드 (Core product/tools/build-sdk.mjs)");
  must("npm", ["ci", "--prefix", "spikes/spike-0-ts", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: coreDir }, "SDK 빌드 도구 설치");
  must("node", ["product/tools/build-sdk.mjs", "--out", join(work, "sdk-pkg")], { cwd: coreDir }, "SDK 빌드");
  must("npm", ["pack", "--offline", "--pack-destination", work, join(work, "sdk-pkg")], { cwd: coreDir }, "SDK pack");
  const tarballs = readdirSync(work).filter((file) => /^aip-sdk-.*\.tgz$/u.test(file));
  if (tarballs.length !== 1) throw new Error(`SDK tarball이 하나가 아니다: ${tarballs.join(", ")}`);
  const sdkTarball = join(work, tarballs[0]);
  record.sdk.file = tarballs[0];
  record.sdk.sha256 = sha256(sdkTarball);

  // 4. 생성 → check → DB 초기화 → serve → SDK 호출
  const databaseUrl = process.env.AIP_E2E_DATABASE_URL;
  if (!databaseUrl) throw new Error("AIP_E2E_DATABASE_URL이 필요하다(검증 전용 PostgreSQL 17)");
  const psql = run("psql", [databaseUrl, "-Atc", "show server_version"]);
  record.environment.postgres = psql.status === 0 ? `PostgreSQL ${psql.stdout.trim()}` : "확인 못함(psql 실패)";
  if (psql.status === 0 && !psql.stdout.trim().startsWith("17")) throw new Error(`PostgreSQL 17이 필요하다: ${psql.stdout.trim()}`);

  const e2e = spawnSync("node", [join(here, "e2e-generated.mjs")], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: { ...cleanEnv, AIP_BIN: aipBin, AIP_SDK_TARBALL: sdkTarball, CORE_DIR: coreDir, AIP_E2E_DATABASE_URL: databaseUrl },
  });
  const output = `${e2e.stdout}${e2e.stderr}`;
  process.stdout.write(output);
  record.outputTail = output.trim().split("\n").slice(-40);
  if (e2e.status !== 0) throw new Error(`e2e-generated.mjs가 exit ${e2e.status}로 끝났다`);
  if (!output.includes("ALL PASS")) throw new Error("e2e-generated.mjs가 ALL PASS를 출력하지 않았다");
  record.status = "pass";
  finish(0);
} catch (error) {
  record.error = error instanceof Error ? error.message : String(error);
  console.error(`[verify-core] 실패: ${record.error}`);
  finish(1);
}

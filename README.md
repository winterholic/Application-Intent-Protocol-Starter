# MakeAIP

AIP(Application Intent Protocol) 프로젝트를 시작하는 공식 Project Generator.
필요한 옵션을 고르면 바로 시작할 수 있는 AIP 프로젝트의 초기 구조를 만든다.

> 저장소 이름은 `Application-Intent-Protocol-Starter`지만 제품명은 **MakeAIP**이다.

## 상태

AIP Core 1.0의 최소 프로젝트를 만든다. 생성 직후 `aip service check`가 통과하고,
PostgreSQL에서 서비스를 띄운 뒤 TypeScript SDK 호출이 성공하는 것까지 확인한 구조다.
어느 Core 커밋으로 확인했는지는 검증 실행마다 결과 파일에 남고, 이 문서에 커밋을 적지 않는다(아래 "생성물 검증").

생성물: `app.aip`(정의), `service.json`(설정 템플릿), `package.json`(`@aip/sdk` 의존성과 `check`·`gen`·`setup`·`start`·`demo` 명령),
`db/seed.sql`, `scripts/dev-token.mjs`(개발용 토큰, Core `dev-jwt.mjs` 복사본), `client/main.ts`(SDK 호출 예제), README, `.gitignore`, 선택적 `AGENTS.md`.

- 선택 항목은 `Project name`과 `Agent instructions`뿐이다. Language·Runtime·Frontend·Database·Authentication은 옵션으로 열지 않는다.
  현재 템플릿이 고정한 조합은 PostgreSQL + TypeScript SDK + 개발용 토큰이다. 기준은 [docs/upstream.md](docs/upstream.md).
- npm 패키지(`@aip/sdk`)는 1.0 publish 전이고 이름은 Core 소유자 승인 대기다. publish 전에는 Core가 만든 tarball로 설치한다(생성된 README 참고).

## 구조

```
packages/generator   @makeaip/generator  옵션 → 파일 트리. 순수 함수, I/O 없음, 브라우저·Node 공용
packages/cli         @makeaip/cli        generator 결과를 디스크에 쓰는 얇은 어댑터
apps/web             @makeaip/web        MakeAIP Web. 브라우저에서 generator를 돌려 zip으로 내려준다
```

Web과 CLI는 같은 generator를 공유한다. 생성 로직은 generator에만 둔다. 이유는 [docs/architecture.md](docs/architecture.md).

## 개발

Node 22 이상과 pnpm이 필요하다.

```sh
pnpm install
pnpm test          # generator·cli 테스트
pnpm build
pnpm dev           # MakeAIP Web (Vite)
pnpm makeaip new my-aip-app --out /tmp/my-aip-app
```

### 생성물 검증

`pnpm test`는 `AIP_BIN`(Core에서 빌드한 `aip`)이 있으면 생성 직후 `aip service check app.aip`까지 확인하고, 없으면 그 검사만 건너뛴다.
생성 → check → DB 초기화 → serve → SDK 호출(읽기·쓰기)까지의 전체 검사는 `scripts/verify-core.mjs`가 한 번에 실행한다.
Core 커밋을 확정하고, 그 커밋에서 `aip`와 SDK tarball을 빌드한 뒤 `scripts/e2e-generated.mjs`를 돌리고, 결과를 `verify-result/*.json`에 남긴다.

| 모드 | 명령 | 쓰임 |
|---|---|---|
| 최신 추적 | `node scripts/verify-core.mjs --core main` | 실행 시점의 Core `origin/main`. Core가 바뀌어 템플릿이 어긋났는지 본다 |
| 고정 | `node scripts/verify-core.mjs --core pinned` | `core-pin.json`의 커밋. 같은 입력이면 같은 결과를 재현한다 |
| 임의 커밋 | `node scripts/verify-core.mjs --core <40자 SHA>` | 특정 커밋을 직접 고정해 원인을 가를 때 |

```sh
export AIP_E2E_DATABASE_URL=postgres://user@127.0.0.1:5432/disposable_db   # PostgreSQL 17, 이 검사 전용
pnpm build && node scripts/verify-core.mjs --core main [--core-dir /path/to/core-checkout]
```

- 결과 JSON에는 Core 커밋과 그 출처, `aip --version`·바이너리 sha256, SDK tarball 이름·sha256, Starter 커밋(작업 트리 변경 여부), Node·PostgreSQL 버전, 통과 여부가 들어간다. 엔진과 SDK를 이 스크립트가 직접 빌드하므로 기록된 커밋과 실행한 엔진·SDK는 같은 checkout에서 나온다.
- `--core-dir`는 읽기 전용으로 다룬다. HEAD가 확정한 커밋과 다르거나 커밋되지 않은 변경이 있으면 고치지 않고 멈춘다. 지정하지 않으면 `$TMPDIR/makeaip-core/<sha>`에 받는다.
- `AIP_E2E_DATABASE_URL`은 이 검사 전용 데이터베이스여야 한다. 실행마다 새 schema를 만들고 지우지 않는다. `PG*` 환경 변수는 지우고 실행한다.
- 고정 커밋을 올릴 때는 최신 추적과 새 커밋 고정 모드를 모두 통과시킨 뒤 `core-pin.json`의 `sha` 한 곳만 바꾼다.
- CI(`.github/workflows/ci.yml`)는 `pinned`와 `main` 두 모드를 별도 job으로 실행하고(매일 한 번과 push·PR), 결과 JSON을 아티팩트로 올린다.

기존 단일 검사 `scripts/e2e-generated.mjs`는 `AIP_BIN`, `AIP_SDK_TARBALL`, `AIP_E2E_DATABASE_URL`을 직접 지정해 따로 돌릴 수도 있다(파일 머리말 참고).

## License

MIT

# Contributing to Ancora

Thank you for your interest in contributing to **Ancora**! Whether you are reporting a bug, improving documentation, adding translations, or submitting code, your help is welcome.

## Ways to Contribute

- **Report bugs:** open a [Bug Report](.github/ISSUE_TEMPLATE/bug_report.md) with reproduction steps, browser/OS details, and expected vs. actual behavior.
- **Suggest features:** open a [Feature Request](.github/ISSUE_TEMPLATE/feature_request.md) describing the real study problem you want to solve. Before writing large PRs, please open an issue first to align on design and scope.
- **Submit Pull Requests:** small, focused PRs with tests are the fastest to review and merge.

## Local Development Setup

### Prerequisites

- **JDK 21 LTS** and **Apache Maven 3.9+**
- **Node.js 22+** and **pnpm 10+**
- **Docker** (needed for local Postgres 17 + Garage S3 + Mailpit and for backend Testcontainers)

### Running in Hot-Reload Dev Mode

```bash
# 1. Start local support services (Postgres 17, Garage S3, Mailpit, WireMock)
node infra/scripts/init-dev.mjs

# 2. Run the backend API
SPRING_PROFILES_ACTIVE=api,dev mvn -f backend/pom.xml spring-boot:run

# 3. Install & start the frontend PWA (http://127.0.0.1:5173)
pnpm --dir frontend install
pnpm --dir frontend run dev -- --host 127.0.0.1
```

For the full containerized stack, see the [Quick Start](README.md#quick-start-docker-compose) in `README.md`.

## Engineering & Quality Standards

Before opening a Pull Request, please make sure all relevant checks pass:

```bash
# Backend (JUnit 5 + Testcontainers + JaCoCo >= 80% line coverage)
mvn -B -f backend/pom.xml clean verify

# Frontend (TypeScript strict, Vitest >= 70%, bundle <= 200 KB gzip, Playwright + axe WCAG 2.1 AA)
pnpm --dir frontend run typecheck
pnpm --dir frontend run test:coverage
pnpm --dir frontend run build
pnpm --dir frontend run check:bundle
pnpm --dir frontend run test:e2e

# Landing page (if modified)
pnpm --dir landing run typecheck
pnpm --dir landing run build
pnpm --dir landing run check:bundle
pnpm --dir landing run test:e2e
```

Key project guardrails enforced by CI:

- **Bilingual UI parity:** every new UI string must be added to both `frontend/src/i18n/locales/en.json` and `frontend/src/i18n/locales/it.json` (verified by unit tests).
- **Bundle budget:** keep the initial frontend JS bundle `<= 200 KB` gzip (lazy-load heavy libraries).
- **Accessibility:** maintain `0` `axe-core` WCAG 2.1 AA violations, `>= 44 px` touch targets on mobile, and clean light & dark theme support.
- **Multi-user isolation & security:** never trust client-supplied user IDs, validate inputs server-side, and never log secrets or user content.
- **Database changes:** use append-only Flyway migrations (`backend/src/main/resources/db/migration/V*.sql`); never modify already-released migrations.
- **Formatting & line endings:** use LF line endings (`git diff --check` clean) and follow [Conventional Commits](https://www.conventionalcommits.org/) (e.g. `fix(reader): ...`, `feat(study): ...`).

## Licensing of Contributions

Ancora is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** (see [LICENSE](LICENSE)). By submitting a Pull Request, you agree that your contributions will be licensed under `AGPL-3.0-only`.

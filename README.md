<div align="center">
  <p><strong>English</strong> · <a href="README.it.md">Italiano</a></p>

  <h1>Ancora</h1>

  <p>
    <strong>Open-source, self-hosted study workspace for large PDFs, EPUBs, DOCX &amp; video lectures.</strong><br />
    Read, highlight, ask a page-cited AI Tutor, and review with FSRS spaced repetition — offline-first and with zero lock-in.
  </p>

  <p>
    <a href="https://app.ancora.study/demo?lang=en"><strong>Live Demo (no signup)</strong></a> ·
    <a href="https://ancora.study/en/"><strong>Website</strong></a> ·
    <a href="https://app.ancora.study"><strong>Hosted App</strong></a> ·
    <a href="https://www.youtube.com/@ancora_study"><strong>YouTube Demos</strong></a> ·
    <a href="#quick-start-docker-compose"><strong>Self-Host with Docker</strong></a> ·
    <a href="CONTRIBUTING.md"><strong>Contributing</strong></a>
  </p>

  <p>
    <a href="https://github.com/marcorocci/ancora.study/actions/workflows/ci.yml"><img src="https://github.com/marcorocci/ancora.study/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL%20v3-blue.svg" alt="License: AGPL-3.0-only" /></a>
    <img src="https://img.shields.io/badge/Java-21-orange.svg" alt="Java 21" />
    <img src="https://img.shields.io/badge/React-19-61dafb.svg" alt="React 19" />
    <img src="https://img.shields.io/badge/Self--Hosted-Docker%20Compose-2496ed.svg" alt="Docker Compose" />
  </p>

  <br />

  <a href="https://ancora.study/en/">
    <img src="landing/public/og-cover-en.png" alt="Ancora 3-column study workspace preview with sources, PDF highlights, page-cited AI Tutor, and FSRS flashcards" width="840" />
  </a>
</div>

---

## Why Ancora?

Most study workflows are split across four disconnected tools: a PDF reader, an AI chat that loses track of pages, a note-taking app, and a flashcard deck.

**Ancora** brings them into one calm, fast, privacy-first workspace designed around real textbooks and lectures:

- **The source always stays at the center** — every AI summary, answer, and flashcard links directly back to the exact page (`[Textbook · p. 658 ↗]`) or timestamp (`[Lecture 04 · 31:20 ↗]`).
- **Built for heavy study material** — streams 200 MB PDFs via HTTP Range requests without downloading the whole file upfront.
- **Zero lock-in, zero ad tracking** — self-hostable on a single VPS, bilingual (English & Italian), and exportable anytime to Markdown, Anki (`.apkg` / `.tsv`), or a full GDPR ZIP archive.

---

## Key Features

- **Multi-Format Library & Fast Readers**
  - **PDFs up to 200 MB** (`PDF.js` with virtualized scrolling, HTTP `Range` requests, and background `qpdf` linearization).
  - **Ebooks & Documents:** EPUB, DOCX, MOBI, AZW3, FB2, CBZ, HTML, and plain text (sandboxed `Pandoc` conversion + `foliate-js` reader).
  - **Video, Audio & YouTube Course Playlists:** Upload your own recordings (`ffmpeg` extracts lightweight Opus audio + 480p video) or import individual videos and entire public/unlisted **YouTube playlists** into ordered Study Projects (keeping your main library uncluttered) with the official embedded workspace player, batch `.srt`/`.vtt` subtitle auto-matching, and synchronized, clickable transcripts.
- **OCR for Scanned PDFs**
  - Detects image-only scans and runs `ocrmypdf` + Tesseract (`eng`, `ita`, `fra`, `deu`, `spa`) in a resource-throttled background worker, automatically rebuilding full-text search chunks.
- **3-Column Workspace & Multi-Source Study Projects**
  - NotebookLM-style **Study Projects** combining textbooks, slides, and YouTube / uploaded video courses in one shared workspace (with an embedded media reader and zero duplicate chrome).
  - 4-color highlights (W3C `TextQuoteSelector` / EPUB CFI), Markdown notes, `#tags`, and full-text search across your library.
- **AI Tutor, Studio, Reverse Feynman & Visual Math Snipping (`BYOK` + Optional Pro)**
  - **Bring Your Own Key (BYOK):** connect OpenRouter, OpenAI, or Anthropic (keys encrypted at rest with `AES-256-GCM`) for streaming SSE Tutor Q&A, structured summaries, concept maps, quizzes, and card generation.
  - **Reverse Feynman ("Explain it back to the book"):** places an opaque anti-peek veil over your page (pausing any media) while you explain a section in your own words, then evaluates your recall strictly against the real pages with traffic-light citations and one-click gap flashcard generation.
  - **Visual Math Snipping (`✂️`):** crop equations, diagrams, or proofs straight from a PDF and send them to Vision models with native `KaTeX` rendering.
  - **Private Translation:** optional self-hosted `LibreTranslate` profile.
- **Exam Mode, FSRS Spaced Repetition & Anki Export**
  - Powered by the official `java-fsrs` scheduler, supporting Q&A and Cloze cards anchored to the source location, plus `.apkg` and `.tsv` export for Anki Desktop / AnkiDroid.
  - **Exam Mode:** set an exam date on any Study Project to get a deterministic daily reading quota per source, a projected exam-day FSRS mastery thermometer directly on your chapter Table of Contents (zero AI credits), and early "toward exam" review.
- **Full Offline-First PWA**
  - Explicitly save PDFs, ebooks, and uploaded audio/video to your device (OPFS with automatic 2 MB chunked IndexedDB fallback for Safari/iOS and private browsing).
  - Reopen the app cold without internet, read/listen locally, highlight, take notes, review FSRS cards, and automatically resync when back online.
- **Accessibility & Performance Guardrails**
  - Responsive mobile-first UI (`390 px` to desktop), `>= 44 px` touch targets, light & dark themes, verified `0` `axe-core` WCAG 2.1 AA violations, and an initial JS bundle budget `<= 200 KB` gzip.

---

## Quick Start (Docker Compose)

Run the full isolated stack locally (Web App PWA, Nginx gateway, Spring Boot API, Background Worker with `qpdf`/`ocrmypdf`/`pandoc`/`ffmpeg`, PostgreSQL 17 + `pgvector`, auto-initialized Garage S3, and Mailpit for local emails).

**Prerequisite:** Docker Desktop or Docker Engine with Compose v2.

```bash
git clone https://github.com/marcorocci/ancora.study.git
cd ancora.study

# Build and start the isolated local stack
docker compose -f infra/docker-compose.local.yml up -d --build
```

*(Optional: add `--profile translate` to also start self-hosted LibreTranslate, ~1.5 GB RAM. On Windows you can also use `.\infra\scripts\start-docker.cmd`.)*

### Local URLs

All services bind strictly to `127.0.0.1`:

| Service | URL |
| --- | --- |
| **Web App (PWA + API Gateway)** | `http://127.0.0.1:3000` |
| **Landing Page (IT / EN)** | `http://127.0.0.1:3002` (`/en/` for English) |
| **Mailpit (local email inbox)** | `http://127.0.0.1:8026` |
| **OpenAPI / Swagger UI** | `http://127.0.0.1:3000/swagger-ui.html` |
| **Garage S3 (presigned files)** | `http://127.0.0.1:3910` |
| **PostgreSQL 17 (`pgvector`)** | `127.0.0.1:5433` |

### First Sign-Up & Admin Access

1. Open `http://127.0.0.1:3000/register` and create an account with any email address (e.g. `dev@ancora.local`) and a password of at least 10 characters.
2. Open **Mailpit** at `http://127.0.0.1:8026` and click the verification link (emails never leave your machine in local mode).
3. *(Optional)* Promote your local user to admin to access `/admin`:
   ```bash
   docker compose -f infra/docker-compose.local.yml exec postgres \
     psql -U ancora -d ancora -c "UPDATE users SET role='admin', email_verified_at=NOW() WHERE email='dev@ancora.local';"
   ```
4. Stop the stack while preserving your database and uploaded books:
   ```bash
   docker compose -f infra/docker-compose.local.yml stop
   ```

> **Production self-hosting:** see `infra/docker-compose.yml` and `infra/.env.example` (including PostgreSQL 17, Garage S3, Apache reverse-proxy templates, GlitchTip, Umami, and encrypted `restic` backups).

---

## Architecture & Tech Stack

```text
ancora.study/
├── backend/    # Java 21 + Spring Boot 3.4 (api & worker profiles), Flyway, OpenAPI
├── frontend/   # Web App PWA: React 19 + Vite + TypeScript strict + Tailwind CSS
├── landing/    # Static bilingual SEO landing page (IT/EN + GDPR cookie consent)
├── infra/      # Docker Compose (prod, local, dev), Apache vhosts, Garage S3, scripts
├── testdata/   # CC0 / public-domain fixtures and adversarial security test files
└── docs/       # Product specification, ADRs, VPS manual, manual QA checklist (IT)
```

| Layer | Technology |
| --- | --- |
| **Backend API & Worker** | Java 21, Spring Boot 3.4, Spring Security (JDBC sessions), Flyway, `java-fsrs`, Apache Tika, PDFBox, AWS SDK v2 (S3) |
| **Document & Media Pipeline** | `qpdf`, `ocrmypdf` + Tesseract, `pandoc --sandbox`, `ffmpeg` / `ffprobe` |
| **Database & Storage** | PostgreSQL 17 + `pgvector`, Garage S3 (`v1.0.1`) |
| **Frontend PWA** | React 19, TypeScript (strict), Vite, Tailwind CSS, `PDF.js`, `foliate-js`, `KaTeX`, Dexie (lazy-loaded), OPFS, Service Worker |
| **Observability & Ops** | GlitchTip (Sentry-compatible), Umami, Mailgun / SMTP, `restic` encrypted backups |

---

## Development & Quality Checks

**Local developer prerequisites:** JDK 21 LTS, Maven 3.9+, Node.js 22+, pnpm 10+, Docker.

For hot-reload development (`infra/docker-compose.dev.yml` + `mvn spring-boot:run` + `pnpm dev`), see [CONTRIBUTING.md](CONTRIBUTING.md) or the detailed step-by-step guide in [README.it.md](README.it.md).

```bash
# Backend: JUnit 5 + Testcontainers (Postgres 17 + Garage S3) + JaCoCo >= 80% line coverage
mvn -B -f backend/pom.xml clean verify

# Frontend: TypeScript strict, Vitest (>= 70% lines + IT/EN i18n parity), build, bundle <= 200 KB gzip, Playwright + axe WCAG 2.1 AA
pnpm --dir frontend run typecheck
pnpm --dir frontend run test:coverage
pnpm --dir frontend run build
pnpm --dir frontend run check:bundle
pnpm --dir frontend run test:e2e

# Landing page: TypeScript, static build, bundle <= 20 KB gzip, Playwright + axe
pnpm --dir landing run typecheck
pnpm --dir landing run build
pnpm --dir landing run check:bundle
pnpm --dir landing run test:e2e
```

---

## Documentation

- **Italian README & Local Dev Guide:** [README.it.md](README.it.md)
- **Contributing Guide:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security Policy:** [SECURITY.md](SECURITY.md)
- **Deep-Dive Docs *(currently in Italian)*:**
  - Product specification & requirements: [docs/SPEC.md](docs/SPEC.md)
  - VPS production & backup manual: [docs/MANUALE-VPS.md](docs/MANUALE-VPS.md)
  - Architecture Decision Records: [docs/adr/](docs/adr/)
  - Roadmap & ideas: [docs/ROADMAP-E-BRAINSTORMING.md](docs/ROADMAP-E-BRAINSTORMING.md)
  - Design system tokens: [docs/design/tokens.md](docs/design/tokens.md)

---

## License & Trademark

Copyright (C) 2026 Marco Rocci.

Ancora's source code is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**. See [LICENSE](LICENSE) for the full text.

- **Personal use & self-hosting:** you are free to download, run, study, and modify Ancora for personal or internal use.
- **Modified network services (AGPL-3.0 Section 13):** if you modify Ancora and make the modified version accessible to other users over a network (e.g., as a hosted service or SaaS), you must make the complete corresponding source code available to those users under `AGPL-3.0`.
- **Trademarks & branding:** the **Ancora** name, logo, and `ancora.study` domain are not covered by the `AGPL-3.0` license. Anyone distributing or hosting a modified fork must remove official Ancora branding and use their own name and logo.
- **Commercial licensing:** for dedicated commercial agreements, please get in touch via [ancora.study](https://ancora.study/en/).

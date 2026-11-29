# Security Policy

## Supported Versions

Security fixes are applied to the `master` branch and deployed continuously to `ancora.study`.

| Branch / Version | Supported |
| --- | --- |
| `master` (latest) | Yes |
| Older commits / forks | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately using one of these channels:

1. **GitHub Private Vulnerability Reporting (preferred):** go to the repository's **Security** tab and click **Report a vulnerability** (`https://github.com/marcorocci/ancora.study/security/advisories/new`).
2. **Email fallback:** if Private Vulnerability Reporting is unavailable, email `privacy@ancora.study` with the subject prefix `[SECURITY]`.

### What to Include

To help reproduce and fix the issue quickly, please include:

- A clear description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions or a minimal proof of concept.
- The affected component (backend API, worker, frontend PWA, Docker/infra) and commit hash or URL.

### What to Expect

- We aim to acknowledge reports within **72 hours**.
- We will keep you updated as we investigate, prepare a fix, and coordinate disclosure once a patch is released.
- Please avoid accessing, modifying, or exfiltrating other users' data on `app.ancora.study` while testing; use a local Docker instance (`infra/docker-compose.local.yml`) whenever possible.

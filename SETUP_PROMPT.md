# Torchling Agent-Assisted Setup Prompt

Use this prompt with a coding agent when setting up a local development or self-hosted evaluation environment of **Torchling (炬灵)**.

## Prerequisites

- Node.js 24+
- pnpm 12
- PostgreSQL 15+
- Docker (required for managed cloud computers and isolated container sandboxes)

## Steps

1. Clone the repository:
   ```bash
   git clone https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-.git
   cd Torchling-powered-by-Rakazo-Apache-2.0-
   ```
2. Copy `.env.example` to `.env` and generate strong, independent random values (`openssl rand -hex 32`) for `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY`, `SCREEN_PROXY_SECRET`, and database credentials (`DATABASE_URL` and `DATABASE_MIGRATION_URL`). Never commit `.env`.
3. Install dependencies and start the development stack:
   ```bash
   pnpm install
   pnpm dev
   ```
4. Open the local web URL printed in the terminal, create the initial administrator account, configure the enterprise cloud model pool and monthly RMB budget cap, and verify login and workspace creation.
5. To connect a Windows x64 workstation as a local execution node, download the official Torchling CLI package and verify its SHA-256 checksum against `SHA256SUMS.txt` at [https://www.torchling.com/downloads/SHA256SUMS.txt](https://www.torchling.com/downloads/SHA256SUMS.txt).

## References

- [Quick Start & CLI Guide](./docs/public/quickstart.md)
- [Self-Hosting & Security Architecture](./docs/public/self-hosting-security.md)
- [14-Chapter Interactive User Guide](https://www.torchling.com/explore/)

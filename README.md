# Torchling 炬灵

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![Website](https://img.shields.io/badge/Website-www.torchling.com-0f2d38?labelColor=black&style=for-the-badge)](https://www.torchling.com)
[![Product Docs](https://img.shields.io/badge/Product%20Docs-www.torchling.com%2Fdocs-9c5010?labelColor=black&style=for-the-badge)](https://www.torchling.com/docs/)
[![GitHub stars](https://img.shields.io/github/stars/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-?labelColor=black&style=for-the-badge&color=d97706)](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/stargazers)
[![License](https://img.shields.io/badge/License-Apache%202.0-1c5b50?labelColor=black&style=for-the-badge)](./LICENSE)
[![Self-Hosted](https://img.shields.io/badge/Deployment-Self--Hosted-1d2b29?labelColor=black&style=for-the-badge)](./docs/public/self-hosting-security.md)

![Torchling — Open-Source Infrastructure for AI Organizations](./docs/public/assets/torchling-hero.png)

**Torchling — Open-Source Infrastructure for AI Organizations.**

**Own Your AI Organization.**

Torchling (炬灵) is an open-source, self-hosted, continuously evolving infrastructure for individuals and enterprises to build and operate their own AI organizations. Instead of treating AI as isolated chat windows, Torchling gives every AI teammate a clear role, workspace isolation, reusable skills, verifiable execution environments, and auditable governance — running on infrastructure you control.

Explore the [official website](https://www.torchling.com), launch the [web workspace](https://torchling.com/sign-in), or read the [product documentation](https://www.torchling.com/docs/). The [14-chapter interactive guide](https://www.torchling.com/docs/manual.html) remains the step-by-step operations manual.

---

## Four Core Pillars

| Pillar | What Torchling Provides |
| --- | --- |
| **Unified Organization** | Three hard-isolated workspace vaults (Private Space, Project Public Space, Enterprise Public Space) paired with dashed Private AI Organization subzones, a three-class Bot identity baseline, isomorphic group/video rooms, true physical multi-session tabs, LiveKit AI meetings, native mail, calendar, and dual-track collaborative documents. |
| **Organizational Capability** | Unified human-AI five-element model (Role Charter × Goals × Tasks × Workflows × Skills) with a streamlined three-tab Task Center, four-lane × four-tier skill governance, zero-slot out-of-the-box web search (`web_search`), local vector retrieval (`bge-small-zh-v1.5`), MCP integrations, and encrypted vaults. |
| **Continuous Evolution** | Stage-1 **evaluate bots only, never humans** principle with six-dimension evaluation summaries embedded in evolution proposals, an independent compliance/permission/security veto gate, fair exemption while waiting on human decisions, 6-step red/blue regression review, and three proactive anti-spam brakes. |
| **Open Execution** | Container-isolated **Managed Cloud Computers** (with idle hibernation), **Local Computer Runtime (CLI)**, inline encrypted vault forms (`request_secret`), and Ed25519-signed isolated external host integrations. |

---

## Key Capabilities

- **Three Hard-Isolated Workspace Vaults & Dashed Private AI Org Subzones** — Private Space, Project Public Space, and Enterprise Public Space under `/w/space` enforced by fine-grained RBAC and PostgreSQL `FORCE RLS` (with strict non-member isolation on project drives). Private AI Organizations (including Personal Evolution Orgs) render as dashed collaboration subzones sharing files and streams with your Private Space while keeping Drive, Board, Knowledge Memory, and Budget tabs.
- **Three-Class Bot Identity Baseline & Isomorphic Group/Meeting Rooms** — Strictly separates identity ownership, governance permissions, role charters, and operational authorization: 1 unique personal external-facing Bot per user (with unbind/rebind flow, directory summary, and enterprise mailbox), enterprise/project public Bots owned by the organization (transferable on offboarding), and internal private Bots (no external email or directory exposure). Contact directories and group creation whitelists expose only colleagues' unique external Bot identity. Messages default clean with isomorphic group/video rooms and on-demand roundtable discussions.
- **True Physical Multi-Session Workspace & Pure Five-Element Task Center** — Every personal primary Bot, AI organization seat, and project assistant supports `Home Chat + parallel topic tabs` backed by physically isolated session contexts with strict cross-account 403/404 isolation. Ad-hoc notes and formal tasks unify into the five-element model (Role Charter, Goals, Tasks, Workflows with visual editor, and Skills), consolidated into `/w/tasks/{list,goals,meetings}` with one-click personal task completion and in-place right-rail active task cards.
- **Four-Lane × Four-Tier Skill Governance, De-Serialized AI Org Topologies & Zero-Slot Web Search** — Organizes skills across Official, Enterprise, Custom, and Bot-Trained lanes with 5 core multi-Bot org skills (0 slots) and 22 free-select single-Bot skills (5-slot cap with atomic swap). AI organizations adopt de-serialized topologies paired with anti-bloat triage in the primary Bot org-creation flow. **Tool switches are decoupled from the 5 methodology slots**, making keyless domestic basic web search (`web_search`) and LiveKit AI meetings available out of the box without consuming skill slots.
- **Stage-1 Six-Dimension Bot Evaluation & Proactive Anti-Spam Guardrails** — Evaluates bots exclusively (never employees) across Role Fulfillment, Goal Achievement, Task Quality, Initiative, Collaboration, and Resource Efficiency, guarded by an independent compliance/permission/security veto indicator and fair no-penalty waiting on human approval. Proactive outreach enforces three hard brakes: quiet hours (`22:00–08:00` & weekends), per-Bot daily cap (2/day) + monthly budget gate, and cross-Bot hop cap (`MAX_HOPS=10`), with L0/L1/L2 routing, `08:30 / 18:30` digest consolidation, `/w/settings` controls, and daily check-in toggles locked exclusively to private self-owned Bots (API + UI locked off for public/project Bots).
- **LiveKit AI Meeting Rooms & Dual-Track Collaborative Office** — Open-source LiveKit real-time AI meeting rooms alongside native `.torchdoc` (TipTap + Yjs with reconnect merge), isolated-origin stock ONLYOFFICE Docs CE 10.0.0 (`.docx`, `.xlsx`, `.pptx`), and 7-format lightweight previews (`.dxf` CAD, `.obj`/`.glb` 3D, `.eml`, PDF, spreadsheets, documents).
- **Managed Cloud Computers, Local CLI & Inline Encrypted Vault Forms (`request_secret`)** — Isolated Docker cloud computers with idle hibernation, Windows x64 CLI (Codex, MiMo, DSH, Cursor), and in-chat Chinese encrypted vault forms (`request_secret`) that keep plaintext secrets out of chat history and logs (strictly disabled on project Bots), plus blind fill, TOTP, and human takeover.
- **Enterprise Model Pool, On-Premise Retrieval/Voice & TorchLink (炬联)** — Centralized cloud model pool under a monthly RMB hard budget cap; strictly local `bge-small-zh-v1.5` vector search and local STT/TTS. **TorchLink** (Apache-2.0) powers enterprise Bot identity, mail, calendar, and contacts standalone at [https://link.torchling.com/](https://link.torchling.com/), self-hosted via [github.com/wintonxia-ai/TorchLink](https://github.com/wintonxia-ai/TorchLink), or mounted inside Torchling via `@torchlink/torchling-mount`. See [docs/public/torchlink.md](./docs/public/torchlink.md).

---

## Inside Torchling

<table>
<tr>
<td width="50%" valign="top">

### Unified Bot Identity & Multi-Dimensional Governance

Configure every AI teammate's workspace boundary, role charter, persona, skills, workflows, app permissions, memory, and computer binding from one structured profile shell.

<img src="./docs/public/screenshots/01-bot-profile.png" alt="Torchling unified bot detail configuration shell" width="100%">

</td>
<td width="50%" valign="top">

### Four-Lane Skill Center (Official / Enterprise / Custom / Bot-Trained)

Organize general office/governance skills, engineering/design/QA/enterprise standards, personal custom `SKILL.md` skills, and teach-by-demonstration skills into four clear lanes under a 5-slot active model.

<img src="./docs/public/screenshots/02-skills-governance.png" alt="Torchling governance and built-in skill center" width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

### AI Organization Blueprints & Red/Blue Evolution

Launch multi-role AI teams from structured templates (R&D, Growth, Delivery, Finance, Executive Advisory) or custom charters, backed by independent evaluation and auditable change control.

<img src="./docs/public/screenshots/03-ai-organizations.png" alt="Torchling AI organization blueprints" width="100%">

</td>
<td width="50%" valign="top">

### Self-Hosted Workspace Drive & Collaborative Docs

Manage space-isolated files with inline editing, real-time `.torchdoc` and isolated-origin ONLYOFFICE `.docx/.xlsx/.pptx` co-editing, plus lightweight CAD/3D/email/PDF previews.

<img src="./docs/public/screenshots/04-workspace-docs.png" alt="Torchling workspace spreadsheet editing and collaboration" width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Enterprise Unified Cloud Model Pool & Budget Cap

Centralize cloud model providers (Alibaba Bailian, Volcengine Ark, Xiaomi MiMo, DeepSeek, OpenAI-compatible endpoints) with role-based routing and a hard monthly RMB spending cap.

<img src="./docs/public/screenshots/05-enterprise-models.png" alt="Torchling enterprise cloud model pool and monthly RMB budget cap" width="100%">

</td>
<td width="50%" valign="top">

### Transparent Usage Accounting & Auditability

Track calls, token consumption, and direct RMB cost snapshots across the organization while keeping local embeddings (`bge-small-zh-v1.5`) and voice processing fully on-premise.

<img src="./docs/public/screenshots/06-enterprise-usage.png" alt="Torchling enterprise model usage accounting" width="100%">

</td>
</tr>
</table>

---

## Quick Start

### 1. Try the Web Workspace or Read the Guide

- **Official Website**: [www.torchling.com](https://www.torchling.com)
- **Web Workspace**: [torchling.com/sign-in](https://torchling.com/sign-in)
- **Product Documentation**: [www.torchling.com/docs/](https://www.torchling.com/docs/)
- **Interactive 14-Chapter User Guide**: [www.torchling.com/docs/manual.html](https://www.torchling.com/docs/manual.html)

### 2. Connect Your Local Machine (Torchling CLI)

Bind your local workstation to Torchling as a controlled execution node (supports Codex, Xiaomi MiMo, DSH, and Cursor; requires Node.js 24+):

- **Windows x64 Release (v3.0.7)**: [torchling-cli-v3.0.7-win-x64.zip](https://www.torchling.com/downloads/torchling-cli-v3.0.7-win-x64.zip)
- **Checksum Verification**: [SHA256SUMS.txt](https://www.torchling.com/downloads/SHA256SUMS.txt)

See [Quick Start & CLI Guide](./docs/public/quickstart.md) for pairing, permission boundaries, and verification steps.

### 3. Local Development (From Source)

Requirements: **Node.js 24+**, **pnpm 12**, **PostgreSQL 15+**, and **Docker** (for container sandboxes / managed cloud computers).

```bash
git clone https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-.git
cd Torchling-powered-by-Rakazo-Apache-2.0-
cp .env.example .env
# Configure DATABASE_URL, DATABASE_MIGRATION_URL, BETTER_AUTH_SECRET, ENCRYPTION_KEY, and SCREEN_PROXY_SECRET
pnpm install
pnpm dev
```

For full single-host private deployment, row-level security isolation, local embedding/voice setup, and isolated-origin ONLYOFFICE configuration, see the [Self-Hosting & Security Architecture Guide](./docs/public/self-hosting-security.md).

---

## Documentation

| Topic | Document |
| --- | --- |
| Selection Guide: Single Assistant + Skills vs. AI Organization (Five Pillars) | [docs/public/single-bot-vs-ai-org.md](./docs/public/single-bot-vs-ai-org.md) |
| Product Capabilities Overview | [docs/public/features.md](./docs/public/features.md) |
| Quick Start & Local CLI Setup | [docs/public/quickstart.md](./docs/public/quickstart.md) |
| Self-Hosting, Isolation & Security | [docs/public/self-hosting-security.md](./docs/public/self-hosting-security.md) |
| Frequently Asked Questions | [docs/public/faq.md](./docs/public/faq.md) |
| Open-Source License, Attribution & Privacy | [docs/public/attribution-and-privacy.md](./docs/public/attribution-and-privacy.md) |
| TorchLink Bot Identity & Mail Platform | [docs/public/torchlink.md](./docs/public/torchlink.md) |
| Five Elements, Six-Dimension Bot Evaluation & Four-Tier Skill Governance | [docs/public/capabilities-overview.md](./docs/public/capabilities-overview.md) |
| Skills Directory (Four Lanes × Four Tiers: 5 Org Skills + 22 Free-Select) | [docs/public/skills-library.md](./docs/public/skills-library.md) |
| Standard Position Templates | [docs/public/position-templates.md](./docs/public/position-templates.md) |
| AI Organization Templates & 5 Core Multi-Bot Org Skills | [docs/public/org-templates.md](./docs/public/org-templates.md) |
| Unified Product Documentation (Torchling + TorchLink) | [www.torchling.com/docs/](https://www.torchling.com/docs/) |
| 14-Chapter Interactive User Manual | [www.torchling.com/docs/manual.html](https://www.torchling.com/docs/manual.html) |

---

## Roadmap

We clearly separate live production capabilities from upcoming work. Planned milestones include:

1. **Skill Ecosystem, UX Polish & Execution Reliability** — Expanding reusable organizational skills, refining daily workflows, and hardening zero-drop task execution.
2. **Dedicated Native Clients** — Standalone **Desktop App** and native **Mobile Apps (HarmonyOS & iOS)** connected directly to your self-hosted Torchling server.
3. **Inline Live Cloud Computer Cards & Local Chrome Extension** — Live desktop cards embedded inside chat streams and a companion local browser extension.
4. **Role-Scoped Local 2D / 3D Generation Skills** — On-premise 2D image and 3D model generation skills scoped to designated bot roles.
5. **Expanded Local Voice & Engineering Rendering** — Direct integration with additional domestic real-time voice providers and server-side heavy CAD/BIM rendering.

---

## Technology Stack

- **Frontend**: TypeScript, React 19, Vite, Tailwind CSS, TipTap + Yjs
- **Backend & API**: Hono, oRPC, Better Auth, Graphile Worker
- **Data & Isolation**: PostgreSQL 15 (`FORCE RLS`), Prisma
- **Local AI & Execution**: Local `bge-small-zh-v1.5` embeddings, local STT/TTS, zero-slot keyless web search (`web_search`), LiveKit AI meeting rooms, Docker container computers, Torchling Local Runtime CLI, MCP & OpenAPI tools
- **Document Collaboration**: Native `.torchdoc` (Yjs) + isolated-origin stock ONLYOFFICE Docs Community Edition 10.0.0

---

## Contributing & Security

Issues, documentation improvements, and pull requests are welcome via [GitHub Issues](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/issues) and pull requests. To report security vulnerabilities privately, please use [GitHub Security Advisories](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/security/advisories) or reach the maintainers through [www.torchling.com](https://www.torchling.com) rather than opening a public issue. For deployment data sovereignty and license details, see [Open-Source Attribution & Privacy](./docs/public/attribution-and-privacy.md).

---

## License & Attribution

Torchling is released under the **[Apache License 2.0](./LICENSE)**. Third-party legal notices are preserved in full in [NOTICE](./NOTICE).

Torchling builds upon and extends open-source infrastructure from the community. We gratefully acknowledge:

- **[Rakazo](https://github.com/elie222/rakazo)** (Apache License 2.0) — upstream open-source AI teammate project upon which Torchling was originally derived.
- **ONLYOFFICE Docs Community Edition** — integrated strictly as an unmodified, process- and origin-isolated external document service.
- **[TorchLink (炬联)](https://github.com/wintonxia-ai/TorchLink)** (Apache License 2.0) — enterprise Bot identity and mail platform. Its mail kernel uses unmodified Stalwart Community Edition containers under AGPLv3, isolated across process boundaries.
- **TipTap, Yjs, PostgreSQL, Hono, oRPC, Better Auth**, and the broader open-source ecosystem.

See [Open-Source Attribution & Privacy](./docs/public/attribution-and-privacy.md) for full compliance details.

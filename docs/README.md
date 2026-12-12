# Documentation

## Reading order for a new machine or session

Coding agents start at [../AGENTS.md](../AGENTS.md); agent setup on a new machine: [AGENT_SETUP.md](AGENT_SETUP.md).

1. [STATUS.md](STATUS.md): where things stand, the branches, the queue, what waits on the owner. **Read first.**
2. [SETUP.md](SETUP.md): from a clone to the app running in demo mode.
3. [CONTRIBUTING.md](CONTRIBUTING.md): branches, commits, merges, the sensitive-data rule and its checks.
4. [WORK_PLAN.md](WORK_PLAN.md): the plan, phase by phase, with Revisions 4 and 5 at the end.
5. [DECISIONS.md](DECISIONS.md): every decision and why.
6. [RUNBOOK.md](RUNBOOK.md): running the app, daily jobs, health checks, scripts, troubleshooting.
7. [GLOSSARY.md](GLOSSARY.md): domain terms.

## Reference

| File | Contents |
|---|---|
| [../README.md](../README.md) | the app as it is on `main`: architecture, settings, data source, measurements, phase log |
| [ARCHITECTURE.md](ARCHITECTURE.md) | components and data flow |
| [API.md](API.md), [ERROR_CODES.md](ERROR_CODES.md), [openapi.json](openapi.json) | every endpoint and error code |
| [TECHNICAL.md](TECHNICAL.md) | comparison rules, store placement, data quality, every setting |
| [PRICEIL_NOTES.md](PRICEIL_NOTES.md) | the PriceIL API: behaviour and limits |
| [CLUBS_DATA.md](CLUBS_DATA.md) | loyalty-club data per chain |
| [DESIGN_BRIEF.md](DESIGN_BRIEF.md), [ACCESSIBILITY.md](ACCESSIBILITY.md), [BRAND_ASSETS.md](BRAND_ASSETS.md) | design rules, accessibility checklist, chain logos |
| [PHASE11_LAYER1_DESIGN.md](PHASE11_LAYER1_DESIGN.md) | Phase 11 Layer 1 design: ingestion, fitness checks, source per chain |
| [PHASE11_LAYER2_DESIGN.md](PHASE11_LAYER2_DESIGN.md) | Phase 11 Layer 2 design: mapping and indexing (product registry, per-store price segments, coverage bitsets) |
| [PHASE11_LAYER3_DESIGN.md](PHASE11_LAYER3_DESIGN.md) | Phase 11 Layer 3 design: the fast engine (request path over the Layer 2 structures) |
| [PHASE11_LAYER3_FINDINGS.md](PHASE11_LAYER3_FINDINGS.md) | Phase 11 Layer 3 findings: test and measurement environment, results, issues and edge cases, what is open |
| [MOBILE_PLAN.md](MOBILE_PLAN.md) | Phase 12, the Expo app |
| [WEB_IMPROVEMENTS.md](WEB_IMPROVEMENTS.md), [MOBILE_IMPROVEMENTS.md](MOBILE_IMPROVEMENTS.md) | fixes and improvements after the owner's checks of the website and the mobile app (completed 2026-12-08) |
| [BACKLOG.md](BACKLOG.md) | work after v1.0.0 |
| [SYSTEM_DISCOVERY_REPORT.md](SYSTEM_DISCOVERY_REPORT.md), [history/](history/), [screenshots/](screenshots/) | the audit the plan started from, older records, screenshots |
| [../CHANGELOG.md](../CHANGELOG.md) | what changed in every release |

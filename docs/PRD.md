# Openlisten: Product requirements (v1)

## One line

Self-hosted, open source social listening for product teams: know what people say about your product on X and beyond, triaged by AI, delivered daily, queryable by agents.

## Users

1. **Global dev-tool startups and open source maintainers** who cannot justify Octolens at $159 to $199 a month but want to catch bugs, requests and leads posted publicly.
2. **Nigerian startups, fintechs, telcos and CEOs** who need to know what customers say on X, often in Pidgin, before a complaint becomes a pile-on. No other tool serves this group well.
3. **Self-hosters and agent users** who want their data local, their own LLM (even Ollama), and an MCP server for Claude or Codex.

## Problems

- Feedback is scattered across X, HN, GitHub, Reddit and Bluesky. Founders miss bugs and leads.
- Existing tools are expensive, closed, and miss local slang: "this app don debit me twice, una no go refund?" scores as neutral.
- X API costs can surprise you without strict controls.
- Keyword setup from a blank box is hard.
- Complaints in some markets escalate fast when people tag the CEO.

## Features

### F1. Sources

X (core, on by default once a key is added), Hacker News, GitHub issues and discussions, Bluesky, RSS/Atom, Lobsters, Reddit (optional, BYO). See SOURCES.md.

### F2. Keyword onboarding

- User enters product name and website (optionally X handle).
- Tool reads the site and, with permission, makes a few X user lookups. LLM suggests groups: brand names and misspellings, handles (verified by lookup), founder/exec handles (only if found on the site or confirmed, shown as "please confirm"), competitors, complaint phrases (plus region pack phrases), negative keywords.
- User ticks, edits, adds. Live X cost preview.
- Weekly suggestion inbox: new nicknames or hashtags found in relevant posts, each with an estimated extra monthly cost. Dismissed suggestions never return.

### F3. X cost controls

Per project monthly cap (default $10), live meter per query with projection, warn at 80%, stop at 100%, poll interval 5 minutes to daily (default 30), surge mode, cost preview, `since_id` incremental fetch, dedupe.

### F4. Triage

Prefilter by keywords and negative keywords, then LLM relevance (0 to 100) against a plain-English product description, then label, sentiment, one-line summary.

**Core labels taxonomy:**

| Label                | Meaning                                                       |
| -------------------- | ------------------------------------------------------------- |
| `bug`                | Something is broken or erroring                               |
| `feature_request`    | Asks for something the product does not do                    |
| `complaint`          | Unhappy about price, support, experience (not a specific bug) |
| `question`           | Asks how to do something                                      |
| `lead`               | Signals buying intent or is looking for a tool like this      |
| `praise`             | Positive feedback, testimonial material                       |
| `competitor_mention` | Talks about a competitor in a relevant way                    |
| `other`              | Relevant but none of the above                                |

Region packs add labels that map to a core parent (for example `double_debit` maps to `complaint`).

### F5. Region packs

Data-only packs (`packs/<code>/pack.yaml`) adding labels, few-shot examples, complaint phrases, verified watchlists, X query tweaks and spike settings. Nigeria ships first. Community packs: Kenya, India, Brazil.

### F6. Spike alerts

Mentions per hour vs 7 day baseline, CEO/founder tags weighted per pack. Over threshold: urgent alert with top posts and label counts, surge mode for N hours within the cap, spend impact shown.

### F7. Daily brief

Once a day, one LLM call over the last 24h of relevant mentions: short summary grouped by label with links, and top 3 things to act on. Delivered by email (SMTP), Slack or Discord. Stored for history.

### F8. Outputs and routing

- Slack incoming webhook, Discord webhook, generic webhook (HMAC signed), Linear (create issue, dedupe by mention URL), SMTP email.
- Routing rules on label, min relevance, source. Example: "lead with score over 70 to Slack #sales", "bug to Linear triage team".

### F9. MCP server

Tools: `search_mentions`, `get_brief`, `list_leads`, `mark_handled`, `create_linear_issue_from_mention`. stdio and streamable HTTP with bearer token.

### F10. Web UI

Setup wizard, mentions feed with filters (label, source, relevance, handled), brief history, budget page, suggestion inbox. Workspaces with invited members and owner, admin and member roles (see docs/TENANCY.md). Demo mode with seeded fake data.

## Success metrics (first 3 months)

- Runs end to end with one `docker compose up`.
- X spend never exceeds the configured cap.
- Pidgin examples classified correctly in tests; corrections collected in UI.
- Community: stars, forks, contributors, Docker pulls, named users.

## Out of scope for v1

LinkedIn, YouTube, public SaaS sign-up, billing, reply drafting, analytics charts, unofficial scrapers.

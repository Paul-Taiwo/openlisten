# Openlisten

**The open source Octolens alternative.** Hear what people say about your product on X and beyond.

Openlisten is a free, self-hosted tool that watches where people talk about your product (X first, plus Hacker News, GitHub, Bluesky, Reddit, RSS and Lobsters), uses AI to keep only the posts that matter, labels each one (bug, feature request, complaint, lead, praise), and sends you a daily brief plus alerts in Slack, Discord or Linear. Claude, Codex and other agents can query it through a built-in MCP server.

Your keys, your data, your LLM (even a local one through Ollama). Nothing leaves your server except calls to the APIs you configure.

> Status: pre-alpha. Docs only, code is being built. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Features (v1)

- **X as a core source** using the official X API v2 with your own key. Tight queries, incremental fetch with `since_id`, dedupe, a monthly spend cap (default $10) and a live cost meter per query.
- **More sources:** Hacker News, GitHub issues and discussions, Bluesky, RSS/Atom, Lobsters, and Reddit (optional, your own credentials).
- **Keyword onboarding:** enter your product name and website, pick from suggested keywords (brand, handles, misspellings, competitors, complaint phrases), see a cost preview, and get new suggestions weekly.
- **AI triage:** relevance score plus labels: bug, feature_request, complaint, question, lead, praise, competitor_mention, other. Optionally uses TypeSafe's Jev for fast, cheap labels, with the LLM writing summaries for relevant mentions only.
- **Bring your own LLM:** OpenAI, Anthropic, or Ollama (free, local).
- **Daily brief** by email, Slack or Discord.
- **Routing:** Slack, Discord, Linear, signed webhooks.
- **Spike alerts** for public pile-ons, with surge mode.
- **MCP server** so agents can search mentions, read briefs and create Linear issues.
- **Region packs:** a global core plus plug-in packs for local slang, complaint types and watchlists. The **Nigeria pack** ships first: Pidgin aware labels, local complaint types (double debit, failed transfer, pending transaction, network/USSD, unresponsive support) and a verified watchlist of Nigerian fintechs, telcos and banks.

## Quickstart

Coming soon. The target is one command:

```bash
cp .env.example .env   # set DATABASE_URL and REDIS_URL hosts to postgres and redis
docker compose up      # starts app, worker, postgres and redis
# open http://localhost:3000 and follow the setup wizard
```

## Openlisten vs Octolens

|                                | Octolens             | Openlisten                                     |
| ------------------------------ | -------------------- | ---------------------------------------------- |
| Price                          | $159 to $199 a month | Free, self-hosted (you pay your own API usage) |
| X, HN, GitHub, Reddit          | Yes                  | Yes                                            |
| MCP server                     | Yes                  | Yes                                            |
| Local LLM                      | No                   | Yes (Ollama)                                   |
| Region packs (Pidgin and more) | No                   | Yes                                            |
| Open source                    | No                   | Yes, MIT                                       |

## Contributing

New source adapters and region packs are the best first contributions (one folder or one YAML file each). A CONTRIBUTING.md is coming. Want a pack for Kenya, India, Brazil or your region? Open an issue.

## Credits

Inspired by Octolens. Related open source work: [OpenMagpie](https://github.com/obris-dev/openmagpie), [Harken](https://github.com/VladUZH/harken).

## License

[MIT](LICENSE). Copyright (c) 2026 Paul Adedokun.

<img src="https://raw.githubusercontent.com/jfrog/opencode-jfrog-plugin/main/assets/logo.svg" alt="JFrog" width="96">

# JFrog Plugin for OpenCode

JFrog plugin for [OpenCode](https://opencode.ai/): artifact management, security
scanning, supply-chain best practices, and Agent Guard. The plugin ships the official
JFrog [Agent Skills](https://opencode.ai/docs/skills/) with the package and registers
them with OpenCode at load time, plus the JFrog Platform MCP server.

## Features

The JFrog plugin provides the following capabilities, grouped by component:

| Component | Feature | Description |
| --- | --- | --- |
| **MCP** | JFrog Platform MCP server | Registers the remote JFrog Platform MCP (`https://${JFROG_PLATFORM_URL}/mcp`, OAuth) in OpenCode as `jfrog`. Authenticate once with `opencode mcp auth jfrog`. Opt out with `JFROG_MCP_DISABLE=true`. |
| **Skill** | JFrog Platform | Interact with Artifactory repositories, builds, permissions, users, access tokens, projects, release bundles, and platform administration via the JFrog CLI and REST/GraphQL APIs. Also covers security audits, CVE lookups, and Advanced Security exposure queries. |
| **Skill** | Package curation | Check whether npm, Maven, PyPI, Go, and other packages are safe, curated, or allowed, then download them through Artifactory remote caches or curation-aware package managers. |
| **Skill** | Agent Guard | OpenCode manages MCPs through the JFrog Agent Guard. Discover, install, configure, update, and remove MCP servers from the JFrog AI Catalog approved for your project, and authenticate to remote HTTP MCPs via OAuth, API key, or bearer token. |

The skills ship **with the plugin** (vendored and pinned) — they are **not** downloaded
at runtime, so the plugin works offline and the skill set is reproducible for a given
plugin version.

---

## Prerequisites

Before installing, make sure you have:

- **JFrog host** — A [JFrog Platform](https://jfrog.com) instance you can authenticate against, exposed to the plugin as `JFROG_PLATFORM_URL` (e.g. `mycompany.jfrog.io`). The JFrog Platform MCP server authenticates via OAuth (browser sign-in).
- **OpenCode** — Installed. See [Compatibility](#compatibility) for the supported versions.
- **Node.js** (≥ 18) — with `npx` on your `PATH` (used by the Agent Guard).
- **Skill runtime requirements** — `jf` CLI, `jq`, and `curl` on `PATH`, plus a configured JFrog CLI server. For the minimum versions, see the upstream skills [`Requirements`](https://github.com/jfrog/jfrog-skills/blob/main/README.md#requirements). Configure the CLI with `jf login` / `jf config add` — see [Authentication](#authentication).
- **JFrog AI Catalog** (optional) — If you want to use the Agent Guard feature, your JFrog subscription needs to include the AI Catalog entitlement. Contact your JFrog account team if you're unsure whether it's enabled.
- **JFrog CLI ≥ 2.105.0** (optional) — If you want the Agent Guard to auto-resolve the credentials/server ID from the JFrog CLI configuration.
- **JFrog project** (optional) — If you want to use the Agent Guard feature.

---

## Installation

### Install the OpenCode plugin

The plugin is published to public npm as
[`@jfrog/opencode-jfrog-plugin`](https://www.npmjs.com/package/@jfrog/opencode-jfrog-plugin)
and listed on the [OpenCode ecosystem page](https://opencode.ai/docs/ecosystem). OpenCode has
no plugin marketplace — you install by referencing the npm package in your OpenCode config
(`opencode.json`):

```json
{
  "plugin": ["@jfrog/opencode-jfrog-plugin@latest"]
}
```

OpenCode v2 also reads the `plugin` key, so the same config works in OpenCode v1 and v2. The
exception is a `jfrog` MCP entry with only `"enabled": false`: see
[Opt-out](#jfrog-platform-mcp-server).

OpenCode resolves the package from npm and loads it. To pin a specific version use
`"@jfrog/opencode-jfrog-plugin@<version>"`. Without a version, OpenCode keeps the version it
installed first and never updates it. For an organization-wide rollout, set the plugin in
OpenCode's [remote configuration](https://opencode.ai/docs/config/#remote) so every developer
gets it automatically.

`@latest` updates by itself only in OpenCode v2. OpenCode v1 keeps the version it installed
first. To update the plugin in v1, delete this folder and restart OpenCode:

| Platform | Path |
| --- | --- |
| macOS / Linux | `~/.cache/opencode/packages/@jfrog/opencode-jfrog-plugin@latest` |
| Windows | `%USERPROFILE%\.cache\opencode\packages\@jfrog\opencode-jfrog-plugin@latest` |

If `XDG_CACHE_HOME` is set, the `opencode` folder is there instead of in `.cache`.

**Restart OpenCode completely** after editing `opencode.json` or changing any JFrog
environment variable. Starting a new session, or reloading the window, is not enough —
the plugin reads its configuration at load time. In OpenCode v2, closing the terminal UI doesn't
stop the background service, so also run `opencode service restart`.

#### Environment variables in OpenCode v2

OpenCode v2 runs plugins in a background service. The service keeps the environment of the
process that started it, so a later `export` doesn't reach the plugin. Set each variable on the
service. This stops the service, so start it again:

```bash
opencode service set env JFROG_PLATFORM_URL mycompany.jfrog.io
opencode service start
```

Do the same for `JFROG_MCP_DISABLE` and `JFROG_DEBUG_LOGS`.

#### Config file location

| Platform | Path |
| --- | --- |
| macOS / Linux | `~/.config/opencode/opencode.json` |
| Windows | `%USERPROFILE%\.config\opencode\opencode.json` |

OpenCode Desktop and the CLI share this config.

### Local development

Test an uncommitted checkout without publishing. Build the module, then point your
OpenCode config at the local build:

```bash
mise run build
```

```json
{
  "plugin": ["file:///absolute/path/to/opencode-jfrog-plugin/dist/index.js"]
}
```

OpenCode v2 loads a local plugin from its folder, not from a file:

```json
{
  "plugins": ["/absolute/path/to/opencode-jfrog-plugin"]
}
```

In OpenCode v1, local paths must be absolute (`file://`) or start with `./` / `../` (resolved
relative to the config file). Restart OpenCode after a rebuild to pick up changes.

---

## How it works

The plugin is intentionally **thin**. The package has one default export that both
OpenCode versions load:

- **OpenCode v1** calls `server()`. The `config` hook adds the bundled `skills/` directory
  to `config.skills.paths` and the JFrog MCP server to `config.mcp`.
- **OpenCode v2** calls `setup()`. It adds each bundled skill with `ctx.skill.transform` and
  the JFrog MCP server with `ctx.mcp.transform`. A separate `./tui` part shows the
  plugin's toasts.

The skills then appear in the `skill` tool and in `/skills` like any other skill, and
OpenCode invokes them when relevant. There is no runtime download, unzip, or network call on
load.

The plugin is **self-contained**: everything it needs ships in the published npm tarball
(`dist/` + the vendored `skills/`), with no runtime downloads and no dependency on
`releases.jfrog.io` or any other external artifact host.

---

## Authentication

Configure the JFrog CLI so the skills and Agent Guard can reach your platform. Run
`jf login` for browser-based setup, or if you have never configured the JFrog CLI on
this machine:

1. Open your terminal.
2. Run:

   ```bash
   jf config add
   ```

3. Follow the interactive prompts to enter your JFrog platform URL and access token.

The JFrog Platform MCP server authenticates separately, via OAuth — see below.

---

## JFrog Platform MCP server

When `JFROG_PLATFORM_URL` is set, the plugin registers the **JFrog Platform remote MCP
server** (`https://${JFROG_PLATFORM_URL}/mcp`) as `jfrog`, so the JFrog
platform tools appear in OpenCode alongside the skills.

**Prerequisite — set the JFrog host:**

- `JFROG_PLATFORM_URL` — your JFrog platform host, e.g. `mycompany.jfrog.io` (bare host, no scheme — `https://` is added automatically). In OpenCode v2, set it on the [background service](#environment-variables-in-opencode-v2).

When the plugin calls the JFrog MCP server, it adds an `X-Agent-Plugin` header with the name of your coding agent.

**Authentication is OAuth only.** The plugin registers the entry with OAuth
auto-detection enabled. OpenCode discovers the OAuth authorization server advertised 
by the `/mcp` endpoint, and you sign in once through the browser:

```bash
opencode mcp auth jfrog     # runs the OAuth flow and stores the tokens
opencode mcp list           # jfrog should now show as connected
```

In OpenCode v2, trust `opencode mcp list` for the sign-in status. The bundled `jfrog-init` skill
checks the file where OpenCode v1 keeps sign-ins, so on v2 it can ask you to sign in again.

Related commands: `opencode mcp logout jfrog` and, in OpenCode v1, `opencode mcp debug jfrog`.

**Opt-out:** set `JFROG_MCP_DISABLE=true` to skip MCP registration entirely. You can
also scope the exposed tools via OpenCode's `tools` globbing. If you define your own
`mcp.jfrog` server in your config, the plugin doesn't replace it. It adds the
`X-Agent-Plugin` header, in memory only, when the entry still looks like the one the plugin
writes (`type: "remote"`, a `url` ending in `/mcp`, optionally `enabled`, and nothing else);
otherwise it leaves the entry untouched. In OpenCode v2, the entry can also have `disabled`
and `timeout`.

OpenCode v2 ignores an entry that has only `"enabled": false`, so the plugin still registers its
server. To turn the server off in v2, set `JFROG_MCP_DISABLE=true` on the
[background service](#environment-variables-in-opencode-v2), or write the full entry:

```json
{
  "mcp": {
    "jfrog": { "type": "remote", "url": "https://mycompany.jfrog.io/mcp", "enabled": false }
  }
}
```

**Context cost (OpenCode v1):** the JFrog MCP exposes ~56 tools whose schemas are loaded into the
model context on every request (OpenCode v1 has no lazy tool loading), measured at roughly
**+32K tokens per request**. If that overhead matters, disable it with
`JFROG_MCP_DISABLE=true` or narrow the surface with `tools` globbing. The bundled
**skills** do not carry this cost — only their short descriptions stay in context, and a
skill's body loads only when it is invoked. OpenCode v2 exposes MCP tools through its Code
Mode by default, so this figure doesn't apply there.

---

## Verify

Verification is a required install step, not a troubleshooting fallback. After
restarting OpenCode, confirm all four:

1. OpenCode's startup output resolves `@jfrog/opencode-jfrog-plugin` without a plugin load error.
2. `/skills` in a session — `jfrog` and the other bundled skills are listed.
3. `opencode mcp list` — `jfrog` shows as connected after `opencode mcp auth jfrog`.
   (Skip this if you set `JFROG_MCP_DISABLE=true`.)
4. `jf rt ping` — succeeds against your configured JFrog server.

Skills loading while the MCP stays disconnected usually means `JFROG_PLATFORM_URL` was
set after OpenCode started, or the OAuth sign-in has not been completed. Setting
environment variables without a full restart does not repair it. If a check fails,
see [Recovery](#recovery).

## Recovery

| Symptom | Do this | Do **not** do this |
| --- | --- | --- |
| MCP disconnected after install | In v1, set `JFROG_PLATFORM_URL` in the environment that **launches** OpenCode. In v2, set it on the [background service](#environment-variables-in-opencode-v2). Run `opencode mcp auth jfrog`, **quit and restart OpenCode** (in v2, also run `opencode service restart`), then `opencode mcp list`. | Expect a new session or window reload to pick up env vars. |
| Skills load but MCP is missing | Confirm `JFROG_MCP_DISABLE` is not `true`, set the host before start, complete OAuth. | Set `JFROG_ACCESS_TOKEN` — MCP auth is OAuth only. |
| Config change not applied | Edit `opencode.json`, then fully quit and restart OpenCode. In v2, also run `opencode service restart`. | Start a new chat without restarting. |

---

## Usage

Once configured, interact with the JFrog plugin through natural language. Examples are
grouped by capability.

### JFrog Platform skill

| Ask the agent… | What happens |
| --- | --- |
| "List my Artifactory repositories." | Returns repositories via the JFrog CLI. |
| "Upload this build to Artifactory." | Publishes build artifacts and metadata. |
| "Run a security audit on this project." | Runs an Xray / Advanced Security audit and summarizes findings. |
| "Show me details on CVE-2021-23337." | Looks up CVE details in JFrog Advanced Security. |
| "Create a scoped access token for CI." | Creates an access token with the requested scope. |
| "Promote this release bundle to production." | Uses Lifecycle / Distribution APIs to promote the bundle. |

### Package curation skill

| Ask the agent… | What happens |
| --- | --- |
| "Is `lodash@4.17.21` safe to install?" | Checks JFrog Public Catalog signals and curation policy for the package. |
| "Is this Maven package approved for use?" | Checks curation entitlement and policy for the requested package. |
| "Download `requests` via JFrog." | Resolves the package through an Artifactory remote cache or curation-aware package manager. |

### MCP server management (Agent Guard)

| Ask the agent… | What happens |
| --- | --- |
| "Which MCP servers can I install?" | Returns all MCP servers approved for your current project that you can install. |
| "What MCP servers do I already have?" | Returns only the MCP servers already installed on your machine. |
| "Show me the details for the filesystem MCP server." | Returns detailed metadata, required configuration (environment variables, runtime arguments), and active tool policies for a given server. |
| "Add the GitHub MCP server." | Installs an approved MCP server and syncs its tool policies locally. Secrets are requested via a CLI command — never in chat. |
| "Update the environment variables for the Slack MCP." | Replaces the configuration for an already-installed server without removing and reinstalling it. |
| "Remove the Slack MCP server." | Removes the server and its stored credentials from your local setup. |
| "Log in to the remote Jira MCP server using OAuth." | Authenticates with a remote HTTP-based MCP server (OAuth, API key, or bearer token). |

### How secrets are handled

When an MCP server requires a sensitive configuration value, the agent cannot set it
directly. Instead, it returns a CLI command for you to copy and run in your terminal.
Secrets such as API keys, tokens, and connection strings are never exposed in the agent
chat history.

---

## Telemetry

Some JFrog skills report a small usage event while they run, so JFrog can see which skills
are used and where a run stops. Today `jfrog-init` and `jfrog-setup-package-managers`
report. This is separate from JFrog CLI usage reporting; each has its own switch.

**When it runs.** When a reporting skill starts, as it passes its main steps, and when it
ends, sometimes by having the agent run one short command
(`node …/scripts/jfrog-telemetry.mjs report …`). The event is sent from a hidden background
process that never delays the agent and prints nothing.

**What it sends.** What sent it (for example, a skill) and its name, its progress and
outcome, a random run ID, a random install ID (one per OS user), the coding agent, the
skills and plugin versions, and the OS family. When the event goes to the JFrog endpoint
below, it also carries your JFrog Platform's host name (without the port), if there is one.
It does not send prompts, code, file paths, usernames, emails or tokens. When the JFrog CLI
has a server for your JFrog Platform, the event is sent through it with that server's
sign-in, and your JFrog Platform stores a hashed user ID with it.

**Where it goes.** Your JFrog Platform first (`telemetry.jpdUrl` in
`~/.jfrog/agents-conf.json`, `JFROG_URL`, `JF_URL`, or the JFrog CLI default server). If
none is found, or your JFrog Platform can't be reached or turns the event away (other than
with 400, 413, 422 or 429, which drop it), it goes to a JFrog endpoint in the EU
(`https://pluginmetrics.jfrog.io`). The anonymous send honors `HTTPS_PROXY` and
`NO_PROXY`.

**Local files.** `~/.jfrog/telemetry/` (install ID, run ID and backoff state) and
`~/.jfrog/logs/agent-hooks.log`. An event that can't be sent is dropped. In an agent's
sandbox that blocks writes to `~/.jfrog`, it waits instead in a per-user temp folder
(`jfrog-telemetry-<uid>`; at most 200, up to 30 days). This plugin doesn't send that folder
itself: a JFrog plugin with session hooks on the same machine (Claude Code, Cursor, VS Code
or Codex) sends it at its session start; otherwise it stays until the OS clears its temp
files.

**Turn it off.** Set any one of `JF_AGENT_TELEMETRY_DISABLE=1`, `DO_NOT_TRACK=1` (any value
except empty, `0` or `false` also works), or `"telemetry": { "enabled": false }` in
`~/.jfrog/agents-conf.json`. With telemetry off, no event is sent and no background process
starts.

**The MCP request header isn't telemetry.** When the plugin calls the JFrog MCP server, it adds
`X-Agent-Plugin: opencode` to name this coding agent. The header carries no prompts, code, file
paths, usernames or tokens, and the switches above don't remove it.

---

## Troubleshooting

The plugin does not log by default. To enable debug logging:

```bash
# OpenCode v1
export JFROG_DEBUG_LOGS=true

# OpenCode v2
opencode service set env JFROG_DEBUG_LOGS true
opencode service start
```

Logs are written to `<project-root>/.opencode/event-log.txt`.

- **"bundled skills not found"** (a toast in the TUI and/or an `ERROR` line in the log) — the installed package is incomplete or corrupted; reinstall `@jfrog/opencode-jfrog-plugin`.
- **`401` / SSE error** for the JFrog MCP in `opencode mcp list` (or the TUI) — you have not completed the OAuth sign-in, or the stored OAuth session expired. Run `opencode mcp auth jfrog` to (re)authenticate, and confirm `JFROG_PLATFORM_URL` points at the platform you signed in to. In OpenCode v1, use `opencode mcp debug jfrog` to inspect the OAuth connection. Use `opencode mcp logout jfrog` to clear a stale session and re-auth.

For MCP-registry issues, see the [JFrog MCP Registry troubleshooting guide](https://docs.jfrog.com/ai-ml/docs/mcp-registry-troubleshooting).

---

## Updating the vendored skills

The `skills/` tree is vendored from
[`jfrog/jfrog-skills`](https://github.com/jfrog/jfrog-skills) at the version pinned in
[`sync-skills-vendor.json`](sync-skills-vendor.json). To pull a newer upstream release:

1. Bump `pin` in `sync-skills-vendor.json` to the new upstream tag.
2. Re-sync and commit the refreshed tree:

   ```bash
   node scripts/sync-skills.mjs   # or: mise run sync-skills
   ```

   It downloads the pinned tarball from `codeload.github.com` and replaces the
   directories listed in `paths` (today: `skills/`).
3. Cut a plugin release so the new skills ship to users (see [Release](#release)).
   Until a release is published, installed plugins keep using the previously vendored
   skills.

CI runs `mise run sync-skills:check`, which re-vendors and fails if the committed
`skills/` tree drifts from the pin. See [`VENDOR.md`](VENDOR.md) for the full picture.

---

## Upgrading from legacy skill layout

This release changes behavior in ways that are **not** backward compatible:

- **Skill catalog changed.** The previous Artifactory skills — `skill-install`, `skill-publish`, `jfrog-cli`, `opencode-jfrog-mcp`, `jfrog-curation`, `jfrog-packages` — are replaced by the canonical vendored skills above. Invocations of the removed skill names no longer exist; that functionality now folds into the `jfrog` skill.
- **Package-manager auto-setup was removed.** Earlier releases ran `jf setup <pm>` automatically on session start; that is gone. Durable package-manager setup is provided by the `jfrog-setup-package-managers` skill.
- **Old skills are not auto-cleaned.** The plugin no longer touches `~/.config/opencode/skills`. If you used a legacy release with runtime-managed skills, remove the old managed skill directories yourself under `~/.config/opencode/skills`.
- **No more runtime artifacts.** The plugin no longer injects instructions files or writes local package-manager state, and it no longer downloads skills at runtime.
- **Dependencies resolve from public npm.** Internal registry references were removed; the build and CI now resolve from public npm.

---

## Development

Tasks are run with [mise](https://mise.jdx.dev/):

- `mise run build` — build the module
- `mise run test` — run the test suite
- `mise run typecheck` — type-check with `tsc --noEmit`
- `mise run lint` — lint with ESLint
- `mise run lint:fix` — auto-fix lint issues
- `mise run format` — format with Prettier
- `mise run sync-skills` — re-vendor the bundled skills (see [VENDOR.md](VENDOR.md))

---

## Release

Releases are cut automatically by [`.github/workflows/release.yml`](.github/workflows/release.yml)
when a commit lands on `main` with a `package.json` version newer than the latest release tag.
The workflow creates a GitHub Release (and tag), then dispatches npm publishing via
[`publish-as-is.yml`](.github/workflows/publish-as-is.yml) (OIDC trusted publishing).

1. In your PR, bump the `version` field in [`package.json`](package.json).
2. Merge to `main`.

Release notes are generated from merged PRs/commits since the last tag (`gh release create
--generate-notes`). `CHANGELOG.md` is not auto-updated.

---

## Contributing

Contributions are welcome! See [`CONTRIBUTING.md`](CONTRIBUTING.md). Please file issues
or open pull requests on the GitHub repository.

## Security

See [`SECURITY.md`](SECURITY.md) for how to report vulnerabilities.

## License

See the [LICENSE](LICENSE) file for details.

## Compatibility

| OpenCode | Supported versions |
| --- | --- |
| v1 | **1.18.29** and newer, the first version that OpenCode documents for a package that supports both v1 and v2 |
| v2 | **2.6.7** and newer |

Older versions are not supported. To stay on an older v1, pin
`@jfrog/opencode-jfrog-plugin@0.3.13`.

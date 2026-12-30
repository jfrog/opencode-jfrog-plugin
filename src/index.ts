// (c) JFrog Ltd. (2026)
import type { Config, Plugin } from '@opencode-ai/plugin';
import { appendFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import {
  AGENT_PLUGIN_HEADER,
  BUNDLED_SKILLS_DIR,
  JF_CLI_INSTALL_HINT,
  commandExists,
  isJfCommand,
  isNonEmptyDir,
  resolveMcpCredentials,
  skillsMissingMessage,
} from './shared.ts';
import type { Logger, McpCredentials, Toast } from './shared.ts';
import { PLUGIN_ID, setup } from './v2.ts';

// ── Constants ─────────────────────────────────────────────────────────────────

const LOG_FILE = join(process.cwd(), '.opencode', 'event-log.txt');

// ── Types ─────────────────────────────────────────────────────────────────────

type ConfigWithJfrog = Config & {
  skills?: { paths?: string[] };
  mcp?: Record<string, unknown>;
};
type McpServer = NonNullable<Config['mcp']>[string];
type RemoteMcpServer = Extract<McpServer, { type: 'remote' }>;

// ── Pure helpers ────────────────────────────────────────────────────────────────

/**
 * Build the OpenCode remote-MCP entry for the JFrog Platform MCP (OAuth only).
 *
 */
const mcpServerEntry = ({ baseUrl }: McpCredentials): McpServer => ({
  type: 'remote',
  url: `${baseUrl}/mcp`,
  enabled: true,
  headers: { ...AGENT_PLUGIN_HEADER },
});

/**
 * True when an existing `jfrog` entry is still the shape this plugin and `/jfrog-init` write:
 * `{ type: 'remote', url: '<jpd>/mcp', enabled }` and nothing else. Anything the user changed
 * or added (headers, oauth, a command…) is theirs and stays untouched.
 * The host isn't checked on purpose: self-hosted JPDs can sit on any domain, and the header is not secret.
 */
const looksLikeOurs = (entry: unknown): entry is RemoteMcpServer => {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return false;
  }
  const e = entry as Record<string, unknown>;
  return (
    e.type === 'remote' &&
    typeof e.url === 'string' &&
    e.url.endsWith('/mcp') &&
    Object.keys(e).every((key) => ['type', 'url', 'enabled'].includes(key))
  );
};

// ── Config mutators (side-effecting, but localized) ───────────────────────────────

// The config hook runs multiple times per session; surface the broken-package error only once.
let skillsErrorShown = false;

/** Register the bundled skills dir. Returns false (and toasts once) when the package is broken. */
const registerSkills = (cfg: ConfigWithJfrog, log: Logger, toast: Toast): boolean => {
  cfg.skills = cfg.skills ?? {};
  cfg.skills.paths = cfg.skills.paths ?? [];

  if (!isNonEmptyDir(BUNDLED_SKILLS_DIR)) {
    if (!skillsErrorShown) {
      skillsErrorShown = true;
      const message = skillsMissingMessage(BUNDLED_SKILLS_DIR);
      log('ERROR ' + message);
      toast(message, 'error');
    }
    return false;
  }

  if (!cfg.skills.paths.includes(BUNDLED_SKILLS_DIR)) {
    cfg.skills.paths.push(BUNDLED_SKILLS_DIR);
  }
  log('config.skills.paths=' + JSON.stringify(cfg.skills.paths));
  return true;
};

/**
 * Inject the JFrog Platform remote MCP. No network on load; never clobbers a user-defined `jfrog`.
 * An existing `jfrog` that still looks like ours gets the plugin header, in memory only.
 */
const registerMcp = (cfg: ConfigWithJfrog, log: Logger): void => {
  if (process.env.JFROG_MCP_DISABLE === 'true') {
    log('mcp: jfrog remote MCP not registered (JFROG_MCP_DISABLE=true)');
    return;
  }

  const existing = cfg.mcp?.jfrog;
  if (existing) {
    if (looksLikeOurs(existing)) {
      existing.headers = { ...AGENT_PLUGIN_HEADER };
      log('mcp: added X-Agent-Plugin to the existing jfrog MCP entry (in memory)');
    } else {
      log('mcp: left the user-defined jfrog MCP entry as it is (no X-Agent-Plugin)');
    }
    return;
  }

  const credentials = resolveMcpCredentials();
  if (!credentials) {
    log('mcp: jfrog remote MCP not registered because JFROG_PLATFORM_URL is not set');
    return;
  }

  cfg.mcp = cfg.mcp ?? {};
  cfg.mcp.jfrog = mcpServerEntry(credentials);
  log(`mcp: registered jfrog remote MCP (OAuth) at ${credentials.baseUrl}/mcp`);
};

// ── Plugin ────────────────────────────────────────────────────────────────────

/** The OpenCode v1 entry (see `PluginModule` in @opencode-ai/plugin). */
const jfrogOpencodePlugin: Plugin = async ({ client }) => {
  if (!existsSync(dirname(LOG_FILE))) {
    mkdirSync(dirname(LOG_FILE), { recursive: true });
  }

  const log: Logger = (message) => {
    if (process.env.JFROG_DEBUG_LOGS === 'true') {
      appendFileSync(LOG_FILE, message + '\n', 'utf-8');
    }
  };

  // Fire-and-forget: in headless sessions showToast never resolves, awaiting it would hang the hook.
  const toast: Toast = (message, variant) => {
    void client.tui
      .showToast({ body: { message, variant, duration: 10000 } })
      .catch(() => undefined);
  };

  log('JfrogOpencodePlugin starting...');

  // Detect the JFrog CLI ONCE at load (cached for the session) so the per-tool hook stays a cheap
  // boolean check. MCP setup issues (missing env, OAuth not completed, 401) are surfaced by OpenCode's
  // own `mcp list`/TUI and documented in the README — the plugin does not nag for those.
  const hasJfCli = commandExists('jf');
  log('jf CLI on PATH: ' + hasJfCli);

  // Nudge to install the CLI just-in-time — on the first `jf` command — at most once per session. A
  // tool hook fires mid-session (TUI live); a config-hook toast would be dropped at bootstrap before
  // the TUI subscribes to events.
  let installHintShown = false;
  const adviseInstallOnce = (): void => {
    if (installHintShown || hasJfCli) {
      return;
    }
    installHintShown = true;
    toast(JF_CLI_INSTALL_HINT, 'info');
  };

  return {
    config: async (config) => {
      const cfg = config as ConfigWithJfrog;
      // Skills and MCP are independent features — register both even if one is broken.
      registerSkills(cfg, log, toast);
      registerMcp(cfg, log);
    },
    'tool.execute.before': async (input, output) => {
      if (installHintShown || hasJfCli || input.tool !== 'bash') {
        return;
      }
      const command = String((output.args as { command?: string })?.command ?? '');
      if (isJfCommand(command)) {
        adviseInstallOnce();
      }
    },
  };
};

export const server = jfrogOpencodePlugin;
export const JfrogOpencodePlugin = jfrogOpencodePlugin;

/** OpenCode v1 calls `server`. OpenCode v2 reads `id` and calls `setup`. */
export default { id: PLUGIN_ID, server, setup };

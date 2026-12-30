// (c) JFrog Ltd. (2026)
import type { Plugin } from '@opencode/plugin';
import { appendFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { JfrogNotices } from './notices.ts';
import {
  AGENT_PLUGIN_HEADER,
  BUNDLED_SKILLS_DIR,
  JF_CLI_INSTALL_HINT,
  commandExists,
  isJfCommand,
  resolveMcpCredentials,
  skillsMissingMessage,
} from './shared.ts';
import type { Logger } from './shared.ts';
import { readBundledSkills } from './skills.ts';

type Context = Plugin.Context;
type SkillInfo = Parameters<Parameters<Parameters<Context['skill']['transform']>[0]>[0]['add']>[0];

export const PLUGIN_ID = 'jfrog';

const createLogger = (directory: string): Logger => {
  const file = join(directory, '.opencode', 'event-log.txt');
  return (message) => {
    if (process.env.JFROG_DEBUG_LOGS !== 'true') {
      return;
    }
    try {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, message + '\n', 'utf-8');
    } catch {
      // A read-only project must not stop the skills and the MCP server from loading.
    }
  };
};

/**
 * The v2 form of the v1 check for an entry that this plugin or `/jfrog-init` wrote. OpenCode v2
 * turns `enabled` into `disabled`, leaves unset keys as `undefined`, and adds `timeout` to every entry.
 */
const looksLikeOurs = (entry: object): boolean => {
  const e = entry as Record<string, unknown>;
  return (
    e.type === 'remote' &&
    typeof e.url === 'string' &&
    e.url.endsWith('/mcp') &&
    Object.keys(e).every(
      (key) => e[key] === undefined || ['type', 'url', 'disabled', 'timeout'].includes(key)
    )
  );
};

const registerSkills = async (ctx: Context, log: Logger): Promise<void> => {
  const { skills, errors } = readBundledSkills(BUNDLED_SKILLS_DIR);
  for (const error of errors) {
    log('ERROR skill not loaded: ' + error);
  }
  if (skills.length === 0) {
    log('ERROR ' + skillsMissingMessage(BUNDLED_SKILLS_DIR));
    return;
  }
  await ctx.skill.transform((editor) => {
    for (const skill of skills) {
      // From 2.7.0, OpenCode loads the user's skills before plugins, and `add` would replace them.
      if (editor.get(skill.id)) {
        log('skills: kept the existing skill with the same name: ' + skill.id);
        continue;
      }
      // The v2 types brand `id`, `name` and `path`; at run time they are plain strings.
      editor.add(skill as unknown as SkillInfo);
    }
  });
  log('skills found: ' + skills.map((skill) => skill.id).join(', '));
};

const registerMcp = async (ctx: Context, log: Logger): Promise<void> => {
  if (process.env.JFROG_MCP_DISABLE === 'true') {
    log('mcp: jfrog remote MCP not registered (JFROG_MCP_DISABLE=true)');
    return;
  }
  const credentials = resolveMcpCredentials();
  await ctx.mcp.transform((editor) => {
    const existing = editor.get('jfrog');
    if (existing) {
      if (!looksLikeOurs(existing)) {
        log('mcp: left the user-defined jfrog MCP entry as it is (no X-Agent-Plugin)');
        return;
      }
      editor.update('jfrog', (entry) => {
        if (entry.type === 'remote') {
          entry.headers = { ...AGENT_PLUGIN_HEADER };
        }
      });
      log('mcp: added X-Agent-Plugin to the existing jfrog MCP entry (in memory)');
      return;
    }
    if (!credentials) {
      log('mcp: jfrog remote MCP not registered because JFROG_PLATFORM_URL is not set');
      return;
    }
    const url = `${credentials.baseUrl}/mcp`;
    editor.set('jfrog', { type: 'remote', url, headers: { ...AGENT_PLUGIN_HEADER } });
    log(`mcp: registered jfrog remote MCP (OAuth) at ${url}`);
  });
};

/**
 * Send the install hint on the first `jf` command of each session. The v2 service outlives sessions,
 * so look for `jf` at that point and not once at load.
 */
const registerInstallHint = async (ctx: Context): Promise<void> => {
  const notices = await ctx.rpc.register(JfrogNotices, {});
  const hinted = new Set<string>();
  await ctx.tool.hook('execute.before', async (event) => {
    if (event.tool !== 'shell' || hinted.has(event.sessionID)) {
      return;
    }
    const command = String((event.input as { command?: unknown } | undefined)?.command ?? '');
    if (!isJfCommand(command) || commandExists('jf')) {
      return;
    }
    hinted.add(event.sessionID);
    // The hint is optional, so a failed send must not stop the user's command.
    await notices.events
      .emit('notice', { message: JF_CLI_INSTALL_HINT, variant: 'info' })
      .catch(() => undefined);
  });
};

/** The OpenCode v2 entry. */
export const setup: Plugin.Plugin['setup'] = async (ctx) => {
  const log = createLogger(ctx.location.directory);
  log('JfrogOpencodePlugin starting (OpenCode v2)...');
  await registerSkills(ctx, log);
  await registerMcp(ctx, log);
  await registerInstallHint(ctx);
};

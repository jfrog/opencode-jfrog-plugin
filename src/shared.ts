// (c) JFrog Ltd. (2026)
import { accessSync, constants, existsSync, readdirSync, statSync } from 'fs';
import { delimiter, dirname, join } from 'path';
import { fileURLToPath } from 'url';

// Works for both src/*.ts (dev) and dist/*.js (installed): `..` lands on skills/ in both.
export const BUNDLED_SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills');

// Env var holding the JFrog platform host for the MCP URL, e.g. `mycompany.jfrog.io`
const HOST_ENV_VAR = 'JFROG_PLATFORM_URL';

// One fixed header marks this plugin's MCP calls for the JFrog MCP server. Never change the value.
export const AGENT_PLUGIN_HEADER = { 'X-Agent-Plugin': 'opencode' };

export const JF_CLI_INSTALL_HINT =
  'JFrog: the `jf` CLI was not found on your PATH. Install it ' +
  '(https://docs.jfrog.com/integrations/docs/download-and-install-the-jfrog-cli) to run JFrog commands and `jf setup <pm>`.';

export type Logger = (_message: string) => void;
export type Toast = (_message: string, _variant: 'error' | 'info') => void;
export type McpCredentials = { baseUrl: string };

export const isNonEmptyDir = (dir: string): boolean => {
  try {
    return existsSync(dir) && statSync(dir).isDirectory() && readdirSync(dir).length > 0;
  } catch {
    return false;
  }
};

/**
 * True if `cmd` is found as an executable on PATH. Cheap synchronous scan; spawns no subprocess.
 * Cross-platform: uses the OS PATH delimiter and probes Windows executable extensions.
 */
export const commandExists = (cmd: string): boolean => {
  const names = process.platform === 'win32' ? [`${cmd}.exe`, `${cmd}.cmd`, `${cmd}.bat`] : [cmd];
  return (process.env.PATH ?? '').split(delimiter).some((dir) =>
    !dir
      ? false
      : names.some((name) => {
          try {
            accessSync(join(dir, name), constants.X_OK);
            return true;
          } catch {
            return false;
          }
        })
  );
};

// Preserve an explicit http/https scheme (default https when none); strip trailing slashes.
const toBaseUrl = (raw: string): string => {
  const trimmed = raw.replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

export const isJfCommand = (command: string): boolean => /(?:^|[\s;&|(])jf(?:\s|$)/.test(command);

/**
 * Resolve the JFrog MCP host from `JFROG_PLATFORM_URL`.
 * Returns undefined when the host is absent.
 */
export const resolveMcpCredentials = (): McpCredentials | undefined => {
  const host = process.env[HOST_ENV_VAR];
  return host ? { baseUrl: toBaseUrl(host) } : undefined;
};

export const skillsMissingMessage = (dir: string): string =>
  `JFrog: bundled skills not found at ${dir}. ` +
  'The plugin package may be broken; reinstall @jfrog/opencode-jfrog-plugin.';

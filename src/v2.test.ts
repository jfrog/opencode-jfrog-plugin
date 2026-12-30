// (c) JFrog Ltd. (2026)
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import plugin, { server } from './index.ts';
import { readBundledSkills } from './skills.ts';

type Entry = Record<string, unknown>;
type SkillInfo = {
  id: string;
  name: string;
  description?: string;
  autoinvoke?: boolean;
  path: string;
  content: string;
};
type ToolEvent = { tool: string; sessionID: string; input: unknown };
type Notice = { name: string; data: { message: string; variant: string } };

const ENV_KEYS = ['PATH', 'JFROG_PLATFORM_URL', 'JFROG_MCP_DISABLE', 'JFROG_DEBUG_LOGS'];

/**
 * In-memory stand-in for the v2 plugin context. It keeps what the plugin registers. Like OpenCode,
 * it can run the transforms again on the initial state: see `rebuild`.
 */
function createHost(options: {
  directory: string;
  mcp?: Record<string, Entry>;
  skills?: SkillInfo[];
  emitFails?: boolean;
}) {
  const skills = new Map<string, SkillInfo>();
  const servers = new Map<string, Entry>();
  const transforms: (() => void)[] = [];
  const reset = () => {
    skills.clear();
    servers.clear();
    // The plugin changes entries in place, so each rebuild needs its own copies.
    for (const skill of options.skills ?? []) skills.set(skill.id, { ...skill });
    for (const [name, entry] of Object.entries(options.mcp ?? {})) {
      servers.set(name, { ...entry });
    }
  };
  reset();
  const register = (run: () => void) => {
    transforms.push(run);
    run();
    return registration;
  };
  const notices: Notice[] = [];
  const hooks: { name: string; callback: (event: ToolEvent) => Promise<void> | void }[] = [];
  const registration = { dispose: async () => {} };
  const context = {
    location: { directory: options.directory },
    skill: {
      transform: async (callback: (editor: unknown) => void) =>
        register(() =>
          callback({
            get: (id: string) => skills.get(id),
            add: (skill: SkillInfo) => skills.set(skill.id, skill),
          })
        ),
    },
    mcp: {
      transform: async (callback: (editor: unknown) => void) =>
        register(() =>
          callback({
            get: (name: string) => servers.get(name),
            set: (name: string, entry: Entry) => servers.set(name, entry),
            update: (name: string, update: (entry: Entry) => void) => {
              const entry = servers.get(name);
              if (entry) update(entry);
            },
          })
        ),
    },
    rpc: {
      register: async () => ({
        ...registration,
        events: {
          emit: async (name: string, data: Notice['data']) => {
            if (options.emitFails) throw new Error('no terminal UI');
            notices.push({ name, data });
          },
        },
      }),
    },
    tool: {
      hook: async (name: string, callback: (event: ToolEvent) => Promise<void> | void) => {
        hooks.push({ name, callback });
        return registration;
      },
    },
  };
  return {
    skills,
    servers,
    notices,
    setup: () => plugin.setup(context as never),
    rebuild: () => {
      reset();
      for (const run of transforms) run();
    },
    runTool: async (tool: string, command: string, sessionID = 's1') => {
      for (const { name, callback } of hooks) {
        if (name === 'execute.before') await callback({ tool, sessionID, input: { command } });
      }
    },
  };
}

let saved: Record<string, string | undefined>;
let directory: string;

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.PATH = '';
  directory = mkdtempSync(join(tmpdir(), 'jfrog-v2-'));
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  rmSync(directory, { recursive: true, force: true });
});

describe('default export', () => {
  it('has the v1 server entry and the v2 id and setup', () => {
    expect(plugin.id).toBe('jfrog');
    expect(plugin.server).toBe(server);
    expect(typeof plugin.setup).toBe('function');
  });
});

describe('v2 skills', () => {
  it('adds every bundled skill with the path of its SKILL.md', async () => {
    const host = createHost({ directory });
    await host.setup();
    expect([...host.skills.keys()].sort()).toEqual([
      'jfrog',
      'jfrog-ai-catalog',
      'jfrog-init',
      'jfrog-mcp-management',
      'jfrog-migrate-mcps',
      'jfrog-package-curation',
      'jfrog-reference-architecture',
      'jfrog-setup-package-managers',
    ]);
    for (const skill of host.skills.values()) {
      expect(existsSync(skill.path)).toBe(true);
      expect(skill.path.endsWith(join(skill.id, 'SKILL.md'))).toBe(true);
      expect(skill.description?.length).toBeGreaterThan(20);
      expect(skill.content.startsWith('---')).toBe(false);
    }
  });

  it('keeps a skill the user already has under the same name', async () => {
    const own = { id: 'jfrog', name: 'jfrog', path: '/home/me/jfrog/SKILL.md', content: 'mine' };
    const host = createHost({ directory, skills: [own] });
    await host.setup();
    expect(host.skills.get('jfrog')).toEqual(own);
    expect(host.skills.has('jfrog-init')).toBe(true);
  });

  it('adds the same skills again when OpenCode rebuilds its state', async () => {
    const own = { id: 'jfrog', name: 'jfrog', path: '/home/me/jfrog/SKILL.md', content: 'mine' };
    const host = createHost({ directory, skills: [own] });
    await host.setup();
    const before = [...host.skills.values()];
    host.rebuild();
    expect(before.length).toBeGreaterThan(1);
    expect([...host.skills.values()]).toEqual(before);
  });

  it('keeps disable-model-invocation as autoinvoke: false', async () => {
    const host = createHost({ directory });
    await host.setup();
    expect(host.skills.get('jfrog-migrate-mcps')?.autoinvoke).toBe(false);
    expect(host.skills.get('jfrog')?.autoinvoke).toBeUndefined();
  });

  it('joins a folded YAML description into one line', () => {
    mkdirSync(join(directory, 'demo'));
    writeFileSync(
      join(directory, 'demo', 'SKILL.md'),
      '---\nname: demo\ndescription: >-\n  first line\n  second: line\n---\n\n# Body\n'
    );
    const { skills } = readBundledSkills(directory);
    expect(skills).toHaveLength(1);
    expect(skills[0]?.description).toBe('first line second: line');
    expect(skills[0]?.content.trim()).toBe('# Body');
  });

  it('skips an unreadable skill and keeps the others', () => {
    for (const [name, text] of [
      ['bad', '---\nname: [\n---\nbody'],
      ['good', '---\nname: good\n---\nbody'],
    ]) {
      mkdirSync(join(directory, name));
      writeFileSync(join(directory, name, 'SKILL.md'), text);
    }
    mkdirSync(join(directory, 'empty'));
    const { skills, errors } = readBundledSkills(directory);
    expect(skills.map((skill) => skill.id)).toEqual(['good']);
    expect(errors).toHaveLength(2);
  });

  it('returns no skills when the folder is missing', () => {
    expect(readBundledSkills(join(directory, 'nope')).skills).toEqual([]);
  });
});

describe('v2 MCP', () => {
  const HEADERS = { 'X-Agent-Plugin': 'opencode' };

  it('adds the jfrog server when JFROG_PLATFORM_URL is set', async () => {
    process.env.JFROG_PLATFORM_URL = 'example.jfrog.io/';
    const host = createHost({ directory });
    await host.setup();
    expect(host.servers.get('jfrog')).toEqual({
      type: 'remote',
      url: 'https://example.jfrog.io/mcp',
      headers: HEADERS,
    });
  });

  it('adds nothing without a host', async () => {
    const host = createHost({ directory });
    await host.setup();
    expect(host.servers.size).toBe(0);
  });

  it('changes nothing when JFROG_MCP_DISABLE=true', async () => {
    process.env.JFROG_PLATFORM_URL = 'example.jfrog.io';
    process.env.JFROG_MCP_DISABLE = 'true';
    const entry = { type: 'remote', url: 'https://user.example/mcp' };
    const host = createHost({ directory, mcp: { jfrog: { ...entry } } });
    await host.setup();
    expect(host.servers.get('jfrog')).toEqual(entry);
  });

  it('adds the header to an entry that OpenCode migrated from the shape this plugin writes', async () => {
    const host = createHost({
      directory,
      mcp: {
        jfrog: {
          type: 'remote',
          url: 'https://user.example/mcp',
          disabled: true,
          headers: undefined,
          oauth: undefined,
          timeout: { startup: 1000 },
        },
      },
    });
    await host.setup();
    expect(host.servers.get('jfrog')).toMatchObject({
      url: 'https://user.example/mcp',
      disabled: true,
      headers: HEADERS,
      timeout: { startup: 1000 },
    });
  });

  for (const [label, mcp] of [
    ['adds the jfrog server', undefined],
    ['adds the header', { jfrog: { type: 'remote', url: 'https://user.example/mcp' } }],
  ] as [string, Record<string, Entry> | undefined][]) {
    it(`${label} again when OpenCode rebuilds its state`, async () => {
      process.env.JFROG_PLATFORM_URL = 'example.jfrog.io';
      const host = createHost({ directory, mcp });
      await host.setup();
      host.rebuild();
      expect(host.servers.get('jfrog')).toEqual({
        type: 'remote',
        url: mcp ? 'https://user.example/mcp' : 'https://example.jfrog.io/mcp',
        headers: HEADERS,
      });
    });
  }

  for (const [label, entry] of [
    ['its own headers', { type: 'remote', url: 'https://u.example/mcp', headers: { A: 'b' } }],
    ['oauth settings', { type: 'remote', url: 'https://u.example/mcp', oauth: false }],
    ['a local command', { type: 'local', command: ['jfrog-mcp'] }],
    ['another URL path', { type: 'remote', url: 'https://u.example/sse' }],
  ] as [string, Entry][]) {
    it(`leaves a user entry with ${label} as it is`, async () => {
      process.env.JFROG_PLATFORM_URL = 'example.jfrog.io';
      const host = createHost({ directory, mcp: { jfrog: { ...entry } } });
      await host.setup();
      expect(host.servers.get('jfrog')).toEqual(entry);
    });
  }
});

describe('v2 jf install hint', () => {
  it('sends one notice per session on a jf shell command', async () => {
    const host = createHost({ directory });
    await host.setup();
    await host.runTool('shell', 'jf rt ping');
    await host.runTool('shell', 'jf c show');
    expect(host.notices).toHaveLength(1);
    expect(host.notices[0]?.name).toBe('notice');
    expect(host.notices[0]?.data.variant).toBe('info');
    expect(host.notices[0]?.data.message).toContain('was not found on your PATH');
    await host.runTool('shell', 'jf rt ping', 's2');
    expect(host.notices).toHaveLength(2);
  });

  it('sends nothing for other commands or tools', async () => {
    const host = createHost({ directory });
    await host.setup();
    await host.runTool('shell', 'echo jfrog');
    await host.runTool('read', 'jf rt ping');
    expect(host.notices).toEqual([]);
  });

  it('does not fail the command when the notice cannot be sent', async () => {
    const host = createHost({ directory, emitFails: true });
    await host.setup();
    await expect(host.runTool('shell', 'jf rt ping')).resolves.toBeUndefined();
  });

  it('sends nothing once jf is installed, without a restart', async () => {
    const host = createHost({ directory });
    await host.setup();
    writeFileSync(join(directory, 'jf'), '#!/bin/sh\n');
    chmodSync(join(directory, 'jf'), 0o755);
    process.env.PATH = directory;
    await host.runTool('shell', 'jf rt ping');
    expect(host.notices).toEqual([]);
  });
});

describe('v2 debug log', () => {
  const logFile = () => join(directory, '.opencode', 'event-log.txt');

  it('writes under the project directory when JFROG_DEBUG_LOGS=true', async () => {
    process.env.JFROG_DEBUG_LOGS = 'true';
    await createHost({ directory }).setup();
    expect(readFileSync(logFile(), 'utf8')).toContain('JFROG_PLATFORM_URL is not set');
  });

  it('still registers everything when the log file cannot be written', async () => {
    process.env.JFROG_DEBUG_LOGS = 'true';
    process.env.JFROG_PLATFORM_URL = 'example.jfrog.io';
    writeFileSync(join(directory, '.opencode'), 'a file where the log folder goes');
    const host = createHost({ directory });
    await host.setup();
    expect(host.skills.size).toBeGreaterThan(0);
    expect(host.servers.has('jfrog')).toBe(true);
  });

  it('creates nothing by default', async () => {
    await createHost({ directory }).setup();
    expect(existsSync(join(directory, '.opencode'))).toBe(false);
  });
});

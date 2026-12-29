// (c) JFrog Ltd. (2026)
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import plugin, { createTuiPlugin } from './tui.ts';

type Toast = { message: string; variant?: string; duration?: number };
type NoticeEvent = { data: unknown; location: { directory: string } };

function createTui(directory = '/work') {
  const toasts: Toast[] = [];
  let handler: ((event: NoticeEvent) => void) | undefined;
  const context = {
    location: { directory },
    data: { location: { default: () => ({ directory }) } },
    ui: { toast: { show: (toast: Toast) => toasts.push(toast) } },
    client: {
      rpc: (definition: { id: string }) => ({
        events: {
          on: (name: string, callback: (event: NoticeEvent) => void) => {
            expect(`${definition.id}.${name}`).toBe('jfrog.notice');
            handler = callback;
            return () => {
              handler = undefined;
            };
          },
        },
      }),
    },
  };
  return {
    toasts,
    context: context as never,
    emit: (data: unknown, from = directory) => handler?.({ data, location: { directory: from } }),
  };
}

let skillsDir: string;
beforeEach(() => {
  skillsDir = mkdtempSync(join(tmpdir(), 'jfrog-tui-'));
});
afterEach(() => rmSync(skillsDir, { recursive: true, force: true }));

describe('tui part', () => {
  it('has a tui() that OpenCode v1 can call and that shows nothing', async () => {
    const tui = createTui();
    await plugin.tui();
    expect(tui.toasts).toEqual([]);
  });

  it('shows a notice from the server part as a toast', async () => {
    const tui = createTui();
    await plugin.setup(tui.context);
    tui.emit({ message: 'JFrog: hello', variant: 'info' });
    expect(tui.toasts).toEqual([{ message: 'JFrog: hello', variant: 'info', duration: 10000 }]);
  });

  it('ignores notices from another project and malformed data', async () => {
    const tui = createTui();
    await plugin.setup(tui.context);
    tui.emit({ message: 'JFrog: hello', variant: 'info' }, '/other');
    tui.emit({ message: 7 });
    tui.emit(null);
    expect(tui.toasts).toEqual([]);
  });

  it('stops listening on cleanup', async () => {
    const tui = createTui();
    const cleanup = await plugin.setup(tui.context);
    await cleanup?.();
    tui.emit({ message: 'JFrog: hello', variant: 'info' });
    expect(tui.toasts).toEqual([]);
  });

  it('shows an error when the bundled skills are missing', async () => {
    const tui = createTui();
    await createTuiPlugin(skillsDir).setup(tui.context);
    expect(tui.toasts).toHaveLength(1);
    expect(tui.toasts[0]?.variant).toBe('error');
    expect(tui.toasts[0]?.message).toContain('bundled skills not found');
  });

  it('shows no error when the bundled skills exist', async () => {
    mkdirSync(join(skillsDir, 'demo'));
    const tui = createTui();
    await createTuiPlugin(skillsDir).setup(tui.context);
    expect(tui.toasts).toEqual([]);
  });
});

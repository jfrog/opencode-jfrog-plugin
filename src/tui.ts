// (c) JFrog Ltd. (2026)
import type { Plugin } from '@opencode/plugin/tui';
import { JfrogNotices } from './notices.ts';
import { BUNDLED_SKILLS_DIR, isNonEmptyDir, skillsMissingMessage } from './shared.ts';

const TOAST_DURATION_MS = 10000;

/** The OpenCode v2 TUI part. It only shows toasts. */
export const createTuiPlugin = (
  skillsDir: string
): Plugin.Definition & { tui: () => Promise<void> } => ({
  id: 'jfrog-tui',
  // OpenCode v1 requires `tui()` in a package that has a `./tui` export. The v1 entry shows its own toasts.
  tui: async () => {},
  setup: (context) => {
    // The server part loads before the TUI can listen, so check the package here too.
    if (!isNonEmptyDir(skillsDir)) {
      context.ui.toast.show({
        message: skillsMissingMessage(skillsDir),
        variant: 'error',
        duration: TOAST_DURATION_MS,
      });
    }
    return context.client.rpc(JfrogNotices).events.on('notice', (event) => {
      // One service serves every open project, and clients get the events of all of them.
      const location = context.location ?? context.data.location.default();
      const data = event.data as { message?: unknown; variant?: unknown } | null;
      if (event.location.directory !== location.directory || typeof data?.message !== 'string') {
        return;
      }
      context.ui.toast.show({
        message: data.message,
        variant: data.variant === 'error' ? 'error' : 'info',
        duration: TOAST_DURATION_MS,
      });
    });
  },
});

export default createTuiPlugin(BUNDLED_SKILLS_DIR);

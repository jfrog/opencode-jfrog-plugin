// (c) JFrog Ltd. (2026)
import type { Rpc } from '@opencode/plugin/rpc';

/**
 * OpenCode v2 can show toasts only from the TUI part of a plugin. The server part emits this event
 * and the TUI part shows it.
 */
export const JfrogNotices = {
  id: 'jfrog',
  methods: {},
  events: {
    notice: {
      schema: {
        type: 'object',
        properties: { message: { type: 'string' }, variant: { type: 'string' } },
        required: ['message', 'variant'],
        additionalProperties: false,
      },
    },
  },
} as const satisfies Rpc.PortableDefinition;

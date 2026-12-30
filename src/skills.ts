// (c) JFrog Ltd. (2026)
import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';

export type BundledSkill = {
  id: string;
  name: string;
  description?: string;
  autoinvoke?: false;
  path: string;
  content: string;
};

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Map one SKILL.md to a v2 skill the way OpenCode v2 maps the skills it finds itself. */
const readSkill = (dir: string, id: string): BundledSkill => {
  const path = join(dir, id, 'SKILL.md');
  const text = readFileSync(path, 'utf-8');
  const match = FRONTMATTER.exec(text);
  if (!match) {
    throw new Error(`${path} has no frontmatter`);
  }
  const meta = (parse(match[1] ?? '') ?? {}) as Record<string, unknown>;
  return {
    id,
    name: typeof meta.name === 'string' ? meta.name : id,
    ...(typeof meta.description === 'string' ? { description: meta.description } : {}),
    ...(meta['disable-model-invocation'] === true ? { autoinvoke: false as const } : {}),
    path,
    content: text.slice(match[0].length),
  };
};

/**
 * OpenCode v2 has no call that registers a skills folder, so read each `<dir>/<id>/SKILL.md`.
 * A skill that can't be read goes to `errors` and the others still load.
 */
export const readBundledSkills = (dir: string): { skills: BundledSkill[]; errors: string[] } => {
  const skills: BundledSkill[] = [];
  const errors: string[] = [];
  if (!existsSync(dir)) {
    return { skills, errors };
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    try {
      skills.push(readSkill(dir, entry.name));
    } catch (error) {
      errors.push(`${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { skills, errors };
};

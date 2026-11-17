import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectError } from '../project/project.ts';

/** `playground/scenarios/<name>.json` (PLAN.md 11.8): a guided tour through the click dummy. */
export interface Scenario {
  title: string;
  steps: ScenarioStep[];
}

export interface ScenarioStep {
  title?: string;
  text: string;
  /** Module identifier to open, as a menu click does */
  module?: string;
  /** Query parameters for the module, e.g. `id=2` */
  params?: string;
  actions?: ScenarioAction[];
  highlight?: string;
}

export type ScenarioAction = { click: string } | { fill: string; value: string } | { check: string } | { wait: string };

const actionKeys: Record<string, string[]> = {
  click: ['click'],
  fill: ['fill', 'value'],
  check: ['check'],
  wait: ['wait'],
};

export function scenarioNames(root: string): string[] {
  const dir = join(root, 'playground/scenarios');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -'.json'.length))
    .sort();
}

/** Reads and validates a scenario; `modules` are the identifiers the frame knows (prototype and core). */
export function readScenario(root: string, name: string, modules: string[]): Scenario {
  const file = `playground/scenarios/${name}.json`;
  if (!existsSync(join(root, file))) {
    const names = scenarioNames(root);
    throw new ProjectError(`No scenario "${name}" (${file}). Scenarios: ${names.join(', ') || 'none'}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(join(root, file), 'utf8'));
  } catch (error) {
    throw new ProjectError(`Cannot read ${file}: ${(error as Error).message}`, { cause: error });
  }
  const scenario = value as Partial<Scenario>;
  const fail = (where: string, message: string) => new ProjectError(`${file}${where}: ${message}`);
  if (typeof scenario.title !== 'string' || scenario.title.trim() === '') throw fail('', '"title" is required');
  if (!Array.isArray(scenario.steps) || scenario.steps.length === 0)
    throw fail('', '"steps" must list at least one step');
  scenario.steps.forEach((step: Partial<ScenarioStep>, index) => {
    const where = ` steps[${index}]`;
    if (typeof step !== 'object' || step === null) throw fail(where, 'must be an object');
    if (typeof step.text !== 'string' || step.text.trim() === '') throw fail(where, '"text" is required');
    for (const key of ['title', 'module', 'params', 'highlight'] as const) {
      if (step[key] !== undefined && typeof step[key] !== 'string') throw fail(where, `"${key}" must be a string`);
    }
    if (step.module !== undefined && !modules.includes(step.module)) {
      throw fail(where, `module "${step.module}" is not in the backend frame (${modules.join(', ')})`);
    }
    if (step.params !== undefined && step.module === undefined) throw fail(where, '"params" needs "module"');
    if (index === 0 && step.module === undefined) throw fail(where, 'the first step needs a "module"');
    if (step.actions !== undefined && !Array.isArray(step.actions)) throw fail(where, '"actions" must be a list');
    (step.actions ?? []).forEach((action, actionIndex) => {
      const at = `${where}.actions[${actionIndex}]`;
      const keys = typeof action === 'object' && action !== null ? Object.keys(action) : [];
      const type = keys.find((key) => key in actionKeys);
      const expected = type ? actionKeys[type] : undefined;
      const values = Object.values(action as Record<string, unknown>);
      if (!expected || keys.length !== expected.length || !expected.every((key) => keys.includes(key))) {
        throw fail(at, 'must be {"click": sel}, {"fill": sel, "value": text}, {"check": sel} or {"wait": sel}');
      }
      if (!values.every((item) => typeof item === 'string')) throw fail(at, 'selectors and values must be strings');
    });
  });
  return scenario as Scenario;
}

import { DevForgeEngine } from '@devforge/core';
import { c, info, type GlobalOptions } from './ui.js';

export function makeEngine(o: GlobalOptions): DevForgeEngine {
  const engine = new DevForgeEngine({
    cwd: o.cwd ?? process.cwd(),
    overrides: { provider: o.provider, model: o.model, mode: o.mode },
  });
  if (!o.json) for (const w of engine.config.warnings) info(c.yellow(`warning: ${w}`));
  return engine;
}

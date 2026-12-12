/** Assistance modes and progressive assistance levels (spec §8, §9). */
export const MODES = [
  'learning',
  'guided',
  'pair',
  'independent',
  'production',
  'assessment',
  'architect',
  'incident',
  'interview',
] as const;
export type Mode = (typeof MODES)[number];

export type AssistanceLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const MIN_LEVEL: AssistanceLevel = 0;
export const MAX_LEVEL: AssistanceLevel = 6;

export const LEVEL_NAMES: Record<AssistanceLevel, string> = {
  0: 'Independent',
  1: 'Guiding questions',
  2: 'Conceptual hints',
  3: 'Detailed guidance',
  4: 'Pseudocode',
  5: 'Partial implementation',
  6: 'Complete implementation',
};

export interface ModeProfile {
  mode: Mode;
  description: string;
  /** Level used when the developer does not request one. */
  defaultLevel: AssistanceLevel;
  /** Hard ceiling for this mode. Requests above it are clamped and reported. */
  maxLevel: AssistanceLevel;
  /** Whether the engine may offer knowledge verification after an interaction. */
  offerVerification: boolean;
  /** Whether a model call that could produce solutions is permitted at all. */
  allowSolutionModelCalls: boolean;
}

export const MODE_PROFILES: Record<Mode, ModeProfile> = {
  learning: {
    mode: 'learning',
    description: 'Guidance before solutions; progressive hints; developer writes the code.',
    defaultLevel: 2,
    maxLevel: 6,
    offerVerification: true,
    allowSolutionModelCalls: true,
  },
  guided: {
    mode: 'guided',
    description: 'Structured steps, plans and pseudocode; partial implementations on request.',
    defaultLevel: 3,
    maxLevel: 6,
    offerVerification: true,
    allowSolutionModelCalls: true,
  },
  pair: {
    mode: 'pair',
    description: 'Collaborative implementation with explained decisions.',
    defaultLevel: 5,
    maxLevel: 6,
    offerVerification: true,
    allowSolutionModelCalls: true,
  },
  independent: {
    mode: 'independent',
    description: 'No implementation assistance; review and feedback after you submit.',
    defaultLevel: 0,
    maxLevel: 0,
    offerVerification: true,
    allowSolutionModelCalls: false,
  },
  production: {
    mode: 'production',
    description: 'Direct, complete engineering assistance. No educational interruptions.',
    defaultLevel: 6,
    maxLevel: 6,
    offerVerification: false,
    allowSolutionModelCalls: true,
  },
  assessment: {
    mode: 'assessment',
    description: 'Solution-generating assistance disabled inside DevForge while assessing.',
    defaultLevel: 0,
    maxLevel: 0,
    offerVerification: false,
    allowSolutionModelCalls: false,
  },
  architect: {
    mode: 'architect',
    description: 'Challenge assumptions, compare architectures, discuss trade-offs.',
    defaultLevel: 3,
    maxLevel: 6,
    offerVerification: true,
    allowSolutionModelCalls: true,
  },
  incident: {
    mode: 'incident',
    description: 'Safe service restoration first; evidence-based; learning afterwards.',
    defaultLevel: 6,
    maxLevel: 6,
    offerVerification: false,
    allowSolutionModelCalls: true,
  },
  interview: {
    mode: 'interview',
    description: 'Interview practice: questions and feedback, not answers.',
    defaultLevel: 1,
    maxLevel: 2,
    offerVerification: true,
    allowSolutionModelCalls: true,
  },
};

export function isMode(value: string): value is Mode {
  return (MODES as readonly string[]).includes(value);
}

export function toLevel(n: number): AssistanceLevel {
  if (!Number.isInteger(n) || n < MIN_LEVEL || n > MAX_LEVEL) {
    throw new RangeError(`Assistance level must be an integer between ${MIN_LEVEL} and ${MAX_LEVEL}`);
  }
  return n as AssistanceLevel;
}

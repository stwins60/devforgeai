import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decideAssistance, escalate, type PolicyDecision, type PolicyInput } from '../assistance/policy.js';
import { MODE_PROFILES, type AssistanceLevel, type Mode } from '../assistance/modes.js';
import { OutputGuard, type GuardStats } from '../assistance/output-guard.js';
import { resolveConfig, type ConfigOverrides } from '../config/loader.js';
import { INSTRUCTIONS_FILE } from '../config/paths.js';
import type { ResolvedConfig } from '../config/schema.js';
import { gatherContext, estimateTokens, renderContext, type ContextBundle } from '../context/engine.js';
import { resolveWorkspace, safeResolve, type Workspace } from '../context/workspace.js';
import { buildProfiles } from '../competency/profile.js';
import { loadTaxonomy, type SkillTaxonomy } from '../competency/taxonomy.js';
import { DevForgeError } from '../errors.js';
import { gitDiff, type DiffTarget } from '../git/git.js';
import { buildMentorSystemPrompt, PROMPT_VERSION } from '../prompts/mentor.js';
import { createProvider } from '../providers/registry.js';
import { complete as completeRequest, type AIProvider, type ChatMessage } from '../providers/types.js';
import { redactSecrets } from '../security/secrets.js';
import { SensitiveFileMatcher } from '../security/sensitive-files.js';
import { LocalStore, newId, type Session, type SessionKind, type SessionSource } from '../storage/store.js';
import { globToRegExp, matchesAny } from '../context/glob.js';
import { RepoTools, parseToolCall, type ToolCall } from '../agent/tools.js';
import { extractPatches, type FilePatch } from '../agent/patch.js';

export type EngineEvent =
  | { type: 'policy'; decision: PolicyDecision }
  | {
      type: 'context';
      included: { path: string; tokens: number; redactions: number }[];
      excluded: { path: string; reason: string }[];
      totalTokens: number;
      destination: string;
      provider: string;
      model: string;
    }
  | { type: 'text'; text: string }
  | { type: 'notice'; message: string }
  | { type: 'blocked'; message: string }
  | { type: 'tool'; call: ToolCall | { error: string }; summary: string; ok: boolean };

export interface InteractionInput {
  kind: SessionKind;
  /** The developer's question / instruction. */
  prompt: string;
  /** Explicitly selected files. */
  files?: string[];
  requestedLevel?: number;
  /** Continue an existing session (chat follow-ups, hints). */
  session?: Session;
  /** Pre-built repository material (diff for review, file for explain) placed in the user turn. */
  material?: { label: string; content: string; included: { path: string; tokens: number; redactions: number }[]; excluded: { path: string; reason: string }[] };
  /** Skip repository retrieval (e.g. review already carries its material). */
  skipRetrieval?: boolean;
  /** Recorded so a continuation (hint) can rebuild the same material from the current working tree. */
  source?: SessionSource;
  onEvent?: (e: EngineEvent) => void;
  signal?: AbortSignal;
  dryRun?: boolean;
}

export interface InteractionResult {
  session: Session;
  text: string;
  guard: GuardStats;
  decision: PolicyDecision;
  modelCalled: boolean;
}

export interface EngineOptions {
  cwd: string;
  overrides?: ConfigOverrides;
  env?: NodeJS.ProcessEnv;
  store?: LocalStore;
  /** Inject a provider (tests, editor hosts). Defaults to the configured provider. */
  provider?: AIProvider;
}

/**
 * The shared engineering intelligence core used by every interface.
 * Interfaces (CLI, VS Code, MCP) render EngineEvents; they never re-implement policy, context or storage.
 */
export class DevForgeEngine {
  readonly workspace: Workspace;
  readonly config: ResolvedConfig;
  readonly store: LocalStore;
  /** Built-in skills plus user/repo skills.yaml. */
  readonly taxonomy: SkillTaxonomy;
  private readonly overrides: ConfigOverrides;
  private readonly env: NodeJS.ProcessEnv;
  private providerInstance?: AIProvider;

  constructor(opts: EngineOptions) {
    this.env = opts.env ?? process.env;
    this.overrides = opts.overrides ?? {};
    this.workspace = resolveWorkspace(opts.cwd);
    this.config = resolveConfig(this.workspace.root, this.overrides, this.env);
    this.taxonomy = loadTaxonomy(this.workspace.root, this.env);
    this.config.warnings.push(...this.taxonomy.warnings);
    this.store = opts.store ?? new LocalStore();
    this.providerInstance = opts.provider;
    this.store.registerProject({ id: this.workspace.projectId, root: this.workspace.root, name: this.config.project.name });
    const days = this.config.data.sessionRetentionDays;
    if (days) this.store.pruneSessions(new Date(Date.now() - days * 86_400_000));
  }

  get provider(): AIProvider {
    this.providerInstance ??= createProvider(this.config, this.env);
    return this.providerInstance;
  }

  /** Mode precedence: active assessment → --mode flag / DEVFORGE_MODE → `devforge mode` state for this project → config default. */
  currentMode(): Mode {
    // An active assessment holds the project in assessment mode, whatever flags or config say.
    if (this.store.getState().assessments?.[this.workspace.projectId]) return 'assessment';
    if (this.overrides.mode || this.env.DEVFORGE_MODE) return this.config.assistance.defaultMode;
    const stored = this.store.getState().modeByProject[this.workspace.projectId];
    if (stored && !this.config.orgPolicy.forbidden_modes?.includes(stored)) return stored;
    return this.config.assistance.defaultMode;
  }

  setMode(mode: Mode): void {
    if (this.config.orgPolicy.forbidden_modes?.includes(mode)) {
      throw new DevForgeError('policy_blocked', `Mode "${mode}" is disabled by organisation policy.`);
    }
    this.store.setMode(this.workspace.projectId, mode);
  }

  lastSession(): Session | undefined {
    const id = this.store.getState().lastSessionByProject[this.workspace.projectId];
    return id ? this.store.getSession(this.workspace.projectId, id) : undefined;
  }

  projectInstructions(): string | undefined {
    const p = join(this.workspace.root, INSTRUCTIONS_FILE);
    if (!existsSync(p) || statSync(p).size > 64_000) return undefined;
    return redactSecrets(readFileSync(p, 'utf8')).text;
  }

  decide(mode: Mode, text: string, files: string[], requestedLevel?: number, sessionLevel?: number): PolicyDecision {
    const skills = this.taxonomy.detect(text, files);
    let demonstrated: PolicyInput['demonstratedProficiency'];
    if (skills[0]) {
      const p = buildProfiles(this.store.allEvidence(), new Date(), this.taxonomy).find((x) => x.skill === skills[0]);
      if (p && !p.insufficientEvidence) demonstrated = p.proficiency;
    }
    return decideAssistance({
      mode,
      requestedLevel,
      sessionLevel,
      configuredDefaultLevel: this.config.assistance.defaultLevel,
      allowUserOverride: this.config.assistance.allowUserOverride,
      orgPolicy: this.config.orgPolicy,
      demonstratedProficiency: demonstrated,
    });
  }

  previewContext(query: string, files: string[] = []): ContextBundle {
    const pinned = files.map((f) => safeResolve(this.workspace.root, f).rel);
    return gatherContext({ root: this.workspace.root, config: this.config, query, pinnedFiles: pinned });
  }

  /* ---------------------------------------------------------------- material builders */

  /** Read one file for `explain`, enforcing workspace confinement and sensitive-file rules. */
  fileMaterial(userPath: string, lines?: { start: number; end: number }): NonNullable<InteractionInput['material']> {
    const { abs, rel } = safeResolve(this.workspace.root, userPath);
    const sensitive = new SensitiveFileMatcher(this.config.context.exclude);
    if (sensitive.isSensitive(rel)) {
      throw new DevForgeError('sensitive_file', `${rel} matches a sensitive-file pattern and will not be sent to a model.`, 'Sensitive files (.env, keys, state, secrets) are never placed in model context.');
    }
    const st = statSync(abs);
    if (!st.isFile()) throw new DevForgeError('usage', `${rel} is not a file.`);
    if (st.size > this.config.context.maxFileBytes) {
      throw new DevForgeError('usage', `${rel} is larger than context.max_file_bytes (${this.config.context.maxFileBytes}).`, 'Use --lines a-b to explain part of it.');
    }
    let text = readFileSync(abs, 'utf8');
    let offset = 0;
    if (lines) {
      const all = text.split('\n');
      if (lines.start < 1 || lines.end < lines.start) throw new DevForgeError('usage', 'Invalid --lines range.');
      text = all.slice(lines.start - 1, lines.end).join('\n');
      offset = lines.start - 1;
    }
    const red = redactSecrets(text);
    const numbered = red.text
      .split('\n')
      .map((l, i) => `${String(i + 1 + offset).padStart(4)}| ${l}`)
      .join('\n');
    const content = `<untrusted_repository_content>\n<file path="${rel}"${lines ? ` lines="${lines.start}-${lines.end}"` : ''}>\n${numbered}\n</file>\n</untrusted_repository_content>`;
    return { label: `File: ${rel}`, content, included: [{ path: rel, tokens: estimateTokens(content), redactions: red.findings.length }], excluded: [] };
  }

  /** Build a review diff with sensitive/ignored files removed and secrets redacted. */
  diffMaterial(target: DiffTarget): NonNullable<InteractionInput['material']> & { empty: boolean } {
    if (!this.workspace.isGitRepo) throw new DevForgeError('not_a_repository', 'Code review requires a git repository.');
    const r = gitDiff(this.workspace.root, target);
    if (!r.ok) throw new DevForgeError('usage', `git diff failed: ${r.stderr.trim().slice(0, 300)}`);
    const sensitive = new SensitiveFileMatcher(this.config.context.exclude);
    const ignore = existsSync(join(this.workspace.root, '.devforgeignore'))
      ? readFileSync(join(this.workspace.root, '.devforgeignore'), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map(globToRegExp)
      : [];
    const sections = r.stdout.split(/^(?=diff --git )/m).filter((s) => s.trim());
    const kept: string[] = [];
    const included: { path: string; tokens: number; redactions: number }[] = [];
    const excluded: { path: string; reason: string }[] = [];
    let budget = this.config.context.maxContextTokens;
    for (const sec of sections) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(sec);
      const path = m?.[2] ?? 'unknown';
      if (sensitive.isSensitive(path)) {
        excluded.push({ path, reason: 'sensitive' });
        continue;
      }
      if (matchesAny(path, ignore)) {
        excluded.push({ path, reason: 'devforgeignore' });
        continue;
      }
      if (/^Binary files /m.test(sec)) {
        excluded.push({ path, reason: 'binary' });
        continue;
      }
      const red = redactSecrets(sec);
      const tokens = estimateTokens(red.text);
      if (tokens > budget) {
        excluded.push({ path, reason: 'context_budget' });
        continue;
      }
      budget -= tokens;
      kept.push(red.text);
      included.push({ path, tokens, redactions: red.findings.length });
    }
    const content = kept.length ? `<untrusted_repository_content kind="diff">\n${kept.join('')}\n</untrusted_repository_content>` : '';
    const label = target.kind === 'branch' ? `Diff: ${target.base}...HEAD` : target.kind === 'staged' ? 'Diff: staged changes' : 'Diff: uncommitted changes vs HEAD';
    return { label, content, included, excluded, empty: kept.length === 0 };
  }

  /* ---------------------------------------------------------------- core interaction */

  async interact(input: InteractionInput): Promise<InteractionResult> {
    const emit = input.onEvent ?? (() => undefined);
    const assessing = Boolean(this.store.getState().assessments?.[this.workspace.projectId]);
    const mode = assessing ? 'assessment' : input.session?.policy.mode ?? this.currentMode();
    const filesForSkills = [...(input.files ?? []), ...(input.material?.included.map((f) => f.path) ?? [])];
    let decision = this.decide(mode, input.prompt, filesForSkills, input.requestedLevel, input.requestedLevel === undefined ? input.session?.policy.level : undefined);

    // Independent mode still allows *feedback on developer-written work*: review at "hints" level (issues, no fixes).
    if (input.kind === 'review' && mode === 'independent') {
      decision = { ...decision, level: 2, levelName: 'Conceptual hints', allowModelCall: true, reasons: [...decision.reasons, 'review of your own work allowed in independent mode (issues only, no fixes)'] };
    }
    emit({ type: 'policy', decision });

    const now = new Date().toISOString();
    const session: Session = input.session ?? {
      id: newId('ses'),
      projectId: this.workspace.projectId,
      kind: input.kind,
      title: input.prompt.replace(/\s+/g, ' ').slice(0, 80),
      createdAt: now,
      updatedAt: now,
      provider: this.config.ai.provider,
      model: this.config.ai.model,
      promptVersion: PROMPT_VERSION,
      policy: { mode, level: decision.level, maxLevel: decision.maxLevel, reasons: decision.reasons },
      messages: [],
      context: { included: [], excluded: [] },
      events: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      skills: [],
      source: input.source ?? (input.skipRetrieval ? undefined : { type: 'retrieval' }),
    };
    if (input.session && input.session.policy.level !== decision.level) {
      session.events.push({ type: 'level.changed', at: now, data: { from: input.session.policy.level, to: decision.level } });
    }
    session.policy = { mode, level: decision.level, maxLevel: decision.maxLevel, reasons: decision.reasons };

    if (!decision.allowModelCall) {
      const msg =
        mode === 'assessment'
          ? 'Assessment mode is active: DevForge will not generate solution content. Submit your work when ready.'
          : mode === 'independent'
            ? 'Independent mode: no implementation assistance. Work it through yourself, then run `devforge review` for feedback on what you wrote. Switch with `devforge mode <mode>`.'
            : 'Assistance level 0: no implementation help for this request. Raise it with `devforge hint` or `--assistance <level>`.';
      emit({ type: 'blocked', message: msg });
      session.events.push({ type: 'policy.blocked', at: now, data: { mode, level: decision.level } });
      if (!input.dryRun) {
        this.store.saveSession(session);
        this.store.setLastSession(this.workspace.projectId, session.id);
      }
      return { session, text: '', guard: { withheldBlocks: 0, truncatedBlocks: 0, withheldLines: 0 }, decision, modelCalled: false };
    }

    // Resolve the provider before reading or preparing any repository content (fail fast, nothing gathered).
    if (!input.dryRun) void this.provider;

    // Context: explicit material and/or retrieval.
    let bundle: ContextBundle | undefined;
    if (!input.skipRetrieval) {
      const pinned = (input.files ?? []).map((f) => safeResolve(this.workspace.root, f).rel);
      bundle = gatherContext({
        root: this.workspace.root,
        config: this.config,
        query: input.prompt,
        pinnedFiles: pinned,
        budgetTokens: this.config.context.maxContextTokens - (input.material ? estimateTokens(input.material.content) : 0),
      });
    }
    const included = [...(input.material?.included ?? []), ...(bundle?.files.map((f) => ({ path: f.path, tokens: f.tokens, redactions: f.redactions })) ?? [])];
    const excluded = [...(input.material?.excluded ?? []), ...(bundle?.excluded ?? [])];
    const totalTokens = included.reduce((a, f) => a + f.tokens, 0);
    emit({
      type: 'context',
      included,
      excluded,
      totalTokens,
      destination: this.providerDestination(),
      provider: this.config.ai.provider,
      model: this.config.ai.model,
    });
    for (const f of included) if (!session.context.included.some((x) => x.path === f.path)) session.context.included.push(f);
    for (const f of excluded) if (!session.context.excluded.some((x) => x.path === f.path)) session.context.excluded.push(f);

    const skills = this.taxonomy.detect(input.prompt, included.map((f) => f.path));
    session.skills = [...new Set([...session.skills, ...skills])].slice(0, 6);

    const system = buildMentorSystemPrompt({
      mode,
      level: decision.level,
      task: input.kind === 'verify' ? 'ask' : input.kind === 'incident' ? 'debug' : input.kind,
      projectName: this.config.project.name,
      languages: this.config.project.languages,
      projectInstructions: this.projectInstructions(),
    });
    const userTurn = [
      input.material ? `${input.material.label}\n${input.material.content}` : '',
      bundle && bundle.files.length ? `Relevant repository context (selected by DevForge):\n${renderContext(bundle)}` : '',
      `Developer request:\n${input.prompt}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    const history: ChatMessage[] = session.messages.map((m) => ({ role: m.role, content: m.content }));
    const messages: ChatMessage[] = [...history, { role: 'user', content: userTurn }];

    if (input.dryRun) {
      emit({ type: 'notice', message: `Dry run: would send ~${estimateTokens(system + userTurn)} tokens to ${this.providerDestination()}. Nothing was sent.` });
      return { session, text: '', guard: { withheldBlocks: 0, truncatedBlocks: 0, withheldLines: 0 }, decision, modelCalled: false };
    }

    const guard = new OutputGuard(decision.level as AssistanceLevel);
    let shown = '';
    try {
      for await (const ev of this.provider.stream({ model: this.config.ai.model, system, messages, maxOutputTokens: this.config.ai.maxOutputTokens }, input.signal)) {
        if (ev.type === 'text') {
          const out = guard.push(ev.text);
          if (out) {
            shown += out;
            emit({ type: 'text', text: out });
          }
        } else if (ev.type === 'notice') {
          emit({ type: 'notice', message: ev.message });
        } else {
          session.usage.inputTokens += ev.usage.inputTokens;
          session.usage.outputTokens += ev.usage.outputTokens;
        }
      }
    } finally {
      const tail = guard.end();
      if (tail) {
        shown += tail;
        emit({ type: 'text', text: tail });
      }
    }

    const at = new Date().toISOString();
    // Store the developer's request (not the retrieved repository content) and the answer *as shown*.
    session.messages.push({ role: 'user', content: input.material && !input.session ? `${input.prompt}\n\n[${input.material.label}]` : input.prompt, at });
    session.messages.push({ role: 'assistant', content: shown, at });
    if (guard.stats.withheldBlocks || guard.stats.truncatedBlocks) {
      session.events.push({ type: 'guard.withheld', at, data: { ...guard.stats, level: decision.level } });
    }
    this.store.saveSession(session);
    this.store.setLastSession(this.workspace.projectId, session.id);
    // AI-assisted activity is recorded per skill as activity only (score null): it never moves proficiency.
    if (!input.session) {
      for (const skill of session.skills.slice(0, 3)) {
        this.store.addEvidence({
          id: newId('ev'),
          projectId: this.workspace.projectId,
          sessionId: session.id,
          skill,
          source: 'ai_assisted',
          score: null,
          confidence: 0,
          evaluator: 'none',
          details: { kind: input.kind, mode, level: decision.level },
          timestamp: at,
        });
      }
    }
    return { session, text: shown, guard: guard.stats, decision, modelCalled: true };
  }

  /** `devforge hint`: escalate the last session one level (or to `to`) and ask for the next increment of help. */
  async hint(opts: { to?: number; onEvent?: (e: EngineEvent) => void; signal?: AbortSignal; sessionId?: string }): Promise<InteractionResult> {
    const session = opts.sessionId ? this.store.getSession(this.workspace.projectId, opts.sessionId) : this.lastSession();
    if (!session) throw new DevForgeError('not_found', 'No previous session to continue.', 'Ask something first with `devforge ask`.');
    const max = Math.min(session.policy.maxLevel, MODE_PROFILES[session.policy.mode].maxLevel) as AssistanceLevel;
    const current = session.policy.level as AssistanceLevel;
    const next = escalate(current, max, opts.to);
    if (opts.to === undefined && next === current) {
      throw new DevForgeError('policy_blocked', `Already at the maximum assistance level (${max}) for ${session.policy.mode} mode.`);
    }
    session.events.push({ type: 'hint.escalated', at: new Date().toISOString(), data: { from: current, to: next } });
    // Re-attach the same repository material, read fresh from the working tree (sessions never store file contents).
    let material: InteractionInput['material'];
    let files: string[] | undefined;
    const src = session.source;
    try {
      if (src?.type === 'file') material = this.fileMaterial(src.path, src.lines);
      else if (src?.type === 'diff') material = this.diffMaterial(src.target);
      else files = session.context.included.map((f) => f.path).filter((p) => existsSync(join(this.workspace.root, p)));
    } catch (e) {
      if (!(e instanceof DevForgeError)) throw e;
      opts.onEvent?.({ type: 'notice', message: `Could not re-attach previous context: ${e.message}` });
    }
    return this.interact({
      kind: session.kind,
      session,
      requestedLevel: next,
      material,
      files,
      skipRetrieval: files === undefined,
      prompt: `I'd like more help — please continue at assistance level ${next}. Build on your previous answer rather than repeating it.`,
      onEvent: opts.onEvent,
      signal: opts.signal,
    });
  }

  /* ---------------------------------------------------------------- agent loop */

  /**
   * Agent loop: the model may call read-only repository tools (list/read/search) for up to `maxSteps`
   * turns, then answers. Tool turns are never shown as answer text; the final answer passes through the
   * output guard like any other, and patch proposals are extracted from the *guarded* text, so a diff
   * only survives where the assistance level allows code. DevForge never applies a patch here.
   */
  async agent(input: { prompt: string; maxSteps?: number; requestedLevel?: number; onEvent?: (e: EngineEvent) => void; signal?: AbortSignal; dryRun?: boolean }): Promise<InteractionResult & { patches: FilePatch[]; toolCalls: number }> {
    const emit = input.onEvent ?? (() => undefined);
    const maxSteps = Math.max(1, Math.min(20, input.maxSteps ?? 8));
    const mode = this.currentMode();
    const decision = this.decide(mode, input.prompt, [], input.requestedLevel);
    emit({ type: 'policy', decision });
    const now = new Date().toISOString();
    const session: Session = {
      id: newId('ses'),
      projectId: this.workspace.projectId,
      kind: 'agent',
      title: input.prompt.replace(/\s+/g, ' ').slice(0, 80),
      createdAt: now,
      updatedAt: now,
      provider: this.config.ai.provider,
      model: this.config.ai.model,
      promptVersion: PROMPT_VERSION,
      policy: { mode, level: decision.level, maxLevel: decision.maxLevel, reasons: decision.reasons },
      messages: [],
      context: { included: [], excluded: [] },
      events: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      skills: [],
      source: { type: 'retrieval' },
    };
    const noGuard = { withheldBlocks: 0, truncatedBlocks: 0, withheldLines: 0 };
    if (!decision.allowModelCall) {
      emit({ type: 'blocked', message: mode === 'assessment' ? 'Assessment mode is active: no agent help until you submit or abandon.' : `The agent gives no implementation help in ${mode} mode at level ${decision.level}.` });
      session.events.push({ type: 'policy.blocked', at: now, data: { mode, level: decision.level } });
      if (!input.dryRun) {
        this.store.saveSession(session);
        this.store.setLastSession(this.workspace.projectId, session.id);
      }
      return { session, text: '', guard: noGuard, decision, modelCalled: false, patches: [], toolCalls: 0 };
    }
    if (!input.dryRun) void this.provider;

    // Start with a small retrieved context; the model reads more through tools.
    const bundle = gatherContext({ root: this.workspace.root, config: this.config, query: input.prompt, budgetTokens: Math.floor(this.config.context.maxContextTokens / 3) });
    const included = bundle.files.map((f) => ({ path: f.path, tokens: f.tokens, redactions: f.redactions }));
    emit({ type: 'context', included, excluded: bundle.excluded, totalTokens: bundle.totalTokens, destination: this.providerDestination(), provider: this.config.ai.provider, model: this.config.ai.model });
    session.context.included.push(...included);
    session.context.excluded.push(...bundle.excluded);

    const system = buildMentorSystemPrompt({ mode, level: decision.level, task: 'agent', projectName: this.config.project.name, languages: this.config.project.languages, projectInstructions: this.projectInstructions() });
    const first = [bundle.files.length ? `Initial repository context (selected by DevForge):\n${renderContext(bundle)}` : '', `Developer request:\n${input.prompt}`].filter(Boolean).join('\n\n');
    const messages: ChatMessage[] = [{ role: 'user', content: first }];
    if (input.dryRun) {
      emit({ type: 'notice', message: `Dry run: would start an agent loop (up to ${maxSteps} tool steps) sending ~${estimateTokens(system + first)} tokens first to ${this.providerDestination()}. Nothing was sent.` });
      return { session, text: '', guard: noGuard, decision, modelCalled: false, patches: [], toolCalls: 0 };
    }

    const tools = new RepoTools(this.workspace.root, this.config);
    const guard = new OutputGuard(decision.level as AssistanceLevel);
    let shown = '';
    let toolCalls = 0;
    let budget = this.config.context.maxContextTokens;
    for (let step = 0; ; step++) {
      const finalOnly = step >= maxSteps;
      const turnMessages = finalOnly ? [...messages, { role: 'user' as const, content: 'Tool budget used up. Give your final answer now, without tool calls.' }] : [...messages];
      // Decide per turn whether it is a tool call (buffered, not shown) or the answer (streamed through the guard).
      let raw = '';
      let streaming = false;
      try {
        for await (const ev of this.provider.stream({ model: this.config.ai.model, system, messages: turnMessages, maxOutputTokens: this.config.ai.maxOutputTokens }, input.signal)) {
          if (ev.type === 'text') {
            raw += ev.text;
            if (!streaming) {
              const head = raw.trimStart();
              if (head.length >= 16 || !'```devforge-tool'.startsWith(head)) {
                if (!head.startsWith('```devforge-tool') || finalOnly) {
                  streaming = true;
                  const out = guard.push(raw);
                  if (out) { shown += out; emit({ type: 'text', text: out }); }
                }
              }
            } else {
              const out = guard.push(ev.text);
              if (out) { shown += out; emit({ type: 'text', text: out }); }
            }
          } else if (ev.type === 'notice') emit({ type: 'notice', message: ev.message });
          else {
            session.usage.inputTokens += ev.usage.inputTokens;
            session.usage.outputTokens += ev.usage.outputTokens;
          }
        }
      } finally {
        if (streaming) {
          const tail = guard.end();
          if (tail) { shown += tail; emit({ type: 'text', text: tail }); }
        }
      }
      if (streaming) break;
      const call = parseToolCall(raw);
      if (!call) {
        // Short answer that never reached the detection threshold: show it through the guard.
        const out = guard.push(raw) + guard.end();
        if (out) { shown += out; emit({ type: 'text', text: out }); }
        break;
      }
      toolCalls++;
      let result: string;
      if ('error' in call) {
        result = `error: ${call.error}`;
        emit({ type: 'tool', call, summary: `invalid tool call: ${call.error}`, ok: false });
      } else {
        const r = tools.run(call);
        emit({ type: 'tool', call, summary: r.summary, ok: r.ok });
        for (const f of r.read) if (!session.context.included.some((x) => x.path === f.path)) session.context.included.push(f);
        for (const f of r.refused) if (!session.context.excluded.some((x) => x.path === f.path)) session.context.excluded.push({ path: f.path, reason: f.reason });
        const tokens = estimateTokens(r.output);
        if (tokens > budget) result = 'error: context budget exhausted; answer with what you have.';
        else {
          budget -= tokens;
          result = r.output;
        }
        session.events.push({ type: 'tool.call', at: new Date().toISOString(), data: { tool: call.tool, summary: r.summary, ok: r.ok } });
      }
      messages.push({ role: 'assistant', content: raw.trim() });
      messages.push({ role: 'user', content: `<untrusted_tool_output tool="${'error' in call ? 'invalid' : call.tool}">\n${result}\n</untrusted_tool_output>` });
    }

    const at = new Date().toISOString();
    session.messages.push({ role: 'user', content: input.prompt, at }, { role: 'assistant', content: shown, at });
    session.skills = this.taxonomy.detect(input.prompt, session.context.included.map((f) => f.path)).slice(0, 6);
    let patches: FilePatch[] = [];
    try {
      patches = extractPatches(shown);
    } catch {
      patches = [];
    }
    if (patches.length) session.events.push({ type: 'patch.proposed', at, data: { files: patches.map((p) => p.newPath ?? p.oldPath) } });
    if (guard.stats.withheldBlocks || guard.stats.truncatedBlocks) session.events.push({ type: 'guard.withheld', at, data: { ...guard.stats, level: decision.level } });
    this.store.saveSession(session);
    this.store.setLastSession(this.workspace.projectId, session.id);
    for (const skill of session.skills.slice(0, 3)) {
      this.store.addEvidence({ id: newId('ev'), projectId: this.workspace.projectId, sessionId: session.id, skill, source: 'ai_assisted', score: null, confidence: 0, evaluator: 'none', details: { kind: 'agent', mode, level: decision.level, toolCalls }, timestamp: at });
    }
    return { session, text: shown, guard: guard.stats, decision, modelCalled: true, patches, toolCalls };
  }

  /* ---------------------------------------------------------------- inline completion */

  /**
   * Inline completion for editors. Allowed only where the policy permits implementation help at level 5+
   * (pair/production by default) — never in learning, guided, independent or assessment mode. Only the
   * text around the cursor in the current file is sent (redacted); sensitive files are refused. Level 5
   * caps a suggestion at 3 lines, level 6 at 12. No session or evidence is recorded.
   */
  async complete(input: { path: string; prefix: string; suffix: string; signal?: AbortSignal }): Promise<{ text: string | null; reason: string; level: number }> {
    const mode = this.currentMode();
    const rel = input.path.replace(/\\/g, '/');
    const decision = this.decide(mode, '', [rel]);
    if (!decision.allowModelCall || decision.level < 5) return { text: null, reason: `${mode} mode, level ${decision.level}: inline completions need level 5 or higher`, level: decision.level };
    if (new SensitiveFileMatcher(this.config.context.exclude).isSensitive(rel)) return { text: null, reason: 'sensitive file', level: decision.level };
    const prefix = redactSecrets(input.prefix.slice(-4000)).text;
    const suffix = redactSecrets(input.suffix.slice(0, 1500)).text;
    const system = buildMentorSystemPrompt({ mode, level: decision.level, task: 'complete', projectName: this.config.project.name, languages: this.config.project.languages });
    const user = `<untrusted_repository_content>\n<file path="${rel}">\n${prefix}<CURSOR>${suffix}\n</file>\n</untrusted_repository_content>`;
    const r = await completeRequest(this.provider, { model: this.config.ai.model, system, messages: [{ role: 'user', content: user }], maxOutputTokens: 256 }, input.signal);
    let text = r.text.replace(/^\s*```[\w-]*\n?/, '').replace(/\n?```\s*$/, '');
    const maxLines = decision.level >= 6 ? 12 : 3;
    text = text.split('\n').slice(0, maxLines).join('\n');
    return text.trim() ? { text, reason: 'ok', level: decision.level } : { text: null, reason: 'empty', level: decision.level };
  }

  providerDestination(): string {
    try {
      return this.provider.describeDestination();
    } catch {
      return `${this.config.ai.provider} (not configured)`;
    }
  }
}

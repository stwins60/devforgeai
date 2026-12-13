import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import {
  DevForgeError,
  PROMPT_VERSION,
  SKILL_CATEGORIES,
  buildProfiles,
  inferRepoSkills,
  listRepoFiles,
  generateQuestions,
  gradeAnswer,
  newId,
  type GradedAnswer,
  type Session,
} from '@devforge/core';
import { makeEngine } from '../engine.js';
import { askMultiline, c, info, isInteractive, printJson, type GlobalOptions } from '../ui.js';

type Opts = () => GlobalOptions;

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function registerLearnCommands(program: Command, opts: Opts): void {
  program
    .command('verify')
    .description('Check your understanding of a recent session with short contextual questions')
    .option('-s, --session <id>', 'session to verify (default: last)')
    .option('-n, --count <n>', 'number of questions (1-3)', '2')
    .option('--answers-file <path>', 'JSON array of answers (non-interactive use)')
    .action(async (cmd: { session?: string; count: string; answersFile?: string }) => {
      const o = opts();
      const engine = makeEngine(o);
      const source = cmd.session ? engine.store.getSession(engine.workspace.projectId, cmd.session) : lastNonVerify(engine.store.listSessions(engine.workspace.projectId));
      if (!source) throw new DevForgeError('not_found', 'No session to verify.', 'Use `devforge ask`, `explain` or `review` first.');
      if (source.messages.length === 0) throw new DevForgeError('usage', 'That session has no conversation to verify (it may have been blocked by policy).');
      const count = Math.max(1, Math.min(3, Number(cmd.count) || 2));

      let answers: string[] | undefined;
      if (cmd.answersFile) {
        const parsed = JSON.parse(readFileSync(cmd.answersFile, 'utf8')) as unknown;
        if (!Array.isArray(parsed) || !parsed.every((a) => typeof a === 'string')) throw new DevForgeError('usage', '--answers-file must contain a JSON array of strings.');
        answers = parsed;
      } else if (!isInteractive(o)) {
        throw new DevForgeError('usage', 'verify needs an interactive terminal or --answers-file.');
      }

      if (!o.json) info(c.dim(`Generating ${count} question(s) about session ${source.id} (“${source.title}”)…`));
      const questions = await generateQuestions(engine.provider, engine.config.ai.model, source, count, undefined, engine.taxonomy.ids());
      const graded: GradedAnswer[] = [];
      for (const [i, q] of questions.entries()) {
        let answer: string;
        if (answers) answer = answers[i] ?? '';
        else {
          info('');
          answer = await askMultiline(c.bold(`Q${i + 1}. ${q.question}`) + c.dim(`  [${q.skill} · ${q.type}]`));
        }
        const g = await gradeAnswer(engine.provider, engine.config.ai.model, q, answer);
        graded.push(g);
        if (!o.json) {
          if (g.score === null) {
            info(c.dim(g.feedback));
            continue;
          }
          const colour = g.score >= 0.7 ? c.green : g.score >= 0.4 ? c.yellow : c.red;
          info(`${colour(`score ${pct(g.score)}`)} ${c.dim(`(model ${g.modelScore === null ? 'n/a' : pct(g.modelScore)}, key-point check ${pct(g.deterministicScore)}, confidence ${pct(g.confidence)})`)}`);
          if (g.feedback) info(g.feedback);
          if (g.missedPoints.length) info(c.dim(`missed: ${g.missedPoints.join('; ')}`));
          if (g.misconceptions.length) info(c.yellow(`possible misconception: ${g.misconceptions.join('; ')}`));
        }
      }

      // Persist: a verify session (Q&A transcript) plus one evidence record per answered question.
      const at = new Date().toISOString();
      const vs: Session = {
        id: newId('ses'),
        projectId: engine.workspace.projectId,
        kind: 'verify',
        title: `Verification of ${source.id}`,
        createdAt: at,
        updatedAt: at,
        provider: engine.config.ai.provider,
        model: engine.config.ai.model,
        promptVersion: PROMPT_VERSION,
        policy: { ...source.policy },
        messages: graded.flatMap((g) => [
          { role: 'assistant' as const, content: g.question.question, at },
          { role: 'user' as const, content: g.answer, at },
        ]),
        context: { included: [], excluded: [] },
        events: graded.map((g) => ({ type: 'verification.graded', at, data: { skill: g.question.skill, score: g.score, confidence: g.confidence, modelScore: g.modelScore, deterministicScore: g.deterministicScore } })),
        usage: { inputTokens: 0, outputTokens: 0 },
        skills: [...new Set(graded.map((g) => g.question.skill))],
      };
      engine.store.saveSession(vs);
      for (const g of graded) {
        engine.store.addEvidence({
          id: newId('ev'),
          projectId: engine.workspace.projectId,
          sessionId: vs.id,
          skill: g.question.skill,
          source: 'verification',
          score: g.score,
          confidence: g.confidence,
          evaluator: g.evaluator,
          details: { sourceSession: source.id, questionType: g.question.type, modelScore: g.modelScore, deterministicScore: g.deterministicScore, rubricSize: g.question.rubric.length },
          timestamp: at,
        });
      }
      if (o.json) {
        return printJson({
          verifySessionId: vs.id,
          sourceSessionId: source.id,
          results: graded.map((g) => ({ question: g.question.question, skill: g.question.skill, score: g.score, confidence: g.confidence, modelScore: g.modelScore, deterministicScore: g.deterministicScore, feedback: g.feedback, missedPoints: g.missedPoints })),
        });
      }
      info(c.dim(`\nRecorded ${graded.length} verification result(s) as competency evidence. See \`devforge skills\`.`));
    });

  program
    .command('skills')
    .description('Show your evidence-based competency profile (local, private)')
    .option('--taxonomy', 'list the skill taxonomy (built-in plus skills.yaml)')
    .option('--infer', 'show which skills this repository exercises, and why')
    .action((cmd: { taxonomy?: boolean; infer?: boolean }) => {
      const o = opts();
      const engine = makeEngine(o);
      if (cmd.taxonomy) {
        const skills = engine.taxonomy.skills;
        if (o.json) return printJson({ skills });
        for (const cat of SKILL_CATEGORIES) {
          const inCat = skills.filter((s) => s.category === cat);
          if (!inCat.length) continue;
          info(c.bold(cat));
          for (const s of inCat) info(`  ${s.id.padEnd(16)} ${s.name}${s.parent ? c.dim(` (part of ${s.parent})`) : ''}${s.source !== 'built-in' ? c.cyan(` · ${s.source}`) : ''}`);
        }
        info(c.dim('\nAdd your own in ~/.devforge/skills.yaml or .devforge/skills.yaml (see docs/product/SKILLS.md).'));
        return;
      }
      if (cmd.infer) {
        const inferred = inferRepoSkills(engine.workspace.root, listRepoFiles(engine.workspace.root) ?? [], engine.taxonomy);
        if (o.json) return printJson({ root: engine.workspace.root, skills: inferred });
        if (!inferred.length) return info('No recognisable skills in this repository yet.');
        info(c.bold('Skills this repository exercises') + c.dim('  (inferred from files and manifests; not evidence of proficiency)'));
        for (const s of inferred) info(`  ${(engine.taxonomy.byId(s.skill)?.name ?? s.skill).padEnd(28)} ${c.dim(s.reasons.join('; '))}`);
        return;
      }
      const profiles = buildProfiles(engine.store.allEvidence(), new Date(), engine.taxonomy);
      if (o.json) return printJson({ profiles });
      if (!profiles.length) {
        info('No competency evidence yet. Evidence comes from `devforge verify` and `devforge assess`.');
        return;
      }
      info(c.bold('Competency profile') + c.dim('  (only verification/independent results move proficiency; AI-assisted work is activity)'));
      for (const p of profiles) {
        const label =
          p.proficiency === 'not_assessed'
            ? c.dim('not assessed')
            : p.insufficientEvidence
              ? c.yellow('insufficient evidence') + c.dim(` (early signal: ${p.proficiency})`)
              : c.green(p.proficiency);
        const due = p.refreshDue && Date.parse(p.refreshDue) < Date.now() ? c.cyan(' · refresh suggested') : '';
        info(`  ${p.name.padEnd(28)} ${label}${c.dim(` · confidence ${pct(p.confidence)} · ${p.qualifyingEvidence} result(s) · ${p.aiAssistedActivity} assisted`)}${due}`);
        if (o.verbose) info(c.dim(`      ${p.derivation}`));
      }
      if (!o.verbose) info(c.dim('\nUse --verbose to see how each estimate was derived.'));
    });
}

function lastNonVerify(sessions: Session[]): Session | undefined {
  return sessions.find((s) => s.kind !== 'verify' && s.messages.length > 0);
}

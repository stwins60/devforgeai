import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PROVIDER_PRESETS, WEB_SETTINGS_PROVIDERS, modelProviderMismatch } from '@devforge/core/presets';
import { ErrorBanner } from '@/components/AuthForm';
import { currentUser } from '@/lib/auth';
import { LEVEL_NAMES, WEB_PREFERENCE_MODES, WEB_VERIFICATION } from '@devforge/core/preferences';
import { getPreferences, getSettings } from '@/lib/settings';

export const metadata: Metadata = { title: 'Settings' };

const ERRORS: Record<string, string> = {
  provider: 'Choose one of the listed providers.',
  model: 'Enter a model id (letters, digits and . _ : / @ - only).',
  model_provider:
    'That model belongs to a different provider (claude-* models are Anthropic, gpt-* and o-series are OpenAI, gemini-* are Google). Pick the matching provider, or a model your provider offers.',
  pref_defaultMode: 'Choose one of the listed modes.',
  pref_defaultLevel: 'The default assistance level must be 0-6.',
  pref_verification: 'Choose one of the listed verification settings.',
  pref_sessionRetentionDays: 'Keep sessions for 1 to 3650 days, or leave it empty to keep them.',
  azure_endpoint:
    'Azure needs your resource endpoint on an Azure hostname over https, e.g. https://my-resource.openai.azure.com/openai/v1.',
};

const input =
  'w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-forge-500 focus:outline-none';

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [user, sp] = await Promise.all([currentUser(), searchParams]);
  if (!user) redirect('/login?next=/settings');
  const [saved, prefs] = await Promise.all([getSettings(user.id), getPreferences(user.id)]);
  const selected = saved?.provider ?? 'anthropic';
  // Settings saved before the mismatch check existed may still pair a provider with another provider's model.
  const mismatch = saved && !sp.error ? modelProviderMismatch(saved.provider, saved.model) : null;
  const savedLabel = saved ? (PROVIDER_PRESETS[saved.provider as keyof typeof PROVIDER_PRESETS]?.label ?? saved.provider) : '';

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-zinc-400">Choose the AI provider, model and personal defaults your DevForge CLI uses.</p>
      </div>

      {sp.saved && (
        <p role="status" className="rounded-md border border-forge-600/40 bg-forge-500/10 px-3 py-2 text-sm text-zinc-200">
          Saved. Run <code className="font-mono">devforge sync</code> on your machine to apply it.
        </p>
      )}
      {mismatch && saved && (
        <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
          Your saved model <code className="font-mono">{saved.model}</code> is from {mismatch.label}, but the provider is{' '}
          {savedLabel}. Requests will fail. Choose {mismatch.label} below (or a model{' '}
          {savedLabel} offers), save, and run <code className="font-mono">devforge sync</code>.
        </p>
      )}
      <ErrorBanner message={sp.error ? ERRORS[sp.error] ?? 'Could not save those settings.' : undefined} />

      <form action="/settings/save" method="post" className="space-y-8">
        <fieldset className="space-y-3">
          <legend className="mb-2 font-semibold">Provider</legend>
          {WEB_SETTINGS_PROVIDERS.map((id) => {
            const p = PROVIDER_PRESETS[id];
            return (
              <label key={id} className="flex cursor-pointer gap-3 rounded-xl border border-zinc-800 p-4 has-[:checked]:border-forge-500 has-[:checked]:bg-forge-500/5">
                <input type="radio" name="provider" value={id} defaultChecked={id === selected} className="mt-1 accent-forge-500" required />
                <span className="min-w-0">
                  <span className="block font-medium text-zinc-100">{p.label}</span>
                  <span className="mt-0.5 block text-xs text-zinc-400">
                    Key on your machine: <code className="font-mono">{p.keyEnv}</code>
                    {p.defaultModel ? <> · default model <code className="font-mono">{p.defaultModel}</code></> : <> · e.g. <code className="font-mono">{p.modelExample}</code></>}
                    {p.docs.startsWith('https://') && (
                      <> · <a href={p.docs} className="text-forge-400 underline-offset-4 hover:underline" rel="noreferrer" target="_blank">get a key</a></>
                    )}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>

        <div className="space-y-1.5">
          <label htmlFor="model" className="block font-semibold">Model</label>
          <input id="model" name="model" required maxLength={200} defaultValue={saved?.model ?? PROVIDER_PRESETS.anthropic.defaultModel} placeholder="e.g. claude-opus-5-5" aria-describedby="model-hint" className={input} />
          <p id="model-hint" className="text-xs text-zinc-500">
            For Azure, use your <strong>deployment name</strong>. To see the exact ids your key can use, run{' '}
            <code className="font-mono">devforge provider models &lt;provider&gt;</code>.
          </p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="baseUrl" className="block font-semibold">Azure endpoint <span className="font-normal text-zinc-500">(Azure only)</span></label>
          <input id="baseUrl" name="baseUrl" type="url" maxLength={300} defaultValue={saved?.baseUrl ?? ''} placeholder="https://my-resource.openai.azure.com/openai/v1" aria-describedby="baseurl-hint" className={input} />
          <p id="baseurl-hint" className="text-xs text-zinc-500">
            Your resource&apos;s endpoint from Azure AI Foundry. Only Azure hostnames are accepted. The other providers use their official endpoints.
          </p>
        </div>

        <button type="submit" className="rounded-md bg-forge-500 px-5 py-2.5 font-medium text-zinc-950 hover:bg-forge-400">Save settings</button>
      </form>

      <form action="/settings/preferences" method="post" className="space-y-6 rounded-xl border border-zinc-800 p-6">
        <div>
          <h2 className="font-semibold text-zinc-100">Preferences</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Personal defaults, applied to your user config by <code className="font-mono">devforge sync</code>. Leave a field on &ldquo;Not set&rdquo; to keep what is on your
            machine. A repository&apos;s config, command-line flags and your organisation&apos;s policy still take precedence.
          </p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="defaultMode" className="block text-sm font-medium">Default mode</label>
            <select id="defaultMode" name="defaultMode" defaultValue={prefs?.defaultMode ?? ''} className={input}>
              <option value="">Not set</option>
              {WEB_PREFERENCE_MODES.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <p className="text-xs text-zinc-500">How much DevForge helps by default. <code className="font-mono">learning</code> teaches; <code className="font-mono">production</code> gives finished answers.</p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="defaultLevel" className="block text-sm font-medium">Default assistance level</label>
            <select id="defaultLevel" name="defaultLevel" defaultValue={prefs?.defaultLevel === null || prefs?.defaultLevel === undefined ? '' : String(prefs.defaultLevel)} className={input}>
              <option value="">Not set (the mode decides)</option>
              {[0, 1, 2, 3, 4, 5, 6].map((l) => (
                <option key={l} value={l}>{l} · {LEVEL_NAMES[l as keyof typeof LEVEL_NAMES]}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="verification" className="block text-sm font-medium">Knowledge checks</label>
            <select id="verification" name="verification" defaultValue={prefs?.verification ?? ''} className={input}>
              <option value="">Not set</option>
              {WEB_VERIFICATION.map((v) => (
                <option key={v} value={v}>{v === 'on_request' ? 'only when I ask' : v}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="sessionRetentionDays" className="block text-sm font-medium">Delete local sessions after (days)</label>
            <input id="sessionRetentionDays" name="sessionRetentionDays" inputMode="numeric" pattern="[0-9]*" maxLength={4} defaultValue={prefs?.sessionRetentionDays ?? ''} placeholder="keep" className={input} />
          </div>
        </div>
        <button type="submit" className="rounded-md border border-forge-500 px-5 py-2.5 font-medium text-forge-300 hover:bg-forge-500/10">Save preferences</button>
        {prefs && <p className="text-xs text-zinc-500">Saved {new Date(prefs.updatedAt).toUTCString()}</p>}
      </form>

      <section className="rounded-xl border border-zinc-800 p-6 text-sm text-zinc-300">
        <h2 className="font-semibold text-zinc-100">How this reaches your CLI</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-zinc-400">
          <li>
            Set the provider&apos;s API key in your shell, e.g.{' '}
            <code className="font-mono text-zinc-200">export {PROVIDER_PRESETS[selected as keyof typeof PROVIDER_PRESETS]?.keyEnv ?? 'ANTHROPIC_API_KEY'}=…</code>.
            {' '}Keys are never sent to or stored on this site.
          </li>
          <li>
            Run <code className="font-mono text-zinc-200">devforge sync</code>. It saves this choice to <code className="font-mono">~/.devforge/config.yaml</code> on your machine (skip with{' '}
            <code className="font-mono">--no-settings</code>).
          </li>
          <li>
            Check with <code className="font-mono text-zinc-200">devforge provider show</code>. A repository&apos;s own <code className="font-mono">.devforge/config.yaml</code>, or the{' '}
            <code className="font-mono">--provider</code> flag, still takes precedence in that folder.
          </li>
        </ol>
        {saved && <p className="mt-4 text-xs text-zinc-500">Current: {saved.provider} / {saved.model} · saved {new Date(saved.updatedAt).toUTCString()}</p>}
      </section>
    </div>
  );
}

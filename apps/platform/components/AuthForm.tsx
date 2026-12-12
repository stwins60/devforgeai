export function Field({ label, name, type = 'text', autoComplete, hint, minLength, maxLength }: {
  label: string; name: string; type?: string; autoComplete?: string; hint?: string; minLength?: number; maxLength?: number;
}) {
  const hintId = hint ? `${name}-hint` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={name} className="block text-sm font-medium text-zinc-200">{label}</label>
      <input
        id={name} name={name} type={type} autoComplete={autoComplete} required minLength={minLength} maxLength={maxLength}
        aria-describedby={hintId}
        className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-zinc-100 placeholder:text-zinc-500 focus:border-forge-500 focus:outline-none"
      />
      {hint && <p id={hintId} className="text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

export function ErrorBanner({ message }: { message?: string }) {
  if (!message) return null;
  return <p role="alert" className="rounded-md border border-red-900 bg-red-950/60 px-3 py-2 text-sm text-red-200">{message}</p>;
}

export function Card({ title, subtitle, children }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-2 text-sm text-zinc-400">{subtitle}</p>}
      <div className="mt-8 rounded-xl border border-zinc-800 bg-zinc-900/50 p-6">{children}</div>
    </div>
  );
}

export const submitClass = 'w-full rounded-md bg-forge-500 px-4 py-2 font-medium text-zinc-950 hover:bg-forge-400';

import type { Metadata } from 'next';
import Link from 'next/link';
import { currentUser } from '@/lib/auth';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'DevForge AI', template: '%s · DevForge AI' },
  description: 'Build faster. Learn continuously. Stay an engineer.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:p-2 focus:bg-zinc-900">Skip to content</a>
        <header className="border-b border-zinc-800/80">
          <nav className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4" aria-label="Main">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <span aria-hidden className="grid h-7 w-7 place-items-center rounded-md bg-forge-500 text-zinc-950 text-sm font-bold">DF</span>
              DevForge AI
            </Link>
            <div className="flex items-center gap-3 text-sm">
              {user ? (
                <>
                  <Link href="/dashboard" className="text-zinc-300 hover:text-white">Dashboard</Link>
                  <Link href="/org" className="text-zinc-300 hover:text-white">Organisation</Link>
                  <Link href="/settings" className="text-zinc-300 hover:text-white">Settings</Link>
                  <span className="hidden text-zinc-500 sm:inline" title={user.email}>{user.name}</span>
                  <form action="/auth/logout" method="post">
                    <button type="submit" className="rounded-md border border-zinc-700 px-3 py-1.5 text-zinc-200 hover:border-zinc-500 hover:text-white">Log out</button>
                  </form>
                </>
              ) : (
                <>
                  <Link href="/login" className="px-2 py-1.5 text-zinc-300 hover:text-white">Log in</Link>
                  <Link href="/signup" className="rounded-md bg-forge-500 px-3 py-1.5 font-medium text-zinc-950 hover:bg-forge-400">Sign up</Link>
                </>
              )}
            </div>
          </nav>
        </header>
        <main id="main" className="flex-1">{children}</main>
        <footer className="border-t border-zinc-800/80">
          <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-2 px-6 py-6 text-xs text-zinc-500">
            <span>DevForge AI — Build faster. Learn continuously. Stay an engineer.</span>
            <span>Your competency data is private by default.</span>
          </div>
        </footer>
      </body>
    </html>
  );
}

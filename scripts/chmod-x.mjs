// `chmod +x` that also works where there is no chmod (Windows, where it is a no-op).
import { chmodSync } from 'node:fs';

for (const f of process.argv.slice(2)) chmodSync(f, 0o755);

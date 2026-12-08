// Runs the API (with --watch) and the Vite dev server together; Ctrl-C stops both.
import { spawn } from 'node:child_process';

const procs = [
  spawn('node', ['--env-file-if-exists=.env', '--watch', 'server/index.ts'], { stdio: 'inherit' }),
  spawn('npx', ['vite'], { stdio: 'inherit' }),
];

const stop = () => procs.forEach((p) => p.exitCode == null && p.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
procs.forEach((p) =>
  p.on('exit', (code) => {
    stop();
    process.exitCode = code ?? 0;
  }),
);

import { execFileSync } from 'node:child_process';

const CLI_PORTS = process.argv
  .slice(2)
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);

const PORTS = CLI_PORTS.length
  ? CLI_PORTS
  : (process.env.PORTS ?? `${process.env.PORT ?? 3106},5173`)
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
const SELF = new Set([process.pid, process.ppid]);

function run(cmd, args) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function winPids(port) {
  const pids = new Set();
  const out = run('netstat', ['-ano', '-p', 'TCP']);
  for (const line of out.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5) continue;
    const [proto, local, , state, pid] = cols;
    if (!/^TCP$/i.test(proto) || !/^LISTENING$/i.test(state)) continue;
    if (!local.endsWith(`:${port}`)) continue;
    const n = Number(pid);
    if (Number.isInteger(n) && n > 0 && !SELF.has(n)) pids.add(n);
  }
  return [...pids];
}

function unixPids(port) {
  for (const [cmd, args] of [
    ['lsof', ['-ti', `:${port}`]],
    ['fuser', ['-n', 'tcp', String(port)]],
  ]) {
    try {
      const pids = run(cmd, args)
        .split(/\s+/)
        .map((s) => Number(s.replace(/^\D+/, '')))
        .filter((n) => Number.isInteger(n) && n > 0 && !SELF.has(n));
      if (pids.length) return [...new Set(pids)];
    } catch {
      // 命令不可用或端口空闲：继续尝试下一种方式
    }
  }
  return [];
}

function kill(pid) {
  if (process.platform === 'win32') {
    run('taskkill', ['/PID', String(pid), '/F']);
  } else {
    process.kill(pid, 'SIGKILL');
  }
}

for (const PORT of PORTS) {
  let pids = [];
  try {
    pids = process.platform === 'win32' ? winPids(PORT) : unixPids(PORT);
  } catch {
    console.warn(`[kill-port] 无法检查 ${PORT} 端口，跳过清理`);
    continue;
  }

  if (pids.length === 0) {
    console.log(`[kill-port] ${PORT} 端口空闲`);
  } else {
    for (const pid of pids) {
      try {
        kill(pid);
        console.log(`[kill-port] 已结束占用 ${PORT} 端口的进程 ${pid}`);
      } catch (err) {
        console.warn(`[kill-port] 无法结束进程 ${pid}: ${err.message}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

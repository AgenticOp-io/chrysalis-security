import net from 'node:net';

/** Fail fast with a clear message when a fixed smoke port is already held (e.g. a running helix-agent). */
export async function assertPortsFree(ports = [4080, 4090]) {
  for (const port of ports) {
    const busy = await new Promise((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(true));
      s.listen(port, () => s.close(() => resolve(false)));
    });
    if (busy) {
      console.error(`PORT_BUSY: ${port} is already in use. Stop the process holding it (a running helix-agent or stray node) and re-run this smoke.`);
      process.exit(2);
    }
  }
}

/** Resolve once something accepts TCP on 127.0.0.1:port (replaces fixed post-spawn sleeps, which race on slow starts). */
export async function waitTcp(port, tries = 100) {
  for (let i = 0; i < tries; i++) {
    const up = await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
    });
    if (up) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`port ${port} never came up`);
}

/** Resolve once nothing accepts TCP on 127.0.0.1:port (a killed child may still hold the port briefly). */
export async function waitFree(port, tries = 100) {
  for (let i = 0; i < tries; i++) {
    const up = await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
    });
    if (!up) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`port ${port} never freed`);
}

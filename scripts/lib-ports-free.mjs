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

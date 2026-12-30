/** Playwright waits for one address per server; the emulators open two at different times. */
export default async function waitForEmulators(): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (const url of ['http://127.0.0.1:8085', 'http://127.0.0.1:9099']) {
    while (!(await fetch(url).then(res => res.ok, () => false))) {
      if (Date.now() > deadline) throw new Error(`Emulátor neodpovedá: ${url}`);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}

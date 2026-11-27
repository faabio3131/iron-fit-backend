// CI transport adapter for the three pinned HTTPS origins. All traffic stays on loopback.
const db = new URL(process.env.DATABASE_URL);
if (process.env.CI !== 'true' || !['localhost','127.0.0.1'].includes(db.hostname) ||
    !['/iron_ci','/iron_owner_ci','/fmcc_cross_ci'].includes(db.pathname)) throw Error('Disposable database required');
const origins = new Map([
  ['https://app.fmcommand.com.br','http://127.0.0.1:18461'],
  ['https://api.ironfitcore.com.br','http://127.0.0.1:3333'],
  ['https://api.cakto.com.br','http://127.0.0.1:18462'],
]);
const localFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const target = origins.get(url.origin);
  if (target) return localFetch(target + url.pathname + url.search, init ?? (input instanceof Request ? input : undefined));
  if (['127.0.0.1','localhost'].includes(url.hostname)) return localFetch(input, init);
  throw Error('Outbound request outside isolated certification');
};

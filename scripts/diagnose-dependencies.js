// Local read-only transport diagnosis. No API authorization, POST, model
// generation, system network changes, or response bodies are used here.
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns').promises;
const tls = require('node:tls');
const { execFile } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { resolveBaseUrl, loadProductImage } = require('../src/llmAnalyzer');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const root = path.resolve(__dirname, '..');
const startedAt = new Date().toISOString();
const timeoutMs = 8000;
function safeCode(error) {
  // Never emit exception messages: they can contain private endpoint URLs.
  for (let current = error, depth = 0; current && depth < 4; current = current.cause, depth++) {
    if (/^[A-Z][A-Z_0-9]{1,60}$/.test(String(current.code))) return current.code;
  }
  return error.name === 'TimeoutError' ? 'TIMEOUT' : 'REQUEST_FAILED';
}
async function timed(operation) {
  const start = performance.now();
  try { return { ok: true, ...await operation(), elapsedMs: Math.round(performance.now()-start) }; }
  catch (error) { return { ok: false, code: safeCode(error), elapsedMs: Math.round(performance.now()-start),
    ...(error.probePhase ? { phase: error.probePhase, tcpConnected: error.tcpConnected } : {}),
    ...(error.timings ? { timings: error.timings } : {}) }; }
}
function tlsHandshake(url, address) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    let tcpConnectedAt = null;
    const socket = tls.connect({ host: address.address, family: address.family,
      port: Number(url.port) || 443, servername: url.hostname, rejectUnauthorized: true });
    const timer = setTimeout(() => socket.destroy(Object.assign(new Error('Bounded TLS probe'), { code: 'PROBE_TIMEOUT' })), timeoutMs);
    socket.once('connect', () => { tcpConnectedAt = performance.now(); });
    socket.once('error', error => reject(Object.assign(error, {
      probePhase: tcpConnectedAt === null ? 'tcp_connect' : 'tls_handshake', tcpConnected: tcpConnectedAt !== null
    })));
    socket.once('secureConnect', () => { resolve({ family: address.family, protocol: socket.getProtocol(),
      certificateVerified: socket.authorized, tcpMs: Math.round(tcpConnectedAt-start),
      tlsAfterTcpMs: Math.round(performance.now()-tcpConnectedAt) }); socket.destroy(); });
    socket.once('close', () => clearTimeout(timer));
  });
}
function curlHead(url, direct) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['--silent', '--head', '--output', 'NUL', '--connect-timeout', '8', '--max-time', '10',
      '--proto', '=https', ...(direct ? ['--noproxy', '*'] : []),
      '--write-out', '%{http_code} %{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer}', url.href],
    { windowsHide: true, timeout: 11000, maxBuffer: 4096 }, (error, stdout) => {
      const values = stdout.trim().split(/\s+/).map(Number);
      const result = { httpStatus: values[0] || null,
        dnsMs: Math.round(values[1]*1000) || 0, tcpMs: Math.round(values[2]*1000) || 0,
        tlsMs: Math.round(values[3]*1000) || 0, firstByteMs: Math.round(values[4]*1000) || 0 };
      if (error) return reject(Object.assign(new Error('Curl probe failed'), { code: `CURL_${Number.isInteger(error.code)?error.code:'FAILED'}`, timings: result }));
      resolve(result);
    });
  });
}
async function probe(target, round) {
  const url = new URL(target.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Probe only supports credential-free HTTPS URLs');
  let addresses = [];
  const lookup = await timed(async () => {
    addresses = await dns.lookup(url.hostname, { all: true });
    return { addresses: addresses.map((a,index) => ({ index, family: a.family })) };
  });
  // Addresses/hostname of private endpoints stay out of reports.
  const handshakes = [];
  for (const [index, address] of addresses.slice(0, 3).entries()) handshakes.push({ index,
    family: address.family, ...await timed(() => tlsHandshake(url, address)) });
  const fetchHead = await timed(async () => {
    const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel();
    return { httpStatus: response.status, responseReceived: true };
  });
  const curlEnvironment = await timed(() => curlHead(url, false));
  const curlDirect = await timed(() => curlHead(url, true));
  const imageGet = target.label === 'sorry-product-image' ? await timed(async () => {
    const image = await loadProductImage(url.href);
    return { bytes: image.bytes, fullBodyRead: true };
  }) : undefined;
  const item = { target: target.label, round, lookup, handshakes, fetchHead, curlEnvironment, curlDirect,
    ...(imageGet ? { imageGet } : {}) };
  console.log(JSON.stringify(item));
  return item;
}

(async () => {
  const recordedFile = path.join(root, 'artifacts/expanded-workflow-followup-2026-11-27T12-24-56-994Z.json');
  const workflow = fs.existsSync(recordedFile) ? JSON.parse(fs.readFileSync(recordedFile)) : null;
  const imageUrl = process.argv.find(arg => arg.startsWith('--image-url='))?.slice(12)
    || workflow?.samples.find(s => s.id === 'new-14')?.task.rawProduct.imageUrl;
  if (imageUrl && !['m.media-amazon.com','images-na.ssl-images-amazon.com','images-eu.ssl-images-amazon.com','images-fe.ssl-images-amazon.com'].includes(new URL(imageUrl).hostname)) throw new Error('Unexpected image host');
  const targets = [
    { label: 'configured-model-api', url: resolveBaseUrl() + '/chat/completions' },
    { label: 'amazon-jp-product', url: 'https://www.amazon.co.jp/dp/B00004OCIP' },
    { label: 'amazon-uk-product', url: 'https://www.amazon.co.uk/dp/B00004OCIP' },
    ...(imageUrl ? [{ label: 'sorry-product-image', url: imageUrl }] : [])
  ];
  const selected = process.argv.find(arg => arg.startsWith('--targets='))?.slice(10).split(',');
  if (selected?.some(label => !targets.some(t => t.label === label))) throw new Error('Unknown target label');
  const chosen = selected ? targets.filter(t => selected.includes(t.label)) : targets;
  const report = { startedAt, scope: 'Read-only unauthenticated transport probes; HTTP HEAD/TLS reachability is not business success or a historical root-cause proof',
    timeoutMs, proxyEnvironment: Object.fromEntries(['HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NODE_USE_ENV_PROXY'].map(k => [k, Boolean(process.env[k])])), samples: [] };
  const output = path.join(root, 'artifacts', 'dependency-diagnosis-' + startedAt.replace(/[:.]/g, '-') + '.json');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  let index = 0;
  const jobs = [1,2].flatMap(round => chosen.map(target => ({ target, round })));
  const workers = await Promise.allSettled(Array.from({length:2}, async () => {
    while (index < jobs.length) {
      const job = jobs[index++]; report.samples.push(await probe(job.target, job.round));
      fs.writeFileSync(output, JSON.stringify(report,null,2));
    }
  }));
  for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(output, JSON.stringify(report,null,2));
  console.log('REPORT ' + output);
})().catch(error => { console.error(safeCode(error)); process.exitCode = 1; });

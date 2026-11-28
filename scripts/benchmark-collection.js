const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { fetchAmazonProduct } = require('../src/amazonFetcher');

const directory = path.resolve(__dirname, '../docs/validation');
const defaultManifestFile = 'collection-manifest.json';
const timeoutMs = 55_000;
const concurrency = 2;

function errorDetails(error) {
  return {
    code: error.name === 'TimeoutError' ? 'TIMEOUT' : error.code || 'UNEXPECTED_ERROR',
    reason: String(error.message).slice(0, 180),
    attempts: error.attempts || []
  };
}

function summarize(samples) {
  const counts = {
    success: 0, title: 0, features: 0, specs: 0, channel: {}, failures: {}
  };
  for (const sample of samples) {
    if (sample.ok) {
      counts.success++;
      counts.title += Number(Boolean(sample.title));
      counts.features += Number(sample.featureCount > 0);
      counts.specs += Number(sample.specCount > 0);
      counts.channel[sample.channel] = (counts.channel[sample.channel] || 0) + 1;
    } else {
      counts.failures[sample.code] = (counts.failures[sample.code] || 0) + 1;
    }
  }
  return counts;
}

async function main() {
  const args = process.argv.slice(2);
  const manifestFile = args[0]?.startsWith('--manifest=') ? args[0].slice(11) : defaultManifestFile;
  if (args.length > 1 || (args.length === 1 && !args[0].startsWith('--manifest=')) ||
      !/^collection-(?:[a-z0-9-]+-)?manifest\.json$/.test(manifestFile)) {
    throw new Error('Usage: node scripts/benchmark-collection.js [--manifest=collection-<name>-manifest.json]');
  }
  const manifestBytes = fs.readFileSync(path.join(directory, manifestFile));
  const { registeredAt, samples } = JSON.parse(manifestBytes);
  if (samples.length !== 30 || new Set(samples.map(sample => sample.asin)).size !== 30 ||
      new Set(samples.map(sample => sample.category)).size < 6 ||
      samples.some(({ asin, url }) => !/^[A-Z0-9]{10}$/.test(asin) || url !== `https://www.amazon.com/dp/${asin}`)) {
    throw new Error('Invalid benchmark manifest');
  }

  const startedAt = new Date().toISOString();
  const prefix = manifestFile.replace(/-manifest\.json$/, '');
  const output = path.join(directory, `${prefix}-run-${startedAt.replace(/[:.]/g, '-')}.json`);
  const report = {
    startedAt, registeredAt, manifest: manifestFile,
    manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
    environment: { platform: os.platform(), node: process.version, scope: 'runner host' },
    timeoutMs, concurrency, mode: 'collection_only', samples: []
  };
  const save = () => fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  save();

  // Fixed pairs preserve the manifest order and cap active collection at two.
  for (let index = 0; index < samples.length; index += concurrency) {
    const batch = samples.slice(index, index + concurrency).map(sample => ({
      sample, started: Date.now(), elapsedMs: null
    }));
    const settled = await Promise.allSettled(batch.map(async item => {
      const { asin, url } = item.sample;
      try {
        return await fetchAmazonProduct(url, asin, { signal: AbortSignal.timeout(timeoutMs) });
      } finally {
        item.elapsedMs = Date.now() - item.started;
      }
    }));

    for (const [offset, result] of settled.entries()) {
      const { sample, elapsedMs } = batch[offset];
      const product = result.value;
      const ok = result.status === 'fulfilled';
      const details = ok ? {
        title: product.title,
        featureCount: product.features.length,
        specCount: Object.keys(product.specs).length,
        channel: product.source.channel,
        attempts: product.source.attempts
      } : errorDetails(result.reason);
      report.samples.push({ ...sample, ok, elapsedMs, ...details });
      console.log(JSON.stringify({ asin: sample.asin, ok, elapsedMs, ...details }));
    }
    save();
  }

  report.finishedAt = new Date().toISOString();
  report.summary = summarize(report.samples);
  save();
  console.log(`REPORT ${output}`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

// Account-free Cloudflare Quick Tunnel provisioning. The Go client's initial
// API request timed out on this network; use the same official HTTPS API via Node.
// Credentials remain in ignored artifacts; never print the response or secret.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, 'artifacts/cloudflare-preview');
const credentialFile = path.join(directory, 'credentials.json');
const urlFile = path.join(directory, 'public-url.json');

(async () => {
  fs.mkdirSync(directory, { recursive: true });
  let credentials, hostname;
  if (fs.existsSync(credentialFile) && fs.existsSync(urlFile)) {
    credentials = JSON.parse(fs.readFileSync(credentialFile));
    hostname = new URL(JSON.parse(fs.readFileSync(urlFile)).url).hostname;
  } else {
    const response = await fetch('https://api.trycloudflare.com/tunnel', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000)
    });
    assert.ok(response.ok, 'Provisioning HTTP failure');
    const data = await response.json();
    assert.equal(data.success, true);
    const result = data.result;
    credentials = { AccountTag: result.account_tag, TunnelSecret: result.secret, TunnelID: result.id };
    hostname = result.hostname;
  }
  assert.match(credentials.TunnelID, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.ok(typeof credentials.AccountTag === 'string' && credentials.AccountTag.length > 0);
  assert.ok(typeof credentials.TunnelSecret === 'string' && Buffer.from(credentials.TunnelSecret,'base64').length === 32);
  assert.match(hostname, /^[a-z0-9-]+\.trycloudflare\.com$/);
  fs.writeFileSync(credentialFile, JSON.stringify(credentials), { mode: 0o600 });
  fs.writeFileSync(urlFile, JSON.stringify({ url: 'https://' + hostname }));
  fs.writeFileSync(path.join(directory, 'tunnel.yml'), [
    'tunnel: ' + credentials.TunnelID,
    'credentials-file: ' + JSON.stringify(credentialFile.replace(/\\/g,'/')),
    'protocol: http2', 'edge-ip-version: "4"', 'no-autoupdate: true',
    'metrics: 127.0.0.1:20241', 'ingress:',
    '  - hostname: ' + hostname, '    service: http://127.0.0.1:3000',
    '  - service: http_status:404', ''
  ].join('\n'));
  console.log(JSON.stringify({ configured: true, candidateUrl: 'https://' + hostname }));
})().catch(error => {
  console.error(JSON.stringify({ configured: false,
    code: error.cause?.code || (error.name==='TimeoutError'?'TIMEOUT':'PROVISIONING_FAILED') }));
  process.exitCode = 1;
});

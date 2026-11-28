const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const artifacts = path.join(root, 'artifacts');
const archive = path.join(artifacts, 'submission.zip');
const report = 'docs/validation/submission-package.md';
const files = [
  '.dockerignore', '.env.example', '.gitignore', 'Dockerfile',
  'README.md', 'RUNNING.md', 'compose.yaml', 'package-lock.json', 'package.json', 'playwright.config.js',
  'docs/SUBMISSION.md',
  // Preserve declared npm commands and modules imported by the tests.
  'scripts/validate-live.js', 'scripts/operations-report.js',
  'scripts/verify-export-content.js', 'scripts/package-submission.js'
];

function collect(directory, include) {
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relativePath = `${directory}/${entry.name}`;
    if (entry.name.startsWith('.') || /^(?:node_modules|artifacts|data|test-results|playwright-report|sessions?)$/i.test(entry.name)) {
      continue;
    }
    if (entry.isDirectory()) collect(relativePath, include);
    if (entry.isFile() && include(relativePath)) files.push(relativePath);
  }
}

for (const directory of ['src', 'public', 'test', 'e2e']) {
  collect(directory, file => /\.(?:js|cjs|mjs|css|html|svg)$/i.test(file));
}

const entries = files.sort().map(relativePath => {
  if (/(?:^|[\/._-])(?:credentials?|secrets?|sessions?)(?:[\/._-]|$)/i.test(relativePath)) {
    throw new Error(`Private file in package allowlist: ${relativePath}`);
  }
  const sourcePath = path.join(root, relativePath);
  if (!fs.lstatSync(sourcePath).isFile()) throw new Error(`Expected regular file: ${relativePath}`);
  const data = fs.readFileSync(sourcePath);
  if (/(?:\bsk-(?:proj-)?[a-z0-9_-]{20,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i.test(data.toString('utf8'))) {
    throw new Error(`Credential pattern found in package input: ${relativePath}`);
  }
  return { relativePath, hash: createHash('sha256').update(data).digest('hex') };
});

const zipScript = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$package = [Console]::In.ReadToEnd() | ConvertFrom-Json
$zip = [IO.Compression.ZipFile]::Open($package.archive, 'Create')
try {
    foreach ($file in $package.entries) {
        $entry = $zip.CreateEntry($file.relativePath, 'Optimal')
        $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
        $stream = $entry.Open()
        try {
            $bytes = [IO.File]::ReadAllBytes((Join-Path $package.root $file.relativePath))
            $stream.Write($bytes, 0, $bytes.Length)
        } finally {
            $stream.Dispose()
        }
    }
} finally {
    $zip.Dispose()
}
$zip = [IO.Compression.ZipFile]::OpenRead($package.archive)
$sha = [Security.Cryptography.SHA256]::Create()
try {
    if ($zip.Entries.Count -ne $package.entries.Count) { throw 'Unexpected ZIP entry count' }
    foreach ($file in $package.entries) {
        $entry = $zip.GetEntry($file.relativePath)
        if ($null -eq $entry) { throw "Missing ZIP entry: $($file.relativePath)" }
        $stream = $entry.Open()
        try {
            $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
            if ($hash -ne $file.hash) { throw "ZIP entry content changed: $($file.relativePath)" }
        } finally {
            $stream.Dispose()
        }
    }
} finally {
    $sha.Dispose()
    $zip.Dispose()
}
`;

fs.mkdirSync(artifacts, { recursive: true });
const staging = fs.mkdtempSync(path.join(artifacts, 'submission-'));
const stagedZip = path.join(staging, 'submission.zip');
try {
  const result = spawnSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(zipScript, 'utf16le').toString('base64')
  ], {
    input: JSON.stringify({ root, archive: stagedZip, entries }),
    env: { ...process.env, TMP: staging, TEMP: staging }, encoding: 'utf8'
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || `ZIP worker exited with ${result.status}`);
  const checksum = createHash('sha256').update(fs.readFileSync(stagedZip)).digest('hex');
  fs.renameSync(stagedZip, archive);
  fs.mkdirSync(path.dirname(path.join(root, report)), { recursive: true });
  const manifest = [
    '# 源码交付包', '',
    '在项目根目录运行 `node scripts/package-submission.js` 生成 `artifacts/submission.zip`，需要 Node.js 和 Windows PowerShell。', '',
    `ZIP SHA-256 为 \`${checksum}\`，共 ${entries.length} 个文件。脚本生成后逐条复读 ZIP，并校验文件名和 SHA-256。`, '',
    '收录运行源码、配置样例、测试、四个配套脚本、README、运行步骤和简明交付说明。开发计划、逐轮审查、技能记录、面试提纲、诊断原始数据、空白评审表及本机隧道管理工具保留在本地。真实 `.env`、任务数据、依赖和运行产物不进入 ZIP。', '',
    '## 文件清单', '',
    '| 路径 | SHA-256 |', '| --- | --- |',
    ...entries.map(({ relativePath, hash }) => `| \`${relativePath}\` | \`${hash}\` |`), ''
  ];
  fs.writeFileSync(path.join(root, report), manifest.join('\n'), 'utf8');
  console.log(`${archive}\n${entries.length} files, SHA-256 ${checksum}`);
} finally {
  if (fs.existsSync(stagedZip)) fs.unlinkSync(stagedZip);
  fs.rmdirSync(staging);
}

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
const src = readFileSync('server/plugins/run.js', 'utf8');
const base = src.match(/const PROFILE = `([^]*?)`;/)[1];
const host = realpathSync('server/plugins/host.mjs');
const input = `${JSON.stringify({ code: Buffer.from('export const news = () => 7').toString('base64'), call: 'news', context: {} })}\n`;
const sh = (c) => { try { return execFileSync('/bin/sh', ['-c', c], { encoding: 'utf8' }); } catch (e) { return String(e.stdout) + e.stderr; } };
for (const node of process.argv.slice(2).map((n) => realpathSync(n))) {
  console.log(`\n######## ${node} ${sh(`"${node}" -v`)}`, sh(`otool -L "${node}" | grep -v "/usr/lib/\\|/System/"; codesign -dv "${node}" 2>&1 | grep -i "sign\\|flags"`));
  const variants = {
    'as it is': base,
    'reads all': `${base}\n(allow file-read*)`,
    'metadata': `${base}\n(allow file-read-metadata)`,
    'reads and mach': `${base}\n(allow file-read*)(allow mach-lookup)`,
    'reads, map exec': `${base}\n(allow file-read*)(allow file-map-executable)`,
    'all but network': '(version 1)(allow default)(deny network*)',
    'report': base.replace('(deny default)', '(deny default (with report))'),
  };
  for (const [name, p] of Object.entries(variants)) {
    const since = new Date(Date.now() - 1000).toLocaleString('sv');
    const r = spawnSync('/usr/bin/sandbox-exec', ['-D', `NODE=${node}`, '-D', `HOST=${host}`, '-p', p, node, '--permission', `--allow-fs-read=${host}`, '--max-old-space-size=128', '--preserve-symlinks-main', host], { cwd: '/', env: {}, input, encoding: 'utf8' });
    console.log(`== ${name}: status ${r.status} signal ${r.signal} out ${JSON.stringify(r.stdout.slice(0, 80))}\n${r.stderr.slice(0, 600)}`);
    if (name === 'report') console.log(sh(`sleep 3; log show --start "${since}" --style compact --predicate 'eventMessage CONTAINS "deny("' 2>/dev/null | grep -i "node\\|sandbox-exec" | cut -c1-260 | sort -u | head -40`));
  }
}

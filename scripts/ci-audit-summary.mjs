// Only a complete npm audit v2 report is accepted as evidence.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
const [input, output, exitCodeFile] = process.argv.slice(2);
const severities = ['info', 'low', 'moderate', 'high', 'critical'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
try {
  if (!input || !output || !exitCodeFile || new Set([input, output, exitCodeFile]).size !== 3) throw new Error('Missing arguments');
  rmSync(output, { force: true });
  const code = readFileSync(exitCodeFile, 'utf8').trim();
  if (!['0', '1'].includes(code)) throw new Error('Audit command failed');
  const report = JSON.parse(readFileSync(input, 'utf8'));
  if (!isObject(report) || report.error !== undefined || report.auditReportVersion !== 2 ||
      !isObject(report.vulnerabilities) || !isObject(report.metadata?.vulnerabilities)) throw new Error('Invalid evidence');
  const counts = report.metadata.vulnerabilities;
  const observed = Object.fromEntries(severities.map((severity) => [severity, 0]));
  const relevant = [];
  for (const [name, entry] of Object.entries(report.vulnerabilities)) {
    if (!isObject(entry) || entry.name !== name || !/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(name) ||
        !severities.includes(entry.severity)) throw new Error('Invalid vulnerability');
    observed[entry.severity]++;
    if (['high', 'critical'].includes(entry.severity)) relevant.push([name, entry.severity]);
  }
  if (!severities.every((severity) => Number.isSafeInteger(counts[severity]) && counts[severity] === observed[severity]) ||
      counts.total !== Object.keys(report.vulnerabilities).length ||
      (code === '1') !== (relevant.length > 0)) throw new Error('Inconsistent evidence');
  if (relevant.length) {
    const lines = ['## Auditoria semanal de dependencias (npm audit)', '',
      relevant.length + ' vulnerabilidade(s) HIGH/CRITICAL de ' + counts.total + ' no total:', '',
      ...relevant.map(([name, severity]) => '- `' + name + '` (' + severity + ')'),
      '', 'Corrigir dependencias e revalidar npm audit --audit-level=high.'];
    writeFileSync(output, lines.join('\n') + '\n', 'utf8');
  }
  console.log('Validated npm audit evidence; high/critical: ' + relevant.length);
} catch {
  console.error('AUDIT_EVIDENCE_INVALID: npm audit evidence missing, failed or inconsistent');
  process.exitCode = 2;
}

// Gera resumo markdown das vulnerabilidades HIGH/CRITICAL do npm audit.
// Uso: node scripts/ci-audit-summary.mjs <arquivo-json> <arquivo-saida-md>
// Sai sem criar arquivo quando não há vulnerabilidades relevantes.
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('uso: node scripts/ci-audit-summary.mjs <json> <saida.md>');
  process.exit(2);
}

let report = {};
try {
  report = JSON.parse(readFileSync(input, 'utf8'));
} catch {
  report = { error: 'relatório de auditoria inválido ou indisponível' };
}

const vulns = (report.vulnerabilities && Object.values(report.vulnerabilities)) || [];
const relevant = vulns.filter(
  (v) => v && (v.severity === 'high' || v.severity === 'critical'),
);

if (relevant.length === 0) process.exit(0);

const lines = ['## Auditoria semanal de dependências (npm audit)', ''];
lines.push(
  `${relevant.length} vulnerabilidade(s) HIGH/CRITICAL de ${report.metadata?.vulnerabilities?.total ?? '?'} no total:`,
  '',
);
for (const v of relevant) {
  const via = Array.isArray(v.via)
    ? v.via
        .map((x) =>
          typeof x === 'string'
            ? x
            : x && x.title
              ? `${x.title} (${x.url ?? 'sem url'})`
              : 'via transitiva',
        )
        .join('; ')
    : 'via transitiva';
  lines.push(`- **${v.name}** (${v.severity}): ${via}`);
}
lines.push(
  '',
  'Corrigir com upgrade das dependências diretas/transitivas e revalidar o gate `npm audit --audit-level=high` no CI.',
);
writeFileSync(output, lines.join('\n'), 'utf8');

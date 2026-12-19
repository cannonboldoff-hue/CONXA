/** One line for one case, from its spawnSync result. PASS only with a printed verdict AND exit code 0. */
export function verdictLine(id, { status, stdout, stderr }) {
  // W8 prints itself as W8b.
  const line = (stdout || "").split(/\r?\n/).reverse().find((l) => new RegExp(`^${id}[a-z]? (PASS|FAIL|BLOCKED|PARTIAL) `).test(l));
  if (!line) return `${id} FAIL no verdict (exit ${status}): ${(stderr || "").match(/^\w*Error.*$/m)?.[0] || "did not start"}`;
  if (status !== 0 && / PASS /.test(line)) return `${id} FAIL exit ${status} after printing: ${line}`;
  return line;
}

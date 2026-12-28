import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";

export async function assertAccessibility(page, label) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const violations = result.violations.map(({ id, impact, nodes }) => ({ id, impact, targets: nodes.map(node => node.target) }));
  assert.deepEqual(violations, [], `Automated accessibility failures: ${label}`);
  console.log(`Automated accessibility passed: ${label}`);
}

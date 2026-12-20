import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const claimApi = read('api/rewards/claim.ts');
const progressApi = read('api/rewards/progress.ts');
const app = read('index.tsx');
const productionAdapter = read('lib/economy.ts');
const adapter = read('lib/economyAdapter.ts');
const proofPanel = read('components/StoreVisitProofPanel.tsx');
const packageJson = read('package.json');

// Existing stamp endpoints remain operational until proof issuance is deployed.
for (const source of [claimApi, progressApi]) {
  assert.doesNotMatch(source, /adjust_points|manage_user_points|economy_apply|points_delta/);
}
assert.match(app, /VITE_STORE_VISIT_PROOF === 'true'/);
assert.match(app, /<StoreVisitProofPanel/);
assert.match(productionAdapter, /createEconomyAdapter/,
  'Map production client does not use the tested Economy adapter');
assert.match(adapter, /issue_store_visit_proof/);
assert.match(adapter, /claim_store_visit_proof/);
assert.match(adapter, /xlqwfaailjyvsycjnzkz/);
assert.match(adapter, /AbortController/);
assert.match(adapter, /parseStoreVisitIssueData/);
assert.match(adapter, /parseStoreVisitClaimData/);
assert.doesNotMatch(adapter, /p_(?:amount|points|reward_points|points_delta)\s*:/,
  'Map client can submit an economic amount');
assert.match(proofPanel, /正式印章仍需店員短效憑證/,
  'Map does not label GPS as an auxiliary-only signal');
assert.match(proofPanel, /claimStoreVisitProof/);
assert.match(proofPanel, /issueStoreVisitProof/);
assert.match(proofPanel, /disabled=\{claiming\}/,
  'Map allows the submitted proof to change while a claim is active');
assert.match(proofPanel, /claimAttemptId/,
  'Map does not ignore stale claim responses');
assert.match(proofPanel, /createInFlightLatch/,
  'Map proof actions do not synchronously reject double entry');
assert.match(proofPanel, /markEventOnce/,
  'Map can emit duplicate client events for an idempotent server result');
assert.doesNotMatch(proofPanel, /all:\s*['"]unset['"]/,
  'Map removes the credential copy button focus affordance');
console.log('Map Economy v2 static authority checks passed');

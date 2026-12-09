import assert from 'node:assert/strict';
import test from 'node:test';
import { getCampaignGoalUpdateError } from './repository.ts';

test('campaign metadata edits are allowed when the existing target is below raised funds', () => {
  assert.equal(
    getCampaignGoalUpdateError({
      currentGoal: 4500,
      nextGoal: 4500,
      minimumGoal: 342000,
    }),
    null
  );
});

test('campaign goal changes cannot go below raised or reserved funds', () => {
  assert.equal(
    getCampaignGoalUpdateError({
      currentGoal: 450000,
      nextGoal: 4500,
      minimumGoal: 342000,
    }),
    'The target cannot be below the ₹3,42,000 already raised or reserved.'
  );
  assert.equal(
    getCampaignGoalUpdateError({
      currentGoal: 450000,
      nextGoal: 342000,
      minimumGoal: 342000,
    }),
    null
  );
});

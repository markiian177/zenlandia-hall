import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_REGIME,
  RESISTANCE_MAX,
  RegimeTransitionError,
  electionBlock,
  electionsAllowed,
  legislatureActive,
  regimeMood,
  resistanceStage,
  transition,
} from '../src/engine/index.ts';

test('початковий стан: мирна демократія, вибори дозволені', () => {
  assert.equal(electionsAllowed(INITIAL_REGIME), true);
  assert.equal(electionBlock(INITIAL_REGIME), null);
  assert.equal(legislatureActive(INITIAL_REGIME), true);
  assert.equal(regimeMood(INITIAL_REGIME.regime, INITIAL_REGIME.security), 'democracy');
});

test('надзвичайний і воєнний стан призупиняють вибори, мир їх відновлює', () => {
  const emergency = transition(INITIAL_REGIME, { type: 'set_security', to: 'emergency' });
  assert.deepEqual(emergency.effects, ['elections_suspended']);
  assert.equal(electionBlock(emergency.state), 'security');
  const martial = transition(emergency.state, { type: 'set_security', to: 'martial' });
  assert.deepEqual(martial.effects, []);
  assert.equal(regimeMood(martial.state.regime, martial.state.security), 'martial');
  const peace = transition(martial.state, { type: 'set_security', to: 'peace' });
  assert.deepEqual(peace.effects, ['elections_resumed']);
  assert.throws(() => transition(INITIAL_REGIME, { type: 'set_security', to: 'peace' }), RegimeTransitionError);
});

test('захоплення влади розпускає парламент, скасовує вибори й обнуляє опір', () => {
  const seized = transition(INITIAL_REGIME, { type: 'seize_power', leaderId: 'yanuk', rulingPartyId: 'united_republic' });
  assert.deepEqual(seized.effects, ['elections_suspended', 'legislature_dissolved']);
  assert.equal(seized.state.regime, 'authoritarian');
  assert.equal(seized.state.leaderId, 'yanuk');
  assert.equal(electionBlock(seized.state), 'authoritarian');
  assert.equal(legislatureActive(seized.state), false);
  assert.equal(regimeMood(seized.state.regime, seized.state.security), 'authoritarian');
  assert.throws(() => transition(seized.state, { type: 'seize_power', leaderId: 'x', rulingPartyId: 'y' }), RegimeTransitionError);
  assert.throws(() => transition(INITIAL_REGIME, { type: 'seize_power', leaderId: '', rulingPartyId: 'y' }), RegimeTransitionError);
});

test('якщо вибори вже призупинено воєнним станом, диктатура не дублює наслідок', () => {
  const martial = transition(INITIAL_REGIME, { type: 'set_security', to: 'martial' }).state;
  const seized = transition(martial, { type: 'seize_power', leaderId: 'a', rulingPartyId: 'b' });
  assert.deepEqual(seized.effects, ['legislature_dissolved']);
  const restored = transition(seized.state, { type: 'restore_democracy' });
  assert.deepEqual(restored.effects, ['legislature_restored']);
  assert.equal(restored.state.security, 'martial');
  assert.equal(electionsAllowed(restored.state), false);
});

test('опір росте й спадає в межах 0–100 і сигналізує про поріг повстання', () => {
  const seized = transition(INITIAL_REGIME, { type: 'seize_power', leaderId: 'a', rulingPartyId: 'b' }).state;
  const grown = transition(seized, { type: 'resistance_grows', amount: 70 });
  assert.equal(grown.state.resistance, 70);
  assert.deepEqual(grown.effects, []);
  const top = transition(grown.state, { type: 'resistance_grows', amount: 500 });
  assert.equal(top.state.resistance, RESISTANCE_MAX);
  assert.deepEqual(top.effects, ['uprising_threshold_reached']);
  assert.deepEqual(transition(top.state, { type: 'resistance_grows', amount: 5 }).effects, []);
  assert.equal(transition(top.state, { type: 'resistance_falls', amount: 1000 }).state.resistance, 0);
  assert.throws(() => transition(INITIAL_REGIME, { type: 'resistance_grows', amount: 1 }), RegimeTransitionError);
  assert.throws(() => transition(seized, { type: 'resistance_grows', amount: -1 }), RegimeTransitionError);
  assert.throws(() => transition(seized, { type: 'resistance_falls', amount: Number.NaN }), RegimeTransitionError);
});

test('відновлення демократії очищає диктатора й опір; у демократії це помилка', () => {
  const seized = transition(INITIAL_REGIME, { type: 'seize_power', leaderId: 'a', rulingPartyId: 'b' }).state;
  const grown = transition(seized, { type: 'resistance_grows', amount: 40 }).state;
  const restored = transition(grown, { type: 'restore_democracy' });
  assert.equal(restored.state.leaderId, null);
  assert.equal(restored.state.rulingPartyId, null);
  assert.equal(restored.state.resistance, 0);
  assert.deepEqual(restored.effects, ['elections_resumed', 'legislature_restored']);
  assert.throws(() => transition(INITIAL_REGIME, { type: 'restore_democracy' }), RegimeTransitionError);
});

test('стадії опору', () => {
  assert.equal(resistanceStage(0), 'calm');
  assert.equal(resistanceStage(32.9), 'calm');
  assert.equal(resistanceStage(33), 'unrest');
  assert.equal(resistanceStage(66), 'strikes');
  assert.equal(resistanceStage(100), 'revolt');
});

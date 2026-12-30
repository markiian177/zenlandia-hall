// Запуск вручну: node scripts/simulate.ts [сід]
// Проганяє парламентські, сенатські й президентські вибори на стандартному сценарії та друкує підсумок.
import { readFileSync } from 'node:fs';
import { defaultCandidates, qualifiedMajority, randomSeed, runParliamentElection, runPresidentialElection, runSenateElection, simpleMajority } from '../src/engine/index.ts';
import { seedToDomain } from '../src/lib/seed/to-domain.ts';
import type { SeedWorld } from '../src/lib/seed/seed-types.ts';

const seed = JSON.parse(readFileSync(new URL('../src/lib/seed/zenlandia.seed.json', import.meta.url), 'utf8')) as SeedWorld;
const world = seedToDomain(seed);
const electionSeed = process.argv[2] ? Number(process.argv[2]) : randomSeed();
const name = (id: string): string => world.parties.find((party) => party.id === id)?.name ?? world.people.find((person) => person.id === id)?.name ?? id;
const pad = (text: string, width: number): string => (text.length >= width ? text : text + ' '.repeat(width - text.length));

console.log(`Сід виборів: ${electionSeed}\n`);

const parliament = runParliamentElection({
  seed: electionSeed,
  regions: world.regions,
  parties: world.parties,
  rules: { threshold: seed.rules.electionThreshold, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' },
});
console.log(`ПАЛАТА: ${parliament.totalSeats} місць, більшість ${simpleMajority(parliament.totalSeats)}, кваліфікована ${qualifiedMajority(parliament.totalSeats)}, явка ${(parliament.national.turnout * 100).toFixed(1)}%`);
for (const partyId of parliament.partyOrder) {
  console.log(`  ${pad(name(partyId), 34)} ${String(parliament.national.seats[partyId]).padStart(4)} місць  ${(parliament.national.shares[partyId] ?? 0).toFixed(1).padStart(5)}% голосів`);
}

const senate = runSenateElection({ seed: electionSeed, regions: world.regions, parties: world.parties });
console.log(`\nСЕНАТ: ${senate.totalSeats} місць, розділених регіонів: ${senate.regions.filter((region) => region.split).length}`);
for (const partyId of senate.partyOrder) console.log(`  ${pad(name(partyId), 34)} ${String(senate.seats[partyId]).padStart(4)}`);

const president = runPresidentialElection({ seed: electionSeed, regions: world.regions, candidates: defaultCandidates(world.parties, world.people) });
console.log(`\nПРЕЗИДЕНТ: переможець ${name(president.winnerId)}, турів: ${president.rounds.length}`);
for (const round of president.rounds) {
  const line = round.candidateIds.map((id) => `${name(id)} ${(round.shares[id] ?? 0).toFixed(1)}%`).join(', ');
  console.log(`  Тур ${round.round} (явка ${(round.turnout * 100).toFixed(1)}%): ${line}`);
}

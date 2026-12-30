import { ulid } from '../lib/ids.ts';
import { ArchiveService } from './archive.ts';
import { CalendarService } from './calendar.ts';
import { ElectionStore } from './election-store.ts';
import { GeometryService } from './geometry.ts';
import { GovernmentService } from './government.ts';
import { IntegrityService } from './integrity.ts';
import { Journal } from './journal.ts';
import type { DbPort, ServiceContext } from './port.ts';
import { RegistryService } from './registry.ts';
import { SettingsStore } from './settings.ts';
import { VoteStore } from './vote-store.ts';
import { WorldStateService } from './world-state.ts';

export * from './archive.ts';
export * from './backup-scheduler.ts';
export * from './calendar.ts';
export * from './election-store.ts';
export * from './geometry.ts';
export * from './government.ts';
export * from './integrity.ts';
export * from './journal.ts';
export * from './port.ts';
export * from './registry.ts';
export * from './scenario.ts';
export * from './settings.ts';
export * from './vote-store.ts';
export * from './world-state.ts';

export interface Services {
  journal: Journal;
  elections: ElectionStore;
  state: WorldStateService;
  integrity: IntegrityService;
  geometry: GeometryService;
  settings: SettingsStore;
  government: GovernmentService;
  votes: VoteStore;
  registry: RegistryService;
  archive: ArchiveService;
  calendar: CalendarService;
}

export function defaultContext(db: DbPort): ServiceContext {
  return { db, now: () => Date.now(), newId: (nowMs) => ulid(nowMs) };
}

/** Збирає всі сервіси над однією базою світу й одним журналом дій. */
export function createServices(ctx: ServiceContext): Services {
  const journal = new Journal(ctx.db, ctx.now);
  return {
    journal,
    elections: new ElectionStore(ctx, journal),
    state: new WorldStateService(ctx, journal),
    integrity: new IntegrityService(ctx, journal),
    geometry: new GeometryService(ctx),
    settings: new SettingsStore(ctx),
    government: new GovernmentService(ctx, journal),
    votes: new VoteStore(ctx, journal),
    registry: new RegistryService(ctx, journal),
    archive: new ArchiveService(ctx, journal),
    calendar: new CalendarService(ctx, journal),
  };
}

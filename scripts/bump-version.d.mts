export function normalizeVersion(input: unknown): string;
export function bumpPackageJson(content: string, nextVersion: string): string;
export function bumpTauriConf(content: string, nextVersion: string): string;
export function bumpCargoToml(content: string, nextVersion: string): string;
export function bumpVersionInDir(rootDir: string, rawVersion: string): { version: string; files: string[] };

export type ReleaseTarget = 'chrome' | 'firefox';

export const REQUIRED_LOCALES: readonly string[];
export const REQUIRED_LICENSES: readonly string[];
export const REQUIRED_ICONS: readonly string[];
export const EXPECTED_HOST_PERMISSIONS: readonly string[];

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

export interface Sha256SumEntry {
  filename: string;
  sha256: string;
}

export interface VerifyBuildResult {
  ok: boolean;
  errors: string[];
  files: string[];
  manifest?: Record<string, unknown>;
}

export interface TargetVerification extends VerifyBuildResult {
  target: ReleaseTarget;
  buildDir: string;
}

export interface ReleaseArchiveInfo {
  target: ReleaseTarget;
  filename: string;
  path: string;
  bytes: number;
  sha256: string;
  fileCount: number;
}

export interface PackageReleaseOptions {
  rootDir: string;
  targets?: ReleaseTarget[];
  version?: string;
  outDir?: string;
  verifyOnly?: boolean;
}

export interface PackageReleaseResult {
  version: string;
  outDir: string;
  verifications: TargetVerification[];
  archives: ReleaseArchiveInfo[];
  checksumsPath: string | null;
  checksums: string;
}

export function crc32(data: Uint8Array): number;
export function createZipBuffer(entries: ZipEntryInput[]): Buffer;
export function listFilesRecursive(rootDir: string): Promise<string[]>;
export function sha256Hex(data: Uint8Array | string): string;
export function formatSha256Sums(entries: Sha256SumEntry[]): string;
export function verifyBuildDir(target: ReleaseTarget, buildDir: string): Promise<VerifyBuildResult>;
export function packageReleaseTargets(options: PackageReleaseOptions): Promise<PackageReleaseResult>;

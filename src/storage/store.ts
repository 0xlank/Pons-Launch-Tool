import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Hex } from 'viem';
import {
  createDefaultMontraSettings,
  createDefaultUserSettings,
  createEmptyTokenDraft,
  createEmptyTokenSocials,
} from '../config/defaults.js';
import type {
  AuthorizedUserEntry,
  BotStoreData,
  EnvBootstrapDefaults,
  LaunchpadId,
  MontraSettings,
  PartialDecryptedWallets,
  TokenDraft,
  TokenPreset,
  UserProfile,
  UserSettings,
} from '../types/domain.js';
import { assertStrongEncryptionKey, decryptSecret, encryptSecret } from './crypto.js';

export const MAX_PRESETS_PER_USER = 20;
export const SHARED_PROFILE_KEY = 'shared';
const SHARED_PROFILE_ID = 0;
const WINDOWS_RETRYABLE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_MAX_ATTEMPTS = 5;

export class StoreAuthorizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreAuthorizationError';
  }
}

export interface BotStoreOptions {
  filePath: string;
  encryptionKey: string;
  ownerIds: Iterable<number>;
  initialAllowedIds?: Iterable<number>;
  bootstrapDefaults?: EnvBootstrapDefaults;
}

type SecretFieldName =
  | 'sponsorPk'
  | 'targetPk'
  | 'pinataJwt'
  | 'montraSponsorPk'
  | 'montraTargetPk';

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

function utcNow(): string {
  return new Date().toISOString();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSharedSecretAad(field: SecretFieldName): string {
  return `v1:${SHARED_PROFILE_KEY}:${field}`;
}

function buildLegacyUserSecretAad(legacyUserId: number, field: SecretFieldName): string {
  return `v1:${legacyUserId}:${field}`;
}

export class BotStore {
  private readonly filePath: string;
  private readonly encryptionKey: string;
  private readonly ownerIds: Set<number>;
  private readonly initialAllowedIds: Set<number>;
  private readonly bootstrapDefaults?: EnvBootstrapDefaults;

  private data: BotStoreData = {
    version: 1,
    authorizedUsers: [],
    users: {},
  };

  private initialized = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: BotStoreOptions) {
    this.filePath = options.filePath;
    this.encryptionKey = assertStrongEncryptionKey(options.encryptionKey);
    this.ownerIds = new Set<number>(options.ownerIds);
    this.initialAllowedIds = new Set<number>(options.initialAllowedIds ?? []);
    this.bootstrapDefaults = options.bootstrapDefaults;

    if (this.ownerIds.size === 0) {
      throw new Error('BotStore requires at least one root owner ID');
    }
  }

  private normalizeLoadedProfile(
    rawProfile: Partial<UserProfile> | undefined,
    userId = SHARED_PROFILE_ID,
  ): UserProfile {
    const defaults = createDefaultUserSettings(this.bootstrapDefaults);
    const montraDefaults = createDefaultMontraSettings(this.bootstrapDefaults);
    const emptyDraft = createEmptyTokenDraft();
    const rawSettings = rawProfile?.settings;
    const rawMontraSettings = rawProfile?.montraSettings;
    const rawDraft = rawProfile?.tokenDraft;
    const now = utcNow();

    const normalizedPresets: TokenPreset[] = Array.isArray(rawProfile?.presets)
      ? rawProfile.presets
          .filter((p) => p && typeof p.id === 'string' && typeof p.label === 'string')
          .slice(0, MAX_PRESETS_PER_USER)
          .map((p) => ({
            id: p.id,
            label: p.label,
            createdAt: typeof p.createdAt === 'string' ? p.createdAt : now,
            updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : now,
            draft: {
              ...emptyDraft,
              ...(p.draft ?? {}),
              socials: {
                ...createEmptyTokenSocials(),
                ...(p.draft?.socials ?? {}),
              },
            },
          }))
      : [];

    const activeLaunchpad: LaunchpadId =
      rawProfile?.activeLaunchpad === 'montra' ? 'montra' : 'pons';

    return {
      userId,
      createdAt: typeof rawProfile?.createdAt === 'string' ? rawProfile.createdAt : now,
      updatedAt: typeof rawProfile?.updatedAt === 'string' ? rawProfile.updatedAt : now,
      activeLaunchpad,
      settings: {
        network: { ...defaults.network, ...(rawSettings?.network ?? {}) },
        contract: { ...defaults.contract, ...(rawSettings?.contract ?? {}) },
        fee: { ...defaults.fee, ...(rawSettings?.fee ?? {}) },
        execution: { ...defaults.execution, ...(rawSettings?.execution ?? {}) },
        ipfs: { ...defaults.ipfs, ...(rawSettings?.ipfs ?? {}) },
      },
      wallets: {
        ...(typeof rawProfile?.wallets?.sponsorPkEnc === 'string'
          ? { sponsorPkEnc: rawProfile.wallets.sponsorPkEnc }
          : {}),
        ...(typeof rawProfile?.wallets?.targetPkEnc === 'string'
          ? { targetPkEnc: rawProfile.wallets.targetPkEnc }
          : {}),
      },
      montraSettings: {
        network: { ...montraDefaults.network, ...(rawMontraSettings?.network ?? {}) },
        hyperEvm: { ...montraDefaults.hyperEvm, ...(rawMontraSettings?.hyperEvm ?? {}) },
        contract: { ...montraDefaults.contract, ...(rawMontraSettings?.contract ?? {}) },
        pool: { ...montraDefaults.pool, ...(rawMontraSettings?.pool ?? {}) },
        fee: { ...montraDefaults.fee, ...(rawMontraSettings?.fee ?? {}) },
        execution: { ...montraDefaults.execution, ...(rawMontraSettings?.execution ?? {}) },
      },
      montraWallets: {
        ...(typeof rawProfile?.montraWallets?.sponsorPkEnc === 'string'
          ? { sponsorPkEnc: rawProfile.montraWallets.sponsorPkEnc }
          : {}),
        ...(typeof rawProfile?.montraWallets?.targetPkEnc === 'string'
          ? { targetPkEnc: rawProfile.montraWallets.targetPkEnc }
          : {}),
      },
      tokenDraft: {
        ...emptyDraft,
        ...(rawDraft ?? {}),
        socials: {
          ...createEmptyTokenSocials(),
          ...(rawDraft?.socials ?? {}),
        },
      },
      presets: normalizedPresets,
    };
  }

  private reencryptLegacySecret(
    ciphertext: string,
    legacyUserId: number,
    field: SecretFieldName,
  ): string {
    // Already encrypted with shared AAD?
    try {
      decryptSecret(ciphertext, this.encryptionKey, buildSharedSecretAad(field));
      return ciphertext;
    } catch {
      // Try legacy per-user AAD or pre-AAD v1 payload
    }

    let plaintext: string;
    try {
      plaintext = decryptSecret(
        ciphertext,
        this.encryptionKey,
        buildLegacyUserSecretAad(legacyUserId, field),
      );
    } catch {
      plaintext = decryptSecret(ciphertext, this.encryptionKey);
    }

    return encryptSecret(plaintext, this.encryptionKey, buildSharedSecretAad(field));
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }

    await this.enqueueWrite(async () => {
      if (this.initialized) {
        return;
      }

      try {
        const raw = await readFile(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<BotStoreData>;
        const rawUsers = parsed.users && typeof parsed.users === 'object' ? parsed.users : {};
        let needsPersist = false;
        let sharedProfile: UserProfile;

        if (rawUsers[SHARED_PROFILE_KEY]) {
          sharedProfile = this.normalizeLoadedProfile(
            rawUsers[SHARED_PROFILE_KEY],
            SHARED_PROFILE_ID,
          );
        } else {
          // Seamless automatic migration from legacy per-user profile (prioritize root owner)
          let sourceKey: string | undefined;
          for (const ownerId of this.listOwnerIds()) {
            const key = String(ownerId);
            if (rawUsers[key]) {
              sourceKey = key;
              break;
            }
          }
          if (!sourceKey) {
            sourceKey = Object.keys(rawUsers)[0];
          }

          if (sourceKey && rawUsers[sourceKey]) {
            const legacyRaw = rawUsers[sourceKey];
            const legacyUserId =
              typeof legacyRaw.userId === 'number' && Number.isSafeInteger(legacyRaw.userId)
                ? legacyRaw.userId
                : Number(sourceKey);

            sharedProfile = this.normalizeLoadedProfile(legacyRaw, SHARED_PROFILE_ID);

            if (Number.isSafeInteger(legacyUserId) && legacyUserId > 0) {
              if (sharedProfile.wallets.sponsorPkEnc) {
                sharedProfile.wallets.sponsorPkEnc = this.reencryptLegacySecret(
                  sharedProfile.wallets.sponsorPkEnc,
                  legacyUserId,
                  'sponsorPk',
                );
              }
              if (sharedProfile.wallets.targetPkEnc) {
                sharedProfile.wallets.targetPkEnc = this.reencryptLegacySecret(
                  sharedProfile.wallets.targetPkEnc,
                  legacyUserId,
                  'targetPk',
                );
              }
              if (sharedProfile.settings.ipfs.pinataJwtEnc) {
                sharedProfile.settings.ipfs.pinataJwtEnc = this.reencryptLegacySecret(
                  sharedProfile.settings.ipfs.pinataJwtEnc,
                  legacyUserId,
                  'pinataJwt',
                );
              }
            }

            sharedProfile.updatedAt = utcNow();
            needsPersist = true;
          } else {
            sharedProfile = this.normalizeLoadedProfile(undefined, SHARED_PROFILE_ID);
          }
        }

        const loadedData: BotStoreData = {
          version: 1,
          authorizedUsers: Array.isArray(parsed.authorizedUsers)
            ? parsed.authorizedUsers.filter(
                (entry) =>
                  typeof entry?.userId === 'number' &&
                  Number.isSafeInteger(entry.userId) &&
                  entry.userId > 0 &&
                  !this.ownerIds.has(entry.userId),
              )
            : [],
          users: {
            [SHARED_PROFILE_KEY]: sharedProfile,
          },
        };

        if (needsPersist) {
          await this.persistDataUnsafe(loadedData);
        }
        this.data = loadedData;
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code !== 'ENOENT') {
          throw err;
        }

        const now = utcNow();
        const primaryOwner = this.listOwnerIds()[0];
        const initialEntries: AuthorizedUserEntry[] = [];

        for (const allowedId of this.initialAllowedIds) {
          if (this.ownerIds.has(allowedId)) {
            continue;
          }
          initialEntries.push({
            userId: allowedId,
            label: 'Env Bootstrap',
            addedBy: primaryOwner,
            addedAt: now,
          });
        }

        const initialData: BotStoreData = {
          version: 1,
          authorizedUsers: initialEntries,
          users: {
            [SHARED_PROFILE_KEY]: this.normalizeLoadedProfile(undefined, SHARED_PROFILE_ID),
          },
        };

        await this.persistDataUnsafe(initialData);
        this.data = initialData;
      }

      this.initialized = true;
    });
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async persistDataUnsafe(snapshot: BotStoreData): Promise<void> {
    const dir = dirname(this.filePath);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;

    let renamed = false;
    try {
      const handle = await open(tmpPath, 'w', 0o600);
      try {
        await handle.writeFile(serialized, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }

      for (let attempt = 1; attempt <= RENAME_MAX_ATTEMPTS; attempt += 1) {
        try {
          await rename(tmpPath, this.filePath);
          renamed = true;
          break;
        } catch (err: unknown) {
          const code = (err as NodeJS.ErrnoException | undefined)?.code;
          if (code && WINDOWS_RETRYABLE_CODES.has(code) && attempt < RENAME_MAX_ATTEMPTS) {
            await sleep(25 * attempt);
            continue;
          }
          throw err;
        }
      }
    } finally {
      if (!renamed) {
        await unlink(tmpPath).catch(() => undefined);
      }
    }
  }

  /**
   * Copy-on-write mutation helper: clones state, applies mutation to clone,
   * durably persists to disk first, and only commits to RAM upon success.
   */
  private async mutateAndPersist<T>(
    mutator: (nextData: BotStoreData) => { result: T; changed: boolean },
  ): Promise<T> {
    return this.enqueueWrite(async () => {
      const nextData = deepClone(this.data);
      const { result, changed } = mutator(nextData);
      if (changed) {
        await this.persistDataUnsafe(nextData);
        this.data = nextData;
      }
      return result;
    });
  }

  private assertOwner(actorId: number): void {
    if (!this.isOwner(actorId)) {
      throw new StoreAuthorizationError(`User ${actorId} is not a root owner`);
    }
  }

  private getOrCreateSharedProfileIn(data: BotStoreData): { profile: UserProfile; created: boolean } {
    const existing = data.users[SHARED_PROFILE_KEY];
    if (existing) {
      return { profile: existing, created: false };
    }

    const fresh = this.normalizeLoadedProfile(undefined, SHARED_PROFILE_ID);
    data.users[SHARED_PROFILE_KEY] = fresh;
    return { profile: fresh, created: true };
  }

  // ---------------------------------------------------------------------------
  // Access Control (Root Owners + Dynamic Authorized Users)
  // ---------------------------------------------------------------------------

  isOwner(userId: number): boolean {
    return this.ownerIds.has(userId);
  }

  isAuthorized(userId: number): boolean {
    if (this.ownerIds.has(userId)) {
      return true;
    }
    return this.data.authorizedUsers.some((entry) => entry.userId === userId);
  }

  listOwnerIds(): number[] {
    return Array.from(this.ownerIds).sort((a, b) => a - b);
  }

  listAuthorizedUsers(): AuthorizedUserEntry[] {
    return deepClone(this.data.authorizedUsers);
  }

  async addAuthorizedUser(
    ownerId: number,
    targetId: number,
    label?: string,
  ): Promise<AuthorizedUserEntry> {
    this.assertOwner(ownerId);

    if (!Number.isSafeInteger(targetId) || targetId <= 0) {
      throw new Error('Target Telegram user ID must be a positive safe integer');
    }
    if (this.ownerIds.has(targetId)) {
      throw new Error('Target user is already an immutable root owner');
    }

    return this.mutateAndPersist((nextData) => {
      const normalizedLabel = label?.trim() ? label.trim().slice(0, 64) : undefined;
      const existing = nextData.authorizedUsers.find((entry) => entry.userId === targetId);
      if (existing) {
        if (normalizedLabel !== undefined) {
          existing.label = normalizedLabel;
        }
        return { result: deepClone(existing), changed: true };
      }

      const entry: AuthorizedUserEntry = {
        userId: targetId,
        ...(normalizedLabel ? { label: normalizedLabel } : {}),
        addedBy: ownerId,
        addedAt: utcNow(),
      };
      nextData.authorizedUsers.push(entry);
      return { result: deepClone(entry), changed: true };
    });
  }

  async removeAuthorizedUser(ownerId: number, targetId: number): Promise<boolean> {
    this.assertOwner(ownerId);

    if (this.ownerIds.has(targetId)) {
      throw new StoreAuthorizationError('Root owners are immutable and cannot be removed');
    }

    return this.mutateAndPersist((nextData) => {
      const before = nextData.authorizedUsers.length;
      nextData.authorizedUsers = nextData.authorizedUsers.filter(
        (entry) => entry.userId !== targetId,
      );
      const removed = nextData.authorizedUsers.length < before;
      return { result: removed, changed: removed };
    });
  }

  async clearAuthorizedUsersWithIds(ownerId: number): Promise<number[]> {
    this.assertOwner(ownerId);

    return this.mutateAndPersist((nextData) => {
      const removedIds = nextData.authorizedUsers.map((entry) => entry.userId);
      if (removedIds.length === 0) {
        return { result: [], changed: false };
      }
      nextData.authorizedUsers = [];
      return { result: removedIds, changed: true };
    });
  }

  async clearAuthorizedUsers(ownerId: number): Promise<number> {
    const removedIds = await this.clearAuthorizedUsersWithIds(ownerId);
    return removedIds.length;
  }

  // ---------------------------------------------------------------------------
  // Shared Workspace State (Settings, Encrypted Secrets, Drafts, and Presets)
  // ---------------------------------------------------------------------------

  getUserProfile(_userId: number): UserProfile {
    const existing = this.data.users[SHARED_PROFILE_KEY];
    if (existing) {
      return deepClone(existing);
    }

    return this.normalizeLoadedProfile(undefined, SHARED_PROFILE_ID);
  }

  async ensureUserProfile(_userId: number): Promise<UserProfile> {
    return this.mutateAndPersist((nextData) => {
      const { profile, created } = this.getOrCreateSharedProfileIn(nextData);
      return { result: deepClone(profile), changed: created };
    });
  }

  async updateUserSettings(
    _userId: number,
    updater: (settings: UserSettings) => UserSettings | void,
  ): Promise<UserSettings> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      const working = deepClone(profile.settings);
      const updated = updater(working) ?? working;
      profile.settings = updated;
      profile.updatedAt = utcNow();
      return { result: deepClone(profile.settings), changed: true };
    });
  }

  async setSponsorPrivateKey(_userId: number, privateKey: Hex): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      profile.wallets.sponsorPkEnc = encryptSecret(
        privateKey,
        this.encryptionKey,
        buildSharedSecretAad('sponsorPk'),
      );
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async clearSponsorPrivateKey(_userId: number): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      delete profile.wallets.sponsorPkEnc;
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async setTargetPrivateKey(_userId: number, privateKey: Hex): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      profile.wallets.targetPkEnc = encryptSecret(
        privateKey,
        this.encryptionKey,
        buildSharedSecretAad('targetPk'),
      );
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async clearTargetPrivateKey(_userId: number): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      delete profile.wallets.targetPkEnc;
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async clearAllWallets(_userId: number): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      delete profile.wallets.sponsorPkEnc;
      delete profile.wallets.targetPkEnc;
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  getDecryptedWallets(_userId: number): PartialDecryptedWallets {
    const profile = this.data.users[SHARED_PROFILE_KEY];
    if (!profile) {
      return {};
    }

    const result: PartialDecryptedWallets = {};
    if (profile.wallets.sponsorPkEnc) {
      result.sponsorPk = decryptSecret(
        profile.wallets.sponsorPkEnc,
        this.encryptionKey,
        buildSharedSecretAad('sponsorPk'),
      ) as Hex;
    }
    if (profile.wallets.targetPkEnc) {
      result.targetPk = decryptSecret(
        profile.wallets.targetPkEnc,
        this.encryptionKey,
        buildSharedSecretAad('targetPk'),
      ) as Hex;
    }
    return result;
  }

  async setPinataJwt(_userId: number, jwt: string): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      profile.settings.ipfs.pinataJwtEnc = encryptSecret(
        jwt.trim(),
        this.encryptionKey,
        buildSharedSecretAad('pinataJwt'),
      );
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async clearPinataJwt(_userId: number): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      delete profile.settings.ipfs.pinataJwtEnc;
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  getDecryptedPinataJwt(_userId: number): string | undefined {
    const profile = this.data.users[SHARED_PROFILE_KEY];
    const enc = profile?.settings.ipfs.pinataJwtEnc;
    if (!enc) {
      return undefined;
    }
    return decryptSecret(enc, this.encryptionKey, buildSharedSecretAad('pinataJwt'));
  }

  async updateTokenDraft(
    _userId: number,
    updater: (draft: TokenDraft) => TokenDraft | void,
  ): Promise<TokenDraft> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      const working = deepClone(profile.tokenDraft);
      const updated = updater(working) ?? working;
      profile.tokenDraft = updated;
      profile.updatedAt = utcNow();
      return { result: deepClone(profile.tokenDraft), changed: true };
    });
  }

  async clearTokenDraft(_userId: number): Promise<TokenDraft> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      profile.tokenDraft = createEmptyTokenDraft();
      profile.updatedAt = utcNow();
      return { result: deepClone(profile.tokenDraft), changed: true };
    });
  }

  listPresets(_userId: number): TokenPreset[] {
    const profile = this.data.users[SHARED_PROFILE_KEY];
    return profile ? deepClone(profile.presets) : [];
  }

  async savePreset(_userId: number, label: string, draft?: TokenDraft): Promise<TokenPreset> {
    const cleanLabel = label.trim().slice(0, 48);
    if (!cleanLabel) {
      throw new Error('Preset label must not be empty');
    }

    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      const now = utcNow();
      const sourceDraft = deepClone(draft ?? profile.tokenDraft);
      const existing = profile.presets.find(
        (preset) => preset.label.toLowerCase() === cleanLabel.toLowerCase(),
      );

      if (existing) {
        existing.label = cleanLabel;
        existing.draft = sourceDraft;
        existing.updatedAt = now;
        profile.updatedAt = now;
        return { result: deepClone(existing), changed: true };
      }

      if (profile.presets.length >= MAX_PRESETS_PER_USER) {
        throw new Error(`Maximum of ${MAX_PRESETS_PER_USER} saved presets reached. Delete an old preset first.`);
      }

      const preset: TokenPreset = {
        id: randomBytes(4).toString('hex'),
        label: cleanLabel,
        createdAt: now,
        updatedAt: now,
        draft: sourceDraft,
      };
      profile.presets.push(preset);
      profile.updatedAt = now;
      return { result: deepClone(preset), changed: true };
    });
  }

  async loadPresetToDraft(_userId: number, presetId: string): Promise<TokenDraft> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      const preset = profile.presets.find((item) => item.id === presetId);
      if (!preset) {
        throw new Error(`Preset "${presetId}" not found`);
      }

      profile.tokenDraft = deepClone(preset.draft);
      profile.updatedAt = utcNow();
      return { result: deepClone(profile.tokenDraft), changed: true };
    });
  }

  async deletePreset(_userId: number, presetId: string): Promise<boolean> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      const before = profile.presets.length;
      profile.presets = profile.presets.filter((item) => item.id !== presetId);
      const removed = profile.presets.length < before;
      if (removed) {
        profile.updatedAt = utcNow();
      }
      return { result: removed, changed: removed };
    });
  }

  async setActiveLaunchpad(_userId: number, launchpad: LaunchpadId): Promise<LaunchpadId> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      if (profile.activeLaunchpad === launchpad) {
        return { result: profile.activeLaunchpad, changed: false };
      }
      profile.activeLaunchpad = launchpad;
      profile.updatedAt = utcNow();
      return { result: profile.activeLaunchpad, changed: true };
    });
  }

  async updateMontraSettings(
    _userId: number,
    updater: (settings: MontraSettings) => MontraSettings | void,
  ): Promise<MontraSettings> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      const working = deepClone(profile.montraSettings);
      const updated = updater(working) ?? working;
      profile.montraSettings = updated;
      profile.updatedAt = utcNow();
      return { result: deepClone(profile.montraSettings), changed: true };
    });
  }

  async setMontraSponsorPrivateKey(_userId: number, privateKey: Hex): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      profile.montraWallets.sponsorPkEnc = encryptSecret(
        privateKey,
        this.encryptionKey,
        buildSharedSecretAad('montraSponsorPk'),
      );
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async clearMontraSponsorPrivateKey(_userId: number): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      delete profile.montraWallets.sponsorPkEnc;
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async setMontraTargetPrivateKey(_userId: number, privateKey: Hex): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      profile.montraWallets.targetPkEnc = encryptSecret(
        privateKey,
        this.encryptionKey,
        buildSharedSecretAad('montraTargetPk'),
      );
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async clearMontraTargetPrivateKey(_userId: number): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      delete profile.montraWallets.targetPkEnc;
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  async clearAllMontraWallets(_userId: number): Promise<void> {
    await this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);
      delete profile.montraWallets.sponsorPkEnc;
      delete profile.montraWallets.targetPkEnc;
      profile.updatedAt = utcNow();
      return { result: undefined, changed: true };
    });
  }

  getDecryptedMontraWallets(_userId: number): PartialDecryptedWallets {
    const profile = this.data.users[SHARED_PROFILE_KEY];
    if (!profile) {
      return {};
    }

    const result: PartialDecryptedWallets = {};
    if (profile.montraWallets.sponsorPkEnc) {
      result.sponsorPk = decryptSecret(
        profile.montraWallets.sponsorPkEnc,
        this.encryptionKey,
        buildSharedSecretAad('montraSponsorPk'),
      ) as Hex;
    }
    if (profile.montraWallets.targetPkEnc) {
      result.targetPk = decryptSecret(
        profile.montraWallets.targetPkEnc,
        this.encryptionKey,
        buildSharedSecretAad('montraTargetPk'),
      ) as Hex;
    }
    return result;
  }

  /**
   * Atomically resets sensitive per-launch credentials, creator fee recipient,
   * and active token draft fields while preserving network, contract, funding/tax,
   * execution tuning, IPFS/Pinata settings, saved presets, and root ACL.
   *
   * When scope is 'active' (default), resets only the active launchpad's wallets
   * and creator fee recipient plus the shared token draft.
   * When scope is 'all', resets both Pons and Montra wallets/recipients plus the draft.
   */
  async resetLaunchData(_userId: number, scope: 'active' | 'all' = 'active'): Promise<UserProfile> {
    return this.mutateAndPersist((nextData) => {
      const { profile } = this.getOrCreateSharedProfileIn(nextData);

      const resetPons = scope === 'all' || profile.activeLaunchpad === 'pons';
      const resetMontra = scope === 'all' || profile.activeLaunchpad === 'montra';

      if (resetPons) {
        delete profile.wallets.sponsorPkEnc;
        delete profile.wallets.targetPkEnc;
        profile.settings.fee.creatorFeeRecipient = '';
      }

      if (resetMontra) {
        delete profile.montraWallets.sponsorPkEnc;
        delete profile.montraWallets.targetPkEnc;
        profile.montraSettings.fee.creatorFeeRecipient = '';
      }

      profile.tokenDraft = {
        name: '',
        symbol: '',
        logo: '',
        description: '',
        socials: createEmptyTokenSocials(),
        customSalt: '',
      };

      profile.updatedAt = utcNow();
      return { result: deepClone(profile), changed: true };
    });
  }
}

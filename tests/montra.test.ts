import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { encodeEventTopics, encodeAbiParameters, parseEther, zeroAddress, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { MONTRA_FACTORY_ABI } from '../src/blockchain/montraAbi.js';
import {
  buildMontraLaunchParams,
  decodeNitroL2Batch,
  encodeNitroL2Batch,
  executeMontraLaunch,
  parseMontraSupplyTokens,
  resolveMontraFeeRoute,
  simulateMontraLaunch,
} from '../src/blockchain/montraLauncher.js';
import { getMissingMontraLaunchRequirements } from '../src/bot/handlers/launch.js';
import {
  createDefaultMontraSettings,
  createEmptyTokenDraft,
  MONTRA_HOLDERS_SENTINEL,
} from '../src/config/defaults.js';
import {
  clearMontraConfigCatalogCache,
  fetchMontraConfigCatalog,
  listAntiSnipeWindowsForSelection,
  listFeeTiersForQuote,
  prepareMontraMetadataUri,
  resolveMontraConfigRow,
  uploadImageToMontra,
  type MontraConfigCatalog,
} from '../src/services/montraMetadata.js';
import { encryptSecret } from '../src/storage/crypto.js';
import { BotStore, SHARED_PROFILE_KEY } from '../src/storage/store.js';

// Deterministic Anvil / Hardhat test keys (NEVER real funds)
const SPONSOR_PK: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const TARGET_PK: Hex = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const SPONSOR_PK_2: Hex = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
const TARGET_PK_2: Hex = '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6';
const FEE_RECIPIENT: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const KNTQ_ADDR: Address = '0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0';
const PREDICTED_TOKEN: Address = '0x9999999999999999999999999999999999999999';
const PREDICTED_POOL_ID: Hex = `0x${'ab'.repeat(32)}`;
const FIXED_SALT: Hex = `0x${'12'.repeat(32)}`;
const TEST_ENCRYPTION_KEY = 'unit-test-encryption-key-montra-elysium-v2';

const createdDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'montra-test-'));
  createdDirs.push(dir);
  return dir;
}

const SAMPLE_CATALOG: MontraConfigCatalog = {
  chainId: 99901,
  launchFee: '0',
  launchEnabled: true,
  contracts: {},
  quotes: [
    { address: zeroAddress, symbol: 'HYPE', decimals: 18, native: true, usd: 60, enabled: true },
    { address: KNTQ_ADDR, symbol: 'KNTQ', decimals: 18, native: false, usd: 0.2, enabled: true },
  ],
  configs: [
    {
      id: 0,
      moduleSetId: 0,
      quote: zeroAddress,
      baseSupply: '1000000000000000000000000000',
      tickSpacing: 200,
      startTick: 169800,
      totalFeePips: 10_000,
      totalFeeMinPips: 10_000,
      protocolFeePips: 4_000,
      lpFeePips: 1_000,
      earlyBuyFeeStartPips: 0,
      earlyBuyFeeWindow: 0,
      enabled: true,
      openingUsd: 2670,
    },
    {
      id: 1,
      moduleSetId: 0,
      quote: zeroAddress,
      baseSupply: '1000000000000000000000000000',
      tickSpacing: 200,
      startTick: 169800,
      totalFeePips: 20_000,
      totalFeeMinPips: 11_000,
      protocolFeePips: 4_000,
      lpFeePips: 3_000,
      earlyBuyFeeStartPips: 0,
      earlyBuyFeeWindow: 0,
      enabled: true,
      openingUsd: 2670,
    },
    {
      id: 11,
      moduleSetId: 0,
      quote: zeroAddress,
      baseSupply: '1000000000000000000000000000',
      tickSpacing: 200,
      startTick: 169800,
      totalFeePips: 20_000,
      totalFeeMinPips: 11_000,
      protocolFeePips: 4_000,
      lpFeePips: 3_000,
      earlyBuyFeeStartPips: 990_000,
      earlyBuyFeeWindow: 30,
      enabled: true,
      openingUsd: 2670,
    },
    {
      id: 40,
      moduleSetId: 0,
      quote: KNTQ_ADDR,
      baseSupply: '1000000000000000000000000000',
      tickSpacing: 200,
      startTick: 100000,
      totalFeePips: 30_000,
      totalFeeMinPips: 13_000,
      protocolFeePips: 4_000,
      lpFeePips: 5_000,
      earlyBuyFeeStartPips: 0,
      earlyBuyFeeWindow: 0,
      enabled: true,
      openingUsd: 1680,
    },
  ],
  fetchedAt: Date.now(),
};

function makeValidDraft() {
  return {
    ...createEmptyTokenDraft(),
    name: 'Elysium Test Token',
    symbol: 'ETEST',
    logo: 'https://api.montramarkets.xyz/metadata/logo.png',
    description: 'Unit test token on Elysium',
    socials: {
      twitter: 'https://x.com/test',
      telegram: 'https://t.me/test',
      discord: '',
      website: 'https://example.com',
      github: 'https://github.com/example/test',
    },
    customSalt: FIXED_SALT,
  };
}

describe('Montra Markets (Elysium 99901) Integration Suite', () => {
  after(async () => {
    clearMontraConfigCatalogCache();
    await Promise.all(createdDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  describe('Arbitrum Nitro L2 Batch Encoder (0x03 / 0x04)', () => {
    it('encodes and decodes 3-TX atomic batch matching HyperEVM Inbox wire format', () => {
      const tx1: Hex = '0x04f8010203';
      const tx2: Hex = '0x02f804050607';
      const tx3: Hex = '0x02f908090a0b0c0d';

      const batch = encodeNitroL2Batch([tx1, tx2, tx3]);
      assert.equal(batch.startsWith('0x03'), true);

      // Verify exact byte length: 1 (0x03) + 3 * (8 len + 1 kind 0x04) + payload bytes
      const expectedBytes = 1 + (8 + 1 + 5) + (8 + 1 + 6) + (8 + 1 + 8);
      assert.equal((batch.length - 2) / 2, expectedBytes);

      const decoded = decodeNitroL2Batch(batch);
      assert.deepEqual(decoded, [tx1, tx2, tx3]);
    });

    it('encodes and decodes single signed TX using kind 0x04', () => {
      const tx1: Hex = '0x02deadbeef';
      const msg = encodeNitroL2Batch([tx1]);
      assert.equal(msg, '0x0402deadbeef');
      assert.deepEqual(decodeNitroL2Batch(msg), [tx1]);
    });

    it('rejects empty batch or malformed payloads', () => {
      assert.throws(() => encodeNitroL2Batch([]), /at least one/i);
      assert.throws(() => decodeNitroL2Batch('0x03'), /invalid|zero transactions/i);
      assert.throws(() => decodeNitroL2Batch('0x09dead'), /unsupported/i);
    });
  });

  describe('Montra Pool Config & Parameter Validation', () => {
    it('resolves live configId by quote, fee tier, and anti-snipe window', () => {
      assert.deepEqual(listFeeTiersForQuote(SAMPLE_CATALOG, zeroAddress), [10_000, 20_000]);
      assert.deepEqual(listAntiSnipeWindowsForSelection(SAMPLE_CATALOG, zeroAddress, 20_000), [0, 30]);
      assert.deepEqual(listAntiSnipeWindowsForSelection(SAMPLE_CATALOG, KNTQ_ADDR, 30_000), [0]);

      const resolved = resolveMontraConfigRow(SAMPLE_CATALOG, zeroAddress, 20_000, 30);
      assert.ok(resolved);
      assert.equal(resolved.configId, 11n);
      assert.equal(resolved.creatorFeePips, 13_000);
      assert.equal(resolved.earlyBuyFeeStartPips, 990_000);

      assert.equal(resolveMontraConfigRow(SAMPLE_CATALOG, KNTQ_ADDR, 30_000, 30), undefined);
    });

    it('validates supply bounds (1B to 1Q) and scales to 18 decimals', () => {
      const res = parseMontraSupplyTokens('1_000_000_000');
      assert.equal(res.supplyTokens, '1000000000');
      assert.equal(res.supplyWei, 1_000_000_000n * 10n ** 18n);

      assert.throws(() => parseMontraSupplyTokens('999999999'), /1B/i);
      assert.throws(() => parseMontraSupplyTokens('1000000000000001'), /1Q/i);
    });

    it('enforces explicit fee route rules (anti-sweeper) and supports holders sentinel', () => {
      const targetAddr = privateKeyToAccount(TARGET_PK).address;

      const walletRoute = resolveMontraFeeRoute(
        { routeMode: 'wallet', creatorFeeRecipient: FEE_RECIPIENT, fundAmountHype: '0.01' },
        targetAddr,
      );
      assert.deepEqual(walletRoute, { feeRecipients: [FEE_RECIPIENT], feeShares: [10_000] });

      const holdersRoute = resolveMontraFeeRoute(
        { routeMode: 'holders', creatorFeeRecipient: '', fundAmountHype: '0.01' },
        targetAddr,
      );
      assert.deepEqual(holdersRoute, {
        feeRecipients: [MONTRA_HOLDERS_SENTINEL],
        feeShares: [10_000],
      });

      assert.throws(
        () =>
          resolveMontraFeeRoute(
            { routeMode: 'wallet', creatorFeeRecipient: targetAddr, fundAmountHype: '0.01' },
            targetAddr,
          ),
        /tidak boleh sama dengan Target Wallet/i,
      );
    });

    it('maps shared draft socials.github into Montra profile.socials.extra', () => {
      const draft = makeValidDraft();
      const params = buildMontraLaunchParams(
        draft,
        'https://api.montramarkets.xyz/metadata/doc.json',
        1n,
        1_000_000_000n * 10n ** 18n,
        FIXED_SALT,
        [FEE_RECIPIENT],
        [10_000],
        0n,
      );
      assert.equal(params.profile.socials.extra, 'https://github.com/example/test');
      assert.equal(params.profile.socials.telegram, 'https://t.me/test');
      assert.equal(params.metadataURI, 'https://api.montramarkets.xyz/metadata/doc.json');
    });
  });

  describe('Montra Metadata Service', () => {
    it('validates PNG magic bytes and rejects oversized or spoofed image uploads', async () => {
      const fakeHtml = Buffer.from('<html><script>alert(1)</script></html>');
      await assert.rejects(
        () => uploadImageToMontra(fakeHtml, 'https://api.montramarkets.xyz'),
        /Invalid image binary content/i,
      );

      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
      const mockFetch = (async () =>
        new Response(JSON.stringify({ uri: 'https://api.montramarkets.xyz/metadata/img123.png' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch;

      const uploaded = await uploadImageToMontra(
        pngHeader,
        'https://api.montramarkets.xyz',
        mockFetch,
      );
      assert.equal(uploaded.provider, 'montra');
      assert.equal(uploaded.uri, 'https://api.montramarkets.xyz/metadata/img123.png');
    });

    it('falls back to Pinata pinJSONToIPFS when Montra metadata API fails', async () => {
      const calls: string[] = [];
      const mockFetch = (async (input: string | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('montramarkets.xyz')) {
          return new Response('rate limited', { status: 429 });
        }
        return new Response(JSON.stringify({ IpfsHash: 'QmTestFallbackCid123' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as unknown as typeof fetch;

      const res = await prepareMontraMetadataUri(
        makeValidDraft(),
        'https://api.montramarkets.xyz',
        { jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJ0IjoxfQ.sig', gatewayUrl: 'https://gateway.pinata.cloud/ipfs' },
        mockFetch,
      );
      assert.equal(res.provider, 'pinata');
      assert.equal(res.uri, 'ipfs://QmTestFallbackCid123');
      assert.equal(calls.length, 2);
    });

    it('fetches and parses live-shaped /api/config catalog', async () => {
      clearMontraConfigCatalogCache();
      const mockFetch = (async () =>
        new Response(JSON.stringify(SAMPLE_CATALOG), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch;

      const catalog = await fetchMontraConfigCatalog('https://api.montramarkets.xyz', {
        forceRefresh: true,
        fetchImpl: mockFetch,
      });
      assert.equal(catalog.chainId, 99901);
      assert.equal(catalog.configs.length, 4);
      assert.equal(catalog.quotes.length, 2);
    });
  });

  describe('Backward-Compatible Store Migration & Scoped Reset', () => {
    it('hydrates legacy v1 store.json without touching existing Pons secrets and isolates Montra wallets', async () => {
      const dir = await createTempDir();
      const filePath = join(dir, 'store.json');

      const legacyV1 = {
        version: 1,
        authorizedUsers: [],
        users: {
          [SHARED_PROFILE_KEY]: {
            userId: 0,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            wallets: {
              sponsorPkEnc: encryptSecret(SPONSOR_PK, TEST_ENCRYPTION_KEY, 'v1:shared:sponsorPk'),
              targetPkEnc: encryptSecret(TARGET_PK, TEST_ENCRYPTION_KEY, 'v1:shared:targetPk'),
            },
          },
        },
      };
      await writeFile(filePath, JSON.stringify(legacyV1, null, 2), 'utf8');

      const store = new BotStore({
        filePath,
        encryptionKey: TEST_ENCRYPTION_KEY,
        ownerIds: [100001],
      });
      await store.init();

      // Legacy profile defaults to 'pons' with existing Pons wallets intact
      const profile = store.getUserProfile(100001);
      assert.equal(profile.activeLaunchpad, 'pons');
      assert.equal(profile.montraSettings.network.chainId, 99901);
      assert.equal(store.getDecryptedWallets(100001).sponsorPk, SPONSOR_PK);
      assert.equal(store.getDecryptedWallets(100001).targetPk, TARGET_PK);
      assert.deepEqual(store.getDecryptedMontraWallets(100001), {});

      // Switch to Montra and store isolated Montra wallets
      await store.setActiveLaunchpad(100001, 'montra');
      await store.setMontraSponsorPrivateKey(100001, SPONSOR_PK_2);
      await store.setMontraTargetPrivateKey(100001, TARGET_PK_2);

      assert.equal(store.getDecryptedMontraWallets(100001).sponsorPk, SPONSOR_PK_2);
      assert.equal(store.getDecryptedWallets(100001).sponsorPk, SPONSOR_PK);

      // Scoped reset on active launchpad (Montra) MUST preserve Pons wallets!
      await store.resetLaunchData(100001, 'active');
      assert.deepEqual(store.getDecryptedMontraWallets(100001), {});
      assert.equal(store.getDecryptedWallets(100001).sponsorPk, SPONSOR_PK);
      assert.equal(store.getDecryptedWallets(100001).targetPk, TARGET_PK);

      // Full reset clears both
      await store.resetLaunchData(100001, 'all');
      assert.deepEqual(store.getDecryptedWallets(100001), {});
    });
  });

  describe('Montra Pre-Flight, Direct RPC & HyperEVM Inbox Execution', () => {
    function createMockElysiumClient(opts?: {
      rejectStateOverride?: boolean;
      targetCode?: Hex;
      onSendRaw?: (raw: Hex) => void;
    }): PublicClient {
      const sponsorAddr = privateKeyToAccount(SPONSOR_PK).address.toLowerCase();
      const targetAddr = privateKeyToAccount(TARGET_PK).address.toLowerCase();
      const sentTxs: Hex[] = [];

      const eventTopics = encodeEventTopics({
        abi: MONTRA_FACTORY_ABI,
        eventName: 'TokenLaunched',
        args: {
          token: PREDICTED_TOKEN,
          creator: privateKeyToAccount(TARGET_PK).address,
          poolId: PREDICTED_POOL_ID,
        },
      });
      const eventData = encodeAbiParameters(
        [
          { type: 'uint256' },
          { type: 'address' },
          { type: 'bool' },
          { type: 'uint256' },
          { type: 'int24' },
          { type: 'address' },
          { type: 'bool' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [
          1n,
          zeroAddress,
          true,
          1_000_000_000n * 10n ** 18n,
          169800,
          FEE_RECIPIENT,
          false,
          0n,
          0n,
        ],
      );

      return {
        getChainId: async () => 99901,
        getBlockNumber: async () => 14_500_000n,
        getGasPrice: async () => 500_000_000n,
        getBalance: async ({ address }: { address: Address }) => {
          if (address.toLowerCase() === sponsorAddr) return parseEther('1');
          if (address.toLowerCase() === targetAddr) return 0n;
          return 0n;
        },
        getCode: async () => opts?.targetCode ?? '0x',
        getTransactionCount: async ({ address }: { address: Address }) => {
          if (address.toLowerCase() === sponsorAddr) return 5;
          return 12;
        },
        readContract: async ({ functionName }: { functionName: string }) => {
          if (functionName === 'launchEnabled') return true;
          if (functionName === 'launchFee') return 0n;
          if (functionName === 'configCount') return 406n;
          if (functionName === 'predictTokenAddress') return PREDICTED_TOKEN;
          if (functionName === 'getConfig') {
            return {
              moduleSetId: 0n,
              quote: zeroAddress,
              baseSupply: 1_000_000_000n * 10n ** 18n,
              tickSpacing: 200,
              startTick: 169800,
              graduationTicks: 28200,
              lpLineTicks: 49600,
              totalFeePips: 20_000,
              totalFeeMinPips: 11_000,
              protocolFeePips: 4_000,
              lpFeePips: 3_000,
              earlyBuyFeeStartPips: 0,
              earlyBuyFeeWindow: 0,
              liquidityPolicy: zeroAddress,
              liquiditySealed: false,
              streamDuration: 3600,
              pushBountyBps: 25,
              pushFloor: 0n,
              enabled: true,
              exists: true,
            };
          }
          throw new Error(`Unexpected readContract: ${functionName}`);
        },
        simulateContract: async ({ stateOverride }: { stateOverride?: unknown }) => {
          if (opts?.rejectStateOverride && stateOverride) {
            throw new Error('Invalid parameters (-32602)');
          }
          return { result: [PREDICTED_TOKEN, PREDICTED_POOL_ID] };
        },
        estimateGas: async ({ stateOverride }: { stateOverride?: unknown }) => {
          if (opts?.rejectStateOverride && stateOverride) {
            throw new Error('Invalid parameters (-32602)');
          }
          return 930_000n;
        },
        sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
          sentTxs.push(serializedTransaction);
          opts?.onSendRaw?.(serializedTransaction);
          return `0x${String(sentTxs.length).padStart(64, 'a')}` as Hex;
        },
        waitForTransactionReceipt: async () => ({
          status: 'success',
          blockNumber: 14_500_001n,
          gasUsed: 912_345n,
          effectiveGasPrice: 500_000_000n,
          logs: [
            {
              address: '0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15',
              topics: eventTopics,
              data: eventData,
            },
          ],
        }),
      } as unknown as PublicClient;
    }

    it('simulates and executes in Direct Elysium RPC mode with 3-TX EIP-7702 auto-revoke', async () => {
      const mon = createDefaultMontraSettings();
      mon.fee.creatorFeeRecipient = FEE_RECIPIENT;
      mon.execution.launchRetries = 3;
      mon.execution.launchRetryIntervalMs = 5;

      const sentRawTxs: Hex[] = [];
      const mockClient = createMockElysiumClient({
        onSendRaw: (raw) => sentRawTxs.push(raw),
      });

      const sim = await simulateMontraLaunch(
        mon,
        { sponsorPk: SPONSOR_PK, targetPk: TARGET_PK },
        makeValidDraft(),
        { clientOverride: mockClient, catalogOverride: SAMPLE_CATALOG },
      );

      assert.equal(sim.executionMode, 'direct_rpc');
      assert.equal(sim.includeRevoke, true);
      assert.equal(sim.usedStateOverride, true);
      assert.equal(sim.resolvedConfig.configId, 1n);
      assert.equal(sim.predictedToken, PREDICTED_TOKEN);

      const res = await executeMontraLaunch(
        mon,
        { sponsorPk: SPONSOR_PK, targetPk: TARGET_PK },
        makeValidDraft(),
        'https://api.montramarkets.xyz/metadata/doc.json',
        undefined,
        {
          clientOverride: mockClient,
          burstClient: mockClient,
          catalogOverride: SAMPLE_CATALOG,
          preparedSalt: sim.salt,
          preparedConfigId: sim.resolvedConfig.configId,
          expectedLaunchFeeWei: 0n,
        },
      );

      assert.equal(res.success, true);
      assert.equal(res.tokenAddress, PREDICTED_TOKEN);
      assert.equal(res.poolId, PREDICTED_POOL_ID);
      assert.equal(res.montraTokenUrl, `https://montramarkets.xyz/token/${PREDICTED_TOKEN.toLowerCase()}`);
      // TX 1: EIP-7702 (0x04), TX 2: Fund (0x02), TX 3: Launch (0x02)
      assert.equal(sentRawTxs.length, 3);
      assert.equal(sentRawTxs[0].startsWith('0x04'), true);
      assert.equal(sentRawTxs[1].startsWith('0x02'), true);
      assert.equal(sentRawTxs[2].startsWith('0x02'), true);
    });

    it('gracefully falls back when RPC rejects stateOverride (rpc.montramarkets.xyz behavior)', async () => {
      const mon = createDefaultMontraSettings();
      mon.fee.creatorFeeRecipient = FEE_RECIPIENT;
      mon.pool.firstBuyHype = '0.05';

      const mockClient = createMockElysiumClient({ rejectStateOverride: true });
      const sim = await simulateMontraLaunch(
        mon,
        { sponsorPk: SPONSOR_PK, targetPk: TARGET_PK },
        makeValidDraft(),
        { clientOverride: mockClient, catalogOverride: SAMPLE_CATALOG },
      );

      assert.equal(sim.usedStateOverride, false);
      assert.equal(sim.firstBuyWei, parseEther('0.05'));
      assert.equal(sim.fundWei >= sim.needed, true);
      assert.equal(sim.gas, 930_000n + 280_000n);
    });

    it('validates missing Montra launch requirements accurately', () => {
      const profile = {
        userId: 0,
        createdAt: '',
        updatedAt: '',
        activeLaunchpad: 'montra' as const,
        settings: {} as never,
        wallets: {},
        montraSettings: createDefaultMontraSettings(),
        montraWallets: {},
        tokenDraft: {
          ...createEmptyTokenDraft(),
          name: 'A'.repeat(50), // > 48 max
          symbol: 'B'.repeat(20), // > 16 max
        },
        presets: [],
      };
      const missing = getMissingMontraLaunchRequirements(profile, {});
      assert.equal(missing.some((m) => m.includes('Sponsor')), true);
      assert.equal(missing.some((m) => m.includes('Target')), true);
      assert.equal(missing.some((m) => m.includes('48')), true);
      assert.equal(missing.some((m) => m.includes('16')), true);
      assert.equal(missing.some((m) => m.includes('Creator Fee Wallet')), true);
    });
  });
});

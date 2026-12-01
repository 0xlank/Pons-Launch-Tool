import { randomBytes } from 'node:crypto';
import {
  encodeFunctionData,
  formatEther,
  getAddress,
  isAddress,
  keccak256,
  parseEther,
  parseEventLogs,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { MONTRA_HOLDERS_SENTINEL, MONTRA_WEB_BASE_URL } from '../config/defaults.js';
import {
  fetchMontraConfigCatalog,
  resolveMontraConfigRow,
  type MontraConfigCatalog,
} from '../services/montraMetadata.js';
import type {
  MontraFeeSettings,
  MontraLaunchHooks,
  MontraLaunchResult,
  MontraResolvedConfigSummary,
  MontraRpcHealthResult,
  MontraSettings,
  MontraSimulationResult,
  MontraWalletStatusResult,
  PartialDecryptedWallets,
  TokenDraft,
} from '../types/domain.js';
import { getBurstPublicClient, getPublicClient } from './client.js';
import {
  extractBlockchainError,
  isAlreadyKnownError,
  parseEip7702Delegation,
} from './launcher.js';
import { HYPEREVM_INBOX_ABI, MONTRA_FACTORY_ABI } from './montraAbi.js';

export const MONTRA_NAME_MAX_LEN = 48;
export const MONTRA_SYMBOL_MAX_LEN = 16;
export const MONTRA_MIN_SUPPLY_TOKENS = 1_000_000_000n; // 1B
export const MONTRA_MAX_SUPPLY_TOKENS = 1_000_000_000_000_000n; // 1Q

const MAX_BURST_INFLIGHT = 10;
const MAX_BURST_WALL_MS = 15_000;
const POST_LOOP_SETTLE_MS = 1_500;
const FIRST_BUY_GAS_FALLBACK_MARGIN = 280_000n;
const MIN_MONTRA_LAUNCH_GAS_LIMIT = 1_100_000n;

// Arbitrum Nitro L2 message kinds (verified on HyperEVM Inbox 0xce59f8...):
// 0x03 = Batch (0x03 || uint64_be(len) || submsg ...), 0x04 = SignedTx (0x04 || rawSignedTx)
const NITRO_L2_MSG_KIND_BATCH = 0x03;
const NITRO_L2_MSG_KIND_SIGNED_TX = 0x04;

const BYTES32_REGEX = /^0x[0-9a-fA-F]{64}$/;

function resolveMontraSalt(customSalt: string): Hex {
  const trimmed = customSalt.trim();
  if (!trimmed) {
    return generateRandomBytes32Salt();
  }
  if (!BYTES32_REGEX.test(trimmed)) {
    throw new Error('Custom salt harus berupa bytes32 hex (0x + 64 karakter hex).');
  }
  return trimmed.toLowerCase() as Hex;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Encodes 1+ raw signed Elysium transactions into an Arbitrum Nitro Delayed Inbox
 * L2 message batch (`0x03 || uint64_be(len(0x04||tx)) || 0x04 || tx ...`).
 * When a single transaction is passed, encodes `0x04 || tx`.
 */
export function encodeNitroL2Batch(signedTxs: readonly Hex[]): Hex {
  if (signedTxs.length === 0) {
    throw new Error('encodeNitroL2Batch requires at least one signed transaction');
  }

  const normalizedBuffers = signedTxs.map((tx, idx) => {
    if (!tx.startsWith('0x') || tx.length < 4 || (tx.length - 2) % 2 !== 0) {
      throw new Error(`Signed transaction at index ${idx} is not valid hex`);
    }
    return Buffer.from(tx.slice(2), 'hex');
  });

  if (normalizedBuffers.length === 1) {
    const single = Buffer.concat([Buffer.from([NITRO_L2_MSG_KIND_SIGNED_TX]), normalizedBuffers[0]]);
    return `0x${single.toString('hex')}` as Hex;
  }

  const parts: Buffer[] = [Buffer.from([NITRO_L2_MSG_KIND_BATCH])];
  for (const txBuf of normalizedBuffers) {
    const subMsg = Buffer.concat([Buffer.from([NITRO_L2_MSG_KIND_SIGNED_TX]), txBuf]);
    const lenBuf = Buffer.alloc(8);
    lenBuf.writeBigUInt64BE(BigInt(subMsg.length), 0);
    parts.push(lenBuf, subMsg);
  }

  return `0x${Buffer.concat(parts).toString('hex')}` as Hex;
}

/**
 * Decodes an Arbitrum Nitro `0x03` L2 message batch or `0x04` single signed TX back
 * into its ordered list of raw signed transaction hex payloads.
 */
export function decodeNitroL2Batch(batchHex: Hex): Hex[] {
  if (!batchHex.startsWith('0x') || batchHex.length < 6 || (batchHex.length - 2) % 2 !== 0) {
    throw new Error('Invalid Nitro L2 message hex');
  }
  const buf = Buffer.from(batchHex.slice(2), 'hex');
  const kind = buf[0];

  if (kind === NITRO_L2_MSG_KIND_SIGNED_TX) {
    if (buf.length <= 1) {
      throw new Error('Empty signed TX payload in Nitro 0x04 message');
    }
    return [`0x${buf.subarray(1).toString('hex')}` as Hex];
  }

  if (kind !== NITRO_L2_MSG_KIND_BATCH) {
    throw new Error(`Unsupported Nitro L2 message kind: 0x${kind.toString(16).padStart(2, '0')}`);
  }

  const txs: Hex[] = [];
  let offset = 1;
  while (offset < buf.length) {
    if (offset + 8 > buf.length) {
      throw new Error('Truncated length header in Nitro 0x03 batch');
    }
    const len = Number(buf.readBigUInt64BE(offset));
    offset += 8;
    if (len < 2 || offset + len > buf.length) {
      throw new Error('Invalid sub-message length in Nitro 0x03 batch');
    }
    const sub = buf.subarray(offset, offset + len);
    offset += len;
    if (sub[0] !== NITRO_L2_MSG_KIND_SIGNED_TX) {
      throw new Error(`Unexpected sub-message kind 0x${sub[0].toString(16)} inside 0x03 batch`);
    }
    txs.push(`0x${sub.subarray(1).toString('hex')}` as Hex);
  }

  if (txs.length === 0) {
    throw new Error('Nitro 0x03 batch contained zero transactions');
  }
  return txs;
}

export function parseMontraSupplyTokens(raw: string): { supplyTokens: string; supplyWei: bigint } {
  const cleaned = raw.trim().replace(/[_,]/g, '');
  if (!/^\d+$/.test(cleaned)) {
    throw new Error('Supply token harus berupa bilangan bulat (contoh: 1000000000 untuk 1B)');
  }
  const tokens = BigInt(cleaned);
  if (tokens < MONTRA_MIN_SUPPLY_TOKENS || tokens > MONTRA_MAX_SUPPLY_TOKENS) {
    throw new Error(
      `Supply Montra harus berada di rentang ${MONTRA_MIN_SUPPLY_TOKENS.toString()} (1B) hingga ${MONTRA_MAX_SUPPLY_TOKENS.toString()} (1Q)`,
    );
  }
  return {
    supplyTokens: tokens.toString(),
    supplyWei: tokens * 10n ** 18n,
  };
}

export function resolveMontraFeeRoute(
  fee: MontraFeeSettings,
  targetAddress: Address,
): { feeRecipients: Address[]; feeShares: number[] } {
  if (fee.routeMode === 'holders') {
    return {
      feeRecipients: [MONTRA_HOLDERS_SENTINEL],
      feeShares: [10_000],
    };
  }

  if (fee.routeMode === 'creator') {
    return {
      feeRecipients: [],
      feeShares: [],
    };
  }

  const trimmed = fee.creatorFeeRecipient.trim();
  if (!trimmed) {
    throw new Error(
      'Creator Fee Wallet (Recipient) wajib diisi secara eksplisit pada mode Explicit Wallet.',
    );
  }
  if (!isAddress(trimmed)) {
    throw new Error('Creator Fee Wallet bukan alamat EVM yang valid.');
  }
  const checksummed = getAddress(trimmed);
  if (checksummed.toLowerCase() === zeroAddress.toLowerCase()) {
    throw new Error('Creator Fee Wallet tidak boleh zero address.');
  }
  if (checksummed.toLowerCase() === targetAddress.toLowerCase()) {
    throw new Error(
      'Creator Fee Wallet tidak boleh sama dengan Target Wallet (gunakan mode Creator Wallet secara eksplisit jika memang diinginkan).',
    );
  }

  return {
    feeRecipients: [checksummed],
    feeShares: [10_000],
  };
}

function resolveMontraAccounts(wallets: PartialDecryptedWallets): {
  sponsorAccount: ReturnType<typeof privateKeyToAccount>;
  targetAccount: ReturnType<typeof privateKeyToAccount>;
} {
  if (!wallets.sponsorPk) {
    throw new Error('Montra Sponsor Wallet Private Key belum diatur.');
  }
  if (!wallets.targetPk) {
    throw new Error('Montra Target Wallet Private Key belum diatur.');
  }

  const sponsorAccount = privateKeyToAccount(wallets.sponsorPk);
  const targetAccount = privateKeyToAccount(wallets.targetPk);
  if (sponsorAccount.address.toLowerCase() === targetAccount.address.toLowerCase()) {
    throw new Error('Montra Sponsor Wallet dan Target Wallet harus dua wallet yang berbeda.');
  }
  return { sponsorAccount, targetAccount };
}

function validateMontraTokenDraft(draft: TokenDraft): void {
  const name = draft.name.trim();
  const symbol = draft.symbol.trim();
  const logo = draft.logo.trim();

  if (!name) throw new Error('Nama token wajib diisi.');
  if (name.length > MONTRA_NAME_MAX_LEN) {
    throw new Error(`Nama token Montra maksimal ${MONTRA_NAME_MAX_LEN} karakter (saat ini ${name.length}).`);
  }
  if (!symbol) throw new Error('Symbol token wajib diisi.');
  if (symbol.length > MONTRA_SYMBOL_MAX_LEN) {
    throw new Error(
      `Symbol token Montra maksimal ${MONTRA_SYMBOL_MAX_LEN} karakter (saat ini ${symbol.length}).`,
    );
  }
  if (!logo) throw new Error('Logo token wajib diisi.');
}

async function verifyChainId(client: PublicClient, expectedChainId: number, label: string): Promise<void> {
  const actual = await client.getChainId();
  if (actual !== expectedChainId) {
    throw new Error(
      `Chain ID mismatch pada ${label}: RPC mengembalikan ${actual}, tetapi konfigurasi mengharapkan ${expectedChainId}.`,
    );
  }
}

export function buildMontraLaunchParams(
  draft: TokenDraft,
  metadataURI: string,
  configId: bigint,
  supplyWei: bigint,
  salt: Hex,
  feeRecipients: Address[],
  feeShares: number[],
  firstBuyWei: bigint,
) {
  return {
    name: draft.name.trim(),
    symbol: draft.symbol.trim(),
    metadataURI,
    profile: {
      logo: draft.logo.trim(),
      description: draft.description.trim(),
      socials: {
        telegram: draft.socials.telegram.trim(),
        twitter: draft.socials.twitter.trim(),
        discord: draft.socials.discord.trim(),
        website: draft.socials.website.trim(),
        extra: draft.socials.github.trim(),
      },
    },
    configId,
    supply: supplyWei,
    salt,
    feeRecipients,
    feeShares,
    firstBuyAmount: firstBuyWei,
    firstBuyMinOut: 0n,
    permit: {
      deadline: 0n,
      v: 0,
      r: zeroHash,
      s: zeroHash,
    },
  } as const;
}

export async function checkMontraRpcHealth(
  montraSettings: MontraSettings,
  options?: {
    clientOverride?: PublicClient;
    hyperClientOverride?: PublicClient;
    includeHyperEvm?: boolean;
  },
): Promise<MontraRpcHealthResult> {
  const client = options?.clientOverride ?? getPublicClient(montraSettings.network);
  const start = Date.now();

  let baseResult: MontraRpcHealthResult;
  try {
    await verifyChainId(client, montraSettings.network.chainId, 'Elysium RPC');
    const [blockNumber, gasPrice, launchEnabled, launchFee, configCount] = await Promise.all([
      client.getBlockNumber(),
      client.getGasPrice(),
      client.readContract({
        address: montraSettings.contract.factoryAddress,
        abi: MONTRA_FACTORY_ABI,
        functionName: 'launchEnabled',
      }),
      client.readContract({
        address: montraSettings.contract.factoryAddress,
        abi: MONTRA_FACTORY_ABI,
        functionName: 'launchFee',
      }),
      client.readContract({
        address: montraSettings.contract.factoryAddress,
        abi: MONTRA_FACTORY_ABI,
        functionName: 'configCount',
      }),
    ]);

    baseResult = {
      ok: true,
      latencyMs: Date.now() - start,
      blockNumber,
      gasPrice,
      launchFee,
      launchEnabled,
      configCount: Number(configCount),
      chainId: montraSettings.network.chainId,
      rpcUrl: montraSettings.network.rpcUrl,
    };
  } catch (err: unknown) {
    baseResult = {
      ok: false,
      latencyMs: Date.now() - start,
      blockNumber: 0n,
      gasPrice: 0n,
      launchFee: 0n,
      launchEnabled: false,
      configCount: 0,
      chainId: montraSettings.network.chainId,
      rpcUrl: montraSettings.network.rpcUrl,
      error: extractBlockchainError(err),
    };
  }

  const checkHyper =
    options?.includeHyperEvm ?? montraSettings.execution.mode === 'hyperevm_inbox';
  if (checkHyper) {
    const hyperClient = options?.hyperClientOverride ?? getPublicClient(montraSettings.hyperEvm);
    const hStart = Date.now();
    try {
      await verifyChainId(hyperClient, montraSettings.hyperEvm.chainId, 'HyperEVM RPC');
      const [hBlock, hGas, inboxPaused, maxDataSize] = await Promise.all([
        hyperClient.getBlockNumber(),
        hyperClient.getGasPrice(),
        hyperClient.readContract({
          address: montraSettings.contract.inboxAddress,
          abi: HYPEREVM_INBOX_ABI,
          functionName: 'paused',
        }),
        hyperClient.readContract({
          address: montraSettings.contract.inboxAddress,
          abi: HYPEREVM_INBOX_ABI,
          functionName: 'maxDataSize',
        }),
      ]);

      baseResult.hyperEvm = {
        ok: true,
        latencyMs: Date.now() - hStart,
        blockNumber: hBlock,
        gasPrice: hGas,
        chainId: montraSettings.hyperEvm.chainId,
        inboxPaused,
        maxDataSize,
        rpcUrl: montraSettings.hyperEvm.rpcUrl,
      };
    } catch (err: unknown) {
      baseResult.hyperEvm = {
        ok: false,
        latencyMs: Date.now() - hStart,
        blockNumber: 0n,
        gasPrice: 0n,
        chainId: montraSettings.hyperEvm.chainId,
        inboxPaused: false,
        maxDataSize: 0n,
        rpcUrl: montraSettings.hyperEvm.rpcUrl,
        error: extractBlockchainError(err),
      };
    }
  }

  return baseResult;
}

export async function checkMontraWalletsStatus(
  montraSettings: MontraSettings,
  wallets: PartialDecryptedWallets,
  options?: {
    clientOverride?: PublicClient;
    hyperClientOverride?: PublicClient;
    includeHyperEvm?: boolean;
  },
): Promise<MontraWalletStatusResult> {
  const client = options?.clientOverride ?? getPublicClient(montraSettings.network);
  const result: MontraWalletStatusResult = {};
  const tasks: Promise<void>[] = [];

  const checkHyper =
    options?.includeHyperEvm ?? montraSettings.execution.mode === 'hyperevm_inbox';

  if (wallets.sponsorPk) {
    const sponsor = privateKeyToAccount(wallets.sponsorPk);
    result.sponsorAddress = sponsor.address;
    tasks.push(
      client.getBalance({ address: sponsor.address }).then((bal) => {
        result.sponsorBalance = bal;
      }),
    );
    if (checkHyper) {
      const hyperClient = options?.hyperClientOverride ?? getPublicClient(montraSettings.hyperEvm);
      tasks.push(
        hyperClient
          .getBalance({ address: sponsor.address })
          .then((bal) => {
            result.sponsorHyperBalance = bal;
          })
          .catch(() => undefined),
      );
    }
  }

  if (wallets.targetPk) {
    const target = privateKeyToAccount(wallets.targetPk);
    result.targetAddress = target.address;
    tasks.push(
      Promise.all([
        client.getBalance({ address: target.address }),
        client.getCode({ address: target.address }),
      ]).then(([bal, code]) => {
        result.targetBalance = bal;
        result.targetDelegation = parseEip7702Delegation(code);
      }),
    );
  }

  await Promise.all(tasks);
  return result;
}

interface VerifiedMontraPreflight {
  sponsorAccount: ReturnType<typeof privateKeyToAccount>;
  targetAccount: ReturnType<typeof privateKeyToAccount>;
  resolvedConfig: MontraResolvedConfigSummary;
  includeRevoke: boolean;
  launchParams: ReturnType<typeof buildMontraLaunchParams>;
  launchData: Hex;
  sim: MontraSimulationResult;
  hyperGasPrice?: bigint;
  l1MaxFee?: bigint;
  l1MaxPriorityFee?: bigint;
  maxInboxDataSize?: bigint;
}

export interface MontraPreflightOptions {
  clientOverride?: PublicClient;
  hyperClientOverride?: PublicClient;
  catalogOverride?: MontraConfigCatalog;
  preparedSalt?: Hex;
  preparedConfigId?: bigint;
  metadataUriOverride?: string;
}

async function resolveAndVerifyConfig(
  client: PublicClient,
  montraSettings: MontraSettings,
  options?: MontraPreflightOptions,
): Promise<MontraResolvedConfigSummary> {
  const { pool, contract } = montraSettings;
  let configId = options?.preparedConfigId;
  let openingUsd: number | undefined;
  let quoteSymbol = pool.quoteSymbol;

  if (configId === undefined) {
    const catalog =
      options?.catalogOverride ?? (await fetchMontraConfigCatalog(contract.apiUrl));
    const matched = resolveMontraConfigRow(
      catalog,
      pool.quoteAddress,
      pool.totalFeePips,
      pool.earlyBuyFeeWindow,
    );
    if (!matched) {
      throw new Error(
        `Kombinasi Quote ${pool.quoteSymbol} + Fee ${(pool.totalFeePips / 10_000).toFixed(1)}% + Anti-Snipe ${pool.earlyBuyFeeWindow}s tidak tersedia di Montra. Buka menu Pool & Fee Montra dan klik Sync Config Live.`,
      );
    }
    configId = matched.configId;
    openingUsd = matched.openingUsd;
    quoteSymbol = matched.quoteSymbol;
  }

  const onChainCfg = await client.readContract({
    address: contract.factoryAddress,
    abi: MONTRA_FACTORY_ABI,
    functionName: 'getConfig',
    args: [configId],
  });

  if (!onChainCfg.exists || !onChainCfg.enabled) {
    throw new Error(
      `Montra Config ID #${configId.toString()} sedang nonaktif di kontrak. Sinkronkan ulang di menu Pool & Fee Montra.`,
    );
  }
  if (onChainCfg.quote.toLowerCase() !== pool.quoteAddress.toLowerCase()) {
    throw new Error(
      `Mismatch Quote pada Config ID #${configId.toString()} on-chain (${onChainCfg.quote} != ${pool.quoteAddress}).`,
    );
  }
  if (Number(onChainCfg.totalFeePips) !== pool.totalFeePips) {
    throw new Error(
      `Mismatch Fee Tier pada Config ID #${configId.toString()} on-chain (${onChainCfg.totalFeePips} != ${pool.totalFeePips}).`,
    );
  }
  if (Number(onChainCfg.earlyBuyFeeWindow) !== pool.earlyBuyFeeWindow) {
    throw new Error(
      `Mismatch Anti-Snipe Window pada Config ID #${configId.toString()} on-chain (${onChainCfg.earlyBuyFeeWindow} != ${pool.earlyBuyFeeWindow}).`,
    );
  }

  const totalFeePips = Number(onChainCfg.totalFeePips);
  const protocolFeePips = Number(onChainCfg.protocolFeePips);
  const lpFeePips = Number(onChainCfg.lpFeePips);
  const creatorFeePips = Math.max(0, totalFeePips - protocolFeePips - lpFeePips);
  const quoteAddress = getAddress(onChainCfg.quote);

  return {
    configId,
    quoteAddress,
    quoteSymbol,
    quoteNative: quoteAddress.toLowerCase() === zeroAddress.toLowerCase(),
    totalFeePips,
    protocolFeePips,
    lpFeePips,
    creatorFeePips,
    earlyBuyFeeWindow: Number(onChainCfg.earlyBuyFeeWindow),
    earlyBuyFeeStartPips: Number(onChainCfg.earlyBuyFeeStartPips),
    ...(openingUsd !== undefined ? { openingUsd } : {}),
  };
}

async function runMontraPreflight(
  montraSettings: MontraSettings,
  wallets: PartialDecryptedWallets,
  draft: TokenDraft,
  options?: MontraPreflightOptions,
): Promise<VerifiedMontraPreflight> {
  const start = Date.now();
  validateMontraTokenDraft(draft);
  const { sponsorAccount, targetAccount } = resolveMontraAccounts(wallets);
  const { feeRecipients, feeShares } = resolveMontraFeeRoute(
    montraSettings.fee,
    targetAccount.address,
  );
  const { supplyTokens, supplyWei } = parseMontraSupplyTokens(montraSettings.pool.supplyTokens);

  const firstBuyWei = parseEther(montraSettings.pool.firstBuyHype || '0');
  const configuredFundWei = parseEther(montraSettings.fee.fundAmountHype);
  const safetyBufferWei = parseEther(montraSettings.execution.safetyBufferHype);
  const sponsorGasReserveWei = parseEther(montraSettings.execution.sponsorGasReserveHype);
  const maxPriorityFee = BigInt(montraSettings.execution.maxPriorityFeeWei);

  const client = options?.clientOverride ?? getPublicClient(montraSettings.network);
  await verifyChainId(client, montraSettings.network.chainId, 'Elysium RPC');

  const resolvedConfig = await resolveAndVerifyConfig(client, montraSettings, options);

  if (firstBuyWei > 0n && !resolvedConfig.quoteNative) {
    throw new Error(
      `Atomic First Buy saat ini hanya didukung untuk Quote native HYPE (sedang memilih ${resolvedConfig.quoteSymbol}). Set First Buy ke 0 atau pilih Quote HYPE.`,
    );
  }

  const salt = options?.preparedSalt ?? resolveMontraSalt(draft.customSalt);
  const previewMetadataUri =
    options?.metadataUriOverride ??
    `${montraSettings.contract.apiUrl.replace(/\/+$/, '')}/metadata/preview.json`;

  const [
    launchEnabled,
    fee,
    gasPrice,
    sponsorBalance,
    targetBalance,
    targetCode,
    targetNonce,
    sponsorNonce,
    predictedToken,
  ] = await Promise.all([
    client.readContract({
      address: montraSettings.contract.factoryAddress,
      abi: MONTRA_FACTORY_ABI,
      functionName: 'launchEnabled',
    }),
    client.readContract({
      address: montraSettings.contract.factoryAddress,
      abi: MONTRA_FACTORY_ABI,
      functionName: 'launchFee',
    }),
    client.getGasPrice(),
    client.getBalance({ address: sponsorAccount.address }),
    client.getBalance({ address: targetAccount.address }),
    client.getCode({ address: targetAccount.address }),
    client.getTransactionCount({ address: targetAccount.address, blockTag: 'pending' }),
    client.getTransactionCount({ address: sponsorAccount.address, blockTag: 'pending' }),
    client.readContract({
      address: montraSettings.contract.factoryAddress,
      abi: MONTRA_FACTORY_ABI,
      functionName: 'predictTokenAddress',
      args: [targetAccount.address, salt, resolvedConfig.configId],
    }),
  ]);

  if (!launchEnabled) {
    throw new Error('Montra LaunchFactory sedang menonaktifkan peluncuran token (launchEnabled = false).');
  }

  const targetDelegation = parseEip7702Delegation(targetCode);
  const includeRevoke =
    montraSettings.execution.revokeMode === 'always' || targetDelegation.isDelegated;

  const launchValueWei = resolvedConfig.quoteNative ? fee + firstBuyWei : fee;
  const launchParams = buildMontraLaunchParams(
    draft,
    previewMetadataUri,
    resolvedConfig.configId,
    supplyWei,
    salt,
    feeRecipients,
    feeShares,
    firstBuyWei,
  );
  const launchData = encodeFunctionData({
    abi: MONTRA_FACTORY_ABI,
    functionName: 'launch',
    args: [launchParams],
  });

  let gas: bigint;
  let predictedPoolId: Hex | undefined;
  let usedStateOverride = true;

  // Prefer full stateOverride simulation (works on Alchemy & Kinetiq Elysium RPCs).
  // Gracefully fall back to plain simulation if user pointed to rpc.montramarkets.xyz.
  try {
    const overrideBalance =
      launchValueWei + configuredFundWei + parseEther('1');
    const stateOverride = [
      {
        address: targetAccount.address,
        balance: overrideBalance,
        code: '0x' as Hex,
      },
    ];
    const [simRes, estGas] = await Promise.all([
      client.simulateContract({
        address: montraSettings.contract.factoryAddress,
        abi: MONTRA_FACTORY_ABI,
        functionName: 'launch',
        args: [launchParams],
        account: targetAccount.address,
        value: launchValueWei,
        stateOverride,
      }),
      client.estimateGas({
        account: targetAccount.address,
        to: montraSettings.contract.factoryAddress,
        data: launchData,
        value: launchValueWei,
        stateOverride,
      }),
    ]);
    predictedPoolId = simRes.result[1];
    gas = estGas;
  } catch (overrideErr: unknown) {
    const errText = extractBlockchainError(overrideErr);
    if (!/invalid param|-32602|state override|override/i.test(errText)) {
      throw overrideErr;
    }

    usedStateOverride = false;
    if (launchValueWei === 0n || targetBalance >= launchValueWei + parseEther('0.01')) {
      const [simRes, estGas] = await Promise.all([
        client.simulateContract({
          address: montraSettings.contract.factoryAddress,
          abi: MONTRA_FACTORY_ABI,
          functionName: 'launch',
          args: [launchParams],
          account: targetAccount.address,
          value: launchValueWei,
        }),
        client.estimateGas({
          account: targetAccount.address,
          to: montraSettings.contract.factoryAddress,
          data: launchData,
          value: launchValueWei,
        }),
      ]);
      predictedPoolId = simRes.result[1];
      gas = estGas;
    } else {
      // Target has 0 HYPE and RPC rejects stateOverride while firstBuy > 0:
      // simulate with firstBuyAmount=0n to validate calldata and add swap gas margin.
      const fallbackParams = buildMontraLaunchParams(
        draft,
        previewMetadataUri,
        resolvedConfig.configId,
        supplyWei,
        salt,
        feeRecipients,
        feeShares,
        0n,
      );
      const fallbackData = encodeFunctionData({
        abi: MONTRA_FACTORY_ABI,
        functionName: 'launch',
        args: [fallbackParams],
      });
      const [simRes, baseGas] = await Promise.all([
        client.simulateContract({
          address: montraSettings.contract.factoryAddress,
          abi: MONTRA_FACTORY_ABI,
          functionName: 'launch',
          args: [fallbackParams],
          account: targetAccount.address,
          value: 0n,
        }),
        client.estimateGas({
          account: targetAccount.address,
          to: montraSettings.contract.factoryAddress,
          data: fallbackData,
          value: 0n,
        }),
      ]);
      predictedPoolId = simRes.result[1];
      gas = baseGas + FIRST_BUY_GAS_FALLBACK_MARGIN;
    }
  }

  const maxFeeBase =
    (gasPrice * BigInt(montraSettings.execution.gasPriceMultiplierBps)) / 10_000n;
  const maxFee = maxFeeBase > maxPriorityFee ? maxFeeBase : maxPriorityFee;
  const scaledGasLimit =
    (gas * BigInt(montraSettings.execution.gasLimitMultiplierBps)) / 10_000n;
  const gasLimit =
    scaledGasLimit > MIN_MONTRA_LAUNCH_GAS_LIMIT ? scaledGasLimit : MIN_MONTRA_LAUNCH_GAS_LIMIT;

  const needed = launchValueWei + gasLimit * maxFee + safetyBufferWei;
  // Auto-raise effective fundWei if firstBuyWei > 0 so Target always receives enough HYPE
  const fundWei = configuredFundWei >= needed ? configuredFundWei : needed;

  if (configuredFundWei < needed && firstBuyWei === 0n) {
    throw new Error(
      `Fund Amount HYPE (${formatEther(configuredFundWei)} HYPE) kurang dari total kebutuhan Target (${formatEther(needed)} HYPE). Naikkan Fund Amount di Settings Montra.`,
    );
  }

  if (sponsorBalance < fundWei + sponsorGasReserveWei) {
    throw new Error(
      `Saldo Sponsor di Elysium tidak cukup: punya ${formatEther(sponsorBalance)} HYPE, butuh minimal ${formatEther(fundWei + sponsorGasReserveWei)} HYPE (Fund ${formatEther(fundWei)} + Reserve L2 ${formatEther(sponsorGasReserveWei)}).`,
    );
  }

  let sponsorHyperBalance: bigint | undefined;
  let sponsorHyperNonce: number | undefined;
  let l1EstimatedGas: bigint | undefined;
  let l1EstimatedCostWei: bigint | undefined;
  let hyperGasPrice: bigint | undefined;
  let l1MaxFee: bigint | undefined;
  let l1MaxPriorityFee: bigint | undefined;
  let maxInboxDataSize: bigint | undefined;

  if (montraSettings.execution.mode === 'hyperevm_inbox') {
    const hyperClient = options?.hyperClientOverride ?? getPublicClient(montraSettings.hyperEvm);
    await verifyChainId(hyperClient, montraSettings.hyperEvm.chainId, 'HyperEVM RPC');

    const [hBal, hNonce, hGasPrice, inboxPaused, inboxMaxData] = await Promise.all([
      hyperClient.getBalance({ address: sponsorAccount.address }),
      hyperClient.getTransactionCount({ address: sponsorAccount.address, blockTag: 'pending' }),
      hyperClient.getGasPrice(),
      hyperClient.readContract({
        address: montraSettings.contract.inboxAddress,
        abi: HYPEREVM_INBOX_ABI,
        functionName: 'paused',
      }),
      hyperClient.readContract({
        address: montraSettings.contract.inboxAddress,
        abi: HYPEREVM_INBOX_ABI,
        functionName: 'maxDataSize',
      }),
    ]);

    if (inboxPaused) {
      throw new Error('HyperEVM Rollup Inbox sedang dalam status paused.');
    }

    sponsorHyperBalance = hBal;
    sponsorHyperNonce = hNonce;
    hyperGasPrice = hGasPrice;
    maxInboxDataSize = inboxMaxData;
    l1MaxPriorityFee = 0n;
    l1MaxFee =
      (hGasPrice * BigInt(montraSettings.execution.l1GasPriceMultiplierBps)) / 10_000n;
    if (l1MaxFee < hGasPrice) {
      l1MaxFee = hGasPrice;
    }

    // Estimate L1 gas using a representative payload size matching the actual batch
    const sampleBatchLen = launchData.length / 2 + 512;
    const sampleBytes = `0x03${'00'.repeat(Math.min(sampleBatchLen, 4096))}` as Hex;
    const sampleCall = encodeFunctionData({
      abi: HYPEREVM_INBOX_ABI,
      functionName: 'sendL2Message',
      args: [sampleBytes],
    });
    const estL1 = await hyperClient
      .estimateGas({
        account: sponsorAccount.address,
        to: montraSettings.contract.inboxAddress,
        data: sampleCall,
      })
      .catch(() => 250_000n);
    l1EstimatedGas = (estL1 * 130n) / 100n;
    l1EstimatedCostWei = l1EstimatedGas * l1MaxFee;
    const l1ReserveWei = parseEther(montraSettings.execution.l1SponsorGasReserveHype);
    const l1MinNeeded =
      l1EstimatedCostWei > l1ReserveWei ? l1EstimatedCostWei : l1ReserveWei;

    if (hBal < l1MinNeeded) {
      throw new Error(
        `Saldo Sponsor di HyperEVM (L1) tidak cukup untuk mode Inbox Batch: punya ${formatEther(hBal)} HYPE, butuh minimal ${formatEther(l1MinNeeded)} HYPE.`,
      );
    }
  }

  const sim: MontraSimulationResult = {
    executionMode: montraSettings.execution.mode,
    includeRevoke,
    resolvedConfig,
    predictedToken: getAddress(predictedToken),
    ...(predictedPoolId ? { predictedPoolId } : {}),
    supplyWei,
    supplyTokens,
    fee,
    firstBuyWei,
    launchValueWei,
    gas,
    gasLimit,
    gasPrice,
    maxFee,
    maxPriorityFee,
    needed,
    fundWei,
    safetyBufferWei,
    sponsorGasReserveWei,
    sponsorAddress: sponsorAccount.address,
    sponsorBalance,
    ...(sponsorHyperBalance !== undefined ? { sponsorHyperBalance } : {}),
    ...(l1EstimatedGas !== undefined ? { l1EstimatedGas } : {}),
    ...(l1EstimatedCostWei !== undefined ? { l1EstimatedCostWei } : {}),
    targetAddress: targetAccount.address,
    targetBalance,
    targetDelegation,
    targetNonce,
    sponsorNonce,
    ...(sponsorHyperNonce !== undefined ? { sponsorHyperNonce } : {}),
    creator: targetAccount.address,
    feeRouteMode: montraSettings.fee.routeMode,
    feeRecipients,
    feeShares,
    salt,
    usedStateOverride,
    durationMs: Date.now() - start,
  };

  return {
    sponsorAccount,
    targetAccount,
    resolvedConfig,
    includeRevoke,
    launchParams,
    launchData,
    sim,
    ...(hyperGasPrice !== undefined ? { hyperGasPrice } : {}),
    ...(l1MaxFee !== undefined ? { l1MaxFee } : {}),
    ...(l1MaxPriorityFee !== undefined ? { l1MaxPriorityFee } : {}),
    ...(maxInboxDataSize !== undefined ? { maxInboxDataSize } : {}),
  };
}

export async function simulateMontraLaunch(
  montraSettings: MontraSettings,
  wallets: PartialDecryptedWallets,
  draft: TokenDraft,
  options?: MontraPreflightOptions,
): Promise<MontraSimulationResult> {
  const preflight = await runMontraPreflight(montraSettings, wallets, draft, options);
  return preflight.sim;
}

export interface ExecuteMontraLaunchOptions extends MontraPreflightOptions {
  burstClient?: PublicClient;
  expectedLaunchFeeWei?: bigint;
  signal?: AbortSignal;
  checkAuthorized?: () => boolean;
}

export async function executeMontraLaunch(
  montraSettings: MontraSettings,
  wallets: PartialDecryptedWallets,
  draft: TokenDraft,
  metadataURI: string,
  hooks?: MontraLaunchHooks,
  options?: ExecuteMontraLaunchOptions,
): Promise<MontraLaunchResult> {
  const totalStart = Date.now();
  const client = options?.clientOverride ?? getPublicClient(montraSettings.network);

  const assertCanBroadcast = (): void => {
    if (options?.signal?.aborted) {
      throw new Error('Eksekusi launch dibatalkan.');
    }
    if (options?.checkAuthorized && !options.checkAuthorized()) {
      throw new Error('Akses user telah dicabut sebelum transaksi dikirim.');
    }
  };

  assertCanBroadcast();
  const preflight = await runMontraPreflight(montraSettings, wallets, draft, {
    ...options,
    metadataUriOverride: metadataURI,
  });
  const { sponsorAccount, targetAccount, sim, launchData, includeRevoke } = preflight;

  if (options?.expectedLaunchFeeWei !== undefined && sim.fee !== options.expectedLaunchFeeWei) {
    throw new Error(
      `Launch fee on-chain berubah (${formatEther(options.expectedLaunchFeeWei)} -> ${formatEther(sim.fee)} HYPE). Simulasi ulang sebelum eksekusi.`,
    );
  }

  assertCanBroadcast();

  const chainId = montraSettings.network.chainId;
  const revokeGasLimit = BigInt(montraSettings.execution.revokeGasLimit);
  const fundGasLimit = BigInt(montraSettings.execution.fundGasLimit);

  // -------------------------------------------------------------------------
  // LOCAL PRE-SIGNING OF ALL ELYSIUM L2 TRANSACTIONS BEFORE ANY BROADCAST
  // -------------------------------------------------------------------------
  let signedRevoke: Hex | undefined;
  let expectedRevokeHash: Hex | undefined;

  if (includeRevoke) {
    const revokeAuth = await targetAccount.signAuthorization({
      contractAddress: zeroAddress,
      chainId,
      nonce: sim.targetNonce,
    });
    signedRevoke = await sponsorAccount.signTransaction({
      chainId,
      type: 'eip7702',
      nonce: sim.sponsorNonce,
      to: sponsorAccount.address,
      value: 0n,
      gas: revokeGasLimit,
      maxFeePerGas: sim.maxFee,
      maxPriorityFeePerGas: sim.maxPriorityFee,
      authorizationList: [revokeAuth],
    });
    expectedRevokeHash = keccak256(signedRevoke);
  }

  const fundNonce = includeRevoke ? sim.sponsorNonce + 1 : sim.sponsorNonce;
  const launchNonce = includeRevoke ? sim.targetNonce + 1 : sim.targetNonce;

  const signedFund = await sponsorAccount.signTransaction({
    chainId,
    type: 'eip1559',
    nonce: fundNonce,
    to: targetAccount.address,
    value: sim.fundWei,
    gas: fundGasLimit,
    maxFeePerGas: sim.maxFee,
    maxPriorityFeePerGas: sim.maxPriorityFee,
  });
  const expectedFundHash = keccak256(signedFund);

  const signedLaunch = await targetAccount.signTransaction({
    chainId,
    type: 'eip1559',
    nonce: launchNonce,
    to: montraSettings.contract.factoryAddress,
    data: launchData,
    value: sim.launchValueWei,
    gas: sim.gasLimit,
    maxFeePerGas: sim.maxFee,
    maxPriorityFeePerGas: sim.maxPriorityFee,
  });
  const expectedLaunchHash = keccak256(signedLaunch);

  assertCanBroadcast();

  const broadcastStart = Date.now();
  let revokeHash: Hex | undefined = expectedRevokeHash;
  let fundHash: Hex | undefined = expectedFundHash;
  let fundError: string | undefined;
  let launchHash: Hex | undefined;
  let l1InboxHash: Hex | undefined;
  let attempts = 0;

  if (montraSettings.execution.mode === 'hyperevm_inbox') {
    // -----------------------------------------------------------------------
    // MODE B: ATOMIC 0x03 L2 MESSAGE BATCH VIA HYPEREVM ROLLUP INBOX
    // -----------------------------------------------------------------------
    const hyperClient = options?.hyperClientOverride ?? getPublicClient(montraSettings.hyperEvm);
    const l2Txs = signedRevoke
      ? ([signedRevoke, signedFund, signedLaunch] as const)
      : ([signedFund, signedLaunch] as const);
    const batchBytes = encodeNitroL2Batch(l2Txs);
    const batchByteLen = BigInt((batchBytes.length - 2) / 2);

    if (preflight.maxInboxDataSize !== undefined && batchByteLen > preflight.maxInboxDataSize) {
      throw new Error(
        `Ukuran batch L2 (${batchByteLen.toString()} byte) melebihi batas maxDataSize Inbox (${preflight.maxInboxDataSize.toString()} byte).`,
      );
    }

    const inboxCalldata = encodeFunctionData({
      abi: HYPEREVM_INBOX_ABI,
      functionName: 'sendL2Message',
      args: [batchBytes],
    });
    const exactL1Gas = await hyperClient.estimateGas({
      account: sponsorAccount.address,
      to: montraSettings.contract.inboxAddress,
      data: inboxCalldata,
    });
    const l1GasLimit = (exactL1Gas * 125n) / 100n;
    const l1MaxFee = preflight.l1MaxFee ?? (await hyperClient.getGasPrice()) * 2n;

    const signedInboxTx = await sponsorAccount.signTransaction({
      chainId: montraSettings.hyperEvm.chainId,
      type: 'eip1559',
      nonce: sim.sponsorHyperNonce!,
      to: montraSettings.contract.inboxAddress,
      data: inboxCalldata,
      value: 0n,
      gas: l1GasLimit,
      maxFeePerGas: l1MaxFee,
      maxPriorityFeePerGas: preflight.l1MaxPriorityFee ?? 0n,
    });

    l1InboxHash = await hyperClient.sendRawTransaction({ serializedTransaction: signedInboxTx });
    attempts = 1;

    if (hooks?.onInboxSent) {
      void Promise.resolve(hooks.onInboxSent(l1InboxHash, expectedLaunchHash)).catch(
        () => undefined,
      );
    }

    const l1Receipt = await hyperClient.waitForTransactionReceipt({
      hash: l1InboxHash,
      pollingInterval: 500,
      timeout: 45_000,
    });
    if (l1Receipt.status !== 'success') {
      throw new Error(`Transaksi HyperEVM Inbox (${l1InboxHash}) reverted di L1.`);
    }

    launchHash = expectedLaunchHash;
    const broadcastDurationMs = Date.now() - broadcastStart;

    if (hooks?.onBroadcastComplete) {
      await Promise.resolve(
        hooks.onBroadcastComplete({
          executionMode: 'hyperevm_inbox',
          includeRevoke,
          ...(revokeHash ? { revokeHash } : {}),
          fundHash,
          launchHash,
          l1InboxHash,
          attempts,
          broadcastDurationMs,
        }),
      ).catch(() => undefined);
    }
  } else {
    // -----------------------------------------------------------------------
    // MODE A (DEFAULT): DIRECT ELYSIUM RPC HOT-PATH (ZERO HYPEREVM L1 NEEDED)
    // -----------------------------------------------------------------------
    const burstClient = options?.burstClient ?? getBurstPublicClient(montraSettings.network);

    if (signedRevoke) {
      revokeHash = await client.sendRawTransaction({ serializedTransaction: signedRevoke });
      if (hooks?.onRevokeSent) {
        void Promise.resolve(hooks.onRevokeSent(revokeHash)).catch(() => undefined);
      }
    }

    const fundPromise = client
      .sendRawTransaction({ serializedTransaction: signedFund })
      .then((hash) => {
        fundHash = hash;
      })
      .catch((err: unknown) => {
        if (isAlreadyKnownError(err)) {
          fundHash = expectedFundHash;
        } else {
          fundError = extractBlockchainError(err);
        }
      });

    const maxRetries = montraSettings.execution.launchRetries;
    const retryIntervalMs = montraSettings.execution.launchRetryIntervalMs;
    const burstDeadline = Date.now() + MAX_BURST_WALL_MS;
    const inFlight = new Set<Promise<void>>();
    let lastBurstError = '';

    for (let i = 0; i < maxRetries && !launchHash; i += 1) {
      if (Date.now() >= burstDeadline) {
        break;
      }
      while (inFlight.size >= MAX_BURST_INFLIGHT && !launchHash && Date.now() < burstDeadline) {
        await Promise.race(inFlight);
      }
      if (launchHash || Date.now() >= burstDeadline) {
        break;
      }

      attempts = i + 1;
      const attemptPromise = burstClient
        .sendRawTransaction({ serializedTransaction: signedLaunch })
        .then((hash) => {
          if (!launchHash) {
            launchHash = hash;
          }
        })
        .catch((err: unknown) => {
          if (isAlreadyKnownError(err)) {
            if (!launchHash) {
              launchHash = expectedLaunchHash;
            }
          } else {
            lastBurstError = extractBlockchainError(err);
          }
        })
        .finally(() => {
          inFlight.delete(attemptPromise);
        });

      inFlight.add(attemptPromise);
      await sleep(retryIntervalMs);
    }

    await fundPromise;

    if (!launchHash && inFlight.size > 0) {
      await Promise.race([Promise.allSettled(inFlight), sleep(POST_LOOP_SETTLE_MS)]);
    }

    if (!launchHash) {
      const existingTx = await client
        .getTransaction({ hash: expectedLaunchHash })
        .catch(() => undefined);
      if (existingTx) {
        launchHash = expectedLaunchHash;
      }
    }

    const broadcastDurationMs = Date.now() - broadcastStart;

    if (!launchHash) {
      const revInfo = revokeHash ? `Revoke TX: ${revokeHash}` : 'Revoke: skipped';
      const fundInfo = fundHash ? `Fund TX: ${fundHash}` : `Fund error: ${fundError ?? 'unknown'}`;
      throw new Error(
        `Gagal broadcast TX launch Montra setelah ${attempts} percobaan (${broadcastDurationMs} ms). ${revInfo} | ${fundInfo}${lastBurstError ? ` | Last RPC error: ${lastBurstError}` : ''}`,
      );
    }

    if (hooks?.onBroadcastComplete) {
      await Promise.resolve(
        hooks.onBroadcastComplete({
          executionMode: 'direct_rpc',
          includeRevoke,
          ...(revokeHash ? { revokeHash } : {}),
          ...(fundHash ? { fundHash } : {}),
          ...(fundError ? { fundError } : {}),
          launchHash,
          attempts,
          broadcastDurationMs,
        }),
      ).catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // WAIT FOR ELYSIUM RECEIPT & PARSE TokenLaunched EVENT
  // -------------------------------------------------------------------------
  const receiptPollingMs =
    montraSettings.execution.mode === 'hyperevm_inbox'
      ? Math.max(montraSettings.execution.receiptPollingMs, 1000)
      : montraSettings.execution.receiptPollingMs;

  const receipt = await client.waitForTransactionReceipt({
    hash: launchHash,
    pollingInterval: receiptPollingMs,
    timeout: montraSettings.execution.receiptTimeoutMs,
  });

  let tokenAddress: Address = sim.predictedToken;
  let poolId: Hex | undefined = sim.predictedPoolId;
  let firstBuyIn = 0n;
  let firstBuyOut = 0n;

  if (receipt.status === 'success') {
    const parsedLogs = parseEventLogs({
      abi: MONTRA_FACTORY_ABI,
      eventName: 'TokenLaunched',
      logs: receipt.logs,
    });
    if (parsedLogs.length > 0) {
      const args = parsedLogs[0].args;
      tokenAddress = getAddress(args.token);
      poolId = args.poolId;
      firstBuyIn = args.firstBuyIn;
      firstBuyOut = args.firstBuyOut;
    }
  }

  const postTargetBalance = await client
    .getBalance({ address: targetAccount.address })
    .catch(() => 0n);

  return {
    success: receipt.status === 'success',
    status: receipt.status,
    executionMode: montraSettings.execution.mode,
    includeRevoke,
    resolvedConfig: sim.resolvedConfig,
    tokenAddress,
    ...(poolId ? { poolId } : {}),
    firstBuyIn,
    firstBuyOut,
    ...(revokeHash ? { revokeHash } : {}),
    ...(fundHash ? { fundHash } : {}),
    ...(fundError ? { fundError } : {}),
    launchHash,
    ...(l1InboxHash ? { l1InboxHash } : {}),
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    ...(receipt.effectiveGasPrice !== undefined
      ? { effectiveGasPrice: receipt.effectiveGasPrice }
      : {}),
    creator: targetAccount.address,
    feeRouteMode: sim.feeRouteMode,
    feeRecipients: sim.feeRecipients,
    salt: sim.salt,
    metadataURI,
    launchFee: sim.fee,
    fundWei: sim.fundWei,
    postTargetBalance,
    attempts,
    broadcastDurationMs: Date.now() - broadcastStart,
    totalDurationMs: Date.now() - totalStart,
    explorerUrl: montraSettings.network.explorerUrl,
    hyperExplorerUrl: montraSettings.hyperEvm.explorerUrl,
    montraTokenUrl: `${MONTRA_WEB_BASE_URL}/token/${tokenAddress.toLowerCase()}`,
  };
}

export function generateRandomBytes32Salt(): Hex {
  return `0x${randomBytes(32).toString('hex')}` as Hex;
}

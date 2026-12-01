import type { Address, Hex } from 'viem';

export type LaunchpadId = 'pons' | 'montra';

export type MontraExecutionMode = 'direct_rpc' | 'hyperevm_inbox';

export type MontraRevokeMode = 'always' | 'if_delegated';

export type MontraFeeRouteMode = 'wallet' | 'holders' | 'creator';

export interface NetworkSettings {
  rpcUrl: string;
  chainId: number;
  chainName: string;
  explorerUrl: string;
}

export interface ContractSettings {
  factoryAddress: Address;
  launchConfigId: string;
  pairToken: Address;
  buybackEnabled: boolean;
  expectedEconomics: Hex;
}

export interface FeeSettings {
  fundAmountEth: string;
  creatorFeeRecipient: string;
  creatorTaxBps: number;
}

export interface ExecutionSettings {
  gasPriceMultiplierBps: number;
  gasLimitMultiplierBps: number;
  maxPriorityFeeWei: string;
  revokeGasLimit: string;
  fundGasLimit: string;
  sponsorGasReserveEth: string;
  safetyBufferEth: string;
  launchRetries: number;
  launchRetryIntervalMs: number;
  receiptPollingMs: number;
  receiptTimeoutMs: number;
}

export interface IpfsSettings {
  pinataGateway: string;
  pinataJwtEnc?: string;
}

export interface UserSettings {
  network: NetworkSettings;
  contract: ContractSettings;
  fee: FeeSettings;
  execution: ExecutionSettings;
  ipfs: IpfsSettings;
}

export interface EncryptedWalletBundle {
  sponsorPkEnc?: string;
  targetPkEnc?: string;
}

export interface DecryptedWallets {
  sponsorPk: Hex;
  targetPk: Hex;
}

export interface PartialDecryptedWallets {
  sponsorPk?: Hex;
  targetPk?: Hex;
}

export interface TokenSocials {
  twitter: string;
  telegram: string;
  discord: string;
  website: string;
  github: string;
}

export interface TokenDraft {
  name: string;
  symbol: string;
  logo: string;
  description: string;
  socials: TokenSocials;
  customSalt: string;
}

export interface TokenPreset {
  id: string;
  label: string;
  createdAt: string;
  updatedAt: string;
  draft: TokenDraft;
}

export interface AuthorizedUserEntry {
  userId: number;
  label?: string;
  addedBy: number;
  addedAt: string;
}

export interface UserProfile {
  userId: number;
  createdAt: string;
  updatedAt: string;
  activeLaunchpad: LaunchpadId;
  settings: UserSettings;
  wallets: EncryptedWalletBundle;
  montraSettings: MontraSettings;
  montraWallets: EncryptedWalletBundle;
  tokenDraft: TokenDraft;
  presets: TokenPreset[];
}

export interface MontraContractSettings {
  registryAddress: Address;
  factoryAddress: Address;
  lensAddress: Address;
  inboxAddress: Address;
  apiUrl: string;
}

export interface MontraPoolSettings {
  quoteAddress: Address;
  quoteSymbol: string;
  totalFeePips: number;
  earlyBuyFeeWindow: number;
  supplyTokens: string;
  firstBuyHype: string;
}

export interface MontraFeeSettings {
  routeMode: MontraFeeRouteMode;
  creatorFeeRecipient: string;
  fundAmountHype: string;
}

export interface MontraExecutionSettings {
  mode: MontraExecutionMode;
  revokeMode: MontraRevokeMode;
  gasPriceMultiplierBps: number;
  gasLimitMultiplierBps: number;
  l1GasPriceMultiplierBps: number;
  maxPriorityFeeWei: string;
  revokeGasLimit: string;
  fundGasLimit: string;
  sponsorGasReserveHype: string;
  l1SponsorGasReserveHype: string;
  safetyBufferHype: string;
  launchRetries: number;
  launchRetryIntervalMs: number;
  receiptPollingMs: number;
  receiptTimeoutMs: number;
}

export interface MontraSettings {
  network: NetworkSettings;
  hyperEvm: NetworkSettings;
  contract: MontraContractSettings;
  pool: MontraPoolSettings;
  fee: MontraFeeSettings;
  execution: MontraExecutionSettings;
}

export interface MontraRpcHealthResult {
  ok: boolean;
  latencyMs: number;
  blockNumber: bigint;
  gasPrice: bigint;
  launchFee: bigint;
  launchEnabled: boolean;
  configCount: number;
  chainId: number;
  rpcUrl: string;
  error?: string;
  hyperEvm?: {
    ok: boolean;
    latencyMs: number;
    blockNumber: bigint;
    gasPrice: bigint;
    chainId: number;
    inboxPaused: boolean;
    maxDataSize: bigint;
    rpcUrl: string;
    error?: string;
  };
}

export interface MontraWalletStatusResult {
  sponsorAddress?: Address;
  sponsorBalance?: bigint;
  sponsorHyperBalance?: bigint;
  targetAddress?: Address;
  targetBalance?: bigint;
  targetDelegation?: Eip7702DelegationInfo;
}

export interface MontraResolvedConfigSummary {
  configId: bigint;
  quoteAddress: Address;
  quoteSymbol: string;
  quoteNative: boolean;
  totalFeePips: number;
  protocolFeePips: number;
  lpFeePips: number;
  creatorFeePips: number;
  earlyBuyFeeWindow: number;
  earlyBuyFeeStartPips: number;
  openingUsd?: number;
}

export interface MontraSimulationResult {
  executionMode: MontraExecutionMode;
  includeRevoke: boolean;
  resolvedConfig: MontraResolvedConfigSummary;
  predictedToken: Address;
  predictedPoolId?: Hex;
  supplyWei: bigint;
  supplyTokens: string;
  fee: bigint;
  firstBuyWei: bigint;
  launchValueWei: bigint;
  gas: bigint;
  gasLimit: bigint;
  gasPrice: bigint;
  maxFee: bigint;
  maxPriorityFee: bigint;
  needed: bigint;
  fundWei: bigint;
  safetyBufferWei: bigint;
  sponsorGasReserveWei: bigint;
  sponsorAddress: Address;
  sponsorBalance: bigint;
  sponsorHyperBalance?: bigint;
  l1EstimatedGas?: bigint;
  l1EstimatedCostWei?: bigint;
  targetAddress: Address;
  targetBalance: bigint;
  targetDelegation: Eip7702DelegationInfo;
  targetNonce: number;
  sponsorNonce: number;
  sponsorHyperNonce?: number;
  creator: Address;
  feeRouteMode: MontraFeeRouteMode;
  feeRecipients: Address[];
  feeShares: number[];
  salt: Hex;
  usedStateOverride: boolean;
  durationMs: number;
}

export interface MontraLaunchBroadcastSummary {
  executionMode: MontraExecutionMode;
  includeRevoke: boolean;
  revokeHash?: Hex;
  fundHash?: Hex;
  fundError?: string;
  launchHash: Hex;
  l1InboxHash?: Hex;
  attempts: number;
  broadcastDurationMs: number;
}

export interface MontraLaunchHooks {
  onRevokeSent?: (revokeHash: Hex) => void | Promise<void>;
  onInboxSent?: (l1InboxHash: Hex, launchHash: Hex) => void | Promise<void>;
  onBroadcastComplete?: (summary: MontraLaunchBroadcastSummary) => void | Promise<void>;
}

export interface MontraLaunchResult {
  success: boolean;
  status: 'success' | 'reverted';
  executionMode: MontraExecutionMode;
  includeRevoke: boolean;
  resolvedConfig: MontraResolvedConfigSummary;
  tokenAddress: Address;
  poolId?: Hex;
  firstBuyIn: bigint;
  firstBuyOut: bigint;
  revokeHash?: Hex;
  fundHash?: Hex;
  fundError?: string;
  launchHash: Hex;
  l1InboxHash?: Hex;
  blockNumber: bigint;
  gasUsed: bigint;
  effectiveGasPrice?: bigint;
  creator: Address;
  feeRouteMode: MontraFeeRouteMode;
  feeRecipients: Address[];
  salt: Hex;
  metadataURI: string;
  launchFee: bigint;
  fundWei: bigint;
  postTargetBalance: bigint;
  attempts: number;
  broadcastDurationMs: number;
  totalDurationMs: number;
  explorerUrl: string;
  hyperExplorerUrl: string;
  montraTokenUrl: string;
}

export interface BotStoreData {
  version: 1;
  authorizedUsers: AuthorizedUserEntry[];
  users: Record<string, UserProfile>;
}

export interface Eip7702DelegationInfo {
  isDelegated: boolean;
  delegateAddress?: Address;
  rawCode: Hex;
}

export interface RpcHealthResult {
  ok: boolean;
  latencyMs: number;
  blockNumber: bigint;
  gasPrice: bigint;
  launchFee: bigint;
  chainId: number;
  rpcUrl: string;
  error?: string;
}

export interface WalletStatusResult {
  sponsorAddress?: Address;
  sponsorBalance?: bigint;
  targetAddress?: Address;
  targetBalance?: bigint;
  targetDelegation?: Eip7702DelegationInfo;
}

export interface SimulationResult {
  predictedToken: Address;
  predictedCurve: Address;
  fee: bigint;
  gas: bigint;
  gasLimit: bigint;
  gasPrice: bigint;
  maxFee: bigint;
  maxPriorityFee: bigint;
  needed: bigint;
  fundWei: bigint;
  safetyBufferWei: bigint;
  sponsorGasReserveWei: bigint;
  sponsorAddress: Address;
  sponsorBalance: bigint;
  targetAddress: Address;
  targetBalance: bigint;
  targetDelegation: Eip7702DelegationInfo;
  targetNonce: number;
  sponsorNonce: number;
  creator: Address;
  creatorFeeRecipient: Address;
  creatorTaxBps: number;
  salt: Hex;
  durationMs: number;
}

export interface LaunchBroadcastSummary {
  revokeHash: Hex;
  fundHash?: Hex;
  fundError?: string;
  launchHash: Hex;
  attempts: number;
  broadcastDurationMs: number;
}

export interface LaunchHooks {
  onRevokeSent?: (revokeHash: Hex) => void | Promise<void>;
  onBroadcastComplete?: (summary: LaunchBroadcastSummary) => void | Promise<void>;
}

export interface LaunchResult {
  success: boolean;
  status: 'success' | 'reverted';
  predictedToken: Address;
  predictedCurve: Address;
  revokeHash: Hex;
  fundHash?: Hex;
  fundError?: string;
  launchHash: Hex;
  blockNumber: bigint;
  gasUsed: bigint;
  effectiveGasPrice?: bigint;
  creator: Address;
  creatorFeeRecipient: Address;
  creatorTaxBps: number;
  salt: Hex;
  launchFee: bigint;
  fundWei: bigint;
  postTargetBalance: bigint;
  attempts: number;
  broadcastDurationMs: number;
  totalDurationMs: number;
  explorerUrl: string;
}

export interface EnvBootstrapDefaults {
  rpcUrl?: string;
  chainId?: number;
  chainName?: string;
  explorerUrl?: string;
  pinataGateway?: string;
  montraRpcUrl?: string;
  hyperEvmRpcUrl?: string;
}

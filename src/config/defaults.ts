import type { Address, Hex } from 'viem';
import type {
  ContractSettings,
  EnvBootstrapDefaults,
  ExecutionSettings,
  FeeSettings,
  IpfsSettings,
  MontraContractSettings,
  MontraExecutionSettings,
  MontraFeeSettings,
  MontraPoolSettings,
  MontraSettings,
  NetworkSettings,
  TokenDraft,
  TokenSocials,
  UserSettings,
} from '../types/domain.js';

export const DEFAULT_RPC_URL = 'https://rpc.mainnet.chain.robinhood.com';
export const DEFAULT_CHAIN_ID = 4663;
export const DEFAULT_CHAIN_NAME = 'Robinhood';
export const DEFAULT_EXPLORER_URL = 'https://robin.etherscan.io';

export const DEFAULT_FACTORY_ADDRESS: Address = '0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e';
export const DEFAULT_LAUNCH_CONFIG_ID = '0';
export const DEFAULT_PAIR_TOKEN: Address = '0x0000000000000000000000000000000000000000';
export const DEFAULT_BUYBACK_ENABLED = false;
export const DEFAULT_EXPECTED_ECONOMICS: Hex = `0x${'00'.repeat(32)}`;

export const DEFAULT_FUND_AMOUNT_ETH = '0.001';
export const DEFAULT_CREATOR_FEE_RECIPIENT = '';
export const DEFAULT_CREATOR_TAX_BPS = 300;

export const DEFAULT_GAS_PRICE_MULTIPLIER_BPS = 15000;
export const DEFAULT_GAS_LIMIT_MULTIPLIER_BPS = 12000;
export const DEFAULT_MAX_PRIORITY_FEE_WEI = '1';
export const DEFAULT_REVOKE_GAS_LIMIT = '300000';
export const DEFAULT_FUND_GAS_LIMIT = '100000';
export const DEFAULT_SPONSOR_GAS_RESERVE_ETH = '0.0001';
export const DEFAULT_SAFETY_BUFFER_ETH = '0.00005';
export const DEFAULT_LAUNCH_RETRIES = 400;
export const DEFAULT_LAUNCH_RETRY_INTERVAL_MS = 10;
export const DEFAULT_RECEIPT_POLLING_MS = 100;
export const DEFAULT_RECEIPT_TIMEOUT_MS = 60000;

export const DEFAULT_PINATA_GATEWAY = 'https://gateway.pinata.cloud/ipfs';

// -----------------------------------------------------------------------------
// Montra Markets (Elysium Mainnet + HyperEVM Inbox Fallback) Verified Defaults
// -----------------------------------------------------------------------------

export const DEFAULT_MONTRA_RPC_URL = 'https://rpc.elysium.kinetiq.xyz';
export const DEFAULT_MONTRA_CHAIN_ID = 99901;
export const DEFAULT_MONTRA_CHAIN_NAME = 'Elysium';
export const DEFAULT_MONTRA_EXPLORER_URL = 'https://elysium.kinetiq.xyz';

export const DEFAULT_HYPEREVM_RPC_URL = 'https://rpc.hyperliquid.xyz/evm';
export const DEFAULT_HYPEREVM_CHAIN_ID = 999;
export const DEFAULT_HYPEREVM_CHAIN_NAME = 'HyperEVM';
export const DEFAULT_HYPEREVM_EXPLORER_URL = 'https://hyperevmscan.io';

export const DEFAULT_MONTRA_REGISTRY_ADDRESS: Address =
  '0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7';
export const DEFAULT_MONTRA_FACTORY_ADDRESS: Address =
  '0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15';
export const DEFAULT_MONTRA_LENS_ADDRESS: Address =
  '0xb4c202910C40C3A83F6C55683460790AaEc487d4';
export const DEFAULT_HYPEREVM_INBOX_ADDRESS: Address =
  '0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff';
export const MONTRA_HOLDERS_SENTINEL: Address =
  '0x0000000000000000000000000000000000000001';
export const DEFAULT_MONTRA_API_URL = 'https://api.montramarkets.xyz';
export const MONTRA_WEB_BASE_URL = 'https://montramarkets.xyz';

export const DEFAULT_MONTRA_QUOTE_ADDRESS: Address =
  '0x0000000000000000000000000000000000000000';
export const DEFAULT_MONTRA_QUOTE_SYMBOL = 'HYPE';
export const DEFAULT_MONTRA_TOTAL_FEE_PIPS = 20_000; // 2%
export const DEFAULT_MONTRA_ANTI_SNIPE_WINDOW = 0; // Off
export const DEFAULT_MONTRA_SUPPLY_TOKENS = '1000000000'; // 1B
export const DEFAULT_MONTRA_FIRST_BUY_HYPE = '0';

export const DEFAULT_MONTRA_FUND_AMOUNT_HYPE = '0.01';
export const DEFAULT_MONTRA_GAS_PRICE_MULTIPLIER_BPS = 20_000; // 2.0x baseFee
export const DEFAULT_MONTRA_GAS_LIMIT_MULTIPLIER_BPS = 13_500; // 1.35x gas limit
export const DEFAULT_MONTRA_L1_GAS_PRICE_MULTIPLIER_BPS = 13_000; // 1.3x HyperEVM L1 gas
export const DEFAULT_MONTRA_MAX_PRIORITY_FEE_WEI = '1000000'; // 0.001 Gwei priority tip on Elysium
export const DEFAULT_MONTRA_REVOKE_GAS_LIMIT = '300000';
export const DEFAULT_MONTRA_FUND_GAS_LIMIT = '100000';
export const DEFAULT_MONTRA_SPONSOR_RESERVE_HYPE = '0.002';
export const DEFAULT_MONTRA_L1_SPONSOR_RESERVE_HYPE = '0.0005';
export const DEFAULT_MONTRA_SAFETY_BUFFER_HYPE = '0.001';
export const DEFAULT_MONTRA_LAUNCH_RETRIES = 200;
export const DEFAULT_MONTRA_LAUNCH_RETRY_INTERVAL_MS = 15;
export const DEFAULT_MONTRA_RECEIPT_POLLING_MS = 250;
export const DEFAULT_MONTRA_RECEIPT_TIMEOUT_MS = 90_000;

export function createDefaultMontraNetworkSettings(
  overrides?: EnvBootstrapDefaults,
): NetworkSettings {
  return {
    rpcUrl: overrides?.montraRpcUrl ?? DEFAULT_MONTRA_RPC_URL,
    chainId: DEFAULT_MONTRA_CHAIN_ID,
    chainName: DEFAULT_MONTRA_CHAIN_NAME,
    explorerUrl: DEFAULT_MONTRA_EXPLORER_URL,
  };
}

export function createDefaultHyperEvmNetworkSettings(
  overrides?: EnvBootstrapDefaults,
): NetworkSettings {
  return {
    rpcUrl: overrides?.hyperEvmRpcUrl ?? DEFAULT_HYPEREVM_RPC_URL,
    chainId: DEFAULT_HYPEREVM_CHAIN_ID,
    chainName: DEFAULT_HYPEREVM_CHAIN_NAME,
    explorerUrl: DEFAULT_HYPEREVM_EXPLORER_URL,
  };
}

export function createDefaultMontraContractSettings(): MontraContractSettings {
  return {
    registryAddress: DEFAULT_MONTRA_REGISTRY_ADDRESS,
    factoryAddress: DEFAULT_MONTRA_FACTORY_ADDRESS,
    lensAddress: DEFAULT_MONTRA_LENS_ADDRESS,
    inboxAddress: DEFAULT_HYPEREVM_INBOX_ADDRESS,
    apiUrl: DEFAULT_MONTRA_API_URL,
  };
}

export function createDefaultMontraPoolSettings(): MontraPoolSettings {
  return {
    quoteAddress: DEFAULT_MONTRA_QUOTE_ADDRESS,
    quoteSymbol: DEFAULT_MONTRA_QUOTE_SYMBOL,
    totalFeePips: DEFAULT_MONTRA_TOTAL_FEE_PIPS,
    earlyBuyFeeWindow: DEFAULT_MONTRA_ANTI_SNIPE_WINDOW,
    supplyTokens: DEFAULT_MONTRA_SUPPLY_TOKENS,
    firstBuyHype: DEFAULT_MONTRA_FIRST_BUY_HYPE,
  };
}

export function createDefaultMontraFeeSettings(): MontraFeeSettings {
  return {
    routeMode: 'wallet',
    creatorFeeRecipient: '',
    fundAmountHype: DEFAULT_MONTRA_FUND_AMOUNT_HYPE,
  };
}

export function createDefaultMontraExecutionSettings(): MontraExecutionSettings {
  return {
    mode: 'direct_rpc',
    revokeMode: 'always',
    gasPriceMultiplierBps: DEFAULT_MONTRA_GAS_PRICE_MULTIPLIER_BPS,
    gasLimitMultiplierBps: DEFAULT_MONTRA_GAS_LIMIT_MULTIPLIER_BPS,
    l1GasPriceMultiplierBps: DEFAULT_MONTRA_L1_GAS_PRICE_MULTIPLIER_BPS,
    maxPriorityFeeWei: DEFAULT_MONTRA_MAX_PRIORITY_FEE_WEI,
    revokeGasLimit: DEFAULT_MONTRA_REVOKE_GAS_LIMIT,
    fundGasLimit: DEFAULT_MONTRA_FUND_GAS_LIMIT,
    sponsorGasReserveHype: DEFAULT_MONTRA_SPONSOR_RESERVE_HYPE,
    l1SponsorGasReserveHype: DEFAULT_MONTRA_L1_SPONSOR_RESERVE_HYPE,
    safetyBufferHype: DEFAULT_MONTRA_SAFETY_BUFFER_HYPE,
    launchRetries: DEFAULT_MONTRA_LAUNCH_RETRIES,
    launchRetryIntervalMs: DEFAULT_MONTRA_LAUNCH_RETRY_INTERVAL_MS,
    receiptPollingMs: DEFAULT_MONTRA_RECEIPT_POLLING_MS,
    receiptTimeoutMs: DEFAULT_MONTRA_RECEIPT_TIMEOUT_MS,
  };
}

export function createDefaultMontraSettings(overrides?: EnvBootstrapDefaults): MontraSettings {
  return {
    network: createDefaultMontraNetworkSettings(overrides),
    hyperEvm: createDefaultHyperEvmNetworkSettings(overrides),
    contract: createDefaultMontraContractSettings(),
    pool: createDefaultMontraPoolSettings(),
    fee: createDefaultMontraFeeSettings(),
    execution: createDefaultMontraExecutionSettings(),
  };
}

export function createDefaultNetworkSettings(overrides?: EnvBootstrapDefaults): NetworkSettings {
  return {
    rpcUrl: overrides?.rpcUrl ?? DEFAULT_RPC_URL,
    chainId: overrides?.chainId ?? DEFAULT_CHAIN_ID,
    chainName: overrides?.chainName ?? DEFAULT_CHAIN_NAME,
    explorerUrl: overrides?.explorerUrl ?? DEFAULT_EXPLORER_URL,
  };
}

export function createDefaultContractSettings(): ContractSettings {
  return {
    factoryAddress: DEFAULT_FACTORY_ADDRESS,
    launchConfigId: DEFAULT_LAUNCH_CONFIG_ID,
    pairToken: DEFAULT_PAIR_TOKEN,
    buybackEnabled: DEFAULT_BUYBACK_ENABLED,
    expectedEconomics: DEFAULT_EXPECTED_ECONOMICS,
  };
}

export function createDefaultFeeSettings(): FeeSettings {
  return {
    fundAmountEth: DEFAULT_FUND_AMOUNT_ETH,
    creatorFeeRecipient: DEFAULT_CREATOR_FEE_RECIPIENT,
    creatorTaxBps: DEFAULT_CREATOR_TAX_BPS,
  };
}

export function createDefaultExecutionSettings(): ExecutionSettings {
  return {
    gasPriceMultiplierBps: DEFAULT_GAS_PRICE_MULTIPLIER_BPS,
    gasLimitMultiplierBps: DEFAULT_GAS_LIMIT_MULTIPLIER_BPS,
    maxPriorityFeeWei: DEFAULT_MAX_PRIORITY_FEE_WEI,
    revokeGasLimit: DEFAULT_REVOKE_GAS_LIMIT,
    fundGasLimit: DEFAULT_FUND_GAS_LIMIT,
    sponsorGasReserveEth: DEFAULT_SPONSOR_GAS_RESERVE_ETH,
    safetyBufferEth: DEFAULT_SAFETY_BUFFER_ETH,
    launchRetries: DEFAULT_LAUNCH_RETRIES,
    launchRetryIntervalMs: DEFAULT_LAUNCH_RETRY_INTERVAL_MS,
    receiptPollingMs: DEFAULT_RECEIPT_POLLING_MS,
    receiptTimeoutMs: DEFAULT_RECEIPT_TIMEOUT_MS,
  };
}

export function createDefaultIpfsSettings(overrides?: EnvBootstrapDefaults): IpfsSettings {
  return {
    pinataGateway: overrides?.pinataGateway ?? DEFAULT_PINATA_GATEWAY,
  };
}

export function createDefaultUserSettings(overrides?: EnvBootstrapDefaults): UserSettings {
  return {
    network: createDefaultNetworkSettings(overrides),
    contract: createDefaultContractSettings(),
    fee: createDefaultFeeSettings(),
    execution: createDefaultExecutionSettings(),
    ipfs: createDefaultIpfsSettings(overrides),
  };
}

export function createEmptyTokenSocials(): TokenSocials {
  return {
    twitter: '',
    telegram: '',
    discord: '',
    website: '',
    github: '',
  };
}

export function createEmptyTokenDraft(): TokenDraft {
  return {
    name: '',
    symbol: '',
    logo: '',
    description: '',
    socials: createEmptyTokenSocials(),
    customSalt: '',
  };
}

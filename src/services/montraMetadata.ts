import { getAddress, isAddress, zeroAddress, type Address } from 'viem';
import type { MontraResolvedConfigSummary, TokenDraft } from '../types/domain.js';
import { sniffImageMime, uploadJsonToPinata } from './pinata.js';

export const MAX_MONTRA_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB Montra API limit
const REQUEST_TIMEOUT_MS = 15_000;
const CONFIG_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface MontraQuoteEntry {
  address: Address;
  symbol: string;
  decimals: number;
  native: boolean;
  usd: number | null;
  enabled: boolean;
}

export interface MontraConfigRow {
  id: number;
  moduleSetId: number;
  quote: Address;
  baseSupply: string;
  tickSpacing: number;
  startTick: number;
  totalFeePips: number;
  totalFeeMinPips: number;
  protocolFeePips: number;
  lpFeePips: number;
  earlyBuyFeeStartPips: number;
  earlyBuyFeeWindow: number;
  enabled: boolean;
  openingUsd?: number;
}

export interface MontraConfigCatalog {
  chainId: number;
  launchFee: string;
  launchEnabled: boolean;
  contracts: {
    registry?: Address;
    factory?: Address;
    lens?: Address;
  };
  quotes: MontraQuoteEntry[];
  configs: MontraConfigRow[];
  fetchedAt: number;
}

interface RawMontraApiConfig {
  chainId?: number;
  launchFee?: string;
  launchEnabled?: boolean;
  contracts?: {
    registry?: string;
    factory?: string;
    lens?: string;
  };
  quotes?: Array<{
    address?: string;
    symbol?: string;
    decimals?: number;
    native?: boolean;
    usd?: number | null;
    enabled?: boolean;
  }>;
  configs?: Array<{
    id?: number;
    moduleSetId?: number;
    quote?: string;
    baseSupply?: string;
    tickSpacing?: number;
    startTick?: number;
    totalFeePips?: number;
    totalFeeMinPips?: number;
    protocolFeePips?: number;
    lpFeePips?: number;
    earlyBuyFeeStartPips?: number;
    earlyBuyFeeWindow?: number;
    enabled?: boolean;
    openingUsd?: number;
  }>;
}

const configCatalogCache = new Map<string, MontraConfigCatalog>();

function normalizeApiUrl(apiUrl: string): string {
  return apiUrl.trim().replace(/\/+$/, '');
}

export function clearMontraConfigCatalogCache(): void {
  configCatalogCache.clear();
}

export async function fetchMontraConfigCatalog(
  apiUrl: string,
  options?: { forceRefresh?: boolean; fetchImpl?: typeof fetch },
): Promise<MontraConfigCatalog> {
  const base = normalizeApiUrl(apiUrl);
  const now = Date.now();
  const cached = configCatalogCache.get(base);
  if (!options?.forceRefresh && cached && now - cached.fetchedAt < CONFIG_CACHE_TTL_MS) {
    return cached;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const response = await fetchImpl(`${base}/api/config`, {
    method: 'GET',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const bodyText = await response.text();
  if (!response.ok) {
    throw new Error(
      `Montra /api/config failed (HTTP ${response.status}): ${(bodyText || response.statusText).slice(0, 300)}`,
    );
  }

  let raw: RawMontraApiConfig;
  try {
    raw = JSON.parse(bodyText) as RawMontraApiConfig;
  } catch {
    throw new Error('Montra /api/config returned invalid JSON');
  }

  const quotes: MontraQuoteEntry[] = (raw.quotes ?? [])
    .filter((q) => q && typeof q.address === 'string' && isAddress(q.address) && q.enabled !== false)
    .map((q) => ({
      address: getAddress(q.address!),
      symbol: typeof q.symbol === 'string' && q.symbol.trim() ? q.symbol.trim() : 'UNKNOWN',
      decimals: typeof q.decimals === 'number' ? q.decimals : 18,
      native: Boolean(q.native) || q.address!.toLowerCase() === zeroAddress.toLowerCase(),
      usd: typeof q.usd === 'number' ? q.usd : null,
      enabled: q.enabled !== false,
    }));

  const configs: MontraConfigRow[] = (raw.configs ?? [])
    .filter(
      (c) =>
        c &&
        typeof c.id === 'number' &&
        typeof c.quote === 'string' &&
        isAddress(c.quote) &&
        c.enabled === true,
    )
    .map((c) => ({
      id: c.id!,
      moduleSetId: Number(c.moduleSetId ?? 0),
      quote: getAddress(c.quote!),
      baseSupply: typeof c.baseSupply === 'string' ? c.baseSupply : '1000000000000000000000000000',
      tickSpacing: Number(c.tickSpacing ?? 200),
      startTick: Number(c.startTick ?? 0),
      totalFeePips: Number(c.totalFeePips ?? 0),
      totalFeeMinPips: Number(c.totalFeeMinPips ?? 0),
      protocolFeePips: Number(c.protocolFeePips ?? 0),
      lpFeePips: Number(c.lpFeePips ?? 0),
      earlyBuyFeeStartPips: Number(c.earlyBuyFeeStartPips ?? 0),
      earlyBuyFeeWindow: Number(c.earlyBuyFeeWindow ?? 0),
      enabled: true,
      ...(typeof c.openingUsd === 'number' ? { openingUsd: c.openingUsd } : {}),
    }));

  const catalog: MontraConfigCatalog = {
    chainId: typeof raw.chainId === 'number' ? raw.chainId : 99901,
    launchFee: typeof raw.launchFee === 'string' ? raw.launchFee : '0',
    launchEnabled: raw.launchEnabled !== false,
    contracts: {
      ...(raw.contracts?.registry && isAddress(raw.contracts.registry)
        ? { registry: getAddress(raw.contracts.registry) }
        : {}),
      ...(raw.contracts?.factory && isAddress(raw.contracts.factory)
        ? { factory: getAddress(raw.contracts.factory) }
        : {}),
      ...(raw.contracts?.lens && isAddress(raw.contracts.lens)
        ? { lens: getAddress(raw.contracts.lens) }
        : {}),
    },
    quotes,
    configs,
    fetchedAt: now,
  };

  configCatalogCache.set(base, catalog);
  return catalog;
}

export function listFeeTiersForQuote(catalog: MontraConfigCatalog, quoteAddress: Address): number[] {
  const lower = quoteAddress.toLowerCase();
  const fees = new Set<number>();
  for (const row of catalog.configs) {
    if (row.enabled && row.quote.toLowerCase() === lower) {
      fees.add(row.totalFeePips);
    }
  }
  return Array.from(fees).sort((a, b) => a - b);
}

export function listAntiSnipeWindowsForSelection(
  catalog: MontraConfigCatalog,
  quoteAddress: Address,
  totalFeePips: number,
): number[] {
  const lower = quoteAddress.toLowerCase();
  const windows = new Set<number>();
  for (const row of catalog.configs) {
    if (row.enabled && row.quote.toLowerCase() === lower && row.totalFeePips === totalFeePips) {
      windows.add(row.earlyBuyFeeWindow);
    }
  }
  return Array.from(windows).sort((a, b) => a - b);
}

export function resolveMontraConfigRow(
  catalog: MontraConfigCatalog,
  quoteAddress: Address,
  totalFeePips: number,
  earlyBuyFeeWindow: number,
): MontraResolvedConfigSummary | undefined {
  const lower = quoteAddress.toLowerCase();
  const quoteEntry = catalog.quotes.find((q) => q.address.toLowerCase() === lower);

  const exact = catalog.configs.find(
    (c) =>
      c.enabled &&
      c.quote.toLowerCase() === lower &&
      c.totalFeePips === totalFeePips &&
      c.earlyBuyFeeWindow === earlyBuyFeeWindow,
  );
  if (!exact) {
    return undefined;
  }

  const creatorFeePips = Math.max(
    0,
    exact.totalFeePips - exact.protocolFeePips - exact.lpFeePips,
  );

  return {
    configId: BigInt(exact.id),
    quoteAddress: exact.quote,
    quoteSymbol:
      quoteEntry?.symbol ??
      (exact.quote.toLowerCase() === zeroAddress.toLowerCase() ? 'HYPE' : exact.quote.slice(0, 10)),
    quoteNative: exact.quote.toLowerCase() === zeroAddress.toLowerCase(),
    totalFeePips: exact.totalFeePips,
    protocolFeePips: exact.protocolFeePips,
    lpFeePips: exact.lpFeePips,
    creatorFeePips,
    earlyBuyFeeWindow: exact.earlyBuyFeeWindow,
    earlyBuyFeeStartPips: exact.earlyBuyFeeStartPips,
    ...(exact.openingUsd !== undefined ? { openingUsd: exact.openingUsd } : {}),
  };
}

export interface MontraUploadResult {
  uri: string;
  provider: 'montra' | 'pinata';
}

export async function uploadImageToMontra(
  buffer: Buffer | Uint8Array,
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MontraUploadResult> {
  if (buffer.byteLength === 0) {
    throw new Error('Image buffer is empty');
  }
  if (buffer.byteLength > MAX_MONTRA_IMAGE_BYTES) {
    throw new Error(
      `Image exceeds Montra API 2 MB limit (${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB)`,
    );
  }

  const sniffedMime = sniffImageMime(buffer);
  if (!sniffedMime) {
    throw new Error(
      'Invalid image binary content: file header does not match a genuine PNG, JPEG, WebP, or GIF image',
    );
  }

  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);

  const response = await fetchImpl(`${normalizeApiUrl(apiUrl)}/api/metadata/image`, {
    method: 'POST',
    headers: {
      'content-type': sniffedMime,
    },
    body: copy,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const bodyText = await response.text();
  if (!response.ok) {
    throw new Error(
      `Montra image upload failed (HTTP ${response.status}): ${(bodyText || response.statusText).slice(0, 300)}`,
    );
  }

  let parsed: { uri?: string; error?: string };
  try {
    parsed = JSON.parse(bodyText) as { uri?: string; error?: string };
  } catch {
    throw new Error('Montra image upload returned non-JSON response');
  }

  const uri = parsed.uri?.trim();
  if (!uri) {
    throw new Error(parsed.error || 'Montra image upload response missing uri');
  }

  return { uri, provider: 'montra' };
}

export interface MontraMetadataPayload {
  name: string;
  symbol: string;
  description: string;
  image: string;
  website?: string;
  twitter?: string;
  telegram?: string;
  discord?: string;
}

export function buildMontraMetadataPayload(draft: TokenDraft): MontraMetadataPayload {
  const payload: MontraMetadataPayload = {
    name: draft.name.trim(),
    symbol: draft.symbol.trim(),
    description: draft.description.trim(),
    image: draft.logo.trim(),
  };

  if (draft.socials.website.trim()) payload.website = draft.socials.website.trim();
  if (draft.socials.twitter.trim()) payload.twitter = draft.socials.twitter.trim();
  if (draft.socials.telegram.trim()) payload.telegram = draft.socials.telegram.trim();
  if (draft.socials.discord.trim()) payload.discord = draft.socials.discord.trim();
  return payload;
}

export async function uploadMetadataJsonToMontra(
  payload: MontraMetadataPayload,
  apiUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MontraUploadResult> {
  const response = await fetchImpl(`${normalizeApiUrl(apiUrl)}/api/metadata`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const bodyText = await response.text();
  if (!response.ok) {
    throw new Error(
      `Montra metadata upload failed (HTTP ${response.status}): ${(bodyText || response.statusText).slice(0, 300)}`,
    );
  }

  let parsed: { uri?: string; error?: string };
  try {
    parsed = JSON.parse(bodyText) as { uri?: string; error?: string };
  } catch {
    throw new Error('Montra metadata upload returned non-JSON response');
  }

  const uri = parsed.uri?.trim();
  if (!uri) {
    throw new Error(parsed.error || 'Montra metadata upload response missing uri');
  }

  return { uri, provider: 'montra' };
}

export async function prepareMontraMetadataUri(
  draft: TokenDraft,
  apiUrl: string,
  pinataFallback?: { jwt?: string; gatewayUrl: string },
  fetchImpl: typeof fetch = fetch,
): Promise<MontraUploadResult> {
  const payload = buildMontraMetadataPayload(draft);
  try {
    return await uploadMetadataJsonToMontra(payload, apiUrl, fetchImpl);
  } catch (montraErr: unknown) {
    if (pinataFallback?.jwt) {
      const pinned = await uploadJsonToPinata(
        payload as unknown as Record<string, unknown>,
        `${payload.symbol || 'token'}-metadata.json`,
        pinataFallback.jwt,
        pinataFallback.gatewayUrl,
        fetchImpl,
      );
      return { uri: `ipfs://${pinned.cid}`, provider: 'pinata' };
    }
    throw montraErr;
  }
}

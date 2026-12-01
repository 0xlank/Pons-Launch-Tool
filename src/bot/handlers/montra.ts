import type { Bot, Context } from 'grammy';
import { getAddress, isAddress, parseEther, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { evictPublicClient } from '../../blockchain/client.js';
import { extractBlockchainError } from '../../blockchain/launcher.js';
import { parseMontraSupplyTokens } from '../../blockchain/montraLauncher.js';
import {
  createDefaultHyperEvmNetworkSettings,
  createDefaultMontraExecutionSettings,
  createDefaultMontraNetworkSettings,
  DEFAULT_MONTRA_FUND_AMOUNT_HYPE,
} from '../../config/defaults.js';
import {
  fetchMontraConfigCatalog,
  listAntiSnipeWindowsForSelection,
  listFeeTiersForQuote,
  resolveMontraConfigRow,
} from '../../services/montraMetadata.js';
import type { BotStore } from '../../storage/store.js';
import type { EnvBootstrapDefaults, MontraFeeRouteMode } from '../../types/domain.js';
import {
  buildCancelInputKeyboard,
  buildMontraFeePickerKeyboard,
  buildMontraFeeRoutePickerKeyboard,
  buildMontraFirstBuyPickerKeyboard,
  buildMontraQuotePickerKeyboard,
  buildMontraSnipePickerKeyboard,
  buildMontraSupplyPickerKeyboard,
} from '../keyboards.js';
import {
  escapeHtml,
  formatAntiSnipeLabel,
  formatPipsPercent,
  formatSupplyReadable,
} from '../messages.js';
import {
  assertPublicHttpsUrl,
  parseEthAmount,
  parseEvmAddress,
  parseExplorerUrl,
  parseMultiplierToBps,
  parseNonNegativeBigInt,
  parsePositiveInt,
  parsePrivateKey,
  parseRpcUrl,
  truncateText,
} from '../parsers.js';
import type {
  PendingInputField,
  PendingInputState,
  ReturnScreen,
  SessionManager,
} from '../session.js';
import {
  answerCallbackSafe,
  deleteMessageSafe,
  deriveWalletAddresses,
  renderScreen,
  safeEditOrReply,
} from '../ui.js';

function isMontraPendingField(field: PendingInputField): boolean {
  return field.startsWith('montra_');
}

export function registerMontraHandlers(
  bot: Bot,
  store: BotStore,
  session: SessionManager,
  bootstrapDefaults?: EnvBootstrapDefaults,
): void {
  const promptField = async (
    ctx: Context,
    field: PendingInputField,
    returnScreen: ReturnScreen,
    promptHtml: string,
    sensitive = false,
  ): Promise<void> => {
    const userId = ctx.from!.id;
    await answerCallbackSafe(ctx);
    const msgId = await safeEditOrReply(ctx, promptHtml, buildCancelInputKeyboard());
    session.setPendingInput(userId, {
      field,
      returnScreen,
      sensitive,
      promptMessageId: msgId,
      chatId: ctx.chat?.id,
    });
  };

  // ---------------------------------------------------------------------------
  // Montra Pool & Fee Configuration Menus
  // ---------------------------------------------------------------------------

  bot.callbackQuery('mon:pool:menu', async (ctx) => {
    const userId = ctx.from.id;
    session.clearPendingInput(userId);
    await answerCallbackSafe(ctx);
    await renderScreen(ctx, store, userId, 'montra_pool');
  });

  bot.callbackQuery('mon:sync', async (ctx) => {
    const userId = ctx.from.id;
    session.clearPendingInput(userId);
    const mon = store.getUserProfile(userId).montraSettings;
    await answerCallbackSafe(ctx, { text: 'Menyinkronkan config live dari Montra...' });
    try {
      const catalog = await fetchMontraConfigCatalog(mon.contract.apiUrl, { forceRefresh: true });
      // Ensure current selection still matches an enabled row; if not, snap safely
      const currentMatch = resolveMontraConfigRow(
        catalog,
        mon.pool.quoteAddress,
        mon.pool.totalFeePips,
        mon.pool.earlyBuyFeeWindow,
      );
      if (!currentMatch && catalog.configs.length > 0) {
        const feeTiers = listFeeTiersForQuote(catalog, mon.pool.quoteAddress);
        const nextFee = feeTiers.includes(mon.pool.totalFeePips)
          ? mon.pool.totalFeePips
          : (feeTiers[0] ?? catalog.configs[0].totalFeePips);
        const windows = listAntiSnipeWindowsForSelection(catalog, mon.pool.quoteAddress, nextFee);
        const nextWindow = windows.includes(mon.pool.earlyBuyFeeWindow)
          ? mon.pool.earlyBuyFeeWindow
          : (windows[0] ?? 0);
        await store.updateMontraSettings(userId, (s) => {
          s.pool.totalFeePips = nextFee;
          s.pool.earlyBuyFeeWindow = nextWindow;
        });
      }
      await renderScreen(ctx, store, userId, 'montra_pool');
    } catch (err: unknown) {
      await safeEditOrReply(
        ctx,
        `❌ <b>Gagal Sync Config Montra</b>\n\n<code>${escapeHtml(truncateText(extractBlockchainError(err), 500))}</code>`,
      );
      await renderScreen(ctx, store, userId, 'montra_pool', { forceReply: true });
    }
  });

  bot.callbackQuery('mon:quote:menu', async (ctx) => {
    const userId = ctx.from.id;
    const mon = store.getUserProfile(userId).montraSettings;
    await answerCallbackSafe(ctx);
    try {
      const catalog = await fetchMontraConfigCatalog(mon.contract.apiUrl);
      await safeEditOrReply(
        ctx,
        [
          '💱 <b>Pilih Quote Pair Montra</b>',
          '',
          `Quote aktif: <b>${escapeHtml(mon.pool.quoteSymbol)}</b>`,
          '<i>★ = Native HYPE (mendukung Atomic First Buy langsung dengan HYPE).</i>',
        ].join('\n'),
        buildMontraQuotePickerKeyboard(catalog.quotes, mon.pool.quoteAddress),
      );
    } catch (err: unknown) {
      await answerCallbackSafe(ctx, {
        text: `Gagal memuat daftar quote: ${truncateText(extractBlockchainError(err), 120)}`,
        show_alert: true,
      });
    }
  });

  bot.callbackQuery(/^mon:quote:set:(0x[0-9a-f]{40})$/, async (ctx) => {
    const userId = ctx.from.id;
    const rawAddr = ctx.match[1];
    if (!isAddress(rawAddr)) {
      await answerCallbackSafe(ctx, { text: 'Alamat quote tidak valid.', show_alert: true });
      return;
    }
    const quoteAddress = getAddress(rawAddr);
    const mon = store.getUserProfile(userId).montraSettings;
    const catalog = await fetchMontraConfigCatalog(mon.contract.apiUrl).catch(() => undefined);
    const quoteEntry = catalog?.quotes.find(
      (q) => q.address.toLowerCase() === quoteAddress.toLowerCase(),
    );
    const isNative = quoteAddress.toLowerCase() === zeroAddress.toLowerCase();

    let nextFee = mon.pool.totalFeePips;
    let nextWindow = mon.pool.earlyBuyFeeWindow;
    if (catalog) {
      const fees = listFeeTiersForQuote(catalog, quoteAddress);
      if (fees.length > 0 && !fees.includes(nextFee)) {
        nextFee = fees[0];
      }
      const windows = listAntiSnipeWindowsForSelection(catalog, quoteAddress, nextFee);
      if (windows.length > 0 && !windows.includes(nextWindow)) {
        nextWindow = windows[0];
      }
    }

    const clearedFirstBuy = !isNative && mon.pool.firstBuyHype !== '0';
    await store.updateMontraSettings(userId, (s) => {
      s.pool.quoteAddress = quoteAddress;
      s.pool.quoteSymbol = quoteEntry?.symbol ?? (isNative ? 'HYPE' : quoteAddress.slice(0, 10));
      s.pool.totalFeePips = nextFee;
      s.pool.earlyBuyFeeWindow = nextWindow;
      if (!isNative) {
        s.pool.firstBuyHype = '0';
      }
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, {
      text: clearedFirstBuy
        ? `Quote diubah ke ${quoteEntry?.symbol ?? 'ERC-20'} (First Buy direset ke 0).`
        : `Quote diubah ke ${quoteEntry?.symbol ?? quoteAddress.slice(0, 8)}.`,
    });
    await renderScreen(ctx, store, userId, 'montra_pool');
  });

  bot.callbackQuery('mon:fee:menu', async (ctx) => {
    const userId = ctx.from.id;
    const mon = store.getUserProfile(userId).montraSettings;
    await answerCallbackSafe(ctx);
    const catalog = await fetchMontraConfigCatalog(mon.contract.apiUrl).catch(() => undefined);
    const tiers = catalog
      ? listFeeTiersForQuote(catalog, mon.pool.quoteAddress)
      : [10_000, 20_000, 30_000, 50_000, 100_000];
    await safeEditOrReply(
      ctx,
      [
        '📊 <b>Pilih Total Fee Tier Montra</b>',
        '',
        `Quote aktif: <b>${escapeHtml(mon.pool.quoteSymbol)}</b>`,
        `Fee saat ini: <b>${formatPipsPercent(mon.pool.totalFeePips)}</b>`,
        '<i>Total fee sudah termasuk bagian Creator, Protocol (0.4%), dan LP.</i>',
      ].join('\n'),
      buildMontraFeePickerKeyboard(
        tiers.length > 0 ? tiers : [10_000, 20_000, 30_000, 50_000, 100_000],
        mon.pool.totalFeePips,
      ),
    );
  });

  bot.callbackQuery(/^mon:fee:set:(\d+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const pips = Number(ctx.match[1]);
    const mon = store.getUserProfile(userId).montraSettings;
    const catalog = await fetchMontraConfigCatalog(mon.contract.apiUrl).catch(() => undefined);
    let nextWindow = mon.pool.earlyBuyFeeWindow;
    if (catalog) {
      const windows = listAntiSnipeWindowsForSelection(catalog, mon.pool.quoteAddress, pips);
      if (windows.length > 0 && !windows.includes(nextWindow)) {
        nextWindow = windows[0];
      }
    }
    await store.updateMontraSettings(userId, (s) => {
      s.pool.totalFeePips = pips;
      s.pool.earlyBuyFeeWindow = nextWindow;
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, { text: `Fee tier diatur ke ${formatPipsPercent(pips)}.` });
    await renderScreen(ctx, store, userId, 'montra_pool');
  });

  bot.callbackQuery('mon:snipe:menu', async (ctx) => {
    const userId = ctx.from.id;
    const mon = store.getUserProfile(userId).montraSettings;
    await answerCallbackSafe(ctx);
    const catalog = await fetchMontraConfigCatalog(mon.contract.apiUrl).catch(() => undefined);
    const windows = catalog
      ? listAntiSnipeWindowsForSelection(catalog, mon.pool.quoteAddress, mon.pool.totalFeePips)
      : [0, 5, 10, 30, 60, 300, 900, 1800];
    await safeEditOrReply(
      ctx,
      [
        '🛡️ <b>Pilih Anti-Snipe Window Montra</b>',
        '',
        `Aktif saat ini: <b>${escapeHtml(formatAntiSnipeLabel(mon.pool.earlyBuyFeeWindow))}</b>`,
        '<i>Selama jendela anti-snipe, fee buy mulai dari 99% lalu turun linear ke fee normal (First Buy creator bebas anti-snipe).</i>',
      ].join('\n'),
      buildMontraSnipePickerKeyboard(
        windows.length > 0 ? windows : [0],
        mon.pool.earlyBuyFeeWindow,
      ),
    );
  });

  bot.callbackQuery(/^mon:snipe:set:(\d+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const sec = Number(ctx.match[1]);
    await store.updateMontraSettings(userId, (s) => {
      s.pool.earlyBuyFeeWindow = sec;
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, {
      text: `Anti-Snipe diatur ke ${formatAntiSnipeLabel(sec)}.`,
    });
    await renderScreen(ctx, store, userId, 'montra_pool');
  });

  bot.callbackQuery('mon:sup:menu', async (ctx) => {
    const userId = ctx.from.id;
    const mon = store.getUserProfile(userId).montraSettings;
    await answerCallbackSafe(ctx);
    await safeEditOrReply(
      ctx,
      [
        '📦 <b>Pilih Total Supply Token Montra</b>',
        '',
        `Supply saat ini: <code>${escapeHtml(formatSupplyReadable(mon.pool.supplyTokens))}</code>`,
        '<i>Rentang valid Montra: 1B (1,000,000,000) hingga 1Q (1,000,000,000,000,000).</i>',
      ].join('\n'),
      buildMontraSupplyPickerKeyboard(mon.pool.supplyTokens),
    );
  });

  bot.callbackQuery(/^mon:sup:set:(\d+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const supplyRaw = ctx.match[1];
    try {
      const parsed = parseMontraSupplyTokens(supplyRaw);
      await store.updateMontraSettings(userId, (s) => {
        s.pool.supplyTokens = parsed.supplyTokens;
      });
      session.clearAllLaunchConfirmations();
      await answerCallbackSafe(ctx, {
        text: `Supply diatur ke ${formatSupplyReadable(parsed.supplyTokens)}.`,
      });
      await renderScreen(ctx, store, userId, 'montra_pool');
    } catch (err: unknown) {
      await answerCallbackSafe(ctx, {
        text: extractBlockchainError(err),
        show_alert: true,
      });
    }
  });

  bot.callbackQuery('mon:sup:custom', async (ctx) => {
    await promptField(
      ctx,
      'montra_pool_supply',
      'montra_pool',
      '📦 <b>Input Custom Total Supply (Montra)</b>\n\nKirim angka bulat jumlah token (1B – 1Q), contoh:\n<code>1000000000</code> (1 Miliar)',
    );
  });

  bot.callbackQuery('mon:route:menu', async (ctx) => {
    const userId = ctx.from.id;
    const mon = store.getUserProfile(userId).montraSettings;
    await answerCallbackSafe(ctx);
    await safeEditOrReply(
      ctx,
      [
        '💸 <b>Pilih Creator Fee Route Montra</b>',
        '',
        `• <b>Explicit Wallet (Aman):</b> Kirim 100% creator fee ke alamat aman Anda (${mon.fee.creatorFeeRecipient ? `<code>${escapeHtml(mon.fee.creatorFeeRecipient)}</code>` : '<i>belum diisi</i>'}) — direkomendasikan untuk anti-sweeper.`,
        '• <b>Holders Rewards:</b> Arahkan 100% creator fee otomatis ke seluruh holder token (<code>0x0000...0001</code>).',
        '• <b>Creator Wallet (Target):</b> Kirim ke Target Wallet sendiri (⚠️ jangan pakai jika Target compromised!).',
      ].join('\n'),
      buildMontraFeeRoutePickerKeyboard(mon.fee.routeMode),
    );
  });

  bot.callbackQuery(/^mon:route:set:(wallet|holders|creator)$/, async (ctx) => {
    const userId = ctx.from.id;
    const mode = ctx.match[1] as MontraFeeRouteMode;
    await store.updateMontraSettings(userId, (s) => {
      s.fee.routeMode = mode;
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, {
      text:
        mode === 'holders'
          ? 'Creator fee diarahkan ke Holders Rewards (0x...0001).'
          : mode === 'creator'
            ? 'Creator fee diarahkan ke Creator Wallet (Target).'
            : 'Creator fee route diatur ke Explicit Wallet.',
    });
    await renderScreen(ctx, store, userId, 'montra_pool');
  });

  bot.callbackQuery('mon:buy:menu', async (ctx) => {
    const userId = ctx.from.id;
    const mon = store.getUserProfile(userId).montraSettings;
    const isNative = mon.pool.quoteAddress.toLowerCase() === zeroAddress.toLowerCase();
    if (!isNative) {
      await answerCallbackSafe(ctx, {
        text: `⚠️ Atomic First Buy hanya tersedia untuk Quote native HYPE (saat ini: ${mon.pool.quoteSymbol}).`,
        show_alert: true,
      });
      return;
    }
    await answerCallbackSafe(ctx);
    await safeEditOrReply(
      ctx,
      [
        '🛒 <b>Atomic First Buy (Dev Buy) — Montra</b>',
        '',
        `Jumlah saat ini: <b>${escapeHtml(mon.pool.firstBuyHype || '0')} HYPE</b>`,
        '<i>Dieksekusi atomik di dalam transaksi launch (bebas anti-snipe!). Dana Sponsor → Target otomatis ditambah sesuai nilai First Buy.</i>',
      ].join('\n'),
      buildMontraFirstBuyPickerKeyboard(mon.pool.firstBuyHype || '0'),
    );
  });

  bot.callbackQuery(/^mon:buy:set:([0-9.]+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const amount = ctx.match[1];
    await store.updateMontraSettings(userId, (s) => {
      s.pool.firstBuyHype = amount;
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, {
      text: amount === '0' ? 'First Buy dinonaktifkan (0 HYPE).' : `First Buy diatur ke ${amount} HYPE.`,
    });
    await renderScreen(ctx, store, userId, 'montra_pool');
  });

  bot.callbackQuery('mon:buy:custom', async (ctx) => {
    await promptField(
      ctx,
      'montra_pool_first_buy',
      'montra_pool',
      '🛒 <b>Input Custom First Buy (HYPE)</b>\n\nKirim jumlah HYPE (contoh: <code>0.15</code>, atau <code>0</code> untuk mematikan).',
    );
  });

  // ---------------------------------------------------------------------------
  // Montra Wallet Prompts (Isolated from Pons Robinhood Wallets)
  // ---------------------------------------------------------------------------

  bot.callbackQuery('mon:wal:sponsor', async (ctx) => {
    await promptField(
      ctx,
      'montra_wallet_sponsor_pk',
      'wallets',
      [
        '🔑 <b>Set / Ganti Sponsor Wallet PK (Montra — Elysium)</b>',
        '',
        'Kirim Private Key Sponsor Wallet Montra (64 karakter hex, dengan atau tanpa <code>0x</code>).',
        'Wallet ini mendanai HYPE ke Target &amp; mengirim TX Revoke EIP-7702 di Elysium.',
        '<i>🔒 Tersimpan terpisah dari wallet Robinhood, terenkripsi AES-256-GCM, dan pesan otomatis dihapus.</i>',
      ].join('\n'),
      true,
    );
  });

  bot.callbackQuery('mon:wal:target', async (ctx) => {
    await promptField(
      ctx,
      'montra_wallet_target_pk',
      'wallets',
      [
        '🎯 <b>Set / Ganti Target Wallet PK (Montra — Token Creator)</b>',
        '',
        'Kirim Private Key Target Wallet Montra (64 karakter hex, dengan atau tanpa <code>0x</code>).',
        'Wallet ini menjadi Creator token di Montra LaunchFactory.',
        '<i>🔒 Tersimpan terpisah dari wallet Robinhood, terenkripsi AES-256-GCM, dan pesan otomatis dihapus.</i>',
      ].join('\n'),
      true,
    );
  });

  bot.callbackQuery('mon:wal:fee_rec', async (ctx) => {
    await promptField(
      ctx,
      'montra_creator_fee_recipient',
      'wallets',
      [
        '💸 <b>Set / Ganti Creator Fee Wallet (Montra)</b>',
        '',
        'Kirim alamat EVM tujuan penerima creator fee Montra (<code>0x...</code>).',
        '<i>⚠️ Wajib alamat valid, bukan zero address, dan bukan Target Wallet Montra.</i>',
      ].join('\n'),
    );
  });

  // ---------------------------------------------------------------------------
  // Montra Settings (Network/RPC & Execution/Gas)
  // ---------------------------------------------------------------------------

  bot.callbackQuery('mon:set:net', async (ctx) => {
    const userId = ctx.from.id;
    session.clearPendingInput(userId);
    await answerCallbackSafe(ctx);
    await renderScreen(ctx, store, userId, 'montra_set_network');
  });

  bot.callbackQuery('mon:set:net:rpc', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_rpc_url',
      'montra_set_network',
      '🔗 <b>Ubah Elysium RPC URL</b>\n\nKirim URL RPC Elysium berbasis <code>https://</code>, contoh:\n<code>https://elysium-mainnet.g.alchemy.com/v2/API_KEY</code>\natau publik:\n<code>https://rpc.elysium.kinetiq.xyz</code>',
    );
  });

  bot.callbackQuery('mon:set:net:explorer', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_explorer_url',
      'montra_set_network',
      '🔍 <b>Ubah Elysium Explorer URL</b>\n\nKirim base URL explorer (default: <code>https://elysium.kinetiq.xyz</code>).',
    );
  });

  bot.callbackQuery('mon:set:net:hyper', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_hyper_rpc_url',
      'montra_set_network',
      '🔗 <b>Ubah HyperEVM RPC URL (Fallback Inbox)</b>\n\nKirim URL RPC HyperEVM berbasis <code>https://</code>, contoh:\n<code>https://hyperliquid-mainnet.g.alchemy.com/v2/API_KEY</code>\natau publik:\n<code>https://rpc.hyperliquid.xyz/evm</code>',
    );
  });

  bot.callbackQuery('mon:set:net:reset', async (ctx) => {
    const userId = ctx.from.id;
    const prev = store.getUserProfile(userId).montraSettings;
    await store.updateMontraSettings(userId, (s) => {
      s.network = createDefaultMontraNetworkSettings(bootstrapDefaults);
      s.hyperEvm = createDefaultHyperEvmNetworkSettings(bootstrapDefaults);
    });
    evictPublicClient(prev.network);
    evictPublicClient(prev.hyperEvm);
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, { text: '✅ Network Montra dikembalikan ke default.' });
    await renderScreen(ctx, store, userId, 'montra_set_network');
  });

  bot.callbackQuery('mon:set:gas', async (ctx) => {
    const userId = ctx.from.id;
    session.clearPendingInput(userId);
    await answerCallbackSafe(ctx);
    await renderScreen(ctx, store, userId, 'montra_set_gas');
  });

  bot.callbackQuery('mon:set:gas:mode', async (ctx) => {
    const userId = ctx.from.id;
    const updated = await store.updateMontraSettings(userId, (s) => {
      s.execution.mode = s.execution.mode === 'direct_rpc' ? 'hyperevm_inbox' : 'direct_rpc';
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, {
      text:
        updated.execution.mode === 'direct_rpc'
          ? '⚡ Mode: Direct Elysium RPC (cukup HYPE Elysium)'
          : '📦 Mode: HyperEVM Inbox 0x03 Batch (butuh sedikit HYPE di HyperEVM)',
    });
    await renderScreen(ctx, store, userId, 'montra_set_gas');
  });

  bot.callbackQuery('mon:set:gas:revoke', async (ctx) => {
    const userId = ctx.from.id;
    const updated = await store.updateMontraSettings(userId, (s) => {
      s.execution.revokeMode = s.execution.revokeMode === 'always' ? 'if_delegated' : 'always';
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, {
      text:
        updated.execution.revokeMode === 'always'
          ? '🔓 Revoke Mode: Always (3-TX anti-sweeper)'
          : '🔓 Revoke Mode: If Delegated (2-TX jika Target bersih)',
    });
    await renderScreen(ctx, store, userId, 'montra_set_gas');
  });

  bot.callbackQuery('mon:set:gas:fund', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_fund_amount',
      'montra_set_gas',
      `💵 <b>Ubah Fund Amount HYPE (Sponsor → Target)</b>\n\nKirim jumlah HYPE (default: <code>${DEFAULT_MONTRA_FUND_AMOUNT_HYPE}</code>). Jika First Buy aktif, dana otomatis disesuaikan minimal menutupi First Buy + gas.`,
    );
  });

  bot.callbackQuery('mon:set:gas:gpm', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_gas_price_mult',
      'montra_set_gas',
      '⛽ <b>Ubah Gas Price Multiplier Montra</b>\n\nKirim multiplier <code>1.0</code> – <code>10.0</code> (default: <code>2.0</code>).',
    );
  });

  bot.callbackQuery('mon:set:gas:glm', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_gas_limit_mult',
      'montra_set_gas',
      '📐 <b>Ubah Gas Limit Multiplier Montra</b>\n\nKirim multiplier <code>1.0</code> – <code>10.0</code> (default: <code>1.35</code>).',
    );
  });

  bot.callbackQuery('mon:set:gas:prio', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_priority_fee',
      'montra_set_gas',
      '⚡ <b>Ubah Max Priority Fee Elysium (wei)</b>\n\nElysium mengurutkan TX berdasarkan priority fee. Kirim angka wei non-negatif (default: <code>1000000</code> = 0.001 Gwei).',
    );
  });

  bot.callbackQuery('mon:set:gas:retries', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_launch_retries',
      'montra_set_gas',
      '🔁 <b>Ubah Burst Launch Retries (Montra Direct RPC)</b>\n\nKirim jumlah percobaan <code>1</code> – <code>1000</code> (default: <code>200</code>).',
    );
  });

  bot.callbackQuery('mon:set:gas:interval', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_retry_interval',
      'montra_set_gas',
      '⏱️ <b>Ubah Burst Retry Interval (ms)</b>\n\nKirim jeda antar burst dalam ms <code>5</code> – <code>1000</code> (default: <code>15</code>).',
    );
  });

  bot.callbackQuery('mon:set:gas:timeout', async (ctx) => {
    await promptField(
      ctx,
      'montra_set_receipt_timeout',
      'montra_set_gas',
      '⌛ <b>Ubah Receipt Timeout Montra (ms)</b>\n\nKirim timeout dalam ms <code>5000</code> – <code>180000</code> (default: <code>90000</code>).',
    );
  });

  bot.callbackQuery('mon:set:gas:reset', async (ctx) => {
    const userId = ctx.from.id;
    await store.updateMontraSettings(userId, (s) => {
      s.execution = createDefaultMontraExecutionSettings();
      s.fee.fundAmountHype = DEFAULT_MONTRA_FUND_AMOUNT_HYPE;
    });
    session.clearAllLaunchConfirmations();
    await answerCallbackSafe(ctx, { text: '✅ Eksekusi & Gas Montra dikembalikan ke default.' });
    await renderScreen(ctx, store, userId, 'montra_set_gas');
  });
}

export async function handleMontraPendingInput(
  ctx: Context,
  store: BotStore,
  session: SessionManager,
  pending: PendingInputState,
): Promise<boolean> {
  if (!isMontraPendingField(pending.field)) {
    return false;
  }

  const userId = ctx.from!.id;
  const text = ctx.message?.text?.trim() ?? '';

  if (
    pending.field === 'montra_wallet_sponsor_pk' ||
    pending.field === 'montra_wallet_target_pk'
  ) {
    const deleted = await deleteMessageSafe(ctx);
    const deleteNote = deleted
      ? '<i>Pesan berisi private key sudah dihapus otomatis.</i>'
      : '<i>⚠️ Bot gagal menghapus pesan otomatis — segera hapus pesan private key Anda secara manual!</i>';

    const parsed = parsePrivateKey(text);
    if (!parsed.ok) {
      await ctx.reply(`❌ ${escapeHtml(parsed.error)}\n${deleteNote}`, {
        parse_mode: 'HTML',
        reply_markup: buildCancelInputKeyboard(),
      });
      return true;
    }

    let account: ReturnType<typeof privateKeyToAccount>;
    try {
      account = privateKeyToAccount(parsed.value);
    } catch {
      await ctx.reply(
        `❌ Private key tidak dapat diproses menjadi akun EVM valid.\n${deleteNote}`,
        { parse_mode: 'HTML', reply_markup: buildCancelInputKeyboard() },
      );
      return true;
    }

    const derived = deriveWalletAddresses(store, userId, 'montra');
    if (
      pending.field === 'montra_wallet_sponsor_pk' &&
      derived.targetAddress &&
      derived.targetAddress.toLowerCase() === account.address.toLowerCase()
    ) {
      await ctx.reply(
        `❌ Montra Sponsor Wallet tidak boleh sama dengan Montra Target Wallet.\n${deleteNote}`,
        { parse_mode: 'HTML', reply_markup: buildCancelInputKeyboard() },
      );
      return true;
    }
    if (
      pending.field === 'montra_wallet_target_pk' &&
      derived.sponsorAddress &&
      derived.sponsorAddress.toLowerCase() === account.address.toLowerCase()
    ) {
      await ctx.reply(
        `❌ Montra Target Wallet tidak boleh sama dengan Montra Sponsor Wallet.\n${deleteNote}`,
        { parse_mode: 'HTML', reply_markup: buildCancelInputKeyboard() },
      );
      return true;
    }
    if (pending.field === 'montra_wallet_target_pk') {
      const fee = store.getUserProfile(userId).montraSettings.fee;
      if (
        fee.routeMode === 'wallet' &&
        fee.creatorFeeRecipient.trim() &&
        fee.creatorFeeRecipient.trim().toLowerCase() === account.address.toLowerCase()
      ) {
        await ctx.reply(
          `❌ Montra Target Wallet tidak boleh sama dengan Creator Fee Wallet aktif (<code>${escapeHtml(fee.creatorFeeRecipient)}</code>). Ganti Creator Fee Wallet atau pindah ke mode Holders terlebih dahulu.\n${deleteNote}`,
          { parse_mode: 'HTML', reply_markup: buildCancelInputKeyboard() },
        );
        return true;
      }
    }

    if (pending.field === 'montra_wallet_sponsor_pk') {
      await store.setMontraSponsorPrivateKey(userId, parsed.value);
      session.clearPendingInput(userId);
      session.clearAllLaunchConfirmations();
      await ctx.reply(
        `✅ <b>Montra Sponsor Wallet tersimpan!</b>\nAlamat: <code>${escapeHtml(account.address)}</code>\n${deleteNote}`,
        { parse_mode: 'HTML' },
      );
    } else {
      await store.setMontraTargetPrivateKey(userId, parsed.value);
      session.clearPendingInput(userId);
      session.clearAllLaunchConfirmations();
      await ctx.reply(
        `✅ <b>Montra Target Wallet tersimpan!</b>\nAlamat: <code>${escapeHtml(account.address)}</code>\n${deleteNote}`,
        { parse_mode: 'HTML' },
      );
    }

    await renderScreen(ctx, store, userId, pending.returnScreen, { forceReply: true });
    return true;
  }

  if (!text) {
    await ctx.reply('❌ Kirim nilai teks yang valid.', {
      parse_mode: 'HTML',
      reply_markup: buildCancelInputKeyboard(),
    });
    return true;
  }

  const fail = async (errorMsg: string): Promise<true> => {
    await ctx.reply(`❌ ${escapeHtml(errorMsg)}`, {
      parse_mode: 'HTML',
      reply_markup: buildCancelInputKeyboard(),
    });
    return true;
  };

  switch (pending.field) {
    case 'montra_creator_fee_recipient': {
      const parsed = parseEvmAddress(text, { allowZero: false });
      if (!parsed.ok) return fail(parsed.error);
      const derived = deriveWalletAddresses(store, userId, 'montra');
      if (
        derived.targetAddress &&
        derived.targetAddress.toLowerCase() === parsed.value.toLowerCase()
      ) {
        return fail('Creator Fee Wallet tidak boleh sama dengan Target Wallet Montra.');
      }
      await store.updateMontraSettings(userId, (s) => {
        s.fee.creatorFeeRecipient = parsed.value;
        s.fee.routeMode = 'wallet';
      });
      await ctx.reply(
        `✅ <b>Creator Fee Wallet Montra tersimpan!</b>\nAlamat: <code>${escapeHtml(parsed.value)}</code>`,
        { parse_mode: 'HTML' },
      );
      break;
    }
    case 'montra_pool_supply': {
      try {
        const parsed = parseMontraSupplyTokens(text);
        await store.updateMontraSettings(userId, (s) => {
          s.pool.supplyTokens = parsed.supplyTokens;
        });
      } catch (err: unknown) {
        return fail(err instanceof Error ? err.message : String(err));
      }
      break;
    }
    case 'montra_pool_first_buy': {
      const parsed = parseEthAmount(text, { allowZero: true, maxWei: parseEther('100') });
      if (!parsed.ok) return fail(parsed.error.replaceAll('ETH', 'HYPE'));
      await store.updateMontraSettings(userId, (s) => {
        s.pool.firstBuyHype = parsed.value.wei === 0n ? '0' : parsed.value.eth;
      });
      break;
    }
    case 'montra_set_rpc_url': {
      const parsed = parseRpcUrl(text);
      if (!parsed.ok) return fail(parsed.error);
      const ssrf = await assertPublicHttpsUrl(parsed.value);
      if (!ssrf.ok) return fail(ssrf.error);
      const prevNet = store.getUserProfile(userId).montraSettings.network;
      await store.updateMontraSettings(userId, (s) => {
        s.network.rpcUrl = parsed.value;
      });
      evictPublicClient(prevNet);
      break;
    }
    case 'montra_set_explorer_url': {
      const parsed = parseExplorerUrl(text);
      if (!parsed.ok) return fail(parsed.error);
      const ssrf = await assertPublicHttpsUrl(parsed.value);
      if (!ssrf.ok) return fail(ssrf.error);
      const prevNet = store.getUserProfile(userId).montraSettings.network;
      await store.updateMontraSettings(userId, (s) => {
        s.network.explorerUrl = parsed.value;
      });
      evictPublicClient(prevNet);
      break;
    }
    case 'montra_set_hyper_rpc_url': {
      const parsed = parseRpcUrl(text);
      if (!parsed.ok) return fail(parsed.error);
      const ssrf = await assertPublicHttpsUrl(parsed.value);
      if (!ssrf.ok) return fail(ssrf.error);
      const prevNet = store.getUserProfile(userId).montraSettings.hyperEvm;
      await store.updateMontraSettings(userId, (s) => {
        s.hyperEvm.rpcUrl = parsed.value;
      });
      evictPublicClient(prevNet);
      break;
    }
    case 'montra_set_fund_amount': {
      const parsed = parseEthAmount(text, { allowZero: false, maxWei: parseEther('100') });
      if (!parsed.ok) return fail(parsed.error.replaceAll('ETH', 'HYPE'));
      await store.updateMontraSettings(userId, (s) => {
        s.fee.fundAmountHype = parsed.value.eth;
      });
      break;
    }
    case 'montra_set_gas_price_mult': {
      const parsed = parseMultiplierToBps(text);
      if (!parsed.ok) return fail(parsed.error);
      await store.updateMontraSettings(userId, (s) => {
        s.execution.gasPriceMultiplierBps = parsed.value;
      });
      break;
    }
    case 'montra_set_gas_limit_mult': {
      const parsed = parseMultiplierToBps(text);
      if (!parsed.ok) return fail(parsed.error);
      await store.updateMontraSettings(userId, (s) => {
        s.execution.gasLimitMultiplierBps = parsed.value;
      });
      break;
    }
    case 'montra_set_priority_fee': {
      const parsed = parseNonNegativeBigInt(text, {
        min: 0n,
        max: 100_000_000_000n,
        label: 'Max Priority Fee (maks 100 Gwei)',
      });
      if (!parsed.ok) return fail(parsed.error);
      await store.updateMontraSettings(userId, (s) => {
        s.execution.maxPriorityFeeWei = parsed.value.toString();
      });
      break;
    }
    case 'montra_set_launch_retries': {
      const parsed = parsePositiveInt(text, { min: 1, max: 1000, label: 'Launch Retries' });
      if (!parsed.ok) return fail(parsed.error);
      await store.updateMontraSettings(userId, (s) => {
        s.execution.launchRetries = parsed.value;
      });
      break;
    }
    case 'montra_set_retry_interval': {
      const parsed = parsePositiveInt(text, {
        min: 5,
        max: 1000,
        label: 'Retry Interval (ms)',
      });
      if (!parsed.ok) return fail(parsed.error);
      await store.updateMontraSettings(userId, (s) => {
        s.execution.launchRetryIntervalMs = parsed.value;
      });
      break;
    }
    case 'montra_set_receipt_timeout': {
      const parsed = parsePositiveInt(text, {
        min: 5000,
        max: 180_000,
        label: 'Receipt Timeout (ms)',
      });
      if (!parsed.ok) return fail(parsed.error);
      await store.updateMontraSettings(userId, (s) => {
        s.execution.receiptTimeoutMs = parsed.value;
      });
      break;
    }
    default:
      return false;
  }

  session.clearPendingInput(userId);
  session.clearAllLaunchConfirmations();
  await renderScreen(ctx, store, userId, pending.returnScreen, { forceReply: true });
  return true;
}

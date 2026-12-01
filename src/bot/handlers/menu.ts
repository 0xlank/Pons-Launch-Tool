import type { Bot, CallbackQueryContext, Context } from 'grammy';
import { checkRpcHealth, checkWalletsStatus } from '../../blockchain/launcher.js';
import { checkMontraRpcHealth, checkMontraWalletsStatus } from '../../blockchain/montraLauncher.js';
import type { BotStore } from '../../storage/store.js';
import type { LaunchpadId } from '../../types/domain.js';
import {
  buildBackToMainKeyboard,
  buildResetConfirmKeyboard,
} from '../keyboards.js';
import {
  formatMontraRpcHealthReport,
  formatResetConfirm,
  formatRpcHealthReport,
} from '../messages.js';
import type { SessionManager } from '../session.js';
import { answerCallbackSafe, renderScreen, safeEditOrReply } from '../ui.js';

async function buildActiveRpcReport(store: BotStore, userId: number): Promise<string> {
  const profile = store.getUserProfile(userId);
  if (profile.activeLaunchpad === 'montra') {
    const wallets = store.getDecryptedMontraWallets(userId);
    const [health, walletStatus] = await Promise.all([
      checkMontraRpcHealth(profile.montraSettings),
      checkMontraWalletsStatus(profile.montraSettings, wallets).catch(() => ({})),
    ]);
    return formatMontraRpcHealthReport(health, walletStatus, profile.montraSettings);
  }

  const wallets = store.getDecryptedWallets(userId);
  const [health, walletStatus] = await Promise.all([
    checkRpcHealth(profile.settings.network, profile.settings.contract),
    checkWalletsStatus(profile.settings.network, wallets).catch(() => ({})),
  ]);
  return formatRpcHealthReport(
    health,
    walletStatus,
    profile.settings.fee,
    profile.settings.network,
  );
}

export function registerMenuHandlers(
  bot: Bot,
  store: BotStore,
  session: SessionManager,
): void {
  bot.command(['start', 'menu'], async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId) {
      return;
    }
    session.clearPendingInput(userId);
    await renderScreen(ctx, store, userId, 'main', { forceReply: true });
  });

  bot.command('cancel', async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId) {
      return;
    }
    const pending = session.getPendingInput(userId);
    session.clearPendingInput(userId);
    if (pending) {
      await ctx.reply('✅ Input dibatalkan.');
      await renderScreen(ctx, store, userId, pending.returnScreen, { forceReply: true });
    } else {
      await ctx.reply('ℹ️ Tidak ada input yang sedang berlangsung.');
    }
  });

  bot.command('status', async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId) {
      return;
    }
    const loadingMsg = await ctx.reply('📡 Mengecek koneksi RPC, gas, dan saldo wallet...');
    const report = await buildActiveRpcReport(store, userId);

    try {
      await ctx.api.editMessageText(ctx.chat.id, loadingMsg.message_id, report, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: buildBackToMainKeyboard(),
      });
    } catch {
      await ctx.reply(report, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: buildBackToMainKeyboard(),
      });
    }
  });

  bot.callbackQuery('menu:main', async (ctx) => {
    const userId = ctx.from.id;
    session.clearPendingInput(userId);
    await answerCallbackSafe(ctx);
    await renderScreen(ctx, store, userId, 'main');
  });

  bot.callbackQuery(/^lp:switch:(pons|montra)$/, async (ctx) => {
    const userId = ctx.from.id;
    const targetLp = ctx.match[1] as LaunchpadId;
    if (session.isLaunching(userId)) {
      await answerCallbackSafe(ctx, {
        text: '⏳ Tunggu proses launch yang sedang berjalan selesai sebelum ganti launchpad.',
        show_alert: true,
      });
      return;
    }
    session.clearPendingInput(userId);
    session.clearAllLaunchConfirmations();
    await store.setActiveLaunchpad(userId, targetLp);
    await answerCallbackSafe(ctx, {
      text:
        targetLp === 'montra'
          ? '🟣 Beralih ke Montra Markets (Elysium 99901)'
          : '🟢 Beralih ke Pons V2 (Robinhood 4663)',
    });
    await renderScreen(ctx, store, userId, 'main');
  });

  bot.callbackQuery('input:cancel', async (ctx) => {
    const userId = ctx.from.id;
    const pending = session.getPendingInput(userId);
    session.clearPendingInput(userId);
    await answerCallbackSafe(ctx, { text: 'Input dibatalkan.' });
    await renderScreen(ctx, store, userId, pending?.returnScreen ?? 'main');
  });

  bot.callbackQuery('rpc:check', async (ctx) => {
    const userId = ctx.from.id;
    session.clearPendingInput(userId);
    await answerCallbackSafe(ctx, { text: 'Mengecek RPC & saldo...' });
    const report = await buildActiveRpcReport(store, userId);
    await safeEditOrReply(ctx, report, buildBackToMainKeyboard());
  });

  bot.callbackQuery('rst:confirm', async (ctx) => {
    const userId = ctx.from.id;
    session.clearPendingInput(userId);
    const active = store.getUserProfile(userId).activeLaunchpad;
    await answerCallbackSafe(ctx);
    await safeEditOrReply(ctx, formatResetConfirm(active), buildResetConfirmKeyboard(active));
  });

  const handleResetExec = async (
    ctx: CallbackQueryContext<Context>,
    scope: 'active' | 'all',
  ): Promise<void> => {
    const userId = ctx.from.id;
    if (session.isLaunching(userId)) {
      await answerCallbackSafe(ctx, {
        text: '⏳ Tidak dapat reset saat proses launch sedang berjalan.',
        show_alert: true,
      });
      return;
    }

    session.clearPendingInput(userId);
    session.clearAllLaunchConfirmations();
    await store.resetLaunchData(userId, scope);
    await answerCallbackSafe(ctx, {
      text:
        scope === 'all'
          ? '✅ Data launch Pons & Montra berhasil di-reset (settings, Pinata & preset aman).'
          : '✅ Data launchpad aktif berhasil di-reset (settings, Pinata & preset aman).',
      show_alert: true,
    });
    await renderScreen(ctx, store, userId, 'main');
  };

  bot.callbackQuery('rst:exec', async (ctx) => handleResetExec(ctx, 'active'));
  bot.callbackQuery('rst:exec:active', async (ctx) => handleResetExec(ctx, 'active'));
  bot.callbackQuery('rst:exec:all', async (ctx) => handleResetExec(ctx, 'all'));
}

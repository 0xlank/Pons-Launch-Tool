import type { Context, InlineKeyboard } from 'grammy';
import type { Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  fetchMontraConfigCatalog,
  resolveMontraConfigRow,
} from '../services/montraMetadata.js';
import type { BotStore } from '../storage/store.js';
import type { LaunchpadId } from '../types/domain.js';
import { truncateText } from './parsers.js';
import type { ReturnScreen } from './session.js';
import {
  buildAccessMenuKeyboard,
  buildFactorySettingsKeyboard,
  buildFeeSettingsKeyboard,
  buildMainMenuKeyboard,
  buildMontraGasSettingsKeyboard,
  buildMontraNetworkSettingsKeyboard,
  buildMontraPoolMenuKeyboard,
  buildNetworkSettingsKeyboard,
  buildPinataSettingsKeyboard,
  buildPresetsMenuKeyboard,
  buildSettingsMenuKeyboard,
  buildSocialsMenuKeyboard,
  buildSpeedSettingsKeyboard,
  buildTokenMenuKeyboard,
  buildWalletMenuKeyboard,
} from './keyboards.js';
import {
  formatAccessMenu,
  formatFactorySettings,
  formatFeeSettings,
  formatMainMenu,
  formatMontraGasSettings,
  formatMontraNetworkSettings,
  formatMontraPoolMenu,
  formatMontraWalletMenu,
  formatNetworkSettings,
  formatPinataSettings,
  formatPresetsMenu,
  formatSettingsMenu,
  formatSocialsMenu,
  formatSpeedSettings,
  formatTokenMenu,
  formatWalletMenu,
} from './messages.js';

export function deriveWalletAddresses(
  store: BotStore,
  userId: number,
  launchpad?: LaunchpadId,
): { sponsorAddress?: Address; targetAddress?: Address } {
  try {
    const active = launchpad ?? store.getUserProfile(userId).activeLaunchpad;
    const wallets =
      active === 'montra'
        ? store.getDecryptedMontraWallets(userId)
        : store.getDecryptedWallets(userId);
    return {
      ...(wallets.sponsorPk ? { sponsorAddress: privateKeyToAccount(wallets.sponsorPk).address } : {}),
      ...(wallets.targetPk ? { targetAddress: privateKeyToAccount(wallets.targetPk).address } : {}),
    };
  } catch {
    return {};
  }
}

export async function answerCallbackSafe(
  ctx: Context,
  options?: { text?: string; show_alert?: boolean },
): Promise<void> {
  if (!ctx.callbackQuery) {
    return;
  }
  const safeOptions = options?.text
    ? { ...options, text: truncateText(options.text, 195) }
    : options;
  try {
    await ctx.answerCallbackQuery(safeOptions);
  } catch {
    // Ignore stale callback query errors
  }
}

export async function deleteMessageSafe(ctx: Context): Promise<boolean> {
  try {
    await ctx.deleteMessage();
    return true;
  } catch {
    // Return false so callers can warn the user if secret deletion failed
    return false;
  }
}

export async function safeEditOrReply(
  ctx: Context,
  text: string,
  replyMarkup?: InlineKeyboard,
  options?: { forceReply?: boolean },
): Promise<number | undefined> {
  const safeText = text.length > 4000 ? `${text.slice(0, 3980)}\n...` : text;
  const extra = {
    parse_mode: 'HTML' as const,
    link_preview_options: { is_disabled: true },
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };

  if (!options?.forceReply && ctx.callbackQuery?.message) {
    try {
      const edited = await ctx.editMessageText(safeText, extra);
      if (typeof edited === 'object' && 'message_id' in edited) {
        return edited.message_id;
      }
      return ctx.callbackQuery.message.message_id;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/message is not modified/i.test(msg)) {
        return ctx.callbackQuery.message.message_id;
      }
      // Fall through to reply if message cannot be edited (e.g., deleted or media message)
    }
  }

  const sent = await ctx.reply(safeText, extra);
  return sent.message_id;
}

export async function renderScreen(
  ctx: Context,
  store: BotStore,
  userId: number,
  screen: ReturnScreen,
  options?: { forceReply?: boolean },
): Promise<void> {
  const profile = store.getUserProfile(userId);
  const isOwner = store.isOwner(userId);
  const active = profile.activeLaunchpad;

  switch (screen) {
    case 'main': {
      const derived = deriveWalletAddresses(store, userId, active);
      await safeEditOrReply(
        ctx,
        formatMainMenu(profile, derived, isOwner),
        buildMainMenuKeyboard(active),
        options,
      );
      return;
    }
    case 'wallets': {
      const derived = deriveWalletAddresses(store, userId, active);
      if (active === 'montra') {
        await safeEditOrReply(
          ctx,
          formatMontraWalletMenu(profile, undefined, derived),
          buildWalletMenuKeyboard('montra'),
          options,
        );
        return;
      }
      await safeEditOrReply(
        ctx,
        formatWalletMenu(profile, undefined, derived),
        buildWalletMenuKeyboard('pons'),
        options,
      );
      return;
    }
    case 'token': {
      await safeEditOrReply(
        ctx,
        formatTokenMenu(profile.tokenDraft, Boolean(profile.settings.ipfs.pinataJwtEnc), active),
        buildTokenMenuKeyboard(),
        options,
      );
      return;
    }
    case 'socials': {
      await safeEditOrReply(
        ctx,
        formatSocialsMenu(profile.tokenDraft.socials, active),
        buildSocialsMenuKeyboard(active),
        options,
      );
      return;
    }
    case 'presets': {
      await safeEditOrReply(
        ctx,
        formatPresetsMenu(profile.presets),
        buildPresetsMenuKeyboard(profile.presets),
        options,
      );
      return;
    }
    case 'settings': {
      await safeEditOrReply(
        ctx,
        formatSettingsMenu(profile.settings, isOwner, active, profile.montraSettings),
        buildSettingsMenuKeyboard(isOwner, active),
        options,
      );
      return;
    }
    case 'montra_pool': {
      const mon = profile.montraSettings;
      const catalog = await fetchMontraConfigCatalog(mon.contract.apiUrl).catch(() => undefined);
      const resolved = catalog
        ? resolveMontraConfigRow(
            catalog,
            mon.pool.quoteAddress,
            mon.pool.totalFeePips,
            mon.pool.earlyBuyFeeWindow,
          )
        : undefined;
      await safeEditOrReply(
        ctx,
        formatMontraPoolMenu(mon, resolved),
        buildMontraPoolMenuKeyboard(mon.pool, mon.fee.routeMode),
        options,
      );
      return;
    }
    case 'montra_set_network': {
      await safeEditOrReply(
        ctx,
        formatMontraNetworkSettings(profile.montraSettings),
        buildMontraNetworkSettingsKeyboard(),
        options,
      );
      return;
    }
    case 'montra_set_gas': {
      await safeEditOrReply(
        ctx,
        formatMontraGasSettings(profile.montraSettings),
        buildMontraGasSettingsKeyboard(profile.montraSettings.execution),
        options,
      );
      return;
    }
    case 'set_network': {
      await safeEditOrReply(
        ctx,
        formatNetworkSettings(profile.settings.network),
        buildNetworkSettingsKeyboard(),
        options,
      );
      return;
    }
    case 'set_factory': {
      await safeEditOrReply(
        ctx,
        formatFactorySettings(profile.settings.contract),
        buildFactorySettingsKeyboard(profile.settings.contract.buybackEnabled),
        options,
      );
      return;
    }
    case 'set_fee': {
      await safeEditOrReply(
        ctx,
        formatFeeSettings(profile.settings.fee),
        buildFeeSettingsKeyboard(),
        options,
      );
      return;
    }
    case 'set_speed': {
      await safeEditOrReply(
        ctx,
        formatSpeedSettings(profile.settings.execution),
        buildSpeedSettingsKeyboard(),
        options,
      );
      return;
    }
    case 'set_pinata': {
      await safeEditOrReply(
        ctx,
        formatPinataSettings(profile.settings.ipfs),
        buildPinataSettingsKeyboard(Boolean(profile.settings.ipfs.pinataJwtEnc)),
        options,
      );
      return;
    }
    case 'set_access': {
      if (!isOwner) {
        await safeEditOrReply(
          ctx,
          formatSettingsMenu(profile.settings, false, active, profile.montraSettings),
          buildSettingsMenuKeyboard(false, active),
          options,
        );
        return;
      }
      const owners = store.listOwnerIds();
      const users = store.listAuthorizedUsers();
      await safeEditOrReply(
        ctx,
        formatAccessMenu(owners, users),
        buildAccessMenuKeyboard(users),
        options,
      );
      return;
    }
  }
}

import { InlineKeyboard } from 'grammy';
import type { MontraQuoteEntry } from '../services/montraMetadata.js';
import type {
  AuthorizedUserEntry,
  LaunchpadId,
  MontraExecutionSettings,
  MontraFeeRouteMode,
  MontraPoolSettings,
  TokenPreset,
} from '../types/domain.js';

function formatShortFeePct(pips: number): string {
  const pct = pips / 10_000;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

function formatShortSnipe(seconds: number): string {
  if (seconds <= 0) return 'Off';
  if (seconds < 60) return `${seconds}s`;
  return `${Math.round(seconds / 60)}m`;
}

function formatShortSupplyLabel(supplyTokens: string): string {
  switch (supplyTokens) {
    case '1000000000':
      return '1B';
    case '10000000000':
      return '10B';
    case '100000000000':
      return '100B';
    case '1000000000000':
      return '1T';
    default:
      return supplyTokens.length > 9 ? `${supplyTokens.slice(0, 6)}…` : supplyTokens;
  }
}

export function buildMainMenuKeyboard(activeLaunchpad: LaunchpadId = 'pons'): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text(
      activeLaunchpad === 'pons' ? '✅ 🟢 Pons (Robinhood)' : '🟢 Pons (Robinhood)',
      'lp:switch:pons',
    )
    .text(
      activeLaunchpad === 'montra' ? '✅ 🟣 Montra (Elysium)' : '🟣 Montra (Elysium)',
      'lp:switch:montra',
    )
    .row()
    .text('🚀 Launch Token', 'launch:prepare')
    .text('🧪 Simulasi (Dry Run)', 'launch:sim')
    .row();

  if (activeLaunchpad === 'montra') {
    return kb
      .text('🪙 Edit Data Token', 'tok:menu')
      .text('🎛️ Pool & Fee Montra', 'mon:pool:menu')
      .row()
      .text('👛 Wallet Montra', 'wal:menu')
      .text('📚 Preset Token', 'pre:menu')
      .row()
      .text('⚙️ Settings Montra', 'set:menu')
      .text('📡 Cek RPC & Saldo', 'rpc:check')
      .row()
      .text('🧹 Reset Data Launch', 'rst:confirm');
  }

  return kb
    .text('🪙 Edit Data Token', 'tok:menu')
    .text('📚 Preset Token', 'pre:menu')
    .row()
    .text('👛 Wallet', 'wal:menu')
    .text('⚙️ Settings', 'set:menu')
    .row()
    .text('📡 Cek RPC & Saldo', 'rpc:check')
    .text('🧹 Reset Data Launch', 'rst:confirm');
}

export function buildWalletMenuKeyboard(activeLaunchpad: LaunchpadId = 'pons'): InlineKeyboard {
  if (activeLaunchpad === 'montra') {
    return new InlineKeyboard()
      .text('🔑 Set / Ganti Sponsor PK (Montra)', 'mon:wal:sponsor')
      .row()
      .text('🎯 Set / Ganti Target PK (Montra)', 'mon:wal:target')
      .row()
      .text('💸 Set Creator Fee Wallet', 'mon:wal:fee_rec')
      .text('🔀 Fee Route', 'mon:route:menu')
      .row()
      .text('🔄 Refresh Saldo & Delegasi', 'wal:refresh')
      .row()
      .text('🧹 Reset Data Launch', 'rst:confirm')
      .text('🗑️ Hapus Wallet Montra', 'wal:clear')
      .row()
      .text('🏠 Menu Utama', 'menu:main');
  }

  return new InlineKeyboard()
    .text('🔑 Set / Ganti Sponsor PK', 'wal:set:sponsor')
    .row()
    .text('🎯 Set / Ganti Target PK', 'wal:set:target')
    .row()
    .text('💸 Set / Ganti Creator Fee Wallet', 'wal:set:fee_rec')
    .row()
    .text('🔄 Refresh Saldo & Delegasi', 'wal:refresh')
    .row()
    .text('🧹 Reset Data Launch', 'rst:confirm')
    .text('🗑️ Hapus Wallet', 'wal:clear')
    .row()
    .text('🏠 Menu Utama', 'menu:main');
}

export function buildWalletClearConfirmKeyboard(
  activeLaunchpad: LaunchpadId = 'pons',
): InlineKeyboard {
  const label =
    activeLaunchpad === 'montra'
      ? '✅ Ya, Hapus Wallet Montra'
      : '✅ Ya, Hapus Sponsor & Target PK';
  return new InlineKeyboard().text(label, 'wal:clear:yes').row().text('❌ Batal', 'wal:menu');
}

export function buildResetConfirmKeyboard(activeLaunchpad: LaunchpadId = 'pons'): InlineKeyboard {
  const activeName = activeLaunchpad === 'montra' ? 'Montra' : 'Pons';
  return new InlineKeyboard()
    .text(`✅ Reset Data ${activeName} Saja`, 'rst:exec:active')
    .row()
    .text('🧨 Reset Semua Launchpad (Pons + Montra)', 'rst:exec:all')
    .row()
    .text('❌ Batal', 'menu:main');
}

export function buildTokenMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✏️ Nama', 'tok:edit:name')
    .text('🏷️ Symbol', 'tok:edit:symbol')
    .row()
    .text('🖼️ Logo (URL / Foto)', 'tok:edit:logo')
    .text('📝 Deskripsi', 'tok:edit:desc')
    .row()
    .text('🔗 Socials', 'tok:socials')
    .text('🧂 Custom Salt', 'tok:edit:salt')
    .row()
    .text('⚡ Quick Paste / Foto+Caption', 'tok:quick')
    .row()
    .text('💾 Simpan ke Preset', 'pre:save')
    .text('🗑️ Kosongkan Draft', 'tok:clear')
    .row()
    .text('🧪 Simulasi', 'launch:sim')
    .text('🏠 Menu Utama', 'menu:main');
}

export function buildSocialsMenuKeyboard(activeLaunchpad: LaunchpadId = 'pons'): InlineKeyboard {
  const fifthLabel = activeLaunchpad === 'montra' ? '🔗 Extra Link (GitHub/Lain)' : '💻 GitHub';
  return new InlineKeyboard()
    .text('🐦 Twitter / X', 'tok:soc:twitter')
    .text('✈️ Telegram', 'tok:soc:telegram')
    .row()
    .text('💬 Discord', 'tok:soc:discord')
    .text('🌐 Website', 'tok:soc:website')
    .row()
    .text(fifthLabel, 'tok:soc:github')
    .row()
    .text('⬅️ Kembali ke Data Token', 'tok:menu');
}

export function buildPresetsMenuKeyboard(presets: TokenPreset[]): InlineKeyboard {
  const kb = new InlineKeyboard();

  for (const preset of presets) {
    const shortLabel = preset.label.length > 22 ? `${preset.label.slice(0, 21)}…` : preset.label;
    kb.text(`📥 ${shortLabel}`, `pre:load:${preset.id}`)
      .text('🗑️', `pre:del:${preset.id}`)
      .row();
  }

  kb.text('💾 Simpan Draft Saat Ini', 'pre:save')
    .row()
    .text('🪙 Edit Token', 'tok:menu')
    .text('🏠 Menu Utama', 'menu:main');

  return kb;
}

export function buildSettingsMenuKeyboard(
  isOwner: boolean,
  activeLaunchpad: LaunchpadId = 'pons',
): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (activeLaunchpad === 'montra') {
    kb.text('🌐 Network & RPC (Elysium)', 'mon:set:net')
      .text('🎛️ Pool & Fee Montra', 'mon:pool:menu')
      .row()
      .text('⚡ Eksekusi, Fund & Gas', 'mon:set:gas')
      .text('🖼️ Pinata IPFS (Fallback)', 'set:pin:menu')
      .row();
  } else {
    kb.text('🌐 Network & RPC', 'set:net:menu')
      .text('🏭 Factory & Contract', 'set:fac:menu')
      .row()
      .text('💰 Funding & Creator Fee', 'set:fee:menu')
      .text('⚡ Speed & Gas Tuning', 'set:spd:menu')
      .row()
      .text('🖼️ Pinata IPFS', 'set:pin:menu')
      .row();
  }

  if (isOwner) {
    kb.text('👥 Kelola Akses (Owner)', 'set:access:menu').row();
  }

  kb.text('🏠 Menu Utama', 'menu:main');
  return kb;
}

export function buildMontraPoolMenuKeyboard(
  pool: MontraPoolSettings,
  routeMode: MontraFeeRouteMode,
): InlineKeyboard {
  const routeShort =
    routeMode === 'holders'
      ? 'Holders'
      : routeMode === 'creator'
        ? 'Creator'
        : 'Explicit Wallet';
  const buyShort =
    !pool.firstBuyHype || pool.firstBuyHype === '0' ? 'Off' : `${pool.firstBuyHype} HYPE`;

  return new InlineKeyboard()
    .text(`💱 Quote: ${pool.quoteSymbol}`, 'mon:quote:menu')
    .text(`📊 Fee: ${formatShortFeePct(pool.totalFeePips)}`, 'mon:fee:menu')
    .row()
    .text(`🛡️ Anti-Snipe: ${formatShortSnipe(pool.earlyBuyFeeWindow)}`, 'mon:snipe:menu')
    .text(`📦 Supply: ${formatShortSupplyLabel(pool.supplyTokens)}`, 'mon:sup:menu')
    .row()
    .text(`💸 Fee Route: ${routeShort}`, 'mon:route:menu')
    .text(`🛒 First Buy: ${buyShort}`, 'mon:buy:menu')
    .row()
    .text('🔄 Sync Config Live', 'mon:sync')
    .text('🧪 Simulasi', 'launch:sim')
    .row()
    .text('🏠 Menu Utama', 'menu:main');
}

export function buildMontraQuotePickerKeyboard(
  quotes: MontraQuoteEntry[],
  selectedQuoteAddr: string,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  const lowerSel = selectedQuoteAddr.toLowerCase();

  quotes.forEach((quote, idx) => {
    const isSel = quote.address.toLowerCase() === lowerSel;
    const tag = quote.native ? `${quote.symbol} ★` : quote.symbol;
    kb.text(isSel ? `✅ ${tag}` : tag, `mon:quote:set:${quote.address.toLowerCase()}`);
    if (idx % 2 === 1 || idx === quotes.length - 1) {
      kb.row();
    }
  });

  kb.text('⬅️ Kembali ke Pool Montra', 'mon:pool:menu');
  return kb;
}

export function buildMontraFeePickerKeyboard(
  feeTiersPips: number[],
  selectedPips: number,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  feeTiersPips.forEach((pips, idx) => {
    const label = formatShortFeePct(pips);
    kb.text(pips === selectedPips ? `✅ ${label}` : label, `mon:fee:set:${pips}`);
    if (idx % 3 === 2 || idx === feeTiersPips.length - 1) {
      kb.row();
    }
  });
  kb.text('⬅️ Kembali ke Pool Montra', 'mon:pool:menu');
  return kb;
}

export function buildMontraSnipePickerKeyboard(
  windows: number[],
  selectedWindow: number,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  windows.forEach((sec, idx) => {
    const label = formatShortSnipe(sec);
    kb.text(sec === selectedWindow ? `✅ ${label}` : label, `mon:snipe:set:${sec}`);
    if (idx % 4 === 3 || idx === windows.length - 1) {
      kb.row();
    }
  });
  kb.text('⬅️ Kembali ke Pool Montra', 'mon:pool:menu');
  return kb;
}

export function buildMontraSupplyPickerKeyboard(selectedSupply: string): InlineKeyboard {
  const presets = [
    { label: '1B (Default)', value: '1000000000' },
    { label: '10B', value: '10000000000' },
    { label: '100B', value: '100000000000' },
    { label: '1T', value: '1000000000000' },
  ];
  const kb = new InlineKeyboard();
  presets.forEach((item, idx) => {
    kb.text(
      selectedSupply === item.value ? `✅ ${item.label}` : item.label,
      `mon:sup:set:${item.value}`,
    );
    if (idx % 2 === 1) {
      kb.row();
    }
  });
  kb.text('✏️ Input Supply Custom', 'mon:sup:custom')
    .row()
    .text('⬅️ Kembali ke Pool Montra', 'mon:pool:menu');
  return kb;
}

export function buildMontraFeeRoutePickerKeyboard(selectedMode: MontraFeeRouteMode): InlineKeyboard {
  return new InlineKeyboard()
    .text(
      selectedMode === 'wallet' ? '✅ 💸 Explicit Wallet (Aman)' : '💸 Explicit Wallet (Aman)',
      'mon:route:set:wallet',
    )
    .row()
    .text(
      selectedMode === 'holders'
        ? '✅ 🎁 Holders Rewards (0x...0001)'
        : '🎁 Holders Rewards (0x...0001)',
      'mon:route:set:holders',
    )
    .row()
    .text(
      selectedMode === 'creator' ? '✅ ⚠️ Creator Wallet (Target)' : '⚠️ Creator Wallet (Target)',
      'mon:route:set:creator',
    )
    .row()
    .text('✏️ Set Alamat Creator Fee Wallet', 'mon:wal:fee_rec')
    .row()
    .text('⬅️ Kembali ke Pool Montra', 'mon:pool:menu');
}

export function buildMontraFirstBuyPickerKeyboard(selectedHype: string): InlineKeyboard {
  const presets = ['0', '0.05', '0.1', '0.25', '0.5', '1'];
  const kb = new InlineKeyboard();
  presets.forEach((val, idx) => {
    const label = val === '0' ? 'Off (0)' : `${val} HYPE`;
    kb.text(selectedHype === val ? `✅ ${label}` : label, `mon:buy:set:${val}`);
    if (idx % 3 === 2) {
      kb.row();
    }
  });
  kb.text('✏️ Input Jumlah Custom (HYPE)', 'mon:buy:custom')
    .row()
    .text('⬅️ Kembali ke Pool Montra', 'mon:pool:menu');
  return kb;
}

export function buildMontraNetworkSettingsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🔗 Ubah Elysium RPC URL', 'mon:set:net:rpc')
    .text('🔍 Ubah Explorer URL', 'mon:set:net:explorer')
    .row()
    .text('🔗 Ubah HyperEVM RPC (Fallback)', 'mon:set:net:hyper')
    .row()
    .text('📡 Tes Koneksi RPC', 'rpc:check')
    .text('↩️ Default Network', 'mon:set:net:reset')
    .row()
    .text('⬅️ Kembali ke Settings', 'set:menu');
}

export function buildMontraGasSettingsKeyboard(exec: MontraExecutionSettings): InlineKeyboard {
  const modeLabel =
    exec.mode === 'direct_rpc' ? '⚡ Mode: Direct Elysium RPC' : '📦 Mode: HyperEVM Inbox Batch';
  const revokeLabel =
    exec.revokeMode === 'always' ? '🔓 Revoke: Always (3-TX)' : '🔓 Revoke: If Delegated';

  return new InlineKeyboard()
    .text(modeLabel, 'mon:set:gas:mode')
    .row()
    .text(revokeLabel, 'mon:set:gas:revoke')
    .row()
    .text('💵 Fund Amount (HYPE)', 'mon:set:gas:fund')
    .text('⛽ Gas Price Mult', 'mon:set:gas:gpm')
    .row()
    .text('📐 Gas Limit Mult', 'mon:set:gas:glm')
    .text('⚡ Priority Fee (wei)', 'mon:set:gas:prio')
    .row()
    .text('🔁 Burst Retries', 'mon:set:gas:retries')
    .text('⏱️ Retry Interval', 'mon:set:gas:interval')
    .row()
    .text('⌛ Receipt Timeout', 'mon:set:gas:timeout')
    .text('↩️ Default Speed', 'mon:set:gas:reset')
    .row()
    .text('⬅️ Kembali ke Settings', 'set:menu');
}

export function buildNetworkSettingsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🔗 Ubah RPC URL', 'set:net:rpc')
    .text('🔢 Ubah Chain ID', 'set:net:chainid')
    .row()
    .text('🏷️ Ubah Chain Name', 'set:net:name')
    .text('🔍 Ubah Explorer URL', 'set:net:explorer')
    .row()
    .text('📡 Tes Koneksi RPC', 'rpc:check')
    .text('↩️ Default Network', 'set:net:reset')
    .row()
    .text('⬅️ Kembali ke Settings', 'set:menu');
}

export function buildFactorySettingsKeyboard(buybackEnabled: boolean): InlineKeyboard {
  return new InlineKeyboard()
    .text('🏭 Factory Address', 'set:fac:addr')
    .text('🆔 Launch Config ID', 'set:fac:cfg')
    .row()
    .text('🪙 Pair Token', 'set:fac:pair')
    .text(buybackEnabled ? '🔄 Buyback: ON' : '🔄 Buyback: OFF', 'set:fac:buyback')
    .row()
    .text('🧬 Expected Economics', 'set:fac:econ')
    .text('↩️ Default Contract', 'set:fac:reset')
    .row()
    .text('⬅️ Kembali ke Settings', 'set:menu');
}

export function buildFeeSettingsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('💵 Fund Amount (ETH)', 'set:fee:fund')
    .row()
    .text('💸 Creator Fee Wallet', 'set:fee:rec')
    .row()
    .text('📊 Creator Tax (BPS)', 'set:fee:tax')
    .row()
    .text('⬅️ Kembali ke Settings', 'set:menu');
}

export function buildSpeedSettingsKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('⛽ Gas Price Mult', 'set:spd:gpm')
    .text('📐 Gas Limit Mult', 'set:spd:glm')
    .row()
    .text('⚡ Priority Fee (wei)', 'set:spd:prio')
    .text('🔁 Launch Retries', 'set:spd:retries')
    .row()
    .text('⏱️ Retry Interval', 'set:spd:interval')
    .text('🛡️ Safety Buffer', 'set:spd:buffer')
    .row()
    .text('🏦 Sponsor Reserve', 'set:spd:reserve')
    .text('🔓 Revoke Gas Limit', 'set:spd:revgas')
    .row()
    .text('💸 Fund Gas Limit', 'set:spd:fundgas')
    .text('⏳ Receipt Polling', 'set:spd:poll')
    .row()
    .text('⌛ Receipt Timeout', 'set:spd:timeout')
    .text('↩️ Default Speed', 'set:spd:reset')
    .row()
    .text('⬅️ Kembali ke Settings', 'set:menu');
}

export function buildPinataSettingsKeyboard(hasJwt: boolean): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text(hasJwt ? '🔑 Ganti Pinata JWT' : '🔑 Set Pinata JWT', 'set:pin:jwt')
    .row()
    .text('🌐 Ubah IPFS Gateway', 'set:pin:gw')
    .row();

  if (hasJwt) {
    kb.text('🧪 Tes Autentikasi Pinata', 'set:pin:test')
      .text('🗑️ Hapus JWT', 'set:pin:clear')
      .row();
  }

  kb.text('⬅️ Kembali ke Settings', 'set:menu');
  return kb;
}

export function buildAccessMenuKeyboard(authorizedUsers: AuthorizedUserEntry[]): InlineKeyboard {
  const kb = new InlineKeyboard().text('➕ Tambah User', 'set:access:add').row();

  for (const user of authorizedUsers) {
    const labelSuffix = user.label ? ` (${user.label.slice(0, 14)})` : '';
    kb.text(`🗑️ Hapus ${user.userId}${labelSuffix}`, `set:access:del:${user.userId}`).row();
  }

  if (authorizedUsers.length > 0) {
    kb.text('🧹 Hapus Semua User', 'set:access:clear').row();
  }

  kb.text('⬅️ Kembali ke Settings', 'set:menu');
  return kb;
}

export function buildAccessClearConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✅ Ya, Hapus Semua Non-Owner', 'set:access:clear:confirm')
    .row()
    .text('❌ Batal', 'set:access:menu');
}

export function buildLaunchConfirmKeyboard(confirmId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text('🚀 Konfirmasi & Eksekusi Launch', `launch:exec:${confirmId}`)
    .row()
    .text('🔄 Simulasi Ulang', 'launch:prepare')
    .text('❌ Batal', 'menu:main');
}

export function buildPostSimulationKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🚀 Lanjut Konfirmasi Launch', 'launch:prepare')
    .row()
    .text('🔄 Simulasi Ulang', 'launch:sim')
    .text('🏠 Menu Utama', 'menu:main');
}

export function buildBackToMainKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🔄 Refresh', 'rpc:check')
    .text('🏠 Menu Utama', 'menu:main');
}

export function buildCancelInputKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('❌ Batal', 'input:cancel');
}

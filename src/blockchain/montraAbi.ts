export const MONTRA_REGISTRY_ABI = [
  {
    type: 'function',
    name: 'get',
    stateMutability: 'view',
    inputs: [{ name: 'key', type: 'bytes32' }],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'hooks',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address[]' }],
  },
  {
    type: 'function',
    name: 'isKnownHook',
    stateMutability: 'view',
    inputs: [{ name: 'hook', type: 'address' }],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

export const MONTRA_FACTORY_ABI = [
  {
    type: 'function',
    name: 'launchEnabled',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'launchFee',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'configCount',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'HOLDERS',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'predictTokenAddress',
    stateMutability: 'view',
    inputs: [
      { name: 'sender', type: 'address' },
      { name: 'salt', type: 'bytes32' },
      { name: 'configId', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'getConfig',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [
      {
        name: '',
        type: 'tuple',
        components: [
          { name: 'moduleSetId', type: 'uint256' },
          { name: 'quote', type: 'address' },
          { name: 'baseSupply', type: 'uint256' },
          { name: 'tickSpacing', type: 'int24' },
          { name: 'startTick', type: 'int24' },
          { name: 'graduationTicks', type: 'int24' },
          { name: 'lpLineTicks', type: 'int24' },
          { name: 'totalFeePips', type: 'uint24' },
          { name: 'totalFeeMinPips', type: 'uint24' },
          { name: 'protocolFeePips', type: 'uint24' },
          { name: 'lpFeePips', type: 'uint24' },
          { name: 'earlyBuyFeeStartPips', type: 'uint24' },
          { name: 'earlyBuyFeeWindow', type: 'uint32' },
          { name: 'liquidityPolicy', type: 'address' },
          { name: 'liquiditySealed', type: 'bool' },
          { name: 'streamDuration', type: 'uint32' },
          { name: 'pushBountyBps', type: 'uint16' },
          { name: 'pushFloor', type: 'uint256' },
          { name: 'enabled', type: 'bool' },
          { name: 'exists', type: 'bool' },
        ],
      },
    ],
  },
  {
    type: 'function',
    name: 'launch',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'p',
        type: 'tuple',
        components: [
          { name: 'name', type: 'string' },
          { name: 'symbol', type: 'string' },
          { name: 'metadataURI', type: 'string' },
          {
            name: 'profile',
            type: 'tuple',
            components: [
              { name: 'logo', type: 'string' },
              { name: 'description', type: 'string' },
              {
                name: 'socials',
                type: 'tuple',
                components: [
                  { name: 'telegram', type: 'string' },
                  { name: 'twitter', type: 'string' },
                  { name: 'discord', type: 'string' },
                  { name: 'website', type: 'string' },
                  { name: 'extra', type: 'string' },
                ],
              },
            ],
          },
          { name: 'configId', type: 'uint256' },
          { name: 'supply', type: 'uint256' },
          { name: 'salt', type: 'bytes32' },
          { name: 'feeRecipients', type: 'address[]' },
          { name: 'feeShares', type: 'uint16[]' },
          { name: 'firstBuyAmount', type: 'uint256' },
          { name: 'firstBuyMinOut', type: 'uint256' },
          {
            name: 'permit',
            type: 'tuple',
            components: [
              { name: 'deadline', type: 'uint256' },
              { name: 'v', type: 'uint8' },
              { name: 'r', type: 'bytes32' },
              { name: 's', type: 'bytes32' },
            ],
          },
        ],
      },
    ],
    outputs: [
      { name: 'token', type: 'address' },
      { name: 'poolId', type: 'bytes32' },
    ],
  },
  {
    type: 'event',
    name: 'TokenLaunched',
    anonymous: false,
    inputs: [
      { name: 'token', type: 'address', indexed: true },
      { name: 'creator', type: 'address', indexed: true },
      { name: 'poolId', type: 'bytes32', indexed: true },
      { name: 'configId', type: 'uint256', indexed: false },
      { name: 'quote', type: 'address', indexed: false },
      { name: 'quoteIsCurrency0', type: 'bool', indexed: false },
      { name: 'supply', type: 'uint256', indexed: false },
      { name: 'startTick', type: 'int24', indexed: false },
      { name: 'feeRecipient', type: 'address', indexed: false },
      { name: 'feeLocked', type: 'bool', indexed: false },
      { name: 'firstBuyIn', type: 'uint256', indexed: false },
      { name: 'firstBuyOut', type: 'uint256', indexed: false },
    ],
  },
] as const;

export const MONTRA_LENS_ABI = [
  {
    type: 'function',
    name: 'seedPreview',
    stateMutability: 'view',
    inputs: [
      { name: 'factory', type: 'address' },
      { name: 'configId', type: 'uint256' },
      { name: 'supply', type: 'uint256' },
    ],
    outputs: [
      { name: 'sqrtPriceX96', type: 'uint160' },
      { name: 'liquidity', type: 'uint128' },
      { name: 'quoteNeeded', type: 'uint256' },
    ],
  },
] as const;

export const HYPEREVM_INBOX_ABI = [
  {
    type: 'function',
    name: 'sendL2Message',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'messageData', type: 'bytes' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'maxDataSize',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'paused',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

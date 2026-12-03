import type { Address, Hex } from "viem";
import { decodeFunctionData, getAddress, hexToBigInt, keccak256, padHex, parseAbi, sliceHex, stringToHex } from "viem";

import { TOKENS } from "../bridge/constants";

export const USDC_ADDRESS = TOKENS.base.usdc;
export const SWAP_ROUTER02 = "0x2626664c2603336E57B271c5C0b26F421741e481" as Address;
/** Circle Gateway wallet on Base: holds a small USDC deposit that pays x402 RPC nanopayments. */
export const CIRCLE_GATEWAY_WALLET = "0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE" as Address;
/** QuickNode's x402 RPC payee on Base. Easy Mode prepays its RPC credits here. */
export const QUICKNODE_X402_PAYEE = "0xF46394adDdA95A3d5bCC1124605E3d15D204623C" as Address;
/** One QuickNode credit bundle on Base mainnet: 10 USDC buys 1,000,000 RPC calls. */
export const RPC_CREDIT_BUNDLE_USDC = 10;
const QUICKNODE_SIWX_HOST = "x402.quicknode.com";

/**
 * True only for a Sign-In with Ethereum login to QuickNode's x402 RPC, for this wallet on Base.
 * It opens an RPC session; it can't move funds or authorise anything else.
 */
export function isQuicknodeSignIn(message: unknown, account: Address): boolean {
  if (typeof message !== "string") return false;
  const lines = message.split("\n");
  if (lines[0] !== `${QUICKNODE_SIWX_HOST} wants you to sign in with your Ethereum account:`) return false;
  if ((lines[1] ?? "").toLowerCase() !== account.toLowerCase()) return false;
  // Exactly one URI and one chain line, so a crafted statement can't smuggle in a second one.
  const uris = lines.filter((l) => l.startsWith("URI: "));
  const chains = lines.filter((l) => l.startsWith("Chain ID: "));
  if (uris.length !== 1 || chains.length !== 1 || chains[0] !== "Chain ID: 8453") return false;
  let host = "";
  try { host = new URL(uris[0].slice(5)).host; } catch { return false; }
  return host === QUICKNODE_SIWX_HOST;
}

export const SELECTORS = {
  mine: selector("mine(uint256,string,uint256)"),
  getChallenge: selector("getChallenge(address)"),
  mint: selector("mint(string)"),
  transfer: selector("transfer(address,uint256)"),
  approve: selector("approve(address,uint256)"),
  gatewayDeposit: selector("deposit(address,uint256)"),
  exactInputSingle: selector("exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))"),
  multicall: selector("multicall(uint256,bytes[])"),
};

export function selector(signature: string): Hex {
  return sliceHex(keccak256(stringToHex(signature)), 0, 4);
}

export function calldataSelector(data?: Hex): Hex {
  return data && data.length >= 10 ? sliceHex(data, 0, 4) : "0x";
}

function word(data: Hex, index: number): Hex {
  const start = 4 + index * 32;
  return sliceHex(data, start, start + 32);
}

export function readAddressArg(data: Hex, index: number): Address {
  return getAddress(`0x${word(data, index).slice(-40)}`) as Address;
}

export function readUintArg(data: Hex, index: number): bigint {
  return hexToBigInt(word(data, index));
}

export function parseErc20Transfer(data: Hex): { recipient: Address; amount: bigint } | null {
  if (calldataSelector(data) !== SELECTORS.transfer) return null;
  return { recipient: readAddressArg(data, 0), amount: readUintArg(data, 1) };
}

export function parseErc20Approve(data: Hex): { spender: Address; amount: bigint } | null {
  if (calldataSelector(data) !== SELECTORS.approve) return null;
  return { spender: readAddressArg(data, 0), amount: readUintArg(data, 1) };
}

export interface Eip3009Payment {
  payee: Address;
  usdc: number;
  validBefore?: bigint;
}

function getTypedMessage(parameters: unknown): Record<string, unknown> {
  const obj = parameters as { message?: unknown };
  return obj.message && typeof obj.message === "object" ? obj.message as Record<string, unknown> : {};
}

function addressFromUnknown(value: unknown): Address | null {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) return null;
  return getAddress(value) as Address;
}

export function parseEip3009(parameters: unknown): Eip3009Payment | null {
  const typed = parameters as {
    domain?: { verifyingContract?: unknown };
    primaryType?: unknown;
  };
  const verifying = addressFromUnknown(typed.domain?.verifyingContract);
  const domainName = (typed.domain as { name?: unknown } | undefined)?.name;
  // Plain USDC EIP-3009, or the same authorization batched through Circle Gateway.
  const usdcDirect = verifying?.toLowerCase() === USDC_ADDRESS.toLowerCase();
  const gatewayBatched = verifying?.toLowerCase() === CIRCLE_GATEWAY_WALLET.toLowerCase() && domainName === "GatewayWalletBatched";
  if (!verifying || (!usdcDirect && !gatewayBatched)) {
    return null;
  }
  if (typed.primaryType !== "TransferWithAuthorization" && typed.primaryType !== "ReceiveWithAuthorization") {
    return null;
  }
  const message = getTypedMessage(parameters);
  const payee = addressFromUnknown(message.to);
  let rawValue: bigint;
  try {
    rawValue = typeof message.value === "bigint" ? message.value : BigInt(String(message.value ?? "0"));
  } catch {
    return null;
  }
  // A zero or negative amount is never a real payment, and would corrupt the daily spend total.
  if (!payee || rawValue <= 0n) return null;
  const validBefore = message.validBefore !== undefined ? BigInt(String(message.validBefore)) : undefined;
  return { payee, usdc: Number(rawValue) / 1_000_000, validBefore };
}

export function isPermitTypedData(parameters: unknown): boolean {
  const primaryType = (parameters as { primaryType?: unknown }).primaryType;
  return typeof primaryType === "string" && /permit/i.test(primaryType);
}

export function padAddress(address: Address): Hex {
  return padHex(address, { size: 32 });
}


const SWAP_ROUTER_ABI = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256)",
  "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])",
  "function unwrapWETH9(uint256 amountMinimum, address recipient) payable",
  "function refundETH() payable",
]);

/** Every address a SwapRouter02 call pays out to, or null when the call is anything else. */
export function swapRecipients(data: Hex, depth = 0): Address[] | null {
  let decoded;
  try { decoded = decodeFunctionData({ abi: SWAP_ROUTER_ABI, data }); } catch { return null; }
  if (decoded.functionName === "exactInputSingle") return [getAddress(decoded.args[0].recipient) as Address];
  if (decoded.functionName === "unwrapWETH9") return [getAddress(decoded.args[1]) as Address];
  if (decoded.functionName === "refundETH") return [];
  if (decoded.functionName === "multicall" && depth === 0) {
    const all: Address[] = [];
    for (const inner of decoded.args[1]) {
      const r = swapRecipients(inner, 1);
      if (!r) return null;
      all.push(...r);
    }
    return all;
  }
  return null;
}

/** A Circle Gateway USDC deposit: deposit(token, value) on the Gateway wallet. */
export function parseGatewayDeposit(data: Hex): { token: Address; amount: bigint } | null {
  if (calldataSelector(data) !== SELECTORS.gatewayDeposit) return null;
  return { token: readAddressArg(data, 0), amount: readUintArg(data, 1) };
}

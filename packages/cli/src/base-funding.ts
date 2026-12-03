import { formatEther, parseEther, parseUnits } from "viem";
import { config } from "./config";
import { MIN_ETH, MIN_USDC } from "./bridge/constants";
import { getUsdcBalance, quoteEthForUsdc, quoteEthSwapFees, swapEthToUsdc, type SwapFeeBudget } from "./bridge/uniswap";
import { prepareFunding } from "./funding-plan";
import { account, getFundingClients } from "./wallet";
import { getSignerContext, setSignerContext } from "./policy/context";
import { RPC_CREDIT_BUNDLE_USDC } from "./policy/decode";
import { rpcCreditsLeft } from "./x402";
import * as ui from "./ui";

export const MINT_GAS_RESERVE_ETH = parseEther(String(MIN_ETH));
const SWAP_GAS_RESERVE_ETH = parseEther("0.00005");

/** Below this many prepaid RPC calls, Easy Mode's deposit also covers a new credit bundle. */
const RPC_CREDITS_LOW = 50_000;

/**
 * USDC Easy Mode keeps on hand: the grind and AI budget, plus one 10 USDC bundle of fast RPC
 * credits (1M calls) when the wallet has few left. Without credits every RPC call pays its own
 * way and runs 5-20 times slower, which loses mining races.
 */
async function usdcTargetFor(needsMint: boolean, fundingAccount: NonNullable<typeof account>): Promise<bigint> {
  if (!requiresUsdc(needsMint)) return 0n;
  let usdc = MIN_USDC;
  if (config.useX402) {
    const left = await rpcCreditsLeft(fundingAccount);
    if (left === null || left < RPC_CREDITS_LOW) usdc += RPC_CREDIT_BUNDLE_USDC + 0.5;
  }
  return parseUnits(usdc.toFixed(6), 6);
}

export function requiresUsdc(needsMint = true): boolean {
  return config.useX402 || config.useX402Grind || (needsMint && config.llmProvider === "clawrouter");
}

/** All reads use the funding RPC, so a wallet with only ETH can bootstrap x402. */
export async function prepareBaseFunding(needsMint: boolean, allowSwap: boolean) {
  if (!account) throw new Error("Unlock the configured wallet before funding");
  const fundingAccount = account;
  const { publicClient } = getFundingClients();
  if (await publicClient.getChainId() !== config.chain.id) throw new Error("Funding RPC chain does not match the configured network");
  const mintPrice = needsMint ? await publicClient.readContract({
    address: config.miningAgentAddress,
    abi: [{ name: "getMintPrice", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }],
    functionName: "getMintPrice",
  }) as bigint : 0n;
  const requirements = {
    ethReserve: mintPrice + MINT_GAS_RESERVE_ETH,
    usdcTarget: await usdcTargetFor(needsMint, fundingAccount),
    swapGasReserve: SWAP_GAS_RESERVE_ETH,
  };
  const context = getSignerContext();
  let swapFees: SwapFeeBudget | undefined;
  try {
    setSignerContext("fund");
    const plan = await prepareFunding(requirements, {
      balances: async () => {
        const [eth, usdc] = await Promise.all([
          publicClient.getBalance({ address: fundingAccount.address }),
          requiresUsdc(needsMint) ? getUsdcBalance(fundingAccount.address) : Promise.resolve(0n),
        ]);
        return { eth, usdc };
      },
      quoteEth: quoteEthForUsdc,
      quoteSwapGas: async (eth, usdc) => {
        swapFees = await quoteEthSwapFees(eth, usdc);
        return swapFees.feeReserve;
      },
      swapEth: async (eth, usdc) => {
        ui.info("Funding", `Converting ${formatEther(eth)} ETH to USDC; retaining the mint and gas reserve.`);
        const result = await swapEthToUsdc(eth, usdc, swapFees);
        ui.ok(`Funding swap confirmed: ${result.txHash}`);
      },
    }, allowSwap);
    return { ...plan, mintPrice, requirements };
  } finally {
    setSignerContext(context);
  }
}

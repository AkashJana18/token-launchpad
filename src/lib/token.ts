import {
  AuthorityType,
  ExtensionType,
  LENGTH_SIZE,
  MINT_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TYPE_SIZE,
  createAssociatedTokenAccountInstruction,
  createInitializeMetadataPointerInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  getAssociatedTokenAddressSync,
  getMetadataPointerState,
  getMint,
  getMintLen,
  getTokenMetadata,
} from "@solana/spl-token";
import {
  createInitializeInstruction,
  createUpdateAuthorityInstruction,
  pack,
} from "@solana/spl-token-metadata";
import {
  Connection,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
} from "@solana/web3.js";

export type TokenStandard = "token-2022" | "spl";

export type TokenConfig = {
  name: string;
  symbol: string;
  uri: string;
  decimals: number;
  supplyRaw: bigint;
  standard: TokenStandard;
  keepMintAuthority: boolean;
  keepFreezeAuthority: boolean;
  lockMetadata: boolean;
};

export const MAX_NAME_BYTES = 32;
export const MAX_SYMBOL_BYTES = 10;
export const MAX_URI_BYTES = 200;
const MAX_U64 = 18_446_744_073_709_551_615n;
const SIGNATURE_FEE_LAMPORTS = 5_000;

export function programIdFor(standard: TokenStandard) {
  return standard === "token-2022" ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
}

export function byteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

/** Converts "1234.56" into raw token units. Returns null if it can't be represented on-chain. */
export function parseTokenAmount(value: string, decimals: number): bigint | null {
  const normalized = value.trim();
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;

  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) return null;

  const raw = BigInt(whole + fraction.padEnd(decimals, "0"));
  return raw > MAX_U64 ? null : raw;
}

/** Name and symbol live inside the mint account, so its rent depends on their length. */
function mintSizes(config: TokenConfig, mint: PublicKey) {
  if (config.standard === "spl") return { accountSize: MINT_SIZE, fundedSize: MINT_SIZE };

  const accountSize = getMintLen([ExtensionType.MetadataPointer]);
  const metadata = pack({
    mint,
    name: config.name,
    symbol: config.symbol,
    uri: config.uri,
    additionalMetadata: [],
  });
  return { accountSize, fundedSize: accountSize + TYPE_SIZE + LENGTH_SIZE + metadata.length };
}

export async function estimateCostLamports(connection: Connection, config: TokenConfig) {
  const { fundedSize } = mintSizes(config, PublicKey.default);
  const tokenAccountSize = config.standard === "token-2022" ? 170 : 165;
  const [mintRent, accountRent] = await Promise.all([
    connection.getMinimumBalanceForRentExemption(fundedSize),
    connection.getMinimumBalanceForRentExemption(tokenAccountSize),
  ]);
  // Two signatures: the wallet and the new mint address.
  return mintRent + accountRent + SIGNATURE_FEE_LAMPORTS * 2;
}

export async function buildCreateToken(
  connection: Connection,
  payer: PublicKey,
  mint: PublicKey,
  config: TokenConfig
) {
  const programId = programIdFor(config.standard);
  const { accountSize, fundedSize } = mintSizes(config, mint);
  const tokenAccount = getAssociatedTokenAddressSync(mint, payer, false, programId);
  const instructions: TransactionInstruction[] = [
    SystemProgram.createAccount({
      fromPubkey: payer,
      newAccountPubkey: mint,
      space: accountSize,
      lamports: await connection.getMinimumBalanceForRentExemption(fundedSize),
      programId,
    }),
  ];

  if (config.standard === "token-2022") {
    instructions.push(
      createInitializeMetadataPointerInstruction(
        mint,
        config.lockMetadata ? null : payer,
        mint,
        programId
      )
    );
  }

  instructions.push(
    createInitializeMint2Instruction(
      mint,
      config.decimals,
      payer,
      config.keepFreezeAuthority ? payer : null,
      programId
    )
  );

  if (config.standard === "token-2022") {
    instructions.push(
      createInitializeInstruction({
        programId,
        metadata: mint,
        updateAuthority: payer,
        mint,
        mintAuthority: payer,
        name: config.name,
        symbol: config.symbol,
        uri: config.uri,
      })
    );
    if (config.lockMetadata) {
      instructions.push(
        createUpdateAuthorityInstruction({
          programId,
          metadata: mint,
          oldAuthority: payer,
          newAuthority: null,
        })
      );
    }
  }

  instructions.push(
    createAssociatedTokenAccountInstruction(payer, tokenAccount, payer, mint, programId),
    createMintToInstruction(mint, tokenAccount, payer, config.supplyRaw, [], programId)
  );

  // Must come last: after this, no one can mint again.
  if (!config.keepMintAuthority) {
    instructions.push(buildRevokeMint(mint, payer, config.standard));
  }

  return { instructions, tokenAccount };
}

export function buildRevokeMint(mint: PublicKey, authority: PublicKey, standard: TokenStandard) {
  return createSetAuthorityInstruction(
    mint,
    authority,
    AuthorityType.MintTokens,
    null,
    [],
    programIdFor(standard)
  );
}

export type OnChainStatus = {
  supply: bigint;
  decimals: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** null when the token standard stores no name on-chain. */
  metadataLocked: boolean | null;
};

/** Reads the token back from the network, so the UI shows facts and not what we meant to do. */
export async function readTokenStatus(
  connection: Connection,
  mint: PublicKey,
  standard: TokenStandard
): Promise<OnChainStatus> {
  const programId = programIdFor(standard);
  const info = await getMint(connection, mint, "confirmed", programId);
  let metadataLocked: boolean | null = null;

  if (standard === "token-2022") {
    const metadata = await getTokenMetadata(connection, mint, "confirmed", programId);
    const pointer = getMetadataPointerState(info);
    if (metadata) metadataLocked = !metadata.updateAuthority && !pointer?.authority;
  }

  return {
    supply: info.supply,
    decimals: info.decimals,
    mintAuthority: info.mintAuthority?.toBase58() ?? null,
    freezeAuthority: info.freezeAuthority?.toBase58() ?? null,
    metadataLocked,
  };
}

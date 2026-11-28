import { Account, Asset, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { ENV } from '../../config/env';
import { StellarNetworkConfig } from './stellarNetworkConfig';
import { StellarAccountService } from './stellarAccountService';
import { StellarBalanceService } from './stellarBalanceService';
import { StellarFeeService } from './stellarFeeService';
import { StellarTransactionAuthorizer } from './stellarTransactionAuthorizer';
import { StellarTransactionSigner, SignableEnvelope } from './stellarTransactionSigner';
import { StellarTransactionSubmissionService } from './stellarTransactionSubmissionService';
import { StellarTransactionVerificationService } from './stellarTransactionVerificationService';
import { uint8ArrayToHex } from '../../utils/stroop';

export interface TrustlineResult {
  status: 'successful' | 'pending' | 'failed';
  transactionHash?: string;
  message: string;
}

/**
 * USDC Trustline Service
 *
 * On Stellar an account must opt in (a "trustline") before it can hold an issued asset
 * such as USDC. This service builds that one-time `changeTrust` transaction and runs it
 * through the SAME signing guarantees as payments:
 *   hash-bound authorization -> biometric/PIN -> local signing -> submit -> ledger verification.
 *
 * The AI can only NAVIGATE the user to this flow; it cannot trigger signing.
 */
export class StellarTrustlineService {
  /** One extra subentry raises the minimum balance by one base reserve (0.5 XLM). */
  public static readonly TRUSTLINE_RESERVE_XLM = '0.5';

  public static usdcAsset(): Asset {
    return new Asset('USDC', ENV.usdcIssuer);
  }

  public static async hasUsdcTrustline(publicKey: string): Promise<boolean> {
    const info = await StellarAccountService.getAccountInfo(publicKey);
    if (!info) return false;
    return info.balances.some(
      (b) => b.asset_code?.toUpperCase() === 'USDC' && b.asset_issuer === ENV.usdcIssuer
    );
  }

  /**
   * Builds the unsigned changeTrust envelope after checking the account can afford the reserve.
   */
  public static async prepareUsdcTrustline(publicKey: string): Promise<SignableEnvelope> {
    StellarNetworkConfig.assertTestnet();

    const info = await StellarAccountService.getAccountInfo(publicKey);
    if (!info) {
      throw new Error('Your account is not active on Stellar Testnet yet. Fund it with test XLM first.');
    }
    if (await this.hasUsdcTrustline(publicKey)) {
      throw new Error('USDC is already enabled on this wallet.');
    }

    const feeStroops = await StellarFeeService.getRecommendedFeeStroops();
    const reserves = StellarBalanceService.calculateAccountReserves(info, feeStroops);
    const required = StellarNetworkConfig.BASE_RESERVE_STROOPS + feeStroops;
    if (reserves.availableXlmStroops < required) {
      throw new Error(
        `Enabling USDC needs at least ${this.TRUSTLINE_RESERVE_XLM} XLM available for the reserve plus a small fee. You have ${reserves.availableXlm} XLM available.`
      );
    }

    const server = StellarNetworkConfig.getHorizonServer();
    const sourceResponse = await server.loadAccount(publicKey);
    const tx = new TransactionBuilder(new Account(sourceResponse.id, sourceResponse.sequence), {
      fee: feeStroops.toString(),
      networkPassphrase: StellarNetworkConfig.getNetworkPassphrase(),
    })
      .addOperation(Operation.changeTrust({ asset: this.usdcAsset() }))
      .setTimeout(StellarNetworkConfig.DEFAULT_TIMEBOUND_SECONDS)
      .build();

    return {
      transactionHash: uint8ArrayToHex(tx.hash()),
      sourceAddress: publicKey,
      unsignedXdr: tx.toXDR(),
    };
  }

  /**
   * Full flow. Must only be called from an explicit user action (button double-tap).
   */
  public static async enableUsdc(publicKey: string): Promise<TrustlineResult> {
    const envelope = await this.prepareUsdcTrustline(publicKey);
    const authorization = StellarTransactionAuthorizer.authorizeTransaction(envelope);
    const signed = await StellarTransactionSigner.signEnvelope(
      envelope,
      authorization,
      'Confirm enabling USDC on your wallet'
    );

    const submission = await StellarTransactionSubmissionService.submitSignedTransaction(
      signed.signedXdr,
      signed.transactionHash
    );
    if (submission.status === 'failed') {
      return {
        status: 'failed',
        transactionHash: signed.transactionHash,
        message: submission.errorMessage || 'Stellar rejected the USDC trustline.',
      };
    }
    if (submission.status === 'uncertain') {
      return {
        status: 'pending',
        transactionHash: signed.transactionHash,
        message: 'The request was sent but is not confirmed yet. Please check again in a minute before retrying.',
      };
    }

    const verification = await StellarTransactionVerificationService.pollVerification(
      signed.transactionHash
    );
    if (verification.status === 'successful') {
      return {
        status: 'successful',
        transactionHash: signed.transactionHash,
        message: 'USDC is now enabled. You can receive and send USDC on Stellar Testnet.',
      };
    }
    return {
      status: verification.status === 'failed' ? 'failed' : 'pending',
      transactionHash: signed.transactionHash,
      message: verification.errorMessage || 'USDC setup is still pending confirmation.',
    };
  }
}

import { HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export type PaymentReceipt = { transactionId: string; lastFour: string };

/** Local-only PSP stand-in for the existing raw-card frontend contract. */
@Injectable()
export class PaymentGatewayService {
  async charge(cardNumber: string, _expiry: string, _cvv: string, _amountCents: number, _idempotencyKey: string): Promise<PaymentReceipt> {
    if (process.env.NODE_ENV === 'production' || process.env.PAYMENT_MODE !== 'demo') {
      throw new ServiceUnavailableException('A PCI-compliant payment provider is not configured');
    }
    const normalized = cardNumber.replace(/\D/g, '');
    if (normalized !== '4242424242424242') {
      throw new HttpException('Payment declined. Use the local sandbox test card.', 402);
    }
    return { transactionId: `demo_${randomUUID()}`, lastFour: normalized.slice(-4) };
  }

  async refund(transactionId: string): Promise<void> {
    if (process.env.NODE_ENV === 'production' || process.env.PAYMENT_MODE !== 'demo') {
      throw new ServiceUnavailableException('A PCI-compliant payment provider is not configured');
    }
    if (!transactionId.startsWith('demo_')) throw new ServiceUnavailableException('Payment refund adapter is unavailable');
  }
}

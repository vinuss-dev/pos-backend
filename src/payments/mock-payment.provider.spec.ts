import { ConfigService } from '@nestjs/config';
import { MockPaymentProvider } from './mock-payment.provider';
import { PaymentOutcome } from './payment-provider.interface';

function providerWith(env: Record<string, string> = {}) {
  const config = {
    get: (key: string, fallback?: unknown) => env[key] ?? fallback,
  } as unknown as ConfigService;
  return new MockPaymentProvider(config);
}

describe('MockPaymentProvider', () => {
  it('succeeds by default', async () => {
    const result = await providerWith().charge({ amount: 1000, reference: 'r1' });
    expect(result.status).toBe(PaymentOutcome.SUCCESS);
    expect(result.providerReference).toMatch(/^mock_/);
    expect(result.failureReason).toBeUndefined();
  });

  it('fails when the request simulates a failure', async () => {
    const result = await providerWith().charge({
      amount: 1000,
      reference: 'r2',
      simulate: PaymentOutcome.FAILED,
    });
    expect(result.status).toBe(PaymentOutcome.FAILED);
    expect(result.failureReason).toBeDefined();
  });

  it('the request hint wins over the environment default', async () => {
    const result = await providerWith({ PAYMENT_MOCK_OUTCOME: 'FAILED' }).charge({
      amount: 1000,
      reference: 'r3',
      simulate: PaymentOutcome.SUCCESS,
    });
    expect(result.status).toBe(PaymentOutcome.SUCCESS);
  });

  it('uses the environment default when there is no hint', async () => {
    const result = await providerWith({ PAYMENT_MOCK_OUTCOME: 'FAILED' }).charge({
      amount: 1000,
      reference: 'r4',
    });
    expect(result.status).toBe(PaymentOutcome.FAILED);
  });
});
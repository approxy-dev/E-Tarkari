import { describe, expect, it } from 'vitest';
import {
  codAmountToCollect,
  customerFirstName,
  isCustomerPhoneMasked,
  isDeliveryCodeLocked,
  MAX_DELIVERY_CODE_ATTEMPTS,
} from './delivery.rules.js';

/**
 * Delivery policy (T6.06): the phone-unmask line, the attempt
 * lockout bound, first-name rendering and the COD amount.
 */
describe('delivery rules', () => {
  it('masks the customer phone until pickup', () => {
    expect(isCustomerPhoneMasked('rider_assigned')).toBe(true);
    expect(isCustomerPhoneMasked('ready_for_pickup')).toBe(true);
    expect(isCustomerPhoneMasked('picked_up')).toBe(false);
  });

  it('locks verification when the attempt bound is spent', () => {
    expect(MAX_DELIVERY_CODE_ATTEMPTS).toBe(10);
    expect(isDeliveryCodeLocked(0)).toBe(false);
    expect(isDeliveryCodeLocked(9)).toBe(false);
    expect(isDeliveryCodeLocked(10)).toBe(true);
    expect(isDeliveryCodeLocked(11)).toBe(true);
  });

  it('renders the recipient first name only', () => {
    expect(customerFirstName('Sita Sharma')).toBe('Sita');
    expect(customerFirstName('  Ram  Bahadur Thapa ')).toBe('Ram');
    expect(customerFirstName('Madonna')).toBe('Madonna');
    expect(customerFirstName('   ')).toBe('');
  });

  it('collects the total for COD and nothing for prepaid', () => {
    expect(codAmountToCollect('cod', '150.00')).toBe('150.00');
    expect(codAmountToCollect('wallet', '150.00')).toBe('0.00');
    expect(codAmountToCollect('esewa', '150.00')).toBe('0.00');
  });
});

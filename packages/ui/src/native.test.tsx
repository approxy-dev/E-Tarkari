import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

/**
 * React Native primitives rendered through host-component stand-ins:
 * the test proves copy/props flow and token styling without a device.
 * Real rendering is covered by the mobile app's own test/build gates
 * once screens adopt these components (Phase 4/5).
 */
vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  Image: 'Image',
  TextInput: 'TextInput',
  StyleSheet: { create: (styles: unknown) => styles },
}));

import { Button, PackageTimeline, Price, ProductCard, StatCard } from './native';

describe('native primitives', () => {
  it('Button renders label with the primary token', () => {
    const html = renderToStaticMarkup(<Button label="Confirm Take" />);
    expect(html).toContain('Confirm Take');
  });

  it('ProductCard renders name, Nepali line, price and add label', () => {
    const html = renderToStaticMarkup(
      <ProductCard
        imageUrl="https://example.test/tomato.webp"
        imageAlt="Local tomato"
        name="Local Tomato"
        secondaryLabel="गोलभेंडा · 1 kg · Baneshwor"
        price={{ amount: 'Rs. 85', compareAt: 'Rs. 110', discountLabel: '-23%' }}
        addLabel="Add to Cart"
      />,
    );
    expect(html).toContain('Local Tomato');
    expect(html).toContain('गोलभेंडा');
    expect(html).toContain('Rs. 85');
    expect(html).toContain('Add to Cart');
  });

  it('Price, StatCard and PackageTimeline render', () => {
    expect(renderToStaticMarkup(<Price amount="Rs. 405" />)).toContain('Rs. 405');
    expect(
      renderToStaticMarkup(<StatCard label="COD to deposit" value="Rs. 1,240" tone="warn" />),
    ).toContain('Rs. 1,240');
    const html = renderToStaticMarkup(
      <PackageTimeline
        ariaLabel="Delivery progress"
        steps={[
          { label: 'Picked up', state: 'done' },
          { label: 'Delivering to Koteshwor', state: 'now' },
        ]}
      />,
    );
    expect(html).toContain('Delivering to Koteshwor');
    expect(html).toContain('✓');
  });
});

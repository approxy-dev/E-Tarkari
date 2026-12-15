import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  Button,
  Chip,
  EmptyState,
  Input,
  PackageTimeline,
  Price,
  ProductCard,
  Rating,
  Skeleton,
  StatCard,
} from './web';

describe('web primitives render caller copy (EN/NE via props)', () => {
  it('Button renders its label and variant colors', () => {
    const html = renderToStaticMarkup(<Button label="अर्डर गर्नुहोस्" />);
    expect(html).toContain('अर्डर गर्नुहोस्');
    expect(html).toContain('#0B5D2E');
    expect(html).toContain('min-height:44px');
  });

  it('Input wires label, error and aria-describedby', () => {
    const html = renderToStaticMarkup(<Input label="Phone" error="Invalid number" />);
    expect(html).toContain('for="et-input-phone"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('Invalid number');
  });

  it('Chip exposes pressed state', () => {
    expect(renderToStaticMarkup(<Chip label="All" selected />)).toContain('aria-pressed="true"');
  });

  it('Price shows amount, compare-at and discount badge', () => {
    const html = renderToStaticMarkup(
      <Price amount="Rs. 85" compareAt="Rs. 110" unitLabel="/ 1 kg" discountLabel="-23%" />,
    );
    expect(html).toContain('Rs. 85');
    expect(html).toContain('<s');
    expect(html).toContain('-23%');
  });

  it('Rating is one accessible image with the caller label', () => {
    const html = renderToStaticMarkup(
      <Rating value={4.8} countLabel="(2.3k sold)" ariaLabel="Rated 4.8 of 5" />,
    );
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Rated 4.8 of 5"');
    expect(html).toContain('4.8');
  });

  it('ProductCard renders Kathmandu demo data end to end', () => {
    const html = renderToStaticMarkup(
      <ProductCard
        imageUrl="/tomato.webp"
        imageAlt="Local tomato"
        name="Local Tomato"
        secondaryLabel="गोलभेंडा · 1 kg · Thamel"
        price={{ amount: 'Rs. 85', compareAt: 'Rs. 110', discountLabel: '-23%' }}
        rating={{ value: 4.8, countLabel: '(2.3k sold)', ariaLabel: 'Rated 4.8 of 5' }}
        addLabel="Add to Cart"
      />,
    );
    expect(html).toContain('Local Tomato');
    expect(html).toContain('गोलभेंडा');
    expect(html).toContain('Add to Cart');
  });

  it('StatCard, timeline, skeleton and empty state render', () => {
    expect(
      renderToStaticMarkup(
        <StatCard label="Orders today" value="248" deltaLabel="▲ 18% vs yesterday" tone="dark" />,
      ),
    ).toContain('248');
    const timeline = renderToStaticMarkup(
      <PackageTimeline
        ariaLabel="Delivery progress"
        steps={[
          { label: 'Order confirmed', state: 'done' },
          { label: 'Out for delivery', detail: 'Arriving by 12:40 PM', state: 'now' },
          { label: 'Delivered', state: 'todo' },
        ]}
      />,
    );
    expect(timeline).toContain('Out for delivery');
    expect(timeline).toContain('✓');
    expect(renderToStaticMarkup(<Skeleton ariaLabel="Loading products" />)).toContain(
      'role="status"',
    );
    expect(
      renderToStaticMarkup(
        <EmptyState title="No stores near Thamel yet" actionLabel="Change location" />,
      ),
    ).toContain('Change location');
  });
});

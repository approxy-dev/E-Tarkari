import { INVENTORY_REASONS, PRODUCT_UNITS, STORE_INVENTORY_REASONS } from '@etarkari/shared/enums';
import {
  SIGNED_STOCK_QUANTITY_STRING,
  STOCK_QUANTITY_STRING,
} from '../../modules/inventory/inventory-rules.js';
import { registry, z } from '../registry.js';

/**
 * Inventory schemas (T3.08): the store's own stock surface under
 * `/stores/:id/inventory`. Nothing here is public — exact stock is
 * the store's business (the T3.06 `inStock`-flag decision); shoppers
 * keep seeing the flag on products.
 *
 * Decisions where the roadmap was silent (phase3-notes §8):
 *
 *   - **Quantities are decimal strings** in the product's
 *     `baseUnit`, `NUMERIC(12,3)` canonical form (`"10.000"`), never
 *     JSON numbers. `availableQty` is `quantityOnHand - reservedQty`
 *     computed in SQL; `reservedQty` is read-only here — reservations
 *     belong to orders, and no store movement may touch them.
 *   - **`lowStock`** is the schema's own definition (the
 *     `idx_inventory_low_stock` predicate): threshold above zero and
 *     on-hand at or below it. Threshold `"0.000"` means no alert.
 *   - **Movement `quantity` is signed** and validated against
 *     `chk_movement_sign`: restock/return positive, spoilage
 *     negative, adjustment either sign, never zero. Reasons the
 *     database writes itself (`sale`, `reservation`,
 *     `reservation_release`) are refused by the enum — 422.
 *   - **Movement `id` is a string**: `inventory_movements.id` is a
 *     BIGSERIAL and crosses the wire without float precision loss.
 *   - The list is the store's live products (inactive included —
 *     this is a management surface) in shelf order under the T3.04
 *     keyset convention; history is ledger order (`id` descending).
 */

const cursorSchema = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .openapi({
    description:
      'Opaque keyset cursor from a previous response’s `nextCursor`. ' +
      'Omit for the first page; never construct one.',
  });

const limitSchema = z.coerce.number().int().optional().openapi({
  description: 'Page size, default 20, clamped to 1–100.',
  example: 20,
});

export const InventoryListQuerySchema = registry.register(
  'InventoryListQuery',
  z
    .object({
      cursor: cursorSchema,
      limit: limitSchema,
      lowStock: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional()
        .openapi({
          description:
            'The console’s low-stock list (T3.09): `true` lists only ' +
            'products at or below a positive threshold (the `lowStock` ' +
            'flag’s definition); `false` lists only the rest. Omit for ' +
            'every product. The literal `true`/`false` spelling only.',
          example: 'true',
        }),
    })
    .strict()
    .openapi({ description: 'Inventory list query.', additionalProperties: false }),
);
export type InventoryListQuery = z.infer<typeof InventoryListQuerySchema>;

export const MovementListQuerySchema = registry.register(
  'MovementListQuery',
  z
    .object({
      cursor: cursorSchema,
      limit: limitSchema,
      productId: z
        .string()
        .uuid()
        .optional()
        .openapi({
          description:
            'Only movements of this product. A product of another store is 404, ' +
            'not an empty page; a soft-deleted product of this store keeps its history.',
        }),
      reason: z
        .enum(INVENTORY_REASONS)
        .optional()
        .openapi({
          description:
            'Only movements with this reason. History may filter on every reason, ' +
            'including the ones only the database writes (`sale`, `reservation`, ' +
            '`reservation_release`).',
          example: 'spoilage',
        }),
    })
    .strict()
    .openapi({ description: 'Movement history query.', additionalProperties: false }),
);
export type MovementListQuery = z.infer<typeof MovementListQuerySchema>;

export const CreateMovementBodySchema = registry.register(
  'CreateMovementBody',
  z
    .object({
      productId: z.string().uuid().openapi({
        description: 'The product whose stock moves. Must be a live product of this store.',
      }),
      reason: z.enum(STORE_INVENTORY_REASONS).openapi({
        description:
          'Why stock moves. Only the store-writable reasons: `restock` and ' +
          '`return` add stock, `spoilage` writes it off, `adjustment` is a ' +
          'stocktake correction either way. `sale`, `reservation` and ' +
          '`reservation_release` are written by the database for orders and ' +
          'are refused here (422).',
        example: 'restock',
      }),
      quantity: z
        .string()
        .regex(SIGNED_STOCK_QUANTITY_STRING)
        .openapi({
          description:
            'Signed quantity change in the product’s `baseUnit`, decimal string ' +
            'with up to 3 decimals, never a JSON number and never zero. Sign ' +
            'must match the reason: restock/return positive, spoilage negative ' +
            '(e.g. `"-2.500"`), adjustment either. A movement that would drive ' +
            'on-hand below zero or below the reserved quantity is 409 ' +
            '`OUT_OF_STOCK`.',
          example: '25.500',
        }),
      note: z.string().trim().min(1).max(500).optional().openapi({
        description: 'Free-text note kept on the ledger row (supplier, reason for write-off…).',
        example: 'Morning delivery from Kalimati',
      }),
    })
    .strict()
    .openapi({
      description:
        'Record one stock movement. The movement row is the ledger: it is ' +
        'append-only, attributed to the caller, and the database trigger ' +
        'applies it to the inventory balances in the same transaction.',
      additionalProperties: false,
    }),
);
export type CreateMovementBody = z.infer<typeof CreateMovementBodySchema>;

export const UpdateThresholdBodySchema = registry.register(
  'UpdateThresholdBody',
  z
    .object({
      lowStockThreshold: z
        .string()
        .regex(STOCK_QUANTITY_STRING)
        .openapi({
          description:
            'Low-stock alert threshold in the product’s `baseUnit`, decimal ' +
            'string, zero or more. `"0.000"` disables the alert. This is the ' +
            'only inventory field a PATCH may touch — quantities change only ' +
            'through movements.',
          example: '5.000',
        }),
    })
    .strict()
    .openapi({
      description: 'Set one product’s low-stock threshold. Nothing else is accepted.',
      additionalProperties: false,
    }),
);
export type UpdateThresholdBody = z.infer<typeof UpdateThresholdBodySchema>;

/** One product's stock position, as the store console sees it. */
export const InventoryItemResponseSchema = registry.register(
  'InventoryItemResponse',
  z
    .object({
      productId: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      baseUnit: z.enum(PRODUCT_UNITS).describe('The unit every quantity here counts in.'),
      isActive: z.boolean().describe('Whether the product is on the public shelf.'),
      quantityOnHand: z.string().describe('Physical stock, decimal string (3dp).'),
      reservedQty: z
        .string()
        .describe('Stock promised to open orders, decimal string (3dp). Read-only here.'),
      availableQty: z.string().describe('quantityOnHand − reservedQty, decimal string (3dp).'),
      lowStockThreshold: z
        .string()
        .describe('Alert threshold, decimal string (3dp); "0.000" means no alert.'),
      lowStock: z.boolean().describe('Threshold above zero and quantityOnHand at or below it.'),
      inStock: z.boolean().describe('availableQty above zero.'),
      updatedAt: z.string().describe('ISO 8601 timestamp of the last balance/threshold change.'),
    })
    .openapi({
      description:
        'One product’s stock position. Quantities are decimal strings in the ' +
        'product’s `baseUnit`, never JSON numbers.',
      additionalProperties: false,
    }),
);
export type InventoryItemResponse = z.infer<typeof InventoryItemResponseSchema>;

export const InventoryListResponseSchema = registry.register(
  'InventoryListResponse',
  z
    .object({
      items: z.array(InventoryItemResponseSchema),
      nextCursor: z.string().nullable(),
    })
    .openapi({
      description:
        'One keyset page of the store’s live products (inactive included) in ' +
        'shelf order, with their stock positions.',
      additionalProperties: false,
    }),
);
export type InventoryListResponse = z.infer<typeof InventoryListResponseSchema>;

/** One ledger row. `quantity` is the signed change that was applied. */
export const MovementResponseSchema = registry.register(
  'MovementResponse',
  z
    .object({
      id: z.string().describe('Ledger row id (BIGSERIAL as a string).'),
      productId: z.string().uuid(),
      nameEn: z.string(),
      nameNe: z.string(),
      reason: z.enum(INVENTORY_REASONS),
      quantity: z.string().describe('Signed quantity change applied, decimal string (3dp).'),
      note: z.string().nullable(),
      createdBy: z
        .string()
        .uuid()
        .nullable()
        .describe('The user who recorded it; null for database-written order movements.'),
      createdAt: z.string().describe('ISO 8601 timestamp.'),
    })
    .openapi({
      description: 'One append-only inventory movement.',
      additionalProperties: false,
    }),
);
export type MovementResponse = z.infer<typeof MovementResponseSchema>;

/** A recorded movement plus the balances it produced. */
export const CreateMovementResponseSchema = registry.register(
  'CreateMovementResponse',
  z
    .object({
      movement: MovementResponseSchema,
      inventory: InventoryItemResponseSchema,
    })
    .openapi({
      description:
        'The recorded movement and the product’s stock position after the ' +
        'database trigger applied it, read back in the same transaction.',
      additionalProperties: false,
    }),
);
export type CreateMovementResponse = z.infer<typeof CreateMovementResponseSchema>;

export const MovementListResponseSchema = registry.register(
  'MovementListResponse',
  z
    .object({
      items: z.array(MovementResponseSchema),
      nextCursor: z.string().nullable(),
    })
    .openapi({
      description:
        'One keyset page of movement history, newest first (ledger order). ' +
        'Includes database-written order movements and movements of ' +
        'soft-deleted products of this store.',
      additionalProperties: false,
    }),
);
export type MovementListResponse = z.infer<typeof MovementListResponseSchema>;

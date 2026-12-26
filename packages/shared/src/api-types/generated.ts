/**
 * GENERATED FILE — DO NOT EDIT.
 *
 * Generated from `apps/api/openapi.json` by
 * `packages/shared/scripts/generate-api-types.mjs` (T2.19). To change this
 * file, change the API's Zod schemas, re-export the OpenAPI document, and
 * regenerate:
 *
 *   pnpm --filter @etarkari/api openapi:export
 *   pnpm --filter @etarkari/shared generate:api-types
 *
 * CI regenerates and fails on a dirty diff, so a hand edit here fails the
 * build rather than shipping. The shape mirrors `openapi-typescript`
 * (`paths` / `components` / `operations`); `OPERATION_ROUTES` is the
 * runtime method/path table the fetch wrapper dispatches on.
 */

export interface paths {
  "/api/v1/admin/audit": {
    get: operations["listAdminAudit"];
  };
  "/api/v1/admin/banners": {
    get: operations["listAdminBanners"];
    post: operations["createBanner"];
  };
  "/api/v1/admin/banners/{id}": {
    get: operations["getAdminBanner"];
    delete: operations["deleteBanner"];
    patch: operations["updateBanner"];
  };
  "/api/v1/admin/categories": {
    get: operations["listAdminCategories"];
    post: operations["createCategory"];
  };
  "/api/v1/admin/categories/{id}": {
    get: operations["getAdminCategory"];
    delete: operations["deactivateCategory"];
    patch: operations["updateCategory"];
  };
  "/api/v1/admin/flash-deals": {
    get: operations["listFlashDeals"];
    post: operations["createFlashDeal"];
  };
  "/api/v1/admin/offers": {
    get: operations["listAdminOffers"];
    post: operations["createPlatformOffer"];
  };
  "/api/v1/admin/offers/{id}": {
    get: operations["getAdminOffer"];
    delete: operations["deactivatePlatformOffer"];
    patch: operations["updatePlatformOffer"];
  };
  "/api/v1/admin/offers/{id}/approve": {
    post: operations["approveStoreOffer"];
  };
  "/api/v1/admin/offers/{id}/reject": {
    post: operations["rejectStoreOffer"];
  };
  "/api/v1/admin/ops/summary": {
    get: operations["getAdminOpsSummary"];
  };
  "/api/v1/admin/orders/{id}/assign": {
    post: operations["adminAssignOrder"];
  };
  "/api/v1/admin/queues": {
    get: operations["getAdminQueues"];
  };
  "/api/v1/admin/refunds": {
    get: operations["listAdminRefunds"];
  };
  "/api/v1/admin/refunds/{id}": {
    get: operations["getAdminRefund"];
  };
  "/api/v1/admin/refunds/{id}/fail": {
    post: operations["failAdminRefund"];
  };
  "/api/v1/admin/refunds/{id}/process": {
    post: operations["processAdminRefund"];
  };
  "/api/v1/admin/reports/overview": {
    get: operations["getAdminOverviewReport"];
  };
  "/api/v1/admin/reports/payments": {
    get: operations["getAdminPaymentsReport"];
  };
  "/api/v1/admin/reports/riders": {
    get: operations["getAdminRidersReport"];
  };
  "/api/v1/admin/returns": {
    get: operations["listAdminReturns"];
  };
  "/api/v1/admin/rider-admin/cod-deposits": {
    get: operations["listCodDeposits"];
  };
  "/api/v1/admin/rider-admin/cod-deposits/{id}/confirm": {
    post: operations["confirmCodDeposit"];
  };
  "/api/v1/admin/rider-admin/cod-deposits/{id}/reject": {
    post: operations["rejectCodDeposit"];
  };
  "/api/v1/admin/rider-admin/commission-rules": {
    get: operations["listCommissionRules"];
    post: operations["createCommissionRule"];
  };
  "/api/v1/admin/rider-admin/commission-rules/{id}": {
    patch: operations["updateCommissionRule"];
  };
  "/api/v1/admin/rider-admin/riders": {
    get: operations["listRiderAdminRiders"];
  };
  "/api/v1/admin/rider-admin/riders/{id}": {
    get: operations["getRiderAdminRider"];
  };
  "/api/v1/admin/rider-admin/riders/{id}/reveal-identity": {
    post: operations["revealRiderIdentity"];
  };
  "/api/v1/admin/rider-deletion-requests": {
    get: operations["adminListRiderDeletionRequests"];
  };
  "/api/v1/admin/rider-deletion-requests/{id}/approve": {
    post: operations["adminApproveRiderDeletionRequest"];
  };
  "/api/v1/admin/rider-deletion-requests/{id}/reject": {
    post: operations["adminRejectRiderDeletionRequest"];
  };
  "/api/v1/admin/rider-payouts": {
    get: operations["listAdminRiderPayouts"];
  };
  "/api/v1/admin/rider-payouts/{id}": {
    get: operations["getAdminRiderPayout"];
  };
  "/api/v1/admin/rider-payouts/{id}/process": {
    post: operations["adminProcessRiderPayout"];
  };
  "/api/v1/admin/rider-payouts/{id}/reject": {
    post: operations["adminRejectRiderPayout"];
  };
  "/api/v1/admin/riders": {
    get: operations["listAdminRiders"];
  };
  "/api/v1/admin/riders/{id}": {
    get: operations["getAdminRider"];
  };
  "/api/v1/admin/riders/{id}/cod-remittance": {
    post: operations["adminRecordCodRemittance"];
  };
  "/api/v1/admin/riders/{id}/commission": {
    patch: operations["adminUpdateRiderCommission"];
  };
  "/api/v1/admin/riders/{id}/documents/{docType}": {
    patch: operations["adminReviewRiderDocument"];
  };
  "/api/v1/admin/riders/{id}/kyc/approve": {
    post: operations["adminApproveRiderKyc"];
  };
  "/api/v1/admin/riders/{id}/kyc/reject": {
    post: operations["adminRejectRiderKyc"];
  };
  "/api/v1/admin/settings": {
    get: operations["getAdminSettings"];
    patch: operations["updateAdminSettings"];
  };
  "/api/v1/admin/settlements": {
    get: operations["listAdminSettlements"];
    post: operations["adminCreateSettlement"];
  };
  "/api/v1/admin/settlements/candidates": {
    get: operations["listAdminSettlementCandidates"];
  };
  "/api/v1/admin/settlements/{id}": {
    get: operations["getAdminSettlement"];
  };
  "/api/v1/admin/settlements/{id}/fail": {
    post: operations["adminFailSettlement"];
  };
  "/api/v1/admin/settlements/{id}/process": {
    post: operations["adminProcessSettlement"];
  };
  "/api/v1/admin/stores": {
    get: operations["listAdminStores"];
  };
  "/api/v1/admin/stores/{id}": {
    get: operations["getAdminStore"];
  };
  "/api/v1/admin/stores/{id}/approve": {
    post: operations["adminApproveStore"];
  };
  "/api/v1/admin/stores/{id}/close": {
    post: operations["adminCloseStore"];
  };
  "/api/v1/admin/stores/{id}/commission": {
    patch: operations["adminUpdateStoreCommission"];
  };
  "/api/v1/admin/stores/{id}/suspend": {
    post: operations["adminSuspendStore"];
  };
  "/api/v1/admin/temporary-deleted-riders": {
    get: operations["adminListTemporaryDeletedRiders"];
  };
  "/api/v1/admin/users": {
    get: operations["adminListUsers"];
  };
  "/api/v1/admin/users/{id}": {
    get: operations["adminGetUser"];
  };
  "/api/v1/admin/users/{id}/anonymise": {
    post: operations["adminAnonymiseUser"];
  };
  "/api/v1/admin/users/{id}/permanent-delete": {
    post: operations["adminPermanentDeleteRider"];
  };
  "/api/v1/admin/users/{id}/restore-temporary-delete": {
    post: operations["adminRestoreTemporaryDeletedRider"];
  };
  "/api/v1/admin/users/{id}/status": {
    patch: operations["adminUpdateUserStatus"];
  };
  "/api/v1/admin/users/{id}/temporary-delete": {
    post: operations["adminTemporaryDeleteRider"];
  };
  "/api/v1/app/config": {
    get: operations["getAppConfig"];
  };
  "/api/v1/app/support": {
    get: operations["getAppSupport"];
  };
  "/api/v1/auth/console/login": {
    post: operations["consoleLogin"];
  };
  "/api/v1/auth/console/login/totp": {
    post: operations["consoleLoginTotp"];
  };
  "/api/v1/auth/console/logout": {
    post: operations["consoleLogout"];
  };
  "/api/v1/auth/console/password/change": {
    post: operations["consolePasswordChange"];
  };
  "/api/v1/auth/console/password/reset": {
    post: operations["consolePasswordReset"];
  };
  "/api/v1/auth/console/refresh": {
    post: operations["consoleRefresh"];
  };
  "/api/v1/auth/console/register": {
    post: operations["registerStoreOwner"];
  };
  "/api/v1/auth/console/totp/enroll/confirm": {
    post: operations["confirmTotpEnrollment"];
  };
  "/api/v1/auth/console/totp/enroll/start": {
    post: operations["startTotpEnrollment"];
  };
  "/api/v1/auth/logout": {
    post: operations["logout"];
  };
  "/api/v1/auth/logout-all": {
    post: operations["logoutAll"];
  };
  "/api/v1/auth/otp/request": {
    post: operations["requestOtp"];
  };
  "/api/v1/auth/otp/verify": {
    post: operations["verifyOtp"];
  };
  "/api/v1/auth/refresh": {
    post: operations["refreshSession"];
  };
  "/api/v1/auth/web/logout": {
    post: operations["webLogout"];
  };
  "/api/v1/auth/web/otp/verify": {
    post: operations["verifyWebOtp"];
  };
  "/api/v1/auth/web/refresh": {
    post: operations["webRefresh"];
  };
  "/api/v1/banners": {
    get: operations["listPublicBanners"];
  };
  "/api/v1/categories": {
    get: operations["getCategoryTree"];
  };
  "/api/v1/default-images": {
    get: operations["listDefaultImages"];
  };
  "/api/v1/default-images/{kind}/{file}": {
    get: operations["getDefaultImageFile"];
  };
  "/api/v1/home/feed": {
    get: operations["getHomeFeed"];
  };
  "/api/v1/home/search-suggestions": {
    get: operations["getSearchSuggestions"];
  };
  "/api/v1/me": {
    get: operations["getProfile"];
    delete: operations["deleteAccount"];
    patch: operations["updateProfile"];
  };
  "/api/v1/me/addresses": {
    get: operations["listAddresses"];
    post: operations["createAddress"];
  };
  "/api/v1/me/addresses/{id}": {
    get: operations["getAddress"];
    delete: operations["deleteAddress"];
    patch: operations["updateAddress"];
  };
  "/api/v1/me/cart": {
    get: operations["getCart"];
    delete: operations["clearCart"];
  };
  "/api/v1/me/cart/items": {
    post: operations["addCartItem"];
  };
  "/api/v1/me/cart/items/{id}": {
    delete: operations["removeCartItem"];
    patch: operations["patchCartItem"];
  };
  "/api/v1/me/carts": {
    get: operations["listCarts"];
  };
  "/api/v1/me/checkout/quote": {
    post: operations["quoteCheckout"];
  };
  "/api/v1/me/deletion-request": {
    get: operations["getRiderDeletionRequest"];
    post: operations["createRiderDeletionRequest"];
    delete: operations["cancelRiderDeletionRequest"];
  };
  "/api/v1/me/devices": {
    put: operations["registerDevice"];
    delete: operations["unregisterDevice"];
  };
  "/api/v1/me/favorites": {
    get: operations["listFavorites"];
  };
  "/api/v1/me/favorites/{productId}": {
    put: operations["addFavorite"];
    delete: operations["removeFavorite"];
  };
  "/api/v1/me/notifications": {
    get: operations["listNotifications"];
  };
  "/api/v1/me/notifications/read-all": {
    post: operations["markAllNotificationsRead"];
  };
  "/api/v1/me/notifications/unread-count": {
    get: operations["getUnreadNotificationCount"];
  };
  "/api/v1/me/notifications/{id}/read": {
    post: operations["markNotificationRead"];
  };
  "/api/v1/me/orders": {
    get: operations["listOrders"];
    post: operations["placeOrder"];
  };
  "/api/v1/me/orders/{id}": {
    get: operations["getOrder"];
  };
  "/api/v1/me/orders/{id}/cancel": {
    post: operations["cancelOrder"];
  };
  "/api/v1/me/orders/{id}/payments": {
    get: operations["listOrderPayments"];
    post: operations["initiateOrderPayment"];
  };
  "/api/v1/me/orders/{id}/reorder": {
    post: operations["reorderOrder"];
  };
  "/api/v1/me/orders/{id}/report-issue": {
    post: operations["reportOrderIssue"];
  };
  "/api/v1/me/orders/{id}/returns": {
    post: operations["createReturn"];
  };
  "/api/v1/me/orders/{id}/review": {
    post: operations["createReview"];
  };
  "/api/v1/me/orders/{id}/tracking": {
    get: operations["getOrderTracking"];
  };
  "/api/v1/me/returns": {
    get: operations["listMyReturns"];
  };
  "/api/v1/me/returns/{id}": {
    get: operations["getMyReturn"];
  };
  "/api/v1/me/reviews": {
    get: operations["listMyReviews"];
  };
  "/api/v1/me/rider": {
    get: operations["getMyRiderProfile"];
    post: operations["onboardRider"];
    patch: operations["updateMyRiderProfile"];
  };
  "/api/v1/me/rider/assignments": {
    get: operations["listRiderAssignments"];
  };
  "/api/v1/me/rider/assignments/{id}/accept": {
    post: operations["acceptRiderAssignment"];
  };
  "/api/v1/me/rider/assignments/{id}/reject": {
    post: operations["rejectRiderAssignment"];
  };
  "/api/v1/me/rider/available-orders": {
    get: operations["listRiderAvailableOrders"];
  };
  "/api/v1/me/rider/available-orders/{orderId}/claim": {
    post: operations["claimRiderAvailableOrder"];
  };
  "/api/v1/me/rider/balance": {
    get: operations["getMyRiderBalance"];
  };
  "/api/v1/me/rider/cod-deposits": {
    post: operations["submitCodDeposit"];
  };
  "/api/v1/me/rider/cod-ledger": {
    get: operations["getRiderCodLedger"];
  };
  "/api/v1/me/rider/documents/{docType}": {
    put: operations["attachRiderDocument"];
  };
  "/api/v1/me/rider/earnings": {
    get: operations["listMyRiderEarnings"];
  };
  "/api/v1/me/rider/location": {
    post: operations["recordRiderLocation"];
  };
  "/api/v1/me/rider/offline": {
    post: operations["goRiderOffline"];
  };
  "/api/v1/me/rider/online": {
    post: operations["goRiderOnline"];
  };
  "/api/v1/me/rider/orders/current": {
    get: operations["getRiderCurrentOrder"];
  };
  "/api/v1/me/rider/orders/{id}/delivered": {
    post: operations["deliverRiderOrder"];
  };
  "/api/v1/me/rider/orders/{id}/drop": {
    post: operations["dropRiderOrder"];
  };
  "/api/v1/me/rider/orders/{id}/failed": {
    post: operations["reportRiderDeliveryFailure"];
  };
  "/api/v1/me/rider/orders/{id}/picked-up": {
    post: operations["pickUpRiderOrder"];
  };
  "/api/v1/me/rider/orders/{id}/verify-code": {
    post: operations["verifyRiderDeliveryCode"];
  };
  "/api/v1/me/rider/packages/available": {
    get: operations["listAvailablePackages"];
  };
  "/api/v1/me/rider/packages/{orderId}/confirm": {
    post: operations["confirmPackage"];
  };
  "/api/v1/me/rider/packages/{orderId}/reservation": {
    delete: operations["releasePackageReservation"];
  };
  "/api/v1/me/rider/packages/{orderId}/reserve": {
    post: operations["reservePackage"];
  };
  "/api/v1/me/rider/payouts": {
    get: operations["listMyRiderPayouts"];
    post: operations["requestMyRiderPayout"];
  };
  "/api/v1/me/rider/payouts/{id}": {
    get: operations["getMyRiderPayout"];
  };
  "/api/v1/me/rider/registration": {
    get: operations["getRiderRegistration"];
  };
  "/api/v1/me/rider/registration/documents/{docType}": {
    put: operations["attachRiderRegistrationDocument"];
  };
  "/api/v1/me/rider/registration/draft": {
    put: operations["saveRiderRegistrationDraft"];
  };
  "/api/v1/me/rider/registration/resubmit": {
    post: operations["resubmitRiderRegistration"];
  };
  "/api/v1/me/rider/registration/submit": {
    post: operations["submitRiderRegistration"];
  };
  "/api/v1/me/uploads": {
    post: operations["createUpload"];
  };
  "/api/v1/me/uploads/{id}": {
    get: operations["getUpload"];
  };
  "/api/v1/me/uploads/{id}/confirm": {
    post: operations["confirmUpload"];
  };
  "/api/v1/me/uploads/{id}/content": {
    put: operations["uploadContent"];
  };
  "/api/v1/me/uploads/{id}/download": {
    get: operations["downloadUpload"];
  };
  "/api/v1/me/wallet": {
    get: operations["getWallet"];
  };
  "/api/v1/me/wallet/topup": {
    post: operations["initiateWalletTopup"];
  };
  "/api/v1/offers/{id}": {
    get: operations["getPublicOffer"];
  };
  "/api/v1/products/{id}": {
    get: operations["getPublicProduct"];
  };
  "/api/v1/stores": {
    get: operations["listStores"];
    post: operations["createStore"];
  };
  "/api/v1/stores/by-id/{id}": {
    get: operations["getStoreById"];
  };
  "/api/v1/stores/mine": {
    get: operations["listMyStores"];
  };
  "/api/v1/stores/{id}": {
    get: operations["getStore"];
    delete: operations["deleteStore"];
    patch: operations["updateStore"];
  };
  "/api/v1/stores/{id}/audit": {
    get: operations["listStoreAudit"];
  };
  "/api/v1/stores/{id}/batches/near-expiry": {
    get: operations["listNearExpiryBatches"];
  };
  "/api/v1/stores/{id}/catalog": {
    get: operations["getStoreCatalog"];
  };
  "/api/v1/stores/{id}/close": {
    post: operations["closeStore"];
  };
  "/api/v1/stores/{id}/delivery-quote": {
    get: operations["getDeliveryQuote"];
  };
  "/api/v1/stores/{id}/delivery-tiers": {
    get: operations["listDeliveryTiers"];
    post: operations["createDeliveryTier"];
  };
  "/api/v1/stores/{id}/delivery-tiers/{tierId}": {
    get: operations["getDeliveryTier"];
    delete: operations["deleteDeliveryTier"];
    patch: operations["updateDeliveryTier"];
  };
  "/api/v1/stores/{id}/delivery-zones": {
    get: operations["listDeliveryZones"];
    post: operations["createDeliveryZone"];
  };
  "/api/v1/stores/{id}/delivery-zones/{zoneId}": {
    get: operations["getDeliveryZone"];
    delete: operations["deleteDeliveryZone"];
    patch: operations["updateDeliveryZone"];
  };
  "/api/v1/stores/{id}/hours": {
    get: operations["getStoreHours"];
    put: operations["replaceStoreHours"];
  };
  "/api/v1/stores/{id}/inventory": {
    get: operations["listStoreInventory"];
  };
  "/api/v1/stores/{id}/inventory/movements": {
    get: operations["listInventoryMovements"];
    post: operations["createInventoryMovement"];
  };
  "/api/v1/stores/{id}/inventory/{productId}": {
    get: operations["getStoreInventoryItem"];
    patch: operations["updateLowStockThreshold"];
  };
  "/api/v1/stores/{id}/offers": {
    get: operations["listStoreOffers"];
    post: operations["createStoreOffer"];
  };
  "/api/v1/stores/{id}/offers/{offerId}": {
    get: operations["getStoreOffer"];
    delete: operations["deactivateStoreOffer"];
    patch: operations["updateStoreOffer"];
  };
  "/api/v1/stores/{id}/open": {
    post: operations["openStore"];
  };
  "/api/v1/stores/{id}/orders": {
    get: operations["listStoreOrders"];
  };
  "/api/v1/stores/{id}/orders/{orderId}": {
    get: operations["getStoreOrder"];
  };
  "/api/v1/stores/{id}/orders/{orderId}/accept": {
    post: operations["acceptStoreOrder"];
  };
  "/api/v1/stores/{id}/orders/{orderId}/failed-delivery/confirm": {
    post: operations["confirmFailedDelivery"];
  };
  "/api/v1/stores/{id}/orders/{orderId}/items/{itemId}": {
    patch: operations["weighStoreOrderItem"];
  };
  "/api/v1/stores/{id}/orders/{orderId}/preparing": {
    post: operations["prepareStoreOrder"];
  };
  "/api/v1/stores/{id}/orders/{orderId}/ready": {
    post: operations["readyStoreOrder"];
  };
  "/api/v1/stores/{id}/orders/{orderId}/reject": {
    post: operations["rejectStoreOrder"];
  };
  "/api/v1/stores/{id}/products": {
    get: operations["listStoreProducts"];
    post: operations["createProduct"];
  };
  "/api/v1/stores/{id}/products/{productId}": {
    get: operations["getStoreProduct"];
    delete: operations["deleteProduct"];
    patch: operations["updateProduct"];
  };
  "/api/v1/stores/{id}/products/{productId}/batches": {
    get: operations["listStoreBatches"];
    post: operations["createStoreBatch"];
  };
  "/api/v1/stores/{id}/products/{productId}/batches/{batchId}": {
    get: operations["getStoreBatch"];
    delete: operations["discardStoreBatch"];
    patch: operations["updateStoreBatch"];
  };
  "/api/v1/stores/{id}/products/{productId}/variants": {
    get: operations["listProductVariants"];
    post: operations["createProductVariant"];
  };
  "/api/v1/stores/{id}/products/{productId}/variants/{variantId}": {
    get: operations["getProductVariant"];
    delete: operations["deleteProductVariant"];
    patch: operations["updateProductVariant"];
  };
  "/api/v1/stores/{id}/reports/sales": {
    get: operations["getStoreSalesReport"];
  };
  "/api/v1/stores/{id}/returns": {
    get: operations["listStoreReturns"];
  };
  "/api/v1/stores/{id}/returns/{returnId}": {
    get: operations["getStoreReturn"];
  };
  "/api/v1/stores/{id}/returns/{returnId}/approve": {
    post: operations["approveStoreReturn"];
  };
  "/api/v1/stores/{id}/returns/{returnId}/complete": {
    post: operations["completeStoreReturn"];
  };
  "/api/v1/stores/{id}/returns/{returnId}/receive": {
    post: operations["receiveStoreReturn"];
  };
  "/api/v1/stores/{id}/returns/{returnId}/reject": {
    post: operations["rejectStoreReturn"];
  };
  "/api/v1/stores/{id}/returns/{returnId}/schedule-pickup": {
    post: operations["scheduleStoreReturnPickup"];
  };
  "/api/v1/stores/{id}/reviews": {
    get: operations["listStoreReviews"];
  };
  "/api/v1/stores/{id}/settlements": {
    get: operations["listStoreSettlements"];
  };
  "/api/v1/stores/{id}/settlements/{settlementId}": {
    get: operations["getStoreSettlement"];
  };
  "/api/v1/stores/{id}/staff": {
    get: operations["listStoreStaff"];
    post: operations["addStoreStaff"];
  };
  "/api/v1/stores/{id}/staff/{userId}": {
    delete: operations["removeStoreStaff"];
    patch: operations["updateStoreStaff"];
  };
  "/api/v1/stores/{slug}": {
    get: operations["getStoreBySlug"];
  };
  "/api/v1/uploads/signed/{purpose}/{fileName}": {
    get: operations["getSignedUpload"];
  };
  "/api/v1/uploads/{purpose}/{fileName}": {
    get: operations["getPublicUpload"];
  };
  "/api/v1/webhooks/payments/esewa/handoff": {
    get: operations["esewaPaymentHandoff"];
  };
  "/api/v1/webhooks/payments/esewa/return/failure": {
    get: operations["esewaPaymentReturnFailure"];
  };
  "/api/v1/webhooks/payments/{provider}": {
    post: operations["paymentProviderWebhook"];
  };
  "/api/v1/webhooks/payments/{provider}/return": {
    get: operations["paymentProviderReturn"];
  };
  "/health": {
    get: operations["getHealth"];
  };
  "/ready": {
    get: operations["getReadiness"];
  };
}

export interface components {
  schemas: {
    /**
     * Add (or increment) one cart line, creating the active cart if needed.
     */
    AddCartItem: {
      /**
       * How much to add, in sold units, as a decimal string (never a JSON number). Adding a variant already in the cart **increments** its line; the merged quantity is validated against the variant’s min/max/step rules and current stock. Above zero.
       */
      quantity: string;
      /**
       * The store the cart belongs to; the variant must be sold by this store.
       */
      storeId: string;
      /**
       * The variant to add.
       */
      variantId: string;
    };
    /**
     * Saved addresses, default first, then most recently created.
     */
    AddressListResponse: Array<components["schemas"]["AddressResponse"]>;
    /**
     * One saved delivery address.
     */
    AddressResponse: {
      addressText: string;
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      district: string | null;
      id: string;
      /**
       * Exactly one saved address is the default, when any exist.
       */
      isDefault: boolean;
      /**
       * Caller-chosen label, e.g. "Home".
       */
      label: string | null;
      landmark: string | null;
      latitude: number;
      longitude: number;
      municipality: string | null;
      recipientName: string | null;
      /**
       * Normalized to E.164 when set.
       */
      recipientPhone: string | null;
      tole: string | null;
      /**
       * ISO 8601 timestamp.
       */
      updatedAt: string;
      wardNo: number | null;
    };
    /**
     * Admin-mediated anonymisation, with the reason for the audit log.
     */
    AdminAnonymiseUserBody: {
      /**
       * Why the account is being anonymised (e.g. the erasure request reference). Required, recorded verbatim in the audit log, so it must not contain the personal data being erased.
       */
      reason: string;
    };
    /**
     * The account after anonymisation. Deliberately minimal, like the status response: the scrubbed profile is gone, not echoed back.
     */
    AdminAnonymiseUserResponse: {
      id: string;
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      status: "deleted";
    };
    /**
     * Admin manual dispatch fallback for a ready order.
     */
    AdminAssignOrderBody: {
      /**
       * The rider to assign. Must be KYC-approved and online — the database guard admits no override, so an offline rider must go online first.
       */
      riderId: string;
    };
    /**
     * Admin offer list query: every scope, keyset-paginated, newest first unless `order=oldest` (the approval-queue walk).
     */
    AdminOfferListQuery: {
      /**
       * Only this approval state (`pending` is the approval queue).
       */
      approval?: "pending" | "approved" | "rejected";
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. Restart the walk when the audience or filters change.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Page order by creation. Default `newest` (the original list); `oldest` works the approval queue front to back like every other admin queue. Restart the cursor walk when it changes.
       */
      order?: "newest" | "oldest";
      /**
       * Only this scope.
       */
      scope?: "platform" | "store";
      /**
       * Alias of `approval`, so every admin queue list filters by `status` (T7.04). Sending both with different values is a 422.
       */
      status?: "pending" | "approved" | "rejected";
      /**
       * Only this store’s offers.
       */
      storeId?: string;
    };
    /**
     * One keyset page of offers (admin view), newest first.
     */
    AdminOfferListResponse: {
      items: Array<components["schemas"]["OfferResponse"]>;
      nextCursor: string | null;
    };
    /**
     * Ops dashboard summary: today, live signals, readiness, alert and job state.
     */
    AdminOpsSummary: {
      alerts: {
        active: Array<{
          key: string;
          severity: "critical" | "warning";
          title: string;
        }>;
        /**
         * Per-alert re-fire suppression window.
         */
        cooldownMinutes: number;
        /**
         * Alert dispatch state lives on the RUN_JOBS instance; false means this process has not evaluated (split api/worker deployment) and active/lastFired describe this process only, while signals are always live.
         */
        evaluatedInThisProcess: boolean;
        lastEvaluatedAt: string | null;
        lastFired: Array<{
          delivery: "webhook" | "log" | "suppressed-cooldown" | "webhook-failed-logged";
          firedAt: string;
          key: string;
          severity: "critical" | "warning";
          title: string;
        }>;
        /**
         * True when SENTRY_DSN error reporting is on.
         */
        sentryEnabled: boolean;
        /**
         * True when ALERT_WEBHOOK_URL routes alerts; false = log fallback only.
         */
        webhookConfigured: boolean;
      };
      /**
       * The Kathmandu calendar day `today` aggregates.
       */
      date: string;
      /**
       * Snapshot instant, ISO 8601 UTC.
       */
      generatedAt: string;
      /**
       * Maintenance-job health recorded in this process (empty on an instance that does not run jobs).
       */
      jobs: Array<{
        consecutiveFailures: number;
        job: string;
        lastFailureAt: string | null;
        lastSuccessAt: string | null;
      }>;
      readiness: {
        database: "up" | "down";
        redis: "up" | "down" | "not_configured";
      };
      signals: {
        /**
         * Products disagreeing with the inventory ledger; healthy is 0.
         */
        driftedProducts: number;
        /**
         * Products at or under their low-stock threshold.
         */
        lowStockProducts: number;
        /**
         * Back-office queue depths by name (refundsPending, returnsRequested, riderPayoutsRequested, settlementsPending, notificationsPendingOld, notificationsFailed24h).
         */
        queueDepths: Record<string, number>;
        /**
         * Refunds pending over 48 hours.
         */
        stalePendingRefunds: number;
        /**
         * Ready orders past the stale threshold with no rider.
         */
        staleReadyOrders: number;
      };
      /**
       * Day boundary timezone (Asia/Kathmandu).
       */
      timezone: string;
      today: {
        dispatch: {
          /**
           * Offers accepted today (by responded_at).
           */
          accepted: number;
          /**
           * Rider offers made today.
           */
          offers: number;
          /**
           * Riders busy now.
           */
          ridersBusy: number;
          /**
           * Riders online now.
           */
          ridersOnline: number;
          /**
           * Ready orders past the stale threshold with no rider, now.
           */
          staleReadyOrders: number;
        };
        /**
         * Delivered merchandise value today (settlement gross, the reports definition), NPR decimal string.
         */
        gmv: string;
        /**
         * Orders cancelled/rejected today.
         */
        ordersCancelled: number;
        /**
         * Orders delivered today (whenever placed).
         */
        ordersDelivered: number;
        /**
         * Orders placed today.
         */
        ordersPlaced: number;
        paymentsPaid: {
          /**
           * Their total amount, NPR decimal string.
           */
          amount: string;
          /**
           * Payments reaching a paid state today (by paid_at).
           */
          count: number;
        };
        refundsProcessed: {
          /**
           * Their total amount, NPR decimal string.
           */
          amount: string;
          /**
           * Refunds processed today (by processed_at).
           */
          count: number;
        };
      };
    };
    /**
     * The admin overview report for a Kathmandu date range.
     */
    AdminOverviewReport: {
      /**
       * GMV per delivered order, rounded to the paisa; `"0.00"` when no order was delivered. NPR decimal string.
       */
      averageOrderValue: string;
      /**
       * (cancelled + rejected) / placed in range, as a percent decimal string with two places (`"40.00"`); `"0.00"` when nothing was placed.
       */
      cancellationRatePct: string;
      /**
       * Snapshotted commission over orders delivered in range. NPR decimal string.
       */
      commissionEarned: string;
      /**
       * Orders delivered in the range, whenever placed — the GMV cohort, not the placed cohort’s delivered row.
       */
      deliveredOrders: number;
      /**
       * Delivery fee minus delivery discount minus rider fee over orders delivered in range; signed (free-delivery promotions can make it negative). NPR decimal string.
       */
      deliveryMargin: string;
      /**
       * Resolved first day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      from: string;
      /**
       * Delivered merchandise value: sum of settlement gross (goods after store-funded discount, plus packaging; delivery fee and tax excluded) over orders delivered in range. NPR decimal string.
       */
      gmv: string;
      /**
       * Rider profiles created in the range (the same people also count in newUsersByRole under `rider`).
       */
      newRiders: number;
      /**
       * Stores created in the range, since-deleted excluded.
       */
      newStores: number;
      newUsersByRole: Array<components["schemas"]["NewUsersByRole"]>;
      /**
       * Accounts created in the range, all roles.
       */
      newUsersTotal: number;
      /**
       * Placed cohort: orders placed in range, by current status.
       */
      ordersByStatus: Array<components["schemas"]["OrderStatusCount"]>;
      /**
       * Refunds processed in the range, by processed_at.
       */
      refundsProcessed: {
        /**
         * Sum of processed refund amounts, NPR decimal string.
         */
        amount: string;
        count: number;
      };
      timezone: "Asia/Kathmandu";
      /**
       * Resolved last day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      to: string;
      /**
       * Orders placed in the range, all statuses.
       */
      totalOrders: number;
    };
    /**
     * Permanently delete a rider (stage 2). Only from temporary-deleted — an active rider answers 409 `ACCOUNT_STATUS_CONFLICT`. Blocked with 409 `ACCOUNT_ANONYMISATION_BLOCKED` naming every blocker while COD, work or money is open (`cod_outstanding`, `rider_online`, `active_delivery`, `reserved_package`, `unpaid_earnings`, `open_payout`, …).
     */
    AdminPermanentDeleteBody: {
      /**
       * Why the rider is being permanently deleted. Optional — a default decision note is recorded when omitted — and kept in the audit log when given.
       */
      reason?: string;
    };
    /**
     * One queue: how many wait, and since when the oldest has waited.
     */
    AdminQueueSummary: {
      /**
       * Items waiting in this queue.
       */
      count: number;
      /**
       * When the oldest waiting item entered the queue, ISO 8601 UTC; null when the queue is empty. Age is `generatedAt - oldestAt`.
       */
      oldestAt: string | null;
    };
    /**
     * The approval-queue summary: one snapshot, counts and oldest waits only.
     */
    AdminQueuesResponse: {
      /**
       * The snapshot instant, ISO 8601 UTC. Every count was read in one statement, so the queues describe the same moment.
       */
      generatedAt: string;
      /**
       * Every back-office queue, by name.
       */
      queues: {
        failedDeliveries: components["schemas"]["AdminQueueSummary"];
        offers: components["schemas"]["AdminQueueSummary"];
        refunds: components["schemas"]["AdminRefundQueueSummary"];
        returns: components["schemas"]["AdminQueueSummary"];
        riderKyc: components["schemas"]["AdminQueueSummary"];
        riderPayouts: components["schemas"]["AdminQueueSummary"];
        settlements: components["schemas"]["AdminQueueSummary"];
        staleReadyOrders: components["schemas"]["AdminStaleReadyQueueSummary"];
        stores: components["schemas"]["AdminQueueSummary"];
        supportIssues: components["schemas"]["AdminQueueSummary"];
      };
    };
    /**
     * One refund in the admin queue.
     */
    AdminRefund: {
      /**
       * Seconds the refund has waited: `createdAt` to now while pending, frozen at `processedAt` once decided.
       */
      ageSeconds: number;
      /**
       * Refund amount, NPR decimal string.
       */
      amount: string;
      /**
       * When the refund was queued, ISO 8601 UTC.
       */
      createdAt: string;
      customer: components["schemas"]["AdminRefundCustomer"];
      /**
       * Where processing sends the money: `wallet` credit (wallet and COD payments — collected cash becomes wallet credit), `store_credit` (a store-credit return resolution), or back through the `provider` to the original instrument.
       */
      destination: "wallet" | "store_credit" | "provider";
      id: string;
      /**
       * The original payment method: the linked payment’s method, or the order’s payment method when the refund is unlinked.
       */
      method: "cod" | "esewa" | "khalti" | "wallet";
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * The captured payment this refund returns money from, or null when no single paid payment covers it (paid in parts).
       */
      paymentId: string | null;
      /**
       * When the refund was processed or failed, ISO 8601 UTC, or null while pending.
       */
      processedAt: string | null;
      /**
       * The admin who processed or failed the refund, or null while pending.
       */
      processedBy: string | null;
      /**
       * The provider’s refund reference once a provider refund is issued, or null.
       */
      providerRef: string | null;
      /**
       * Why the refund exists, as queued (e.g. "weight adjustment", "order cancelled"); after a fail, why it was failed.
       */
      reason: string | null;
      /**
       * The return this refund settles, or null for a weight/cancellation refund.
       */
      returnRequestId: string | null;
      /**
       * `pending` in the queue, then terminal `processed` or `failed`.
       */
      status: "pending" | "processed" | "failed";
      storeId: string;
    };
    /**
     * The refund’s customer.
     */
    AdminRefundCustomer: {
      fullName: string;
      id: string;
      /**
       * E.164. Shown to admins so they can reach the customer.
       */
      phone: string;
    };
    /**
     * Admin refund list query. Pages are oldest first (`createdAt`, then `id`) — the queue is worked front to back, so the refund waiting longest is always first.
     */
    AdminRefundListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only refunds in this status. Omit for every refund; `status=pending` is the processing queue.
       */
      status?: "pending" | "processed" | "failed";
    };
    /**
     * One keyset page of refunds, oldest first.
     */
    AdminRefundListResponse: {
      items: Array<components["schemas"]["AdminRefund"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * Pending refunds, with the stale subset called out.
     */
    AdminRefundQueueSummary: {
      /**
       * Items waiting in this queue.
       */
      count: number;
      /**
       * When the oldest waiting item entered the queue, ISO 8601 UTC; null when the queue is empty. Age is `generatedAt - oldestAt`.
       */
      oldestAt: string | null;
      /**
       * Pending refunds queued more than 48 hours ago — the subset that has breached the processing expectation and triages first.
       */
      staleCount: number;
    };
    /**
     * Restore a temporary-deleted rider: account active again, rider stays offline until they go online themselves, old sessions stay revoked (fresh login required).
     */
    AdminRestoreTemporaryDeleteBody: {
      /**
       * Why the rider is being restored. Optional — a default decision note is recorded when omitted — and kept in the audit log when given.
       */
      reason?: string;
    };
    /**
     * The restored rider account.
     */
    AdminRestoreTemporaryDeleteResponse: {
      /**
       * The rider user id.
       */
      id: string;
      role: "rider";
      status: "active";
    };
    /**
     * Admin return list query. Pages are oldest first (`createdAt`, then `id`) — the queue is worked front to back, like the store queue.
     */
    AdminReturnListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only returns in this status. Omit for every return; `status=requested` is the review queue.
       */
      status?: "requested" | "approved" | "rejected" | "pickup_scheduled" | "received" | "completed" | "cancelled";
      /**
       * Only this store’s.
       */
      storeId?: string;
    };
    /**
     * The decided request. Approval moves the rider to temporary-deleted (suspended, forced offline, sessions revoked, login blocked) — it does NOT permanently erase them. Permanent delete is a separate admin step from the Temporary Deleted section, once COD/work/money is clear.
     */
    AdminRiderDeletionRequestDecision: {
      /**
       * The deletion request id.
       */
      id: string;
      /**
       * The rejection reason, or null on approval.
       */
      reviewReason: string | null;
      reviewedAt: string;
      riderUserId: string;
      status: "approved" | "rejected";
      /**
       * On approval, when the rider entered temporary-deleted (stage 1). Null on rejection.
       */
      temporaryDeletedAt: string | null;
    };
    /**
     * One rider deletion request in the admin queue, with live blockers.
     */
    AdminRiderDeletionRequestItem: {
      /**
       * What currently blocks APPROVING this request, computed live. Approval is stage 1 (temporary delete), so only working blockers count: `rider_online` (online or busy), `active_delivery`, `reserved_package`. Remaining COD, unpaid earnings or an open payout do not block approval. Empty means approval would succeed right now. Always empty for a decided or cancelled request.
       */
      blockers: Array<"open_customer_orders" | "open_store_orders" | "active_delivery" | "reserved_package" | "rider_online" | "unpaid_earnings" | "open_payout" | "cod_outstanding" | "unsettled_settlement" | "wallet_balance" | "pending_refund" | "open_return" | "pending_payment">;
      createdAt: string;
      id: string;
      /**
       * What would block PERMANENT delete (stage 2, from the Temporary Deleted section) right now: the full set, including `cod_outstanding`, `unpaid_earnings` and `open_payout`. Always empty for a decided or cancelled request.
       */
      permanentBlockers: Array<"open_customer_orders" | "open_store_orders" | "active_delivery" | "reserved_package" | "rider_online" | "unpaid_earnings" | "open_payout" | "cod_outstanding" | "unsettled_settlement" | "wallet_balance" | "pending_refund" | "open_return" | "pending_payment">;
      /**
       * Masked to the last four digits, like the admin user list.
       */
      phoneMasked: string;
      reason: string | null;
      reviewReason: string | null;
      reviewedAt: string | null;
      /**
       * The rider’s name. "Deleted user" once an approval has anonymised them.
       */
      riderName: string;
      riderUserId: string;
      status: components["schemas"]["RiderDeletionRequestStatus"];
    };
    /**
     * Admin deletion-request queue query. Newest first, at most 100 requests — a support queue worked by hand, not an export.
     */
    AdminRiderDeletionRequestListQuery: {
      status?: components["schemas"]["RiderDeletionRequestStatus"];
    };
    /**
     * The deletion-request queue, newest first.
     */
    AdminRiderDeletionRequestListResponse: {
      items: Array<components["schemas"]["AdminRiderDeletionRequestItem"]>;
    };
    /**
     * The admin rider detail: the summary plus documents with signed URLs.
     */
    AdminRiderDetail: components["schemas"]["AdminRiderSummary"] & ({
      /**
       * Attached documents, each with a fresh signed URL.
       */
      documents: Array<components["schemas"]["AdminRiderDocument"]>;
    });
    /**
     * One KYC document with its signed, expiring download URL.
     */
    AdminRiderDocument: {
      /**
       * ISO 8601 timestamp of the current attachment.
       */
      createdAt: string;
      docType: "nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie";
      /**
       * ISO 8601 timestamp, when reviewed.
       */
      reviewedAt: string | null;
      reviewedBy: string | null;
      /**
       * Short-lived signed download URL for the document bytes, minted for this read and expiring within five minutes. A bearer capability: never log, store or share it. Null when the upload row is gone. There is no public URL.
       */
      signedUrl: string | null;
      /**
       * ISO 8601 expiry of `signedUrl`, at most five minutes out.
       */
      signedUrlExpiresAt: string | null;
      /**
       * Per-document review status.
       */
      status: "pending" | "approved" | "rejected" | "expired";
      uploadId: string | null;
    };
    /**
     * Admin rider list query. Pages are oldest first (`createdAt`, then `id`) — a KYC queue is worked front to back.
     */
    AdminRiderListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Only riders in this KYC status. Omit for every rider; `kycStatus=pending` is the review queue.
       */
      kycStatus?: "pending" | "approved" | "rejected" | "expired";
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only riders in this availability status.
       */
      status?: "offline" | "online" | "busy";
      /**
       * Only riders registered with this vehicle type.
       */
      vehicleType?: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    /**
     * One keyset page of riders, oldest first.
     */
    AdminRiderListResponse: {
      items: Array<components["schemas"]["AdminRiderSummary"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * One payout as an admin sees it, account masked.
     */
    AdminRiderPayout: components["schemas"]["RiderPayout"] & ({
      /**
       * Whose payout this is.
       */
      rider: {
        fullName: string;
        /**
         * The rider profile id.
         */
        id: string;
        /**
         * E.164. Shown to admins so they can reach the rider.
         */
        phone: string;
        userId: string;
      };
    });
    /**
     * One payout with its rider and bundled earnings.
     */
    AdminRiderPayoutDetail: components["schemas"]["AdminRiderPayout"] & ({
      /**
       * The bundled earnings, oldest first; empty for a remittance.
       */
      earnings: Array<components["schemas"]["RiderPayoutEarning"]>;
    });
    /**
     * Admin payout list query. Pages are oldest first (`requestedAt`, then `id`) — a queue is worked front to back.
     */
    AdminRiderPayoutListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only this rider’s payouts.
       */
      riderId?: string;
      /**
       * Only payouts in this status. Omit for every payout; `status=requested` is the process queue.
       */
      status?: "requested" | "processing" | "paid" | "rejected" | "cancelled";
    };
    /**
     * One keyset page of payouts, oldest first.
     */
    AdminRiderPayoutListResponse: {
      items: Array<components["schemas"]["AdminRiderPayout"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * One rider as an admin sees them, without document URLs. List items and every KYC/commission mutation answer this shape.
     */
    AdminRiderSummary: {
      addressText: string;
      /**
       * Citizenship number, masked to the last four: `****1234`. Never the full number, for admins either. Null only when the stored ciphertext cannot be decrypted (seeded demo rows).
       */
      citizenshipNumberMasked: string | null;
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      /**
       * Attached KYC documents, 0–5.
       */
      documentCount: number;
      /**
       * The rider profile id (distinct from the user id).
       */
      id: string;
      /**
       * Why KYC was rejected, when it was; the rider sees this too.
       */
      kycRejectionReason: string | null;
      /**
       * ISO 8601 decision time, when decided.
       */
      kycReviewedAt: string | null;
      /**
       * The deciding admin, when decided.
       */
      kycReviewedBy: string | null;
      kycStatus: "pending" | "approved" | "rejected" | "expired";
      /**
       * Home latitude.
       */
      latitude: number;
      /**
       * License expiry date, `YYYY-MM-DD`.
       */
      licenseExpiry: string;
      /**
       * License number, masked to the last four: `****1234`. Never the full number, for admins either. Null only when the stored ciphertext cannot be decrypted (seeded demo rows).
       */
      licenseNumberMasked: string | null;
      /**
       * Home longitude.
       */
      longitude: number;
      /**
       * Required documents not yet attached (`nid_front` and `license` are required for approval). Empty does not guarantee approval: a rejected required document also blocks it.
       */
      missingRequiredDocuments: Array<"nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie">;
      /**
       * Flat per-delivery bonus in NPR, decimal string.
       */
      perDeliveryBonus: string;
      /**
       * Maintained review average, decimal string.
       */
      ratingAvg: string;
      ratingCount: number;
      /**
       * Percentage of the delivery fee the rider keeps, decimal string.
       */
      riderCommissionRate: string;
      /**
       * Availability.
       */
      status: "offline" | "online" | "busy";
      totalDeliveries: number;
      /**
       * ISO 8601 timestamp.
       */
      updatedAt: string;
      user: components["schemas"]["AdminRiderUser"];
      /**
       * Canonical compact vehicle number.
       */
      vehicleNumber: string;
      vehicleType: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    /**
     * The rider account’s facts.
     */
    AdminRiderUser: {
      fullName: string;
      id: string;
      /**
       * E.164. Shown to admins so they can reach the rider.
       */
      phone: string;
      status: "pending_verification" | "active" | "suspended" | "deleted";
    };
    /**
     * The admin riders report for a Kathmandu date range.
     */
    AdminRidersReport: {
      /**
       * Resolved first day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      from: string;
      /**
       * At most 100 rows, deliveries descending.
       */
      riders: Array<components["schemas"]["RiderReportRow"]>;
      /**
       * Riders matching the row inclusion, capped list or not.
       */
      ridersTotal: number;
      /**
       * Headline totals.
       */
      summary: {
        /**
         * Riders who delivered at least one order in the range.
         */
        activeRiders: number;
        /**
         * COD cash all riders still hold right now — a current value, not a range value. NPR decimal string.
         */
        codOutstanding: string;
        /**
         * Orders delivered in the range.
         */
        deliveries: number;
        /**
         * Rider earnings those deliveries created. NPR decimal string.
         */
        earnings: string;
        /**
         * Riders holding COD cash right now.
         */
        ridersWithCodOutstanding: number;
      };
      timezone: "Asia/Kathmandu";
      /**
       * Resolved last day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      to: string;
      /**
       * True when `riders` was capped below `ridersTotal`.
       */
      truncated: boolean;
    };
    /**
     * Admin settlement list query. Pages are oldest first (`createdAt`, then `id`) — a queue is worked front to back.
     */
    AdminSettlementListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only settlements in this status. Omit for every settlement; `status=pending` is the process queue.
       */
      status?: "pending" | "processing" | "paid" | "failed";
      /**
       * Only this store’s.
       */
      storeId?: string;
    };
    /**
     * Ready orders waiting past the stale-ready threshold with no rider.
     */
    AdminStaleReadyQueueSummary: {
      /**
       * Items waiting in this queue.
       */
      count: number;
      /**
       * When the oldest waiting item entered the queue, ISO 8601 UTC; null when the queue is empty. Age is `generatedAt - oldestAt`.
       */
      oldestAt: string | null;
      /**
       * The `stale_ready_order_alert_minutes` threshold in force for this snapshot (the stored setting, or the seeded default when it is absent or malformed — the stale-ready job’s rule).
       */
      thresholdMinutes: number;
    };
    /**
     * Admin store list query. Pages are oldest first (`createdAt`, then `id`) — an approval queue is worked front to back. Soft-deleted stores never appear.
     */
    AdminStoreListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      status?: components["schemas"]["StoreStatus"];
    };
    /**
     * One keyset page of stores, oldest first.
     */
    AdminStoreListResponse: {
      items: Array<components["schemas"]["AdminStoreResponse"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * The store owner’s account facts.
     */
    AdminStoreOwner: {
      fullName: string;
      id: string;
      /**
       * E.164. Shown to admins so they can reach the owner.
       */
      phone: string;
      status: "pending_verification" | "active" | "suspended" | "deleted";
    };
    /**
     * One store as an admin sees it: the full store profile plus the owner and catalog/staff counts. `myRole` is `admin`.
     */
    AdminStoreResponse: components["schemas"]["StoreResponse"] & ({
      owner: components["schemas"]["AdminStoreOwner"];
      /**
       * Live (not soft-deleted) products in the store’s catalog.
       */
      productCount: number;
      /**
       * Provisioned staff rows for the store.
       */
      staffCount: number;
    });
    /**
     * Move a rider to temporary-deleted (stage 1). Refused with 409 `ACCOUNT_ANONYMISATION_BLOCKED` while the rider is working (`rider_online`, `active_delivery`, `reserved_package`); remaining COD/unpaid earnings/open payout do not block this stage.
     */
    AdminTemporaryDeleteBody: {
      /**
       * Why the rider is being temporary-deleted. Optional — a default decision note is recorded when omitted — and kept in the audit log when given.
       */
      reason?: string;
    };
    /**
     * The rider in temporary-deleted: suspended, forced offline, sessions revoked, login/refresh blocked, nothing erased. Restore or permanently delete from the Temporary Deleted section.
     */
    AdminTemporaryDeleteResponse: {
      /**
       * The rider user id.
       */
      id: string;
      role: "rider";
      status: "suspended";
      temporaryDeletedAt: string;
      temporaryDeletedReason: string;
    };
    /**
     * One account as admin support sees it: profile, linkage summaries and order counts. Never password/MFA/TOTP/OTP material, and no credential-existence flags either.
     */
    AdminUserDetail: {
      createdAt: string;
      /**
       * The account email, or null. Shown in full on the detail (support searched by it); the phone stays masked because it is the OTP login identifier.
       */
      email: string | null;
      emailVerified: boolean;
      fullName: string;
      id: string;
      lastLoginAt: string | null;
      orderCounts: {
        asCustomer: components["schemas"]["AdminUserOrderCounts"];
        asRider: components["schemas"]["AdminUserOrderCounts"];
        asStore: components["schemas"]["AdminUserOrderCounts"];
      };
      /**
       * Masked to the last four digits, like the list. Never the full number.
       */
      phoneMasked: string;
      phoneVerified: boolean;
      preferredLanguage: "en" | "ne";
      rider: components["schemas"]["AdminUserRiderLink"] & Record<string, unknown> | null;
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      staffOf: Array<components["schemas"]["AdminUserStaffLink"]>;
      status: "pending_verification" | "active" | "suspended";
      stores: Array<components["schemas"]["AdminUserStoreLink"]>;
      /**
       * When an admin temporary-deleted this rider (stage 1, the trash section), or null. Temporary-deleted riders are excluded from the admin user list and appear under `GET /admin/temporary-deleted-riders` instead.
       */
      temporaryDeletedAt: string | null;
      /**
       * The admin reason for the temporary delete, or null.
       */
      temporaryDeletedReason: string | null;
      /**
       * Wallet balance as a decimal string; "0.00" when no wallet exists yet.
       */
      walletBalance: string;
    };
    /**
     * Admin user list query. Pages are newest first (`createdAt`, then `id`) — support looks for the account that just registered or just called, not a queue worked front to back.
     */
    AdminUserListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Free-text search, at least 3 characters. A digits-only query (optional leading `+`, spaces/dashes ignored) of at least 4 digits matches the END of the stored phone number; anything else matches a case-insensitive substring of the name or email. Answers stay masked either way.
       */
      query?: string;
      /**
       * Only accounts with this role.
       */
      role?: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      /**
       * Only accounts in this status. Deleted (anonymised) accounts are never listed, so `deleted` is not an accepted filter.
       */
      status?: "pending_verification" | "active" | "suspended";
    };
    /**
     * One keyset page of accounts, newest first.
     */
    AdminUserListResponse: {
      items: Array<components["schemas"]["AdminUserSummary"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * Order counts in one capacity (as customer, store, or rider).
     */
    AdminUserOrderCounts: {
      delivered: number;
      /**
       * Non-terminal orders (not delivered/cancelled/rejected).
       */
      open: number;
      total: number;
    };
    /**
     * The rider profile linked to this account. No identity numbers, plate, address or pin — KYC review owns those, on its own detail.
     */
    AdminUserRiderLink: {
      id: string;
      kycStatus: "pending" | "approved" | "rejected" | "expired";
      /**
       * Decimal string, e.g. "4.50".
       */
      ratingAvg: string;
      status: "offline" | "online" | "busy";
      totalDeliveries: number;
      vehicleType: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    /**
     * A live store this account staffs.
     */
    AdminUserStaffLink: {
      role: "manager" | "staff";
      storeId: string;
      storeNameEn: string;
      storeNameNe: string;
      storeStatus: "pending" | "approved" | "suspended" | "closed";
    };
    /**
     * Suspend or reactivate an account, with the reason for the audit log.
     */
    AdminUserStatusBody: {
      /**
       * Why the change is being made. Required, and recorded verbatim in the audit log, so it must not contain secrets.
       */
      reason: string;
      /**
       * The status to move the account to.
       */
      status: "active" | "suspended";
    };
    /**
     * The account after the change. Deliberately not the full profile: an admin changing a status does not need the user’s phone or email.
     */
    AdminUserStatusResponse: {
      id: string;
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      status: "active" | "suspended";
    };
    /**
     * A live store this account owns.
     */
    AdminUserStoreLink: {
      id: string;
      isOpen: boolean;
      nameEn: string;
      nameNe: string;
      slug: string;
      status: "pending" | "approved" | "suspended" | "closed";
    };
    /**
     * One account in the admin list. No email: the list is for finding the account, the detail is for reading it.
     */
    AdminUserSummary: {
      createdAt: string;
      fullName: string;
      id: string;
      lastLoginAt: string | null;
      /**
       * Masked to the last four digits, e.g. `+977******4567`. Never the full number.
       */
      phoneMasked: string;
      preferredLanguage: "en" | "ne";
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      status: "pending_verification" | "active" | "suspended";
    };
    /**
     * Configuration a client reads before authenticating.
     */
    AppConfig: {
      /**
       * Whether cash on delivery is offered; checkout hides COD when false.
       */
      codEnabled: boolean;
      /**
       * Language for new users / first launch.
       */
      defaultLanguage: "en" | "ne";
      /**
       * Whether email OTP verification is enabled.
       */
      emailVerificationEnabled: boolean;
      /**
       * Whether eSewa is enabled with merchant credentials (T11.05); clients offer eSewa checkout only when true.
       */
      esewaEnabled: boolean;
      /**
       * Whether Khalti is enabled with merchant credentials (T11.05).
       */
      khaltiEnabled: boolean;
      /**
       * When true the apps show a maintenance screen; new order placement is refused (503 MAINTENANCE_MODE) while in-flight work drains.
       */
      maintenance: boolean;
      /**
       * The same value as `maintenance`, under the setting’s own name (T7.02).
       */
      maintenanceMode: boolean;
      minAppVersion: {
        /**
         * Lowest supported Android version, e.g. "1.2.0".
         */
        android: string;
        /**
         * Lowest supported iOS version, e.g. "1.2.0".
         */
        ios: string;
      };
      /**
       * Whether SMS OTP verification is enabled.
       */
      smsVerificationEnabled: boolean;
      /**
       * Published support number (E.164), or "" when none is configured.
       */
      supportPhone: string;
      /**
       * Whether WhatsApp OTP verification is configured; clients offer the phone identifier only when true.
       */
      whatsappVerificationEnabled: boolean;
    };
    /**
     * Approve a requested return.
     */
    ApproveReturnBody: {
      /**
       * Optional note stored as the review note — the customer sees it on the return detail.
       */
      note?: string;
    };
    /**
     * Approve KYC from `pending`, `rejected` or `expired`. Requires the `nid_front` and `license` documents attached and not rejected, and a license expiry still in the future; otherwise 422 `KYC_DOCUMENTS_INCOMPLETE` naming what is missing. Approving an already-approved rider is 409 `KYC_STATUS_CONFLICT`. Approval never puts the rider online. The body may be empty; `reason` is optional and recorded in the audit log when sent.
     */
    ApproveRiderKycBody: {
      /**
       * Why the decision is being made. Recorded in the audit log (and, for a KYC rejection, shown to the rider), so it must not contain secrets.
       */
      reason?: string;
    };
    /**
     * Approve a `pending` store, reinstate a `suspended` one, or reopen a `closed` one. Sets `approvedBy`/`approvedAt` to the acting admin and now; the store stays closed (`isOpen` false) until the owner opens it. Approving an already-`approved` store is 409 `STORE_STATUS_CONFLICT`. The body may be empty; `reason` is optional here and recorded in the audit log when sent.
     */
    ApproveStoreBody: {
      /**
       * Why the change is being made. Recorded verbatim in the audit log, so it must not contain secrets.
       */
      reason?: string;
    };
    /**
     * Attach one of the caller’s confirmed `rider_document` uploads as this document type (replace semantics).
     */
    AttachRegistrationDocumentBody: {
      uploadId: string;
    };
    /**
     * Attach (or replace) the document of the docType in the path. Replace semantics: one document per docType, the new upload supersedes the old and its review status resets to `pending`.
     */
    AttachRiderDocumentBody: {
      /**
       * A confirmed `rider_document` upload owned by the caller (upload and confirm through `/me/uploads` first). Another user’s upload, an unconfirmed one, or a different purpose is refused with the same 422.
       */
      uploadId: string;
    };
    /**
     * Who acted, as a summary. The full profile is the admin user detail.
     */
    AuditActor: {
      /**
       * The actor’s current name (`Deleted user` after anonymisation).
       */
      fullName: string;
      id: string;
      /**
       * Masked to the last four digits, e.g. `+977******4567`. Never the full number.
       */
      phoneMasked: string;
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
    };
    /**
     * One append-only audit row. Read-only: no endpoint creates, updates or deletes these.
     */
    AuditEntry: {
      /**
       * Catalog action (`store.approve`) or trigger snapshot (`stores.update`).
       */
      action: string;
      actor: components["schemas"]["AuditActor"] & Record<string, unknown> | null;
      /**
       * When the row was written, ISO 8601 UTC.
       */
      createdAt: string;
      /**
       * The entity’s id; null where the entity has none (settings snapshots).
       */
      entityId: string | null;
      /**
       * What the row is about (`store`, or trigger `stores`).
       */
      entityType: string;
      /**
       * The audit row id (a BIGINT, carried as a string so it stays exact).
       */
      id: string;
      /**
       * State after / decision facts, as stored, redacted like `oldData`. Null when nothing was stored.
       */
      newData: Record<string, unknown> | null;
      /**
       * State before the event, as stored, with known secret/PII keys replaced by `[redacted]` on read. Null when nothing was stored.
       */
      oldData: Record<string, unknown> | null;
    };
    /**
     * Audit-browsing filters. All optional and combinable; the page is newest first either way.
     */
    AuditListQuery: {
      /**
       * Only this action: an API catalog action (`store.approve`, `settings.update`) or a DB-trigger snapshot action (`stores.update`). An unknown action is a 422, not an empty page.
       */
      action?: "assignment.accept" | "assignment.expire" | "assignment.offer" | "assignment.reject" | "auth.admin_created" | "auth.login" | "auth.login_blocked" | "auth.login_failed" | "auth.logout" | "auth.logout_all" | "auth.mfa_enrolled" | "auth.password_change" | "auth.password_reset" | "auth.recovery_code_used" | "auth.refresh_reuse" | "banner.create" | "banner.delete" | "banner.update" | "batch.create" | "batch.expire" | "batch.update" | "category.create" | "category.deactivate" | "category.update" | "cod.deposit_confirm" | "cod.deposit_reject" | "cod.deposit_submit" | "cod.remit" | "commission_rule.update" | "flash_deal.update" | "inventory.threshold_update" | "offer.approve" | "offer.reject" | "offer.update" | "offers.insert" | "offers.update" | "order.accept" | "order.auto_cancel" | "order.cancel" | "order.deliver" | "order.delivery_code_verify" | "order.delivery_failure_confirm" | "order.delivery_failure_report" | "order.drop" | "order.pickup" | "order.place" | "order.preparing" | "order.ready" | "order.reject" | "order.reorder" | "order.report_issue" | "order.weigh" | "package.confirm" | "package.release" | "package.reserve" | "payment.initiate" | "payment.webhook" | "payout.process" | "payout.reject" | "payout.request" | "platform_settings.insert" | "platform_settings.update" | "product.create" | "product.delete" | "product.update" | "product_variants.update" | "refund.fail" | "refund.process" | "return.approve" | "return.complete" | "return.pickup_schedule" | "return.receive" | "return.reject" | "return.request" | "review.create" | "rider.deletion_request" | "rider.deletion_request_approve" | "rider.deletion_request_cancel" | "rider.deletion_request_reject" | "rider.document_review" | "rider.identity_reveal" | "rider.kyc_approve" | "rider.kyc_reject" | "rider.license_expired" | "rider.offline" | "rider.online" | "rider.permanent_delete" | "rider.registration_submit" | "rider.restore_temporary_delete" | "rider.temporary_delete" | "rider.update" | "rider_payouts.insert" | "rider_payouts.update" | "riders.insert" | "riders.update" | "settings.update" | "settlement.create" | "settlement.fail" | "settlement.process" | "store.approve" | "store.close" | "store.hours_update" | "store.staff_add" | "store.staff_remove" | "store.staff_update" | "store.suspend" | "store.tier_create" | "store.tier_delete" | "store.tier_update" | "store.update" | "store.zone_create" | "store.zone_delete" | "store.zone_update" | "store_payouts.insert" | "store_payouts.update" | "stores.insert" | "stores.update" | "upload.confirm" | "upload.create" | "upload.download" | "user.anonymise" | "user.delete_account" | "user.status_change" | "users.update" | "variant.create" | "variant.update" | "wallet.credit" | "wallet.topup_initiate";
      /**
       * Only rows this user acted in. System rows have no actor and never match.
       */
      actorId?: string;
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Only rows about this entity id (usually with `entityType`).
       */
      entityId?: string;
      /**
       * Only rows about this entity type. API-written rows use the singular (`store`, `order`); DB-trigger rows use the table name (`stores`, `product_variants`). An unknown type is a 422, not an empty page.
       */
      entityType?: "assignment" | "banner" | "batch" | "category" | "cod_deposit" | "commission_rule" | "flash_deal" | "inventory" | "offer" | "offers" | "order" | "package" | "payment" | "payout" | "platform_settings" | "product" | "product_variants" | "refund" | "registration" | "return" | "review" | "rider" | "rider_deletion_request" | "rider_payouts" | "riders" | "session" | "settings" | "settlement" | "store" | "store_payouts" | "stores" | "support" | "upload" | "user" | "users" | "variant";
      /**
       * Only rows at or after this instant (ISO 8601). Inclusive.
       */
      from?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only rows before this instant (ISO 8601). Exclusive, so `from`/`to` tile adjacent windows without overlap.
       */
      to?: string;
    };
    /**
     * One keyset page of audit rows, newest first (`createdAt`, then `id`, both descending). No total: counting an append-only table per request is the cost keyset pagination exists to avoid.
     */
    AuditListResponse: {
      items: Array<components["schemas"]["AuditEntry"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * Available-orders query.
     */
    AvailableOrdersQuery: {
      /**
       * Pickup radius in metres from the rider’s current pin, 100 to 50000. Omit for the platform dispatch radius.
       */
      radiusM?: number;
    };
    AvailablePackage: {
      /**
       * Cash to collect at the door (0.00 when prepaid).
       */
      codAmount: string;
      deliveryDistanceM: number | null;
      distanceToStoreM: number;
      /**
       * Coarse drop area only; exact address after confirm-take.
       */
      dropAreaText: string;
      earning: components["schemas"]["EarningBreakdown"];
      itemCount: number;
      /**
       * Free platform-maps deep link to the store (no maps SDK/key needed).
       */
      mapDeepLink: string;
      orderId: string;
      orderNumber: string;
      paymentMethod: string;
      readyAt: string | null;
      /**
       * The caller’s own live hold on this package, when held.
       */
      reservation: {
        expiresAt: string;
        id: string;
        secondsRemaining: number;
        status: "reserved" | "confirmed" | "released" | "expired";
      } | null;
      storeAddressText: string;
      storeId: string;
      storeLatitude: number;
      storeLongitude: number;
      storeNameEn: string;
      storeNameNe: string;
    };
    AvailablePackages: {
      activePackages: number;
      items: Array<components["schemas"]["AvailablePackage"]>;
      maxActivePackages: number;
      reservationMinutes: number;
    };
    /**
     * Admin banner list query.
     */
    BannerAdminListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * What tapping the banner opens: nothing (`none`, the default), a `product`/`category`/`store`/`offer` by id, or an external https `url`. Mirrors the `banners.link_type` CHECK.
       */
      linkType?: "none" | "product" | "category" | "store" | "offer" | "url";
      /**
       * Only banners in this derived state. `inactive` wins over the window; an active banner is `expired` at/after `endsAt`, `scheduled` before `startsAt`, else `live`.
       */
      state?: "live" | "scheduled" | "expired" | "inactive";
    };
    /**
     * One keyset page of banners, ordered by `sortOrder`, then creation time, then `id`. Inactive and expired banners are included.
     */
    BannerAdminListResponse: {
      items: Array<components["schemas"]["BannerResponse"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One banner (admin view; inactive and expired banners included).
     */
    BannerResponse: {
      /**
       * ISO 8601 creation time.
       */
      createdAt: string;
      createdBy: string | null;
      /**
       * ISO 8601 window end (exclusive), or null.
       */
      endsAt: string | null;
      id: string;
      /**
       * Storage key of the attached image upload, when one is attached.
       */
      imageFileKey: string | null;
      /**
       * Public URL of the banner image (null only when the storage adapter cannot mint one).
       */
      imageUrl: string | null;
      isActive: boolean;
      linkTarget: string | null;
      linkType: "none" | "product" | "category" | "store" | "offer" | "url";
      sortOrder: number;
      /**
       * ISO 8601 window start (inclusive), or null.
       */
      startsAt: string | null;
      /**
       * Derived state at read time; `live` is exactly public-list membership.
       */
      state: "live" | "scheduled" | "expired" | "inactive";
      titleEn: string;
      titleNe: string;
    };
    /**
     * Batch list query.
     */
    BatchListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only batches in this status. Omit for every status.
       */
      status?: "available" | "depleted" | "expired" | "discarded";
    };
    /**
     * One keyset page of a product’s batches in expiry order (soonest first, undated last, then received order).
     */
    BatchListResponse: {
      items: Array<components["schemas"]["BatchResponse"]>;
      nextCursor: string | null;
    };
    /**
     * One stock batch. Quantities and cost are decimal strings, never JSON numbers; dates are calendar dates.
     */
    BatchResponse: {
      /**
       * Supplier lot code, when recorded.
       */
      batchNumber: string | null;
      /**
       * NPR cost per baseUnit, decimal string (2dp), when recorded.
       */
      costPrice: string | null;
      /**
       * Calendar date YYYY-MM-DD, when recorded.
       */
      expiryDate: string | null;
      /**
       * Calendar date YYYY-MM-DD, when recorded.
       */
      harvestDate: string | null;
      id: string;
      productId: string;
      /**
       * Amount received, decimal string (3dp) in baseUnit.
       */
      quantity: string;
      /**
       * ISO 8601 timestamp the batch was recorded.
       */
      receivedAt: string;
      /**
       * Believed remainder, decimal string (3dp). Not decremented by sales (G8).
       */
      remainingQty: string;
      status: "available" | "depleted" | "expired" | "discarded";
      supplierName: string | null;
    };
    /**
     * A customer cancellation: the reason is the whole body.
     */
    CancelOrderRequest: {
      /**
       * Why the customer is cancelling, required, stored verbatim (trimmed) on the order. A client may send a canned choice or free text; the column is text, not an enum.
       */
      reason: string;
    };
    /**
     * One cart line with live price/stock. Lines whose product, variant or store stopped being live stay visible (so the customer can remove them) with `availableUnits: "0"`.
     */
    CartItem: {
      /**
       * When the line was first added, ISO 8601.
       */
      addedAt: string;
      /**
       * Whether fractional quantities of the unit are allowed.
       */
      allowFractional: boolean;
      /**
       * Sold units orderable right now (`v_variant_stock`), decimal string trimmed. The cart does not reserve stock, so this can fall below the line quantity after adding. `"0"` when out of stock or the variant/product/store is no longer live.
       */
      availableUnits: string;
      /**
       * Current maximum retail price when set, for strikethrough display.
       */
      currentMrp: string | null;
      /**
       * The variant’s price right now, NPR decimal string. Totals use this.
       */
      currentUnitPrice: string;
      flashDeal: components["schemas"]["FlashDealSummary"] & Record<string, unknown> | null;
      /**
       * The cart-item id PATCH/DELETE address.
       */
      id: string;
      /**
       * Public URL of the product’s main image, when set.
       */
      imageUrl: string | null;
      /**
       * Whether any of this variant can still be ordered (`availableUnits > 0`, live).
       */
      inStock: boolean;
      /**
       * Current price × quantity, rounded half-up to the paisa (the `order_items.line_total` arithmetic), NPR decimal string.
       */
      lineTotal: string;
      /**
       * Largest orderable quantity, decimal string (3dp), or null for no cap.
       */
      maxOrderQty: string | null;
      /**
       * Smallest orderable quantity, decimal string (3dp).
       */
      minOrderQty: string;
      /**
       * Whether `currentUnitPrice` differs from `unitPriceAtAdd` (the `PRICE_CHANGED` flag, per line — never an error here; the customer reviews the cart at the new price).
       */
      priceChanged: boolean;
      productId: string;
      productNameEn: string;
      productNameNe: string;
      /**
       * Quantities are multiples of this, decimal string (3dp).
       */
      qtyStep: string;
      /**
       * Line quantity in sold units, decimal string (3dp).
       */
      quantity: string;
      /**
       * Regular unit price right now, NPR decimal string. Equals `currentUnitPrice` unless a flash deal is live.
       */
      regularUnitPrice: string;
      /**
       * Whether current stock covers this line’s full quantity.
       */
      stockSufficient: boolean;
      /**
       * What one sold unit of this variant is.
       */
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * The variant price when the line was first added, NPR decimal string. Increments and quantity edits keep this snapshot; removing and re-adding takes a fresh one. A reorder line (T5.07) instead carries the source order’s snapshot unit price, so `priceChanged` means “moved since that order”.
       */
      unitPriceAtAdd: string;
      variantId: string;
      variantNameEn: string;
      variantNameNe: string;
    };
    /**
     * One of the caller’s active carts (possibly empty — deleting the last line keeps the cart) with the store it belongs to.
     */
    CartListItem: components["schemas"]["CartResponse"] & ({
      cart?: components["schemas"]["CartSummary"];
      store: components["schemas"]["CartStoreSummary"];
    });
    /**
     * All of the caller’s active carts, one per store.
     */
    CartListResponse: {
      /**
       * Active carts, most recently active first. Empty when the caller holds none.
       */
      carts: Array<components["schemas"]["CartListItem"]>;
    };
    /**
     * Cart read/clear query: which store’s cart.
     */
    CartQuery: {
      /**
       * The store whose cart to read. Carts are per store: a customer may hold one active cart at each store they shop from.
       */
      storeId: string;
    };
    /**
     * The caller’s active cart at one store, or the empty shape (`cart: null`, no items, zero subtotal) when there is none.
     */
    CartResponse: {
      cart: components["schemas"]["CartSummary"] & Record<string, unknown> | null;
      /**
       * Number of distinct lines. Quantities are not summed across lines — they sell in different units.
       */
      itemCount: number;
      /**
       * Lines in the order they were first added.
       */
      items: Array<components["schemas"]["CartItem"]>;
      /**
       * The store this cart (or empty answer) belongs to.
       */
      storeId: string;
      /**
       * Sum of the rounded line totals at current prices, NPR decimal string. Before offers and delivery (quote, T4.05).
       */
      subtotal: string;
    };
    /**
     * The store summary beside a listed cart.
     */
    CartStoreSummary: {
      id: string;
      /**
       * Public URL of the logo, when one is set.
       */
      logoUrl: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * Open at this moment: approved, switched on and inside today’s hours.
       */
      openNow: boolean;
      /**
       * Canonical storefront slug; the store page may 404 when not approved.
       */
      slug: string;
      /**
       * The store’s approval status. A cart at a since-suspended store stays listed and clearable; checkout refuses it.
       */
      status: "pending" | "approved" | "suspended" | "closed";
    };
    /**
     * The active cart row, without its lines.
     */
    CartSummary: {
      createdAt: string;
      id: string;
      /**
       * Always `active` here; converted/abandoned carts are not returned.
       */
      status: "active" | "converted" | "abandoned";
      storeId: string;
      /**
       * Last cart activity (any line change bumps it). An active cart untouched for 7 days is abandoned by the cleanup job.
       */
      updatedAt: string;
    };
    /**
     * One active product of an approved store, for discovery.
     */
    CatalogProduct: {
      /**
       * Unit stock is counted in.
       */
      baseUnit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      categoryId: string | null;
      descriptionEn: string | null;
      descriptionNe: string | null;
      /**
       * Public URLs of the extra images, in display order.
       */
      extraImageUrls: Array<string>;
      id: string;
      /**
       * Public URL of the main image, when one is set.
       */
      imageUrl: string | null;
      /**
       * Whether some active variant can still be ordered (`availableUnits` above zero). False with variants present means everything is out of stock; false with no variants means nothing is sellable yet.
       */
      inStock: boolean;
      isOrganic: boolean;
      /**
       * Cheapest active variant’s effective price (flash-deal price while a deal is live), NPR decimal string (2dp), for “from Rs …” display. Null when no active variant exists. Before any offer — offers are summarized, not applied.
       */
      minVariantPrice: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * Approved, active, in-window offers applicable to this product (store, platform and targeted), soonest-ending first.
       */
      offers: Array<components["schemas"]["OfferSummary"]>;
      origin: string | null;
      storeId: string;
      /**
       * Active variants in creation order, availability embedded.
       */
      variants: Array<components["schemas"]["CatalogVariant"]>;
    };
    /**
     * Catalog query for one approved store. Active products only, variants and applicable offers embedded.
     */
    CatalogQuery: {
      /**
       * Only products in this category or any of its active subcategories (products are filed in leaf categories, so a parent rolls up). An unknown or inactive category simply matches no products.
       */
      categoryId?: string;
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. A cursor is a position in one ordering (relevance with a query, shelf order without): restart the walk when the query or filters change.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Ranked search over the English name, Nepali name and search keywords: substring matches plus trigram similarity, so `golbheda`, `गोलभेडा` and `tomato` all find the tomato and a typo like `tomto` still ranks it first. `%` and `_` are literal characters. With a query, results order by relevance; without one, by shelf order.
       */
      query?: string;
    };
    /**
     * One keyset page of a store’s catalog: relevance order with a `query`, shelf order (`sortOrder`, `nameEn`, `id`) without.
     */
    CatalogResponse: {
      items: Array<components["schemas"]["CatalogProduct"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * The approved store selling this product.
     */
    CatalogStoreSummary: {
      /**
       * Decimal string, NPR.
       */
      freeDeliveryAbove: string | null;
      id: string;
      /**
       * The owner’s open switch, regardless of hours. `openNow` is the verdict.
       */
      isOpen: boolean;
      logoUrl: string | null;
      /**
       * Base minimum order, decimal string NPR.
       */
      minOrderAmount: string;
      nameEn: string;
      nameNe: string;
      /**
       * Open at this moment: switched on and inside today’s hours.
       */
      openNow: boolean;
      /**
       * Decimal string, 0–5.
       */
      ratingAvg: string;
      ratingCount: number;
      slug: string;
    };
    /**
     * One active variant with live availability.
     */
    CatalogVariant: components["schemas"]["VariantResponse"] & ({
      /**
       * Sold units that can still be ordered right now (`v_variant_stock.available_units`: available stock per `baseQty`, rounded down to `qtyStep`), decimal string with trailing zeros trimmed. `"0"` is out of stock — shown, not hidden. A snapshot, not a reservation: the cart does not hold stock.
       */
      availableUnits: string;
      flashDeal: components["schemas"]["FlashDealSummary"] & Record<string, unknown> | null;
      /**
       * Regular unit price, NPR decimal string. `price` is the effective price charged (the flash-deal price while a deal is live, else this).
       */
      regularPrice: string;
    });
    /**
     * Admin category list query.
     */
    CategoryAdminListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Omit for every category (flat, inactive included); `root` for roots only; a category id for that category’s children. Anything else is 422.
       */
      parentId?: string;
    };
    /**
     * One keyset page of categories, flat, ordered by `sortOrder`, then `nameEn`, then `id`. Inactive categories are included.
     */
    CategoryAdminListResponse: {
      items: Array<components["schemas"]["CategoryResponse"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One category (admin view; inactive categories included).
     */
    CategoryResponse: {
      /**
       * System default-image slug, when the image is a system default.
       */
      defaultImage: string | null;
      id: string;
      /**
       * Storage key of the attached image upload, when one is attached.
       */
      imageFileKey: string | null;
      /**
       * Public URL of the image, when one is set.
       */
      imageUrl: string | null;
      isActive: boolean;
      nameEn: string;
      nameNe: string;
      parentId: string | null;
      slug: string;
      sortOrder: number;
    };
    /**
     * One active category with its active children, nested. Siblings are ordered by `sortOrder`, then `nameEn`, then `id`.
     */
    CategoryTreeNode: {
      children: Array<components["schemas"]["CategoryTreeNode"]>;
      id: string;
      /**
       * Public URL of the image, when one is set.
       */
      imageUrl: string | null;
      nameEn: string;
      nameNe: string;
      parentId: string | null;
      slug: string;
      sortOrder: number;
    };
    /**
     * The public category tree: active roots with nested active children. An inactive category hides its whole subtree.
     */
    CategoryTreeResponse: Array<components["schemas"]["CategoryTreeNode"]>;
    /**
     * One quoted line, selected directly instead of via a cart.
     */
    CheckoutQuoteItem: {
      /**
       * Quantity in sold units, decimal string (never a JSON number). Judged against the variant’s min/max/step rules as a line issue, not an error, so every problem line is named at once.
       */
      quantity: string;
      /**
       * The variant being bought.
       */
      variantId: string;
    };
    /**
     * One quoted line at current price and stock.
     */
    CheckoutQuoteLine: {
      /**
       * Whether the variant/product is still live and orderable. False carries `ITEM_UNAVAILABLE` in `issues`.
       */
      available: boolean;
      /**
       * Sold units orderable right now, decimal string trimmed. `"0"` when out of stock or the line is no longer available. A quote does not reserve stock.
       */
      availableUnits: string;
      flashDeal: components["schemas"]["FlashDealSummary"] & Record<string, unknown> | null;
      /**
       * Why placement would refuse this line: `ITEM_UNAVAILABLE`, `OUT_OF_STOCK`, or a `QTY_*` rule. Empty when the line is clean.
       */
      issues: Array<"STORE_CLOSED" | "OUT_OF_RANGE" | "DELIVERY_UNAVAILABLE" | "MIN_ORDER_NOT_MET" | "ITEM_UNAVAILABLE" | "OUT_OF_STOCK" | "QTY_MIN_INVALID" | "QTY_MAX_INVALID" | "QTY_STEP_INVALID" | "COUPON_INVALID" | "COUPON_EXPIRED" | "COUPON_LIMIT_REACHED" | "COUPON_NOT_APPLICABLE" | "COUPON_FIRST_ORDER_ONLY" | "COUPON_MIN_ORDER_NOT_MET">;
      /**
       * Unit price × quantity, rounded half-up to the paisa (the `order_items.line_total` arithmetic), NPR decimal string.
       */
      lineTotal: string;
      productId: string;
      productNameEn: string;
      productNameNe: string;
      /**
       * Line quantity in sold units, decimal string (3dp).
       */
      quantity: string;
      /**
       * Regular unit price, NPR decimal string.
       */
      regularUnitPrice: string;
      /**
       * Whether current stock covers this line’s full quantity.
       */
      stockSufficient: boolean;
      /**
       * What one sold unit of this variant is.
       */
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * Effective unit price charged (flash-deal price while a deal is live), NPR decimal string.
       */
      unitPrice: string;
      variantId: string;
      variantNameEn: string;
      variantNameNe: string;
    };
    /**
     * The offer judged for this quote. Null in the response when no code was supplied and no auto-applied offer applies.
     */
    CheckoutQuoteOffer: {
      /**
       * Whether this offer discounts the quote.
       */
      applied: boolean;
      /**
       * The applied/rejected offer’s code; null for an applied auto-applied sale. An unknown code echoes what was typed.
       */
      code: string | null;
      /**
       * Delivery discount from this offer (the whole fee for an applied free-delivery offer), NPR decimal string. The quote’s `deliveryDiscount` may instead come from the store’s free-delivery threshold.
       */
      deliveryDiscount: string;
      /**
       * Goods discount from this offer, NPR decimal string — the quote’s `discount`. `"0.00"` when rejected or free delivery.
       */
      discount: string;
      discountType: "percentage" | "fixed_amount" | "free_delivery" | null;
      /**
       * The part of the subtotal this offer targets, NPR decimal string — the whole subtotal unless the offer is targeted. Null on a generic rejection.
       */
      eligibleSubtotal: string | null;
      /**
       * The offer’s own minimum subtotal, NPR decimal string.
       */
      minOrderAmount: string | null;
      /**
       * The offer’s id, or null when the rejection is generic (`COUPON_INVALID` reveals nothing about the code).
       */
      offerId: string | null;
      /**
       * Why the code did not apply; null when applied.
       */
      rejectionCode: "STORE_CLOSED" | "OUT_OF_RANGE" | "DELIVERY_UNAVAILABLE" | "MIN_ORDER_NOT_MET" | "ITEM_UNAVAILABLE" | "OUT_OF_STOCK" | "QTY_MIN_INVALID" | "QTY_MAX_INVALID" | "QTY_STEP_INVALID" | "COUPON_INVALID" | "COUPON_EXPIRED" | "COUPON_LIMIT_REACHED" | "COUPON_NOT_APPLICABLE" | "COUPON_FIRST_ORDER_ONLY" | "COUPON_MIN_ORDER_NOT_MET" | null;
      scope: "platform" | "store" | null;
      titleEn: string | null;
      titleNe: string | null;
    };
    /**
     * A checkout quote request: one store, one selection (cart or items), one delivery point (saved address or coordinates).
     */
    CheckoutQuoteRequest: {
      /**
       * A saved address of the caller’s to deliver to. Exactly one of `addressId` and `latitude`+`longitude`. Another customer’s address is the same 404 as a missing one.
       */
      addressId?: string;
      /**
       * The caller’s active cart at this store. Exactly one of `cartId` and `items` — the same choice placement accepts.
       */
      cartId?: string;
      /**
       * Lines selected directly, 1–100 (the cart line cap), each variant once. Exactly one of `cartId` and `items`.
       */
      items?: Array<components["schemas"]["CheckoutQuoteItem"]>;
      /**
       * Latitude, within Nepal (26.3 to 30.5).
       */
      latitude?: number;
      /**
       * Longitude, within Nepal (80 to 88.3).
       */
      longitude?: number;
      /**
       * A coupon code to apply (case-insensitive). With a code, that offer applies or is rejected with its verdict — no silent fallback. Without one, the best eligible auto-applied offer (a sale with no code) applies.
       */
      offerCode?: string;
      /**
       * When delivery is wanted, ISO 8601 with offset, in the future. Store-open is then judged at that time (the store’s hours in its timezone); prices, stock and offers are still judged now, as placement will judge them.
       */
      scheduledFor?: string;
      /**
       * The store being ordered from.
       */
      storeId: string;
    };
    /**
     * The itemised checkout estimate. Advisory only — placement re-validates everything against the database.
     */
    CheckoutQuoteResponse: {
      /**
       * The quoted saved address, or null for raw coordinates.
       */
      addressId: string | null;
      /**
       * The quoted cart, or null when `items` were quoted.
       */
      cartId: string | null;
      /**
       * Delivery fee waived — by an applied free-delivery offer or the store’s free-delivery threshold — NPR decimal string.
       */
      deliveryDiscount: string;
      /**
       * Delivery fee for the point, NPR decimal string; null when the point is unpriced (out of range / no fee tier). Present when priced even if the store is closed.
       */
      deliveryFee: string | null;
      /**
       * Goods discount from the applied offer, NPR decimal string.
       */
      discount: string;
      /**
       * Straight-line distance from the store pin, metres.
       */
      distanceM: number | null;
      /**
       * Which config priced the point: a covering zone wins over tiers.
       */
      feeSource: "zone" | "tier" | null;
      /**
       * Store free-delivery threshold, NPR decimal string, when set.
       */
      freeDeliveryAbove: string | null;
      /**
       * Lines in cart/input order.
       */
      lines: Array<components["schemas"]["CheckoutQuoteLine"]>;
      /**
       * Minimum subtotal for this point (a zone may raise the store’s), NPR decimal string; null when unpriced.
       */
      minOrderAmount: string | null;
      /**
       * Whether the subtotal reaches `minOrderAmount` (pre-discount).
       */
      minOrderMet: boolean;
      offer: components["schemas"]["CheckoutQuoteOffer"] & Record<string, unknown> | null;
      /**
       * Always `"0.00"` in the pilot (no packaging config source).
       */
      packagingFee: string;
      /**
       * Whether `verdicts` is empty. Advisory: placement re-validates.
       */
      placeable: boolean;
      /**
       * Why not serviceable; geography/config reasons win over `store_closed`, and `storeOpen` always says which.
       */
      reason: "out_of_range" | "no_fee_tier" | "store_closed" | null;
      /**
       * True when the point is priced and the store is open (at `scheduledFor` when given).
       */
      serviceable: boolean;
      storeId: string;
      /**
       * Whether the store is open now, or at `scheduledFor` when given.
       */
      storeOpen: boolean;
      /**
       * Sum of the rounded line totals, NPR decimal string.
       */
      subtotal: string;
      /**
       * Always `"0.00"` in the pilot (no tax config source).
       */
      taxTotal: string;
      /**
       * `subtotal - discount + deliveryFee - deliveryDiscount`, NPR decimal string — what placement derives at the same prices. Null when the point is unpriced.
       */
      total: string | null;
      /**
       * Every reason placement would refuse this quote right now, in a fixed order. Empty means placeable as quoted.
       */
      verdicts: Array<"STORE_CLOSED" | "OUT_OF_RANGE" | "DELIVERY_UNAVAILABLE" | "MIN_ORDER_NOT_MET" | "ITEM_UNAVAILABLE" | "OUT_OF_STOCK" | "QTY_MIN_INVALID" | "QTY_MAX_INVALID" | "QTY_STEP_INVALID" | "COUPON_INVALID" | "COUPON_EXPIRED" | "COUPON_LIMIT_REACHED" | "COUPON_NOT_APPLICABLE" | "COUPON_FIRST_ORDER_ONLY" | "COUPON_MIN_ORDER_NOT_MET">;
    };
    /**
     * Close a `pending` (rejected application), `approved` or `suspended` store, forcing `isOpen` false in the same statement. Closing is not deletion: the row, catalog and history remain, and an admin may reopen with approve. Closing a `closed` store is 409 `STORE_STATUS_CONFLICT`. `reason` is required.
     */
    CloseStoreBody: {
      /**
       * Why the change is being made. Recorded verbatim in the audit log, so it must not contain secrets.
       */
      reason: string;
    };
    CodDeposit: {
      /**
       * Deposited amount, NPR.
       */
      amount: string;
      confirmedAt: string | null;
      createdAt: string;
      depositDate: string;
      hasProof: boolean;
      id: string;
      method: "cash" | "bank" | "esewa" | "khalti";
      reference: string | null;
      rejectionReason: string | null;
      riderId: string;
      status: "pending" | "confirmed" | "rejected";
    };
    CodDepositList: {
      items: Array<components["schemas"]["CodDeposit"] & ({
        riderName: string;
      })>;
    };
    CodLedger: {
      autoOfflineEnabled: boolean;
      /**
       * Cash cap before auto-offline.
       */
      capAmount: string;
      /**
       * Lifetime COD cash collected.
       */
      codCollected: string;
      /**
       * Lifetime COD cash deposited/remitted.
       */
      codDeposited: string;
      /**
       * Cash still in the rider’s hand.
       */
      codHeld: string;
      /**
       * Submitted deposits awaiting admin confirmation.
       */
      codPendingDeposit: string;
      days: Array<{
        /**
         * Collected that Kathmandu day.
         */
        collected: string;
        day: string;
        /**
         * Confirmed deposits dated that day.
         */
        deposited: string;
        orders: number;
        /**
         * Pending deposits dated that day.
         */
        pendingDeposit: string;
      }>;
      /**
       * Kathmandu hour, 21 = 9 PM.
       */
      depositDeadlineHour: number;
      deposits: Array<components["schemas"]["CodDeposit"]>;
      overdue: boolean;
    };
    /**
     * Record COD cash a rider handed back: a negative payout row, already `paid`, method `cash`. Partial remittances are allowed; the outstanding amount falls by `amount`.
     */
    CodRemittanceBody: {
      /**
       * COD cash handed in, decimal string NPR, greater than zero and at most the rider’s COD outstanding — more is 422 `COD_REMITTANCE_EXCEEDS_OUTSTANDING`.
       */
      amount: string;
      note?: string;
      /**
       * Required receipt/reference for the cash handed in, recorded on the remittance row and shown to the rider.
       */
      reference: string;
    };
    CommissionRule: {
      commissionPct: string;
      createdAt: string;
      endsAt: string | null;
      id: string;
      isActive: boolean;
      isDefault: boolean;
      maxDistanceM: number | null;
      minDistanceM: number | null;
      nameEn: string;
      nameNe: string;
      peakEndHour: number | null;
      peakStartHour: number | null;
      /**
       * Per-delivery bonus under this rule.
       */
      perDeliveryBonus: string;
      priority: number;
      startsAt: string | null;
      updatedAt: string;
      zoneName: string | null;
    };
    CommissionRuleBody: {
      commissionPct: string;
      endsAt?: string | null;
      isActive?: boolean;
      maxDistanceM?: number | null;
      minDistanceM?: number | null;
      nameEn: string;
      nameNe: string;
      peakEndHour?: number | null;
      peakStartHour?: number | null;
      /**
       * Decimal amount string, NPR.
       */
      perDeliveryBonus: string;
      priority?: number;
      startsAt?: string | null;
      zoneName?: string | null;
    };
    CommissionRules: {
      items: Array<components["schemas"]["CommissionRule"]>;
    };
    /**
     * Confirm a rider-reported failed delivery, cancelling the order. The body may be empty: the rider’s report reason becomes the cancellation reason unless one is sent here. Prepaid money is queued as a refund by the database; the rider is freed.
     */
    ConfirmDeliveryFailureBody: {
      /**
       * The cancellation reason shown to the customer, 1–500 characters. Stored on the order/audit record.
       */
      reason?: string;
    };
    /**
     * The bytes were verified (existence, exact size, magic bytes) and the upload is confirmed. Confirming again returns the same answer.
     */
    ConfirmUploadResponse: {
      confirmedAt: string;
      /**
       * Store this key on the owning record to attach the file.
       */
      fileKey: string;
      publicUrl: string | null;
      status: "confirmed";
      uploadId: string;
    };
    /**
     * The signed-in console user.
     */
    ConsoleAuthUser: {
      /**
       * The account email, or null when none is set.
       */
      email: string | null;
      fullName: string;
      id: string;
      /**
       * Masked, e.g. `+977********678`. The full number is never returned.
       */
      phone: string;
      preferredLanguage: "en" | "ne";
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      status: "pending_verification" | "active" | "suspended" | "deleted";
    };
    /**
     * No fields.
     */
    ConsoleEmptyBody: Record<string, never>;
    /**
     * Sign in to the console.
     */
    ConsoleLoginBody: {
      /**
       * Email address or Nepali mobile number, in any accepted spelling.
       */
      identifier: string;
      /**
       * The account password. A wrong value is 401 `INVALID_CREDENTIALS`.
       */
      password: string;
    };
    ConsoleLoginResponse: components["schemas"]["ConsoleSessionResponse"] | components["schemas"]["ConsoleMfaRequiredResponse"] | components["schemas"]["ConsoleMfaEnrollmentRequiredResponse"];
    /**
     * Complete a login that requires a second factor.
     */
    ConsoleLoginTotpBody: {
      /**
       * The six-digit authenticator code. Exactly one of `code` / `recoveryCode`.
       */
      code?: string;
      /**
       * The short-lived token from a login that answered `mfaRequired`. It is not a session and cannot be used as an access token.
       */
      mfaToken: string;
      /**
       * A single-use recovery code from enrollment. Exactly one of `code` / `recoveryCode`.
       */
      recoveryCode?: string;
    };
    /**
     * An admin with no confirmed second factor must enroll one before any session is issued. No cookies are set.
     */
    ConsoleMfaEnrollmentRequiredResponse: {
      /**
       * Ten-minute token for the TOTP enrollment endpoints. No session exists yet.
       */
      enrollToken: string;
      mfaEnrollmentRequired: true;
    };
    /**
     * The password was correct; a second factor is owed. No cookies are set.
     */
    ConsoleMfaRequiredResponse: {
      mfaRequired: true;
      /**
       * Five-minute token for `POST /auth/console/login/totp`. No session exists yet.
       */
      mfaToken: string;
    };
    /**
     * Change the signed-in console user’s password. Every other session is revoked; this one continues.
     */
    ConsolePasswordChangeBody: {
      /**
       * The account password. A wrong value is 401 `INVALID_CREDENTIALS`.
       */
      currentPassword: string;
      /**
       * The new password. Policy: 10–128 characters, not a common password, not containing the account phone number, no long repeated or sequential runs. Failures are 422 with one rule per problem.
       */
      newPassword: string;
    };
    /**
     * Reset a console password with an email or SMS code. Revokes every session; sign in again with the new password afterwards.
     */
    ConsolePasswordResetBody: {
      /**
       * Channel the reset code was sent on. Defaults to email when email present.
       */
      channel?: "email" | "sms";
      /**
       * The six-digit `reset_password` code from `POST /auth/otp/request`.
       */
      code: string;
      /**
       * The console account’s email (email channel, the working one).
       */
      email?: string;
      /**
       * The new password. Policy: 10–128 characters, not a common password, not containing the account phone number, no long repeated or sequential runs. Failures are 422 with one rule per problem.
       */
      newPassword: string;
      /**
       * The console account’s phone (sms channel).
       */
      phone?: string;
    };
    /**
     * Register a store owner with a verified phone and a password.
     */
    ConsoleRegisterBody: {
      /**
       * Channel the signup code was sent on. Defaults to email.
       */
      channel?: "email" | "sms";
      /**
       * The six-digit `signup` code from `POST /auth/otp/request`.
       */
      code: string;
      /**
       * Required login identifier, with phone. Verified when the signup code is sent by email (the working channel).
       */
      email: string;
      /**
       * The store owner’s name.
       */
      fullName: string;
      /**
       * The new password. Policy: 10–128 characters, not a common password, not containing the account phone number, no long repeated or sequential runs. Failures are 422 with one rule per problem.
       */
      password: string;
      /**
       * Nepali mobile number the signup code was sent to.
       */
      phone: string;
    };
    /**
     * A session was issued in cookies; this is who it belongs to.
     */
    ConsoleSessionResponse: {
      /**
       * Access-cookie lifetime in seconds. Refresh before it lapses.
       */
      expiresIn: number;
      user: components["schemas"]["ConsoleAuthUser"];
    };
    /**
     * Save a delivery address. At most 10 active addresses per customer.
     */
    CreateAddressBody: {
      addressText: string;
      district?: string | null;
      /**
       * Make this the default address. The first saved address becomes the default automatically, even when this is `false`.
       */
      isDefault?: boolean;
      label?: string | null;
      landmark?: string | null;
      /**
       * Latitude, within Nepal (26.3 to 30.5).
       */
      latitude: number;
      /**
       * Longitude, within Nepal (80 to 88.3).
       */
      longitude: number;
      municipality?: string | null;
      recipientName?: string | null;
      /**
       * Recipient’s Nepali mobile number, in any accepted spelling; stored normalized to E.164. `null` clears it.
       */
      recipientPhone?: string | null;
      tole?: string | null;
      /**
       * Ward number, 1–35. `null` clears it.
       */
      wardNo?: number | null;
    };
    /**
     * Create a banner (admin only). Both titles and the image upload are required; the link pair and window are judged together.
     */
    CreateBannerBody: {
      /**
       * ISO 8601 instant the banner stops showing (exclusive), or `null`/omitted for no end bound. Must be after `startsAt` when both are set (422 `banner_window_invalid`). On PATCH, `null` clears the bound.
       */
      endsAt?: string | null;
      /**
       * Id of the caller's own confirmed `banner_image` upload (T3.02). Another user's, an unconfirmed or a wrong-purpose upload is 422 (`not_owned_confirmed_upload`).
       */
      imageUploadId: string;
      /**
       * Default true. An inactive banner is absent from the public list whatever its window says, but visible to admins.
       */
      isActive?: boolean;
      /**
       * The link destination, judged with `linkType`: omitted/`null` for `none` (a target beside `none` is 422), the target row’s UUID for entity types (a missing target is 422 `link_target_not_found`), an https URL for `url` (anything else — `http:`, `javascript:`, credentials in the URL — is 422 `link_url_invalid`).
       */
      linkTarget?: string | null;
      /**
       * What tapping the banner opens: nothing (`none`, the default), a `product`/`category`/`store`/`offer` by id, or an external https `url`. Mirrors the `banners.link_type` CHECK.
       */
      linkType?: "none" | "product" | "category" | "store" | "offer" | "url";
      /**
       * Carousel order (then creation time, then `id`). Omit on create to append after the current banners. Negative values pin ahead of the default order.
       */
      sortOrder?: number;
      /**
       * ISO 8601 instant the banner starts showing (inclusive), or `null`/omitted for no start bound. On PATCH, `null` clears the bound.
       */
      startsAt?: string | null;
      titleEn: string;
      titleNe: string;
    };
    /**
     * Record one received batch of the product. Visibility only: inventory balances do not change (record a restock movement for stock). `receivedAt` is stamped by the server.
     */
    CreateBatchBody: {
      /**
       * The supplier’s lot/batch code, when the delivery carries one. Free text, not unique. `null` clears it.
       */
      batchNumber?: string | null;
      /**
       * Cost per one `baseUnit`, NPR decimal string, zero or more, or `null` when unknown. Never public.
       */
      costPrice?: string | null;
      /**
       * Expiry calendar date, `YYYY-MM-DD`, or `null` for no recorded expiry. Must not precede `harvestDate`. An `available` batch may not already be past expiry (Kathmandu day; expiring today is fine) — record an expired delivery with `status: "expired"`. The daily expiry job flips `available` batches past this date to `expired`.
       */
      expiryDate?: string | null;
      /**
       * Harvest (or packing) calendar date, `YYYY-MM-DD`, or `null`.
       */
      harvestDate?: string | null;
      /**
       * How much arrived, in the product’s `baseUnit`, decimal string above zero (a JSON number is refused). Recording a batch does not change inventory — record a restock movement for the stock itself.
       */
      quantity: string;
      /**
       * How much of the batch is believed left, decimal string within `0..quantity`. Defaults to `quantity` on create. Sales do not decrement it (pilot, G8) — correct it by PATCH as the batch is used. `available` requires it positive, `depleted` requires zero.
       */
      remainingQty?: string;
      /**
       * Default `available`. `expired` records a delivery that arrived already past expiry (its `expiryDate` may then be in the past). `depleted`/`discarded` are reached by PATCH, not at creation.
       */
      status?: "available" | "expired";
      /**
       * Who supplied this batch, free text. `null` clears it.
       */
      supplierName?: string | null;
    };
    /**
     * Create a category (admin only). Both names are required. Omit `slug` to derive one from `nameEn` (suffixed when taken); an explicit taken slug is 409 `SLUG_TAKEN`.
     */
    CreateCategoryBody: {
      /**
       * Slug of a system default image of kind `categories` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      defaultImage?: string | null;
      /**
       * fileKey of the caller's own confirmed `category_image` upload. Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      imageFileKey?: string | null;
      /**
       * Default true. An inactive category (and its subtree) is hidden from the public tree but visible to admins.
       */
      isActive?: boolean;
      nameEn: string;
      nameNe: string;
      /**
       * Parent category id, or `null`/omitted for a root. The parent must exist; the resulting depth may not exceed three levels. On PATCH, `null` moves the category to the root and omitting the field leaves the parent unchanged; parenting a category to itself or a descendant is 422 (`category_cycle`).
       */
      parentId?: string | null;
      /**
       * URL slug: lowercase letters, digits and single hyphens, 3–80 characters. Omit to derive one from `nameEn` (a numeric suffix is added when taken); an explicit slug that is taken is 409 `SLUG_TAKEN`.
       */
      slug?: string;
      /**
       * Order among siblings (then `nameEn`, then `id`). Omit on create to append after the current siblings.
       */
      sortOrder?: number;
    };
    /**
     * Submit a COD deposit for admin reconciliation. `proofUploadId` is the caller’s confirmed `rider_document` upload (receipt photo). Money moves only when an admin confirms.
     */
    CreateCodDepositBody: {
      /**
       * Decimal amount string, NPR.
       */
      amount: string;
      idempotencyKey: string;
      method: "cash" | "bank" | "esewa" | "khalti";
      proofUploadId?: string;
      reference?: string;
    };
    /**
     * One distance tier. A distance beyond every tier (but within the store’s delivery radius) quotes `no_fee_tier`, so gaps are allowed but visible in the quote.
     */
    CreateDeliveryTierBody: {
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      fee: string;
      /**
       * This tier’s fee applies up to this distance from the store, in metres. The smallest tier covering the distance wins; two tiers may not share a threshold (422 `tier_overlap`).
       */
      upToDistanceM: number;
    };
    /**
     * A polygon zone whose fee/minimum override the distance tiers for points inside it (the cheapest covering active zone wins). A zone does not extend the store’s delivery radius.
     */
    CreateDeliveryZoneBody: {
      area: components["schemas"]["GeoJsonPolygon"];
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      fee: string;
      /**
       * Inactive zones are ignored by the quote (default true).
       */
      isActive?: boolean;
      /**
       * Zone minimum order, decimal string NPR (default "0.00"). The quote applies the greater of this and the store minimum.
       */
      minOrderAmount?: string;
      name: string;
    };
    /**
     * Admin flash deal on one variant. `originalPrice` is snapshotted from the variant; the deal price must be below it.
     */
    CreateFlashDealBody: {
      /**
       * Decimal amount string, NPR.
       */
      dealPrice: string;
      endsAt: string;
      sortOrder?: number;
      startsAt: string;
      stockLimit?: number | null;
      storeId: string;
      titleEn: string;
      titleNe: string;
      variantId: string;
    };
    /**
     * Record one stock movement. The movement row is the ledger: it is append-only, attributed to the caller, and the database trigger applies it to the inventory balances in the same transaction.
     */
    CreateMovementBody: {
      /**
       * Free-text note kept on the ledger row (supplier, reason for write-off…).
       */
      note?: string;
      /**
       * The product whose stock moves. Must be a live product of this store.
       */
      productId: string;
      /**
       * Signed quantity change in the product’s `baseUnit`, decimal string with up to 3 decimals, never a JSON number and never zero. Sign must match the reason: restock/return positive, spoilage negative (e.g. `"-2.500"`), adjustment either. A movement that would drive on-hand below zero or below the reserved quantity is 409 `OUT_OF_STOCK`.
       */
      quantity: string;
      /**
       * Why stock moves. Only the store-writable reasons: `restock` and `return` add stock, `spoilage` writes it off, `adjustment` is a stocktake correction either way. `sale`, `reservation` and `reservation_release` are written by the database for orders and are refused here (422).
       */
      reason: "restock" | "spoilage" | "return" | "adjustment";
    };
    /**
     * The recorded movement and the product’s stock position after the database trigger applied it, read back in the same transaction.
     */
    CreateMovementResponse: {
      inventory: components["schemas"]["InventoryItemResponse"];
      movement: components["schemas"]["MovementResponse"];
    };
    /**
     * Create an offer. Under `/stores/:id/offers` it is a store offer and always starts `pending` approval (invisible publicly and unredeemable until an admin approves); under `/admin/offers` it is a platform offer and starts `approved`. Both titles are required.
     */
    CreateOfferBody: {
      /**
       * Coupon code, 3–40 letters/digits/`-`/`_`, stored upper-cased. Globally unique across every offer (409 `COUPON_CODE_TAKEN`); `null`/omitted is an auto-applied sale with no code to present.
       */
      code?: string | null;
      descriptionEn?: string | null;
      descriptionNe?: string | null;
      /**
       * `percentage` (value is a percent), `fixed_amount` (value is NPR off the eligible subtotal) or `free_delivery` (the whole fee is waived; value must be `"0.00"`/omitted and `maxDiscountAmount` must be null — a cap cannot partially waive a fee, phase4-notes §5).
       */
      discountType: "percentage" | "fixed_amount" | "free_delivery";
      /**
       * Decimal string: percent for `percentage` (above 0, at most 100), NPR for `fixed_amount` (above 0), `"0.00"` for `free_delivery`. Required unless the type is `free_delivery`.
       */
      discountValue?: string;
      /**
       * ISO 8601 instant the offer stops applying; must be after `startsAt`. Redemption is inclusive of this instant; the public list stops advertising at it.
       */
      endsAt: string;
      /**
       * Only a customer’s first order qualifies. Default false.
       */
      firstOrderOnly?: boolean;
      /**
       * Who funds the discount. Store offers are always `store` (sending `platform` is 422); platform offers default to `platform` and an admin may choose `store`.
       */
      fundedBy?: "platform" | "store";
      /**
       * Default true. An inactive offer is invisible publicly and unredeemable; DELETE deactivates, PATCH `true` reactivates.
       */
      isActive?: boolean;
      /**
       * Cap on the computed discount, NPR decimal string above 0, or `null` for no cap. Refused with `free_delivery`.
       */
      maxDiscountAmount?: string | null;
      /**
       * Whole-cart subtotal the offer needs, NPR decimal string. Default `"0.00"` (no minimum). Compared pre-discount, as placement compares it.
       */
      minOrderAmount?: string;
      /**
       * ISO 8601 instant the offer starts applying (inclusive).
       */
      startsAt: string;
      /**
       * Targeted products or categories, at most 100, one kind only, no duplicates. Empty/omitted covers every product. On PATCH the array replaces the targets wholesale (`[]` back to all products); omitting it leaves them unchanged.
       */
      targets?: Array<components["schemas"]["OfferTargetInput"]>;
      titleEn: string;
      titleNe: string;
      /**
       * Redemptions per customer. Default 1 (the column default); explicit `null` is unlimited. May not exceed `usageLimitTotal` when both are set.
       */
      usageLimitPerUser?: number | null;
      /**
       * Total redemptions across all customers, or `null`/omitted for unlimited. May not be set below the already-used count.
       */
      usageLimitTotal?: number | null;
    };
    /**
     * Create a product in the store. Both names are required; the English name must be unique within the store (case-insensitive, live products only) or the create is 409 `PRODUCT_NAME_TAKEN`. No variant is created with the product — variants are their own resource. An inventory row at zero is created by the database.
     */
    CreateProductBody: {
      /**
       * Flat display attributes (brand, grade, …): at most 32 keys, scalar values only. On PATCH the object replaces the attributes wholesale.
       */
      attributes?: Record<string, string | number | boolean | null>;
      /**
       * Unit stock is counted in. Immutable after creation: inventory, variants and order items all count in it.
       */
      baseUnit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * Category the product belongs to, or `null`/omitted for uncategorized. The category must exist and be active — including every ancestor — or the write is 422 (`category_not_found` / `category_inactive`). On PATCH, omitting the field leaves the category unchanged (even if it has since been deactivated); `null` uncategorizes.
       */
      categoryId?: string | null;
      /**
       * Slug of a system default image of kind `products` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      defaultImage?: string | null;
      descriptionEn?: string | null;
      descriptionNe?: string | null;
      /**
       * fileKeys of the caller's own confirmed `product_image` uploads, at most 8, in display order. On PATCH the array replaces the extras wholesale (`[]` clears them). Duplicates, or an extra repeating the main image, are 422 (`duplicate_image`).
       */
      extraImageFileKeys?: Array<string>;
      /**
       * fileKey of the caller's own confirmed `product_image` upload (the main image). Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      imageFileKey?: string | null;
      /**
       * Default true. An inactive product is hidden from the public list and detail; the owner, staff and admins still see it.
       */
      isActive?: boolean;
      isOrganic?: boolean;
      isPerishable?: boolean;
      /**
       * Money back for quality complaints. Default true.
       */
      isRefundable?: boolean;
      /**
       * The goods are physically picked up again on a return. Default false.
       */
      isReturnable?: boolean;
      nameEn: string;
      nameNe: string;
      /**
       * Where the product comes from, e.g. a district or farm name.
       */
      origin?: string | null;
      returnPolicyNoteEn?: string | null;
      returnPolicyNoteNe?: string | null;
      /**
       * Hours after delivery during which a return/refund claim is accepted. Default 24. Must be above zero while the product is returnable or refundable (the schema’s `chk_claim_window`).
       */
      returnWindowHours?: number;
      /**
       * Romanized names and aliases shoppers search by (e.g. "golbheda tamatar tomato"). Matched by the list `q` filter.
       */
      searchKeywords?: string | null;
      /**
       * Typical shelf life in days, when known.
       */
      shelfLifeDays?: number | null;
      /**
       * Shelf order within the store (then `nameEn`, then `id`). Omit on create to append after the store’s current products.
       */
      sortOrder?: number;
      storageNoteEn?: string | null;
      storageNoteNe?: string | null;
    };
    /**
     * Claim a return against a delivered order, inside each item’s claim window (hours from delivery, frozen at sale time).
     */
    CreateReturnBody: {
      /**
       * Free-text detail for the store reviewer.
       */
      description?: string;
      /**
       * The claimed lines, one entry per order item.
       */
      items: Array<{
        /**
         * The delivered order line being claimed.
         */
        orderItemId: string;
        /**
         * How much of the line is claimed, in sold units, decimal string (never a JSON number). Above zero, and cumulative claims against a line never exceed the fulfilled quantity.
         */
        quantity: string;
      }>;
      /**
       * Confirmed `return_photo` upload ids owned by the caller (upload and confirm through `/me/uploads` first). Another user’s upload, an unconfirmed one, or a different purpose is refused. Photos are private: no public URL exists.
       */
      photoUploadIds?: Array<string>;
      /**
       * Why the claim is being made.
       */
      reason: "damaged" | "poor_quality" | "not_fresh" | "wrong_item" | "missing_item" | "other";
      /**
       * What the customer wants: `refund` (back through the original payment — COD becomes wallet credit), `store_credit` (wallet credit), or `replacement` (a zero-total replacement order). Money resolutions need a refundable item; replacement needs a returnable one (the policy frozen at sale time).
       */
      resolution: "refund" | "replacement" | "store_credit";
    };
    /**
     * Review a delivered order. One review per order; a second is 409 `REVIEW_ALREADY_EXISTS`, never an edit.
     */
    CreateReviewBody: {
      /**
       * Free-text review, at most 1000 characters, shown publicly on the store’s review list. Blank is stored as no comment.
       */
      comment?: string | null;
      /**
       * Stars for the rider who delivered, an integer 1–5. Omit (or null) to rate only the store.
       */
      riderRating?: number | null;
      /**
       * Stars for the store, an integer 1–5.
       */
      storeRating: number;
    };
    /**
     * Onboard as a rider. The account must already hold the rider role (chosen at OTP signup, T2.12); onboarding creates the KYC profile in `pending`. Documents attach afterwards, one per docType.
     */
    CreateRiderBody: {
      addressText: string;
      /**
       * Citizenship number as printed on the document. Spaces and hyphens are allowed and ignored. Stored encrypted; never returned — responses carry only the masked last four digits.
       */
      citizenshipNumber: string;
      /**
       * Home latitude, within Nepal (26.3 to 30.5).
       */
      latitude: number;
      /**
       * Driving license expiry date, `YYYY-MM-DD`. Must be in the future (Asia/Kathmandu) at onboarding and on every change.
       */
      licenseExpiry: string;
      /**
       * Driving license number as printed on the document. Spaces and hyphens are allowed and ignored. Stored encrypted; never returned — responses carry only the masked last four digits.
       */
      licenseNumber: string;
      /**
       * Home longitude, within Nepal (80 to 88.3).
       */
      longitude: number;
      /**
       * Vehicle registration number as printed on the plate. Spaces and hyphens are allowed and ignored; the canonical compact form is stored and returned. Required for every vehicle type (the schema column is NOT NULL UNIQUE) — bicycle riders enter a frame or other identifying number.
       */
      vehicleNumber: string;
      /**
       * Vehicle the rider delivers with.
       */
      vehicleType: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    /**
     * Ask an admin to delete the rider account. An empty body is a valid ask. Repeating the ask while one is pending returns the existing pending request (idempotent) instead of creating a second one or erroring.
     */
    CreateRiderDeletionRequestBody: {
      /**
       * Why the rider wants the account deleted. Optional, at most 500 characters, shown to the reviewing admin.
       */
      reason?: string;
    };
    /**
     * Request a payout of every unpaid earning. The amount is never the client’s. Refused 422 `PAYOUT_EXCEEDS_BALANCE` when nothing is unpaid or COD cash held / an open payout leaves the bundle above the available balance — remit the cash first. First request answers 201, an idempotent replay 200.
     */
    CreateRiderPayoutBody: {
      /**
       * The bank account / eSewa / Khalti identifier to pay, as typed. Stored encrypted and never returned — answers carry only the masked last four.
       */
      accountRef?: string;
      /**
       * Client-minted key scoped to the rider (a UUID fits). A replay with the same method/account answers 200 with the original payout; the same key with a different payload is 409 `IDEMPOTENCY_CONFLICT`.
       */
      idempotencyKey: string;
      /**
       * How the payout is paid. `bank`/`esewa`/`khalti` require `accountRef`; `cash` is collected in person and refuses one.
       */
      method: "bank" | "esewa" | "khalti" | "cash";
    };
    /**
     * Create a settlement batch: the DB copies each order’s snapshot into an item and derives the header totals (net = gross - commission - refund + adjustment). First request answers 201, an idempotent replay 200.
     */
    CreateSettlementBody: {
      /**
       * Manual adjustment, signed decimal string NPR (positive adds, negative deducts), at most the batch gross in magnitude. The final net may not go negative.
       */
      adjustment?: string;
      /**
       * Client-minted key scoped to the store (a UUID fits). A replay with the same payload answers 200 with the original settlement; the same key with a different payload is 409 `IDEMPOTENCY_CONFLICT`.
       */
      idempotencyKey: string;
      /**
       * Admin note on the batch, shown to the store.
       */
      note?: string;
      /**
       * The delivered, unsettled orders of this store to batch (1–200, no duplicates). The whole batch is refused if any order is another store’s, not delivered, outside the period (422) or already settled (409 `SETTLEMENT_CONFLICT`, params name the orders).
       */
      orderIds: Array<string>;
      /**
       * Last day of the settlement period (Asia/Kathmandu), inclusive, not in the future. Every order must have been delivered inside the period.
       */
      periodEnd: string;
      /**
       * First day of the settlement period (Asia/Kathmandu).
       */
      periodStart: string;
      /**
       * Refund deduction for the batch, decimal string NPR, at least zero. Omit to deduct the selected orders’ processed refunds; send an explicit value to override.
       */
      refundAmount?: string;
      /**
       * The store being settled.
       */
      storeId: string;
    };
    /**
     * Register a store. It starts `pending` and closed; an admin approves it (T3.10) before it can open. Commission is copied from the platform default.
     */
    CreateStoreBody: {
      addressText: string;
      addressTextNe?: string | null;
      /**
       * Average preparation time in minutes (default 20).
       */
      avgPrepMinutes?: number;
      /**
       * Slug of a system default image of kind `store` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      bannerDefaultImage?: string | null;
      /**
       * fileKey of the caller's own confirmed `store_banner` upload. Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      bannerFileKey?: string | null;
      descriptionEn?: string | null;
      descriptionNe?: string | null;
      district?: string | null;
      /**
       * Store contact email. `null` clears it.
       */
      email?: string | null;
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      freeDeliveryAbove?: string | null;
      /**
       * Latitude, within Nepal (26.3 to 30.5).
       */
      latitude: number;
      /**
       * Slug of a system default image of kind `store` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      logoDefaultImage?: string | null;
      /**
       * fileKey of the caller's own confirmed `store_logo` upload. Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      logoFileKey?: string | null;
      /**
       * Longitude, within Nepal (80 to 88.3).
       */
      longitude: number;
      /**
       * Delivery radius in metres (default 5000).
       */
      maxDeliveryDistanceM?: number;
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      minOrderAmount?: string;
      municipality?: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * Store phone, a Nepali mobile in any accepted spelling; stored as E.164.
       */
      phone: string;
      registrationNumber?: string | null;
      /**
       * URL slug: lowercase letters, digits and single hyphens, 3–80 characters. Omit to derive one from `nameEn` (a numeric suffix is added when taken); an explicit slug that is taken is 409 `SLUG_TAKEN`.
       */
      slug?: string;
      /**
       * Ward number, 1–35. `null` clears it.
       */
      wardNo?: number | null;
    };
    /**
     * Provision a staff member (owner only). Creates a `store_staff` account with no password when the phone is new — first login is the existing `reset_password` OTP flow, then console password login. An existing `store_staff` account is reused (and may staff several stores); a phone belonging to another role is 409 `ROLE_MISMATCH`.
     */
    CreateStoreStaffBody: {
      fullName: string;
      /**
       * The staff member’s Nepali mobile, in any accepted spelling; stored as E.164. This is their console login identifier.
       */
      phone: string;
      /**
       * Store-level role. Managers may view the staff list; neither may manage staff.
       */
      role: "manager" | "staff";
    };
    /**
     * Request an upload grant. No filename is accepted: the storage key is server-generated from the purpose and content type.
     */
    CreateUploadBody: {
      /**
       * The declared content type. Images accept image/jpeg, image/png and image/webp; rider_document also accepts application/pdf. The bytes are magic-byte checked against this declaration at confirm.
       */
      contentType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
      /**
       * What the file is for. store_logo, store_banner, product_image, category_image and banner_image are public imagery; rider_document and return_photo are private and never receive a public URL.
       */
      purpose: "store_logo" | "store_banner" | "product_image" | "category_image" | "banner_image" | "rider_document" | "return_photo";
      /**
       * Exact size of the file in bytes. Per-purpose caps: 5 MiB for images and return photos, 10 MiB for rider documents. The uploaded bytes must match this size exactly.
       */
      sizeBytes: number;
    };
    /**
     * An upload grant: PUT the bytes to uploadUrl with the given headers before expiresAt, then POST the confirm endpoint.
     */
    CreateUploadResponse: {
      /**
       * The declared content type. Images accept image/jpeg, image/png and image/webp; rider_document also accepts application/pdf. The bytes are magic-byte checked against this declaration at confirm.
       */
      contentType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
      /**
       * The upload window closes at this instant (one hour after creation).
       */
      expiresAt: string;
      /**
       * The storage key other modules store when attaching this file (after confirm). Shape: <purpose>/<uuid>.<ext>.
       */
      fileKey: string;
      /**
       * Headers to send verbatim with the PUT (at least Content-Type).
       */
      headers: Record<string, string>;
      method: "PUT";
      /**
       * What the file is for. store_logo, store_banner, product_image, category_image and banner_image are public imagery; rider_document and return_photo are private and never receive a public URL.
       */
      purpose: "store_logo" | "store_banner" | "product_image" | "category_image" | "banner_image" | "rider_document" | "return_photo";
      sizeBytes: number;
      /**
       * pending: grant issued, bytes not yet confirmed. confirmed: bytes verified, fileKey may be attached. expired: the one-hour upload window closed before confirm; create a new upload.
       */
      status: "pending" | "confirmed" | "expired";
      uploadId: string;
      /**
       * Where to PUT the raw bytes. API-relative with the local adapter; an absolute presigned URL with S3.
       */
      uploadUrl: string;
    };
    /**
     * Create a sellable variant of the product. Both names are required; the English name and the SKU must each be unique within the product (409 `VARIANT_NAME_TAKEN` / `VARIANT_SKU_TAKEN`). Money and quantities are decimal strings. Defaults: `allowFractional` false, `minOrderQty`/`qtyStep` `"1.000"`, no `maxOrderQty` cap, `isActive` true.
     */
    CreateVariantBody: {
      /**
       * May be ordered in fractions of the sold unit (0.5 kg). Default false: whole units only, so `minOrderQty`, `qtyStep` and `maxOrderQty` must then be whole numbers (422 `whole_only`). `baseQty` may still be fractional (a 500 g pack).
       */
      allowFractional?: boolean;
      /**
       * Barcode (EAN/UPC/internal code). Not unique — the same barcode may appear on other variants and in other stores. `null` clears it.
       */
      barcode?: string | null;
      /**
       * Stock consumed per one sold unit, in the product’s `baseUnit` (a 500 g pack of a kg-stocked product is `"0.500"`). Decimal string, above zero. When `unit` differs from `baseUnit` inside one family (g of kg stock, dozen of piece stock) this must be the exact conversion or the write is 422.
       */
      baseQty: string;
      /**
       * Default true. An inactive variant is hidden from the public list and detail; the owner, staff and admins still see it. DELETE deactivates; PATCH `isActive: true` reactivates.
       */
      isActive?: boolean;
      /**
       * Largest orderable quantity, in sold units, or `null` for no cap. Must be at least `minOrderQty` (422 `max_below_min`).
       */
      maxOrderQty?: string | null;
      /**
       * Smallest orderable quantity, in sold units. Decimal string above zero; must be a multiple of `qtyStep`. Default `"1.000"`.
       */
      minOrderQty?: string;
      /**
       * Maximum retail price per sold unit, NPR decimal string, or `null`. Must be at least `price` (422 `mrp_below_price`).
       */
      mrp?: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * Price per one sold unit, NPR as a decimal string. Above zero; a JSON number is refused (floats never carry money).
       */
      price: string;
      /**
       * Order quantities are multiples of this, in sold units. Decimal string above zero. Default `"1.000"`.
       */
      qtyStep?: string;
      /**
       * Store SKU code, unique within this product (409 `VARIANT_SKU_TAKEN`); the same SKU on another product is fine. `null` clears it.
       */
      sku?: string | null;
      /**
       * What the customer buys (kg, pack, dozen…). Must be compatible with the product’s `baseUnit`: mass {kg, g} (plus bunch/pack), count {piece, dozen}, litre, bunch; `pack` draws on any stock, and pack-stocked products sell only as packs. Incompatible is 422 (`unit_incompatible_with_base_unit`).
       */
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * Shipping/packing weight of one sold unit in grams, when known.
       */
      weightGrams?: number | null;
    };
    /**
     * Keyset pagination query.
     */
    CursorListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
    };
    DecideCodDepositBody: {
      reason?: string;
    };
    DefaultImage: {
      /**
       * Search terms incl. romanized Nepali, e.g. ["golbheda", "tamatar", "tomato"].
       */
      keywords: Array<string>;
      kind: "products" | "categories" | "store";
      nameEn: string;
      nameNe: string;
      /**
       * Selection value sent as `defaultImage`, e.g. "tomato".
       */
      slug: string;
      /**
       * Relative URL path; resolve against the API origin to display.
       */
      url: string;
    };
    DefaultImageList: {
      items: Array<components["schemas"]["DefaultImage"]>;
    };
    /**
     * The delivery point, within Nepal.
     */
    DeliveryQuoteQuery: {
      /**
       * Latitude, within Nepal (26.3 to 30.5).
       */
      latitude: number;
      /**
       * Longitude, within Nepal (80 to 88.3).
       */
      longitude: number;
    };
    /**
     * The `delivery_quote()` verdict for one point, plus open state. Public for approved stores; any other store answers 404.
     */
    DeliveryQuoteResponse: {
      /**
       * Straight-line distance from the store pin, metres.
       */
      distanceM: number | null;
      /**
       * Delivery fee, decimal string NPR, before any free-delivery threshold. Present when a zone/tier priced the point, even if the store is currently closed; null when unpriced.
       */
      fee: string | null;
      /**
       * Which config priced the point: a covering zone wins over tiers.
       */
      feeSource: "zone" | "tier" | null;
      /**
       * Store free-delivery threshold, decimal string NPR, when set.
       */
      freeDeliveryAbove: string | null;
      /**
       * Minimum order for this point, decimal string NPR.
       */
      minOrderAmount: string | null;
      /**
       * Whether the store is open at this moment.
       */
      openNow: boolean;
      /**
       * Why not, when `serviceable` is false: beyond the delivery radius, no tier covers the distance, or the store is closed (switched off or outside its hours). Geography/config reasons win over `store_closed`; `openNow` always says which.
       */
      reason: "out_of_range" | "no_fee_tier" | "store_closed" | null;
      /**
       * True when the store can deliver to the point right now.
       */
      serviceable: boolean;
      storeId: string;
    };
    /**
     * Tiers ordered by `upToDistanceM`, then id (keyset).
     */
    DeliveryTierListResponse: {
      items: Array<components["schemas"]["DeliveryTierResponse"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One delivery fee tier.
     */
    DeliveryTierResponse: {
      /**
       * Decimal string, NPR.
       */
      fee: string;
      id: string;
      storeId: string;
      upToDistanceM: number;
    };
    /**
     * Zones ordered by creation time, then id (keyset).
     */
    DeliveryZoneListResponse: {
      items: Array<components["schemas"]["DeliveryZoneResponse"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One delivery zone.
     */
    DeliveryZoneResponse: {
      area: components["schemas"]["GeoJsonPolygon"];
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      /**
       * Decimal string, NPR.
       */
      fee: string;
      id: string;
      isActive: boolean;
      /**
       * Decimal string, NPR.
       */
      minOrderAmount: string;
      name: string;
      storeId: string;
      /**
       * ISO 8601 timestamp.
       */
      updatedAt: string;
    };
    /**
     * The registered device. The push token itself is deliberately not echoed back: the caller already holds it, and a secret that never travels in a response cannot leak from one.
     */
    DeviceResponse: {
      /**
       * When this device last registered, as an ISO 8601 timestamp.
       */
      lastSeenAt: string;
      /**
       * The platform the token was issued for.
       */
      platform: "ios" | "android" | "web";
    };
    /**
     * Drop an assigned order before pickup; the body may be empty. The order returns to `ready_for_pickup` and is re-dispatched to other riders — the dropper is never re-offered it and cannot claim it from the pull listing. After pickup there is no drop: report a failed delivery instead.
     */
    DropOrderBody: {
      /**
       * Why the rider is dropping the order, 1–500 characters. Stored on the order/audit record.
       */
      reason?: string;
    };
    EarningBreakdown: {
      /**
       * Per-delivery bonus (Boss model default Rs 15).
       */
      bonusAmount: string;
      /**
       * deliveryFee x commissionPct, rounded to paisa.
       */
      commissionAmount: string;
      commissionPct: string;
      /**
       * Gross delivery fee the commission is judged on.
       */
      deliveryFee: string;
      ruleId: string | null;
      ruleNameEn: string | null;
      ruleNameNe: string | null;
      /**
       * commissionAmount + bonusAmount.
       */
      totalAmount: string;
    };
    /**
     * The single error shape, used by every non-2xx response. The status code is always derived from the code, so the two cannot disagree.
     */
    ErrorEnvelope: {
      /**
       * Stable machine-readable code; clients switch on this, never on the message. One of: INTERNAL_ERROR, VALIDATION_ERROR, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, RATE_LIMITED, OUT_OF_STOCK, STORE_CLOSED, STORE_NOT_APPROVED, OUT_OF_RANGE, MIN_ORDER_NOT_MET, QTY_STEP_INVALID, QTY_MIN_INVALID, QTY_MAX_INVALID, PRICE_CHANGED, COUPON_INVALID, COUPON_EXPIRED, COUPON_LIMIT_REACHED, PAYMENT_FAILED, PAYMENT_AMOUNT_MISMATCH, ORDER_NOT_PAYABLE, INVALID_ORDER_STATE, WEIGHT_TOLERANCE_EXCEEDED, DELIVERY_CODE_INVALID, ACCOUNT_SUSPENDED, OTP_LOCKED, KYC_REQUIRED, EMAIL_TAKEN, PHONE_TAKEN, INVALID_CREDENTIALS, OTP_INVALID, REFRESH_INVALID, REFRESH_REUSED, ACCOUNT_UNAVAILABLE, MFA_REQUIRED, MFA_INVALID, CSRF_INVALID, ACCOUNT_HAS_ACTIVE_ORDERS, ACCOUNT_STATUS_CONFLICT, ADDRESS_LIMIT_REACHED, ADDRESS_DEFAULT_CONFLICT, ROLE_IMMUTABLE, ROLE_MISMATCH, RELATED_RECORD_NOT_FOUND, DB_TIMEOUT, SERVICE_UNAVAILABLE, NOT_IMPLEMENTED, SLUG_TAKEN, STORE_HAS_OPEN_ORDERS, STORE_STAFF_EXISTS, PRODUCT_NAME_TAKEN, VARIANT_NAME_TAKEN, VARIANT_SKU_TAKEN, STORE_STATUS_CONFLICT, FAVORITE_LIMIT_REACHED, CART_LIMIT_REACHED, COUPON_NOT_APPLICABLE, COUPON_FIRST_ORDER_ONLY, COUPON_MIN_ORDER_NOT_MET, ITEM_UNAVAILABLE, DELIVERY_UNAVAILABLE, INSUFFICIENT_WALLET_BALANCE, COUPON_CODE_TAKEN, OFFER_STATUS_CONFLICT, PAYMENT_METHOD_UNAVAILABLE, IDEMPOTENCY_CONFLICT, ORDER_ITEMS_UNWEIGHED, PAYMENT_STATUS_CONFLICT, REFUND_STATUS_CONFLICT, PAYMENT_PROVIDER_UNAVAILABLE, RETURN_NOT_ELIGIBLE, RETURN_STATUS_CONFLICT, REVIEW_ALREADY_EXISTS, CITIZENSHIP_TAKEN, DRIVING_LICENSE_TAKEN, VEHICLE_NUMBER_TAKEN, RIDER_ALREADY_ONBOARDED, KYC_STATUS_CONFLICT, KYC_DOCUMENTS_INCOMPLETE, RIDER_BUSY, LOCATION_REQUIRED, ASSIGNMENT_NOT_AVAILABLE, RIDER_OFFLINE, DELIVERY_CODE_NOT_VERIFIED, DELIVERY_CODE_LOCKED, PAYOUT_EXCEEDS_BALANCE, PAYOUT_STATUS_CONFLICT, COD_REMITTANCE_EXCEEDS_OUTSTANDING, SETTLEMENT_CONFLICT, SETTLEMENT_STATUS_CONFLICT, ACCOUNT_ANONYMISATION_BLOCKED, MAINTENANCE_MODE, REGISTRATION_INCOMPLETE, REGISTRATION_STATUS_CONFLICT, PACKAGE_RESERVATION_EXPIRED, PACKAGE_LIMIT_REACHED, COD_OVERDUE, COD_DEPOSIT_STATUS_CONFLICT.
       */
      code: string;
      /**
       * Translation key such as "errors.NOT_FOUND", resolved by the client.
       */
      messageKey: string;
      /**
       * Values interpolated into the translated message. Never contains a secret or a submitted value.
       */
      params?: Record<string, string | number | Array<components["schemas"]["ValidationFieldError"]>>;
      /**
       * Correlates this response with a log line. Echoed from X-Request-Id.
       */
      requestId: string;
      /**
       * HTTP status, repeated in the body so a client need not read the header.
       */
      statusCode: number;
    };
    /**
     * Fail a pending refund. Terminal: a failed refund cannot be processed.
     */
    FailRefundBody: {
      /**
       * Why the refund cannot be paid. Stored on the refund — the customer sees it on the order detail — and in the audit log, so it must not contain secrets.
       */
      reason: string;
    };
    /**
     * Fail a `pending`/`processing` settlement: its orders are released back to the candidates list for re-settlement, and the batch remains as history with its reason. Failing a paid/failed settlement is 409 `SETTLEMENT_STATUS_CONFLICT`.
     */
    FailSettlementBody: {
      /**
       * Why the batch failed. Stored on the settlement and shown to the store; must not contain secrets.
       */
      reason: string;
    };
    /**
     * A confirmed failed delivery: the order is cancelled, prepaid money queued for refund, and the rider freed. Repeating the confirm answers the same cancellation.
     */
    FailedDeliveryConfirmation: {
      cancellationReason: string;
      orderId: string;
      orderNumber: string;
      orderTotal: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * Prepaid money the database queued as a pending refund, NPR decimal string, or null when nothing was prepaid (COD).
       */
      refundQueuedAmount: string | null;
      /**
       * The rider’s availability after being freed, or null with no rider row.
       */
      riderStatus: "offline" | "online" | "busy" | null;
      status: "cancelled";
    };
    /**
     * One favorited product with current price and stock. Products that are no longer live (inactive, deleted, store not approved) never appear.
     */
    FavoriteItem: {
      bestVariant: components["schemas"]["FavoriteVariant"] & Record<string, unknown> | null;
      /**
       * When the customer saved this product, ISO 8601. A repeat save keeps the original time — the list order does not move.
       */
      favoritedAt: string;
      /**
       * Public URL of the main image, when one is set.
       */
      imageUrl: string | null;
      /**
       * Whether some active variant can still be ordered right now (the catalog’s verdict). False means everything is out of stock, or nothing is sellable yet.
       */
      inStock: boolean;
      /**
       * Cheapest active variant’s current price, NPR decimal string (2dp), for “from Rs …” display. Null when no active variant exists. Before any offer.
       */
      minVariantPrice: string | null;
      nameEn: string;
      nameNe: string;
      productId: string;
      storeId: string;
      storeNameEn: string;
      storeNameNe: string;
      /**
       * The selling store’s public slug, for linking to it.
       */
      storeSlug: string;
    };
    /**
     * The cheapest active variant of a favorited product — the one `minVariantPrice` comes from — with live availability.
     */
    FavoriteVariant: {
      /**
       * Sold units of this variant that can still be ordered right now (`v_variant_stock.available_units`), decimal string with trailing zeros trimmed. `"0"` is this variant out of stock; the product-level `inStock` is the card’s verdict.
       */
      availableUnits: string;
      id: string;
      /**
       * Maximum retail price when set, NPR decimal string, for strikethrough display.
       */
      mrp: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * Current price per sold unit, NPR decimal string (2dp).
       */
      price: string;
      /**
       * What one sold unit of this variant is.
       */
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
    };
    /**
     * Favorites list query: newest saved first.
     */
    FavoritesQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
    };
    /**
     * One keyset page of the caller’s favorites, newest saved first.
     */
    FavoritesResponse: {
      items: Array<components["schemas"]["FavoriteItem"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    FlashDeal: {
      createdAt: string;
      /**
       * Deal price.
       */
      dealPrice: string;
      endsAt: string;
      id: string;
      isActive: boolean;
      /**
       * Snapshotted regular price.
       */
      originalPrice: string;
      productId: string;
      soldCount: number;
      sortOrder: number;
      startsAt: string;
      stockLimit: number | null;
      storeId: string;
      titleEn: string;
      titleNe: string;
      variantId: string;
    };
    FlashDealList: {
      items: Array<components["schemas"]["FlashDeal"]>;
    };
    /**
     * The live flash deal on a variant. Display, cart, checkout and the order snapshot all price from this same deal; placement claims its stock atomically.
     */
    FlashDealSummary: {
      /**
       * Deal unit price, NPR decimal string. The price actually charged for the deal quantity.
       */
      dealPrice: string;
      /**
       * Whole-percent saving against the regular price.
       */
      discountPct: number;
      /**
       * ISO 8601 instant the deal stops applying.
       */
      endsAt: string;
      id: string;
      /**
       * Regular unit price the deal cuts from, NPR decimal string.
       */
      regularPrice: string;
      /**
       * Deal quantity still claimable (sold units, decimal string), or null when uncapped. Quantity beyond it prices at the regular price.
       */
      stockRemaining: string | null;
    };
    /**
     * A GeoJSON Polygon.
     */
    GeoJsonPolygon: {
      /**
       * Linear rings of `[longitude, latitude]` positions. The first ring is the exterior, the rest are holes. Rings must be closed (first = last position), inside Nepal, and form a valid polygon (no self-intersection). Winding is normalized to RFC 7946.
       */
      coordinates: Array<Array<[number, number]>>;
      type: "Polygon";
    };
    HomeFeed: {
      banners: Array<{
        id: string;
        imageUrl: string;
        linkTarget: string | null;
        linkType: string;
        placement: "home_top" | "home_mid" | "category" | "store";
        titleEn: string;
        titleNe: string;
      }>;
      categories: Array<{
        homeSortOrder: number;
        id: string;
        imageUrl: string | null;
        nameEn: string;
        nameNe: string;
        slug: string;
      }>;
      flashDeals: Array<{
        dealId: string;
        /**
         * Flash-deal price.
         */
        dealPrice: string;
        discountPct: number;
        distanceM: number | null;
        endsAt: string;
        imageUrl: string | null;
        nameEn: string;
        nameNe: string;
        /**
         * Price before the deal.
         */
        originalPrice: string;
        /**
         * Effective price charged (flash-deal price while a deal is live).
         */
        price: string;
        productId: string;
        /**
         * Regular variant price before any flash deal.
         */
        regularPrice: string;
        stockRemaining: number | null;
        storeId: string;
        storeNameEn: string;
        storeNameNe: string;
        titleEn: string;
        titleNe: string;
        variantId: string;
        variantNameEn: string;
        variantNameNe: string;
      }>;
      justForYou: Array<{
        distanceM: number | null;
        imageUrl: string | null;
        nameEn: string;
        nameNe: string;
        /**
         * Effective price charged (flash-deal price while a deal is live).
         */
        price: string;
        productId: string;
        /**
         * Regular variant price before any flash deal.
         */
        regularPrice: string;
        storeId: string;
        storeNameEn: string;
        storeNameNe: string;
        variantId: string;
        variantNameEn: string;
        variantNameNe: string;
      }>;
      nearbyStores: Array<{
        addressText: string;
        addressTextNe: string | null;
        bannerUrl: string | null;
        distanceM: number | null;
        district: string | null;
        id: string;
        isOpen: boolean;
        logoUrl: string | null;
        municipality: string | null;
        nameEn: string;
        nameNe: string;
        ratingAvg: string;
        ratingCount: number;
        slug: string;
      }>;
    };
    HomeFeedQuery: {
      /**
       * Banner audience: all, new or returning.
       */
      audience?: "all" | "new" | "returning";
      /**
       * Banner targeting district, e.g. Kathmandu.
       */
      district?: string;
      /**
       * Pin latitude; defaults to Kathmandu centre.
       */
      latitude?: number;
      /**
       * Pin longitude; defaults to Kathmandu centre.
       */
      longitude?: number;
    };
    /**
     * A payment-initiation request: the method only. Send with a required `Idempotency-Key` header.
     */
    InitiatePaymentRequest: {
      /**
       * How to pay this order. `wallet` debits the wallet ledger and pays immediately; `esewa`/`khalti` start the provider flow (501 `NOT_IMPLEMENTED` until the provider adapters go live); `cod` needs no initiation (cash is recorded at delivery) and is refused with 409 `ORDER_NOT_PAYABLE`. The amount is the order’s current total, read server-side — it is never taken from the client.
       */
      method: "cod" | "esewa" | "khalti" | "wallet";
    };
    /**
     * One product’s stock position. Quantities are decimal strings in the product’s `baseUnit`, never JSON numbers.
     */
    InventoryItemResponse: {
      /**
       * quantityOnHand − reservedQty, decimal string (3dp).
       */
      availableQty: string;
      /**
       * The unit every quantity here counts in.
       */
      baseUnit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * availableQty above zero.
       */
      inStock: boolean;
      /**
       * Whether the product is on the public shelf.
       */
      isActive: boolean;
      /**
       * Threshold above zero and quantityOnHand at or below it.
       */
      lowStock: boolean;
      /**
       * Alert threshold, decimal string (3dp); "0.000" means no alert.
       */
      lowStockThreshold: string;
      nameEn: string;
      nameNe: string;
      productId: string;
      /**
       * Physical stock, decimal string (3dp).
       */
      quantityOnHand: string;
      /**
       * Stock promised to open orders, decimal string (3dp). Read-only here.
       */
      reservedQty: string;
      /**
       * ISO 8601 timestamp of the last balance/threshold change.
       */
      updatedAt: string;
    };
    /**
     * Inventory list query.
     */
    InventoryListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * The console’s low-stock list (T3.09): `true` lists only products at or below a positive threshold (the `lowStock` flag’s definition); `false` lists only the rest. Omit for every product. The literal `true`/`false` spelling only.
       */
      lowStock?: "true" | "false";
    };
    /**
     * One keyset page of the store’s live products (inactive included) in shelf order, with their stock positions.
     */
    InventoryListResponse: {
      items: Array<components["schemas"]["InventoryItemResponse"]>;
      nextCursor: string | null;
    };
    /**
     * The process is alive. No dependency is checked, by design.
     */
    Liveness: {
      /**
       * Always "ok" when the process can answer at all.
       */
      status: "ok";
      /**
       * Seconds since the process started.
       */
      uptimeSeconds: number;
    };
    /**
     * No fields. Ends every session of the caller.
     */
    LogoutAllBody: Record<string, never>;
    /**
     * End the current session.
     */
    LogoutBody: {
      /**
       * Optional. The device push token to unregister for this user, so the next person to sign in on this device does not receive the previous user's notifications.
       */
      pushToken?: string;
      /**
       * Optional. The session named by the access token is always ended; a refresh token belonging to the same user ends that session too. A token belonging to someone else is ignored.
       */
      refreshToken?: string;
    };
    /**
     * The read-all outcome; a repeat call answers 0.
     */
    MarkAllReadResponse: {
      /**
       * How many unread notifications this call marked read.
       */
      markedRead: number;
    };
    /**
     * A session and the user it belongs to.
     */
    MobileAuthResponse: {
      /**
       * Bearer access token. Short-lived; see `expiresIn`.
       */
      accessToken: string;
      /**
       * Access-token lifetime in seconds.
       */
      expiresIn: number;
      /**
       * Opaque refresh token. Rotates on every use; store the newest one.
       */
      refreshToken: string;
      user: components["schemas"]["MobileAuthUser"];
    };
    /**
     * The signed-in user.
     */
    MobileAuthUser: {
      /**
       * The account email, or null when none is set.
       */
      email: string | null;
      fullName: string;
      id: string;
      /**
       * Masked, e.g. `+977********678`. The full number is never returned.
       */
      phone: string;
      preferredLanguage: "en" | "ne";
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      status: "pending_verification" | "active" | "suspended" | "deleted";
    };
    /**
     * Current money-reconciliation findings, computed live in the same snapshot as the aggregates — the same checks the nightly money-reconciliation job alerts on. Not range-bound: a discrepancy is a discrepancy whenever it was created. Report-only: nothing here auto-fixes a status or a balance.
     */
    MoneyReconciliation: {
      /**
       * When the checks ran, ISO 8601 UTC.
       */
      checkedAt: string;
      /**
       * Orders whose stored payment status disagrees with their payments/refunds.
       */
      orderPaymentStatusMismatches: {
        /**
         * True number of findings, capped list or not.
         */
        count: number;
        /**
         * At most 100 findings.
         */
        items: Array<components["schemas"]["OrderPaymentStatusMismatch"]>;
        /**
         * True when `items` was capped below `count`.
         */
        truncated: boolean;
      };
      /**
       * Refunds pending for more than 48 hours, oldest first.
       */
      stalePendingRefunds: {
        /**
         * True number of findings, capped list or not.
         */
        count: number;
        /**
         * At most 100 findings.
         */
        items: Array<components["schemas"]["StalePendingRefund"]>;
        /**
         * True when `items` was capped below `count`.
         */
        truncated: boolean;
      };
      /**
       * Sum of the three counts. Zero is the only healthy answer.
       */
      totalFindings: number;
      /**
       * Wallets whose balance disagrees with their ledger sum.
       */
      walletBalanceMismatches: {
        /**
         * True number of findings, capped list or not.
         */
        count: number;
        /**
         * At most 100 findings.
         */
        items: Array<components["schemas"]["WalletBalanceMismatch"]>;
        /**
         * True when `items` was capped below `count`.
         */
        truncated: boolean;
      };
    };
    /**
     * Movement history query.
     */
    MovementListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only movements of this product. A product of another store is 404, not an empty page; a soft-deleted product of this store keeps its history.
       */
      productId?: string;
      /**
       * Only movements with this reason. History may filter on every reason, including the ones only the database writes (`sale`, `reservation`, `reservation_release`).
       */
      reason?: "restock" | "sale" | "reservation" | "reservation_release" | "spoilage" | "return" | "adjustment";
    };
    /**
     * One keyset page of movement history, newest first (ledger order). Includes database-written order movements and movements of soft-deleted products of this store.
     */
    MovementListResponse: {
      items: Array<components["schemas"]["MovementResponse"]>;
      nextCursor: string | null;
    };
    /**
     * One append-only inventory movement.
     */
    MovementResponse: {
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      /**
       * The user who recorded it; null for database-written order movements.
       */
      createdBy: string | null;
      /**
       * Ledger row id (BIGSERIAL as a string).
       */
      id: string;
      nameEn: string;
      nameNe: string;
      note: string | null;
      productId: string;
      /**
       * Signed quantity change applied, decimal string (3dp).
       */
      quantity: string;
      reason: "restock" | "sale" | "reservation" | "reservation_release" | "spoilage" | "return" | "adjustment";
    };
    /**
     * One keyset page of the caller’s reviews, newest first.
     */
    MyReviewsResponse: {
      items: Array<components["schemas"]["Review"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One `available` batch near (or past) expiry, with its product’s names and base unit so the console list needs no second call.
     */
    NearExpiryItemResponse: components["schemas"]["BatchResponse"] & ({
      /**
       * The unit the quantities count in.
       */
      baseUnit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      nameEn: string;
      nameNe: string;
    });
    /**
     * One keyset page of the store’s `available` batches expiring within the horizon, soonest expiry first (overdue first).
     */
    NearExpiryListResponse: {
      items: Array<components["schemas"]["NearExpiryItemResponse"]>;
      nextCursor: string | null;
    };
    /**
     * Near-expiry list query.
     */
    NearExpiryQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Horizon in calendar days from today (Asia/Kathmandu), default 7, at most 365. `available` batches expiring on or before today + `days` are listed — already-overdue batches included, first. `days=0` lists what expires today or earlier.
       */
      days?: number | null;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
    };
    /**
     * Accounts created in the range for one role, since-deleted excluded. Every role is present, zero-filled.
     */
    NewUsersByRole: {
      count: number;
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
    };
    /**
     * One inbox notification (an `in_app` row).
     */
    NotificationItem: {
      /**
       * Rendered body snapshot, in the recipient’s language at enqueue.
       */
      body: string | null;
      /**
       * When the event notified, ISO 8601.
       */
      createdAt: string;
      /**
       * Deep-link ids for the event (entity/order/store ids only).
       */
      data: Record<string, string>;
      id: string;
      /**
       * Resolved template params for re-rendering; allowlisted values only (order numbers, amounts, names — never a phone, code or address).
       */
      params: Record<string, string>;
      /**
       * When the caller marked this read, or null while unread.
       */
      readAt: string | null;
      /**
       * Template key for client-side re-render after a language switch.
       */
      templateKey: string | null;
      /**
       * Rendered title snapshot, in the recipient’s language at enqueue.
       */
      title: string;
      /**
       * The template key naming the event, e.g. `orderDelivered`.
       */
      type: string;
    };
    /**
     * Inbox list query: newest first, optionally unread only.
     */
    NotificationsQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * When `true`, only unread notifications. Absent or `false` lists read and unread together, newest first.
       */
      unread?: "true" | "false";
    };
    /**
     * One keyset page of the caller’s inbox, newest first.
     */
    NotificationsResponse: {
      items: Array<components["schemas"]["NotificationItem"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * Approve or reject a store offer (admin only). The body may be empty; `reason` is optional and audited when sent. Approve is allowed from `pending`/`rejected`, reject from `pending`/`approved`; anything else — platform offers included — is 409 `OFFER_STATUS_CONFLICT`.
     */
    OfferDecisionBody: {
      /**
       * Optional decision reason, recorded in the audit log (`offer.approve`/`offer.reject`).
       */
      reason?: string;
    };
    /**
     * One offer as its managers see it, every state included.
     */
    OfferResponse: {
      /**
       * Derived from `targets`; never client-set.
       */
      appliesTo: "all_products" | "categories" | "products";
      approval: "pending" | "approved" | "rejected";
      approvedBy: string | null;
      /**
       * True when `code` is null.
       */
      autoApplied: boolean;
      /**
       * Upper-cased coupon code, or null for an auto-applied sale.
       */
      code: string | null;
      createdAt: string;
      /**
       * The creator of record. A manager-created store offer records the store owner (the DB guard admits only the owner or an admin as creator); the audit actor is the manager who actually acted.
       */
      createdBy: string;
      descriptionEn: string | null;
      descriptionNe: string | null;
      discountType: "percentage" | "fixed_amount" | "free_delivery";
      /**
       * Decimal string: percent, NPR, or `"0.00"` for free delivery.
       */
      discountValue: string;
      endsAt: string;
      firstOrderOnly: boolean;
      fundedBy: "platform" | "store";
      id: string;
      isActive: boolean;
      maxDiscountAmount: string | null;
      minOrderAmount: string;
      scope: "platform" | "store";
      startsAt: string;
      /**
       * Null for platform offers.
       */
      storeId: string | null;
      targets: Array<components["schemas"]["OfferTarget"]>;
      titleEn: string;
      titleNe: string;
      updatedAt: string;
      usageLimitPerUser: number | null;
      usageLimitTotal: number | null;
      /**
       * Redemptions so far (released ones given back).
       */
      usedCount: number;
    };
    /**
     * An approved, active, in-window offer applicable to this product. Summary only — no discount is computed here.
     */
    OfferSummary: {
      /**
       * Whether the offer covers every product, targeted categories (subtree included) or targeted products. This product is covered either way — that is why the offer is listed.
       */
      appliesTo: "all_products" | "categories" | "products";
      /**
       * Coupon code to present at checkout, or null for an auto-applied sale.
       */
      code: string | null;
      discountType: "percentage" | "fixed_amount" | "free_delivery";
      /**
       * Decimal string: percent for `percentage`, NPR for `fixed_amount`, `"0.00"` for `free_delivery`.
       */
      discountValue: string;
      /**
       * ISO 8601 timestamp the offer stops applying.
       */
      endsAt: string;
      /**
       * Only a customer’s first order qualifies; evaluated at quote time.
       */
      firstOrderOnly: boolean;
      id: string;
      /**
       * Cap on the computed discount, NPR decimal string, when set.
       */
      maxDiscountAmount: string | null;
      /**
       * Cart minimum for the offer to apply, NPR decimal string; `"0.00"` is none.
       */
      minOrderAmount: string;
      /**
       * `platform` offers run everywhere; `store` offers belong to this store.
       */
      scope: "platform" | "store";
      titleEn: string;
      titleNe: string;
    };
    /**
     * One targeted product or category.
     */
    OfferTarget: {
      id: string;
      type: "product" | "category";
    };
    /**
     * One offer target. A store offer may target only its own store's products (another store's is 422); categories are the global taxonomy and cover their subtree. A platform offer may target any product or category.
     */
    OfferTargetInput: {
      /**
       * The product or category id.
       */
      id: string;
      /**
       * What the target names. One offer targets one kind only.
       */
      type: "product" | "category";
    };
    /**
     * Where the order is going, snapshotted at placement.
     */
    OrderDelivery: {
      /**
       * The saved address the snapshot came from, when it still exists.
       */
      addressId: string | null;
      addressText: string;
      /**
       * Store-to-door distance the DB measured at placement, metres.
       */
      distanceM: number | null;
      /**
       * Rider instructions given at placement.
       */
      instructions: string | null;
      latitude: number;
      longitude: number;
      recipientName: string;
      recipientPhone: string;
    };
    /**
     * The caller’s order in full: snapshot lines with fulfilled quantities, money breakdown, delivery snapshot, status history and refunds. The delivery code is never returned here — only its HMAC is stored, so the code from the placement 201 is the only copy; the client stores it.
     */
    OrderDetail: {
      acceptedAt: string | null;
      /**
       * Why the order was cancelled or rejected; null otherwise.
       */
      cancellationReason: string | null;
      /**
       * When cancelled or rejected, or null.
       */
      cancelledAt: string | null;
      deliveredAt: string | null;
      delivery: components["schemas"]["OrderDelivery"];
      /**
       * Delivery fee waived, NPR decimal string.
       */
      deliveryDiscount: string;
      /**
       * Delivery fee the DB derived, NPR decimal string.
       */
      deliveryFee: string;
      /**
       * Goods discount from the applied offer, NPR decimal string.
       */
      discount: string;
      id: string;
      /**
       * Snapshot lines, name-ordered.
       */
      items: Array<components["schemas"]["OrderDetailItem"]>;
      /**
       * The applied offer’s code; null for none or an auto-applied sale.
       */
      offerCode: string | null;
      /**
       * The applied offer, or null.
       */
      offerId: string | null;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * NPR decimal string; `"0.00"` in the pilot.
       */
      packagingFee: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      paymentSummary: components["schemas"]["OrderPaymentSummary"];
      pickedUpAt: string | null;
      /**
       * When the order was placed, ISO 8601 UTC.
       */
      placedAt: string;
      readyAt: string | null;
      /**
       * Refunds against the order, oldest first.
       */
      refunds: Array<components["schemas"]["OrderRefund"]>;
      /**
       * Scheduled delivery, ISO 8601 UTC, or null.
       */
      scheduledFor: string | null;
      status: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      /**
       * Every transition, oldest first; placement is the first entry.
       */
      statusHistory: Array<components["schemas"]["OrderStatusHistoryEntry"]>;
      store: components["schemas"]["OrderStoreSummary"];
      /**
       * Sum of the rounded line totals, NPR decimal string.
       */
      subtotal: string;
      /**
       * NPR decimal string; `"0.00"` in the pilot.
       */
      taxTotal: string;
      /**
       * `subtotal - discount + deliveryFee - deliveryDiscount + taxTotal + packagingFee`.
       */
      total: string;
      /**
       * Last change to the order row, ISO 8601 UTC — a polling client’s version.
       */
      updatedAt: string;
    };
    /**
     * One order line at its placement snapshot, with fulfilment.
     */
    OrderDetailItem: {
      /**
       * Line-level sale discount snapshot, NPR decimal string.
       */
      discountAmount: string;
      /**
       * The flash deal that priced this line, or null.
       */
      flashDealId: string | null;
      /**
       * Quantity priced at the deal price, decimal string; the rest priced regular. Null without a deal.
       */
      flashDealQty: string | null;
      /**
       * The `order_items` row id (returns address lines by it).
       */
      id: string;
      /**
       * Refund policy frozen at placement.
       */
      isRefundable: boolean;
      /**
       * Return policy frozen at placement.
       */
      isReturnable: boolean;
      /**
       * Unit price × fulfilled (else ordered) quantity, rounded half-up, minus `discountAmount`, NPR decimal string.
       */
      lineTotal: string;
      /**
       * Regular price at placement when a flash deal priced (part of) the line, else null.
       */
      originalUnitPrice: string | null;
      productNameEn: string;
      productNameNe: string;
      /**
       * Ordered quantity in sold units, decimal string (3dp).
       */
      quantity: string;
      /**
       * Actually weighed/packed quantity once the store packs the order, decimal string; null until then. `lineTotal` follows it.
       */
      quantityFulfilled: string | null;
      /**
       * Return window frozen at placement.
       */
      returnWindowHours: number;
      /**
       * What one sold unit of this variant is.
       */
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * Price at placement, NPR decimal string.
       */
      unitPrice: string;
      variantId: string;
      variantNameEn: string;
      variantNameNe: string;
    };
    /**
     * One payment attempt against an order.
     */
    OrderPayment: {
      /**
       * The order total at initiation, NPR decimal string — never client-supplied.
       */
      amount: string;
      /**
       * When the attempt was created, ISO 8601 UTC.
       */
      createdAt: string;
      id: string;
      method: "cod" | "esewa" | "khalti" | "wallet";
      orderId: string;
      /**
       * When the payment was confirmed paid, ISO 8601 UTC, or null.
       */
      paidAt: string | null;
      /**
       * The provider name for `esewa`/`khalti`; null for `wallet`/`cod`.
       */
      provider: string | null;
      /**
       * Always `order` on this surface; `wallet_topup` is the wallet surface (T5.04).
       */
      purpose: "order" | "wallet_topup";
      redirect: components["schemas"]["PaymentRedirect"] & Record<string, unknown> | null;
      /**
       * `pending` awaiting the provider, `paid`, `failed` (including an attempt superseded by a newer initiation), or a refunded state.
       */
      status: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
    };
    /**
     * One order whose stored payment status disagrees with its money rows.
     */
    OrderPaymentStatusMismatch: {
      /**
       * The status stored on the order.
       */
      actualStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * The status the payments/refunds derive — what recompute would write.
       */
      expectedStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * Order total, NPR decimal string.
       */
      orderTotal: string;
      /**
       * Sum of paid/partially-refunded/refunded payments, NPR decimal string.
       */
      paidTotal: string;
      /**
       * Sum of processed refunds, NPR decimal string.
       */
      refundedTotal: string;
    };
    /**
     * How the order stands money-wise: method, status, captured, refunded, pending-refund, net, still-due, and the captured split by method. Additive beside the top-level `paymentMethod`/`paymentStatus`/`total`, which are unchanged.
     */
    OrderPaymentSummary: {
      /**
       * What the customer still owes: `total - paidAmount` (gross — a refund never re-opens a debt), floored at `"0.00"`, and `"0.00"` for a cancelled/rejected order (no payment obligation survives; prepaid money is the refund rows’ story). A zero-total replacement order owes `"0.00"` before delivery.
       */
      amountDue: string;
      /**
       * The order’s current payment method (the top-level `paymentMethod`).
       */
      method: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * `paidAmount - refundedAmount`, NPR decimal string.
       */
      netPaidAmount: string;
      /**
       * Gross captured amount across every payment for the order (`paid`/`partially_refunded`/`refunded` rows), NPR decimal string. `"0.00"` for an unpaid COD order — its payment row is written at delivery.
       */
      paidAmount: string;
      /**
       * The gross captured split by method; the four sum to `paidAmount`. All four are always present (`"0.00"` when unused) so a client renders the split without probing.
       */
      paidByMethod: {
        /**
         * Captured cash-on-delivery amount, NPR decimal string.
         */
        cod: string;
        /**
         * Captured eSewa amount, NPR decimal string.
         */
        esewa: string;
        /**
         * Captured Khalti amount, NPR decimal string.
         */
        khalti: string;
        /**
         * Captured wallet amount, NPR decimal string.
         */
        wallet: string;
      };
      /**
       * Refunds queued but not yet processed, NPR decimal string — money owed back to the customer, not yet sent.
       */
      pendingRefundAmount: string;
      /**
       * Processed refunds total, NPR decimal string. Failed refunds never count.
       */
      refundedAmount: string;
      /**
       * The order’s payment status (the top-level `paymentStatus`).
       */
      status: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * Current order total, NPR decimal string.
       */
      total: string;
    };
    /**
     * The payment attempts against one order.
     */
    OrderPaymentsResponse: {
      /**
       * All attempts against the order, oldest first — pending, paid, failed and superseded alike, so the client can render the payment history without guessing. `redirect` is null here.
       */
      items: Array<components["schemas"]["OrderPayment"]>;
    };
    /**
     * A refund against the order. Cancelling a prepaid order queues one `pending` refund for the paid amount; an admin processes it to its `destination` (T5.05).
     */
    OrderRefund: {
      /**
       * Refund amount, NPR decimal string.
       */
      amount: string;
      /**
       * When the refund was queued, ISO 8601 UTC.
       */
      createdAt: string;
      /**
       * Where processing sends the money (or would have sent it, for a failed refund): `wallet` credit (wallet and COD payments — collected cash becomes wallet credit), `store_credit` (a store-credit return resolution), or back through the `provider` to the original instrument. Derived by the same routing refund processing uses (T5.05).
       */
      destination: "wallet" | "store_credit" | "provider";
      id: string;
      /**
       * The original payment method: the linked payment’s method, or the order’s payment method when the refund is unlinked.
       */
      method: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * The captured payment this refund returns money from, or null when no single paid payment covers it (T5.07; the admin refund shape has carried it since T5.05).
       */
      paymentId: string | null;
      /**
       * When the refund was processed, ISO 8601 UTC, or null while pending.
       */
      processedAt: string | null;
      /**
       * Why the refund exists, as the DB recorded it (e.g. "order cancelled").
       */
      reason: string | null;
      /**
       * The return this refund settles, or null for a weight/cancellation refund.
       */
      returnRequestId: string | null;
      status: "pending" | "processed" | "failed";
    };
    /**
     * Orders placed in the range now in one status. Every status is present, zero-filled, in lifecycle order.
     */
    OrderStatusCount: {
      count: number;
      /**
       * The orders’ current status.
       */
      status: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
    };
    /**
     * One `order_status_history` transition. The actor is not exposed to the customer; the cancellation/rejection reason rides the detail’s `cancellationReason`.
     */
    OrderStatusHistoryEntry: {
      /**
       * When the transition happened, ISO 8601 UTC.
       */
      at: string;
      /**
       * Null on the placement entry.
       */
      fromStatus: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled" | null;
      toStatus: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
    };
    /**
     * The store an order was placed at. Names, slug, logo and phone are the store’s current values — orders snapshot the delivery address and the lines, not the storefront.
     */
    OrderStoreSummary: {
      id: string;
      /**
       * Public URL of the store logo, when set.
       */
      logoUrl: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * The store’s contact phone.
       */
      phone: string;
      /**
       * The store’s public slug, for linking to it.
       */
      slug: string;
    };
    /**
     * One of the caller’s orders as a list card.
     */
    OrderSummary: {
      id: string;
      /**
       * Snapshot lines on the order.
       */
      itemCount: number;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * When the order was placed, ISO 8601 UTC.
       */
      placedAt: string;
      /**
       * The scheduled delivery time, ISO 8601 UTC, or null.
       */
      scheduledFor: string | null;
      status: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      store: components["schemas"]["OrderStoreSummary"];
      /**
       * Current order total, NPR decimal string.
       */
      total: string;
    };
    /**
     * One of the caller’s orders as live tracking renders it: status, timeline stamps, store and delivery pins, the rider card with live pin only while the delivery is active, and an ETA range.
     */
    OrderTracking: {
      /**
       * Why the order was cancelled or rejected; null otherwise.
       */
      cancellationReason: string | null;
      delivery: components["schemas"]["OrderTrackingDelivery"];
      eta: components["schemas"]["OrderTrackingEta"] & Record<string, unknown> | null;
      id: string;
      /**
       * True for a zero-total replacement order from a return claim.
       */
      isReplacement: boolean;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      rider: components["schemas"]["OrderTrackingRider"] & Record<string, unknown> | null;
      /**
       * The scheduled delivery time, ISO 8601 UTC, or null.
       */
      scheduledFor: string | null;
      status: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      store: components["schemas"]["OrderTrackingStore"];
      timeline: components["schemas"]["OrderTrackingTimeline"];
    };
    /**
     * Where the order is going, snapshotted at placement.
     */
    OrderTrackingDelivery: {
      /**
       * The delivery address snapshot text.
       */
      addressText: string;
      /**
       * Delivery pin latitude (the caller’s own snapshot).
       */
      latitude: number;
      /**
       * Delivery pin longitude (the caller’s own snapshot).
       */
      longitude: number;
    };
    /**
     * Estimated minutes until delivery as a range, bucketed to five minutes — an estimate from prep average, straight-line distance and assumed speed, never a promise. Null when not estimable (terminal order, missing/stale rider pin, far-future schedule).
     */
    OrderTrackingEta: {
      /**
       * Pessimistic end of the range, minutes from now.
       */
      maxMinutes: number;
      /**
       * Optimistic end of the range, minutes from now.
       */
      minMinutes: number;
    };
    /**
     * The assigned rider as the customer may see them, only while the delivery is active (`rider_assigned` / `picked_up`); null in every other status, delivered and cancelled included.
     */
    OrderTrackingRider: {
      /**
       * The rider’s first name only — never the full name or phone.
       */
      firstName: string;
      location: components["schemas"]["OrderTrackingRiderLocation"] & Record<string, unknown> | null;
      /**
       * Average rider rating, decimal string (e.g. "4.50").
       */
      ratingAvg: string;
      /**
       * Ratings behind `ratingAvg`.
       */
      ratingCount: number;
      /**
       * Vehicle kind; the plate number is never returned.
       */
      vehicleType: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    /**
     * The rider’s current pin, present only while `rider_assigned` / `picked_up` and only when a pin exists.
     */
    OrderTrackingRiderLocation: {
      /**
       * Rider pin latitude, last reported.
       */
      latitude: number;
      /**
       * When the rider last reported this pin, ISO 8601 UTC, or null.
       */
      locationUpdatedAt: string | null;
      /**
       * Rider pin longitude, last reported.
       */
      longitude: number;
      /**
       * True when the pin is over three minutes old (or untimestamped): render it as last-seen, not live. The ETA is null while stale.
       */
      stale: boolean;
    };
    /**
     * The store the order is coming from, with its map pin.
     */
    OrderTrackingStore: {
      /**
       * The store’s average preparation time, an ETA input.
       */
      avgPrepMinutes: number;
      id: string;
      /**
       * Store pin latitude.
       */
      latitude: number;
      /**
       * Store pin longitude.
       */
      longitude: number;
      nameEn: string;
      nameNe: string;
      /**
       * The store’s contact phone (public in discovery).
       */
      phone: string;
    };
    /**
     * The order’s timeline stamps; unreached steps are null.
     */
    OrderTrackingTimeline: {
      /**
       * When the store accepted, or null.
       */
      acceptedAt: string | null;
      /**
       * When cancelled or rejected, or null.
       */
      cancelledAt: string | null;
      /**
       * When delivered, or null.
       */
      deliveredAt: string | null;
      /**
       * When the rider picked up, or null.
       */
      pickedUpAt: string | null;
      /**
       * When the order was placed, ISO 8601 UTC.
       */
      placedAt: string;
      /**
       * When packing began (status-history stamp), or null.
       */
      preparingAt: string | null;
      /**
       * When the order was ready for pickup, or null.
       */
      readyAt: string | null;
      /**
       * When the current rider was assigned (status-history stamp), or null before assignment and while a dropped order waits for its next rider.
       */
      riderAssignedAt: string | null;
    };
    /**
     * Order list query: newest placed first, optionally one status.
     */
    OrdersQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only orders in this status. Omit for every status; clients group active vs past orders themselves.
       */
      status?: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
    };
    /**
     * One keyset page of the caller’s orders, newest placed first.
     */
    OrdersResponse: {
      items: Array<components["schemas"]["OrderSummary"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * Request a one-time code by email, WhatsApp or SMS.
     */
    OtpRequestBody: {
      /**
       * Verification channel. Email works now; whatsapp works once the Meta WhatsApp variables are configured (otherwise the request is refused channel=not_available); sms is disabled until SMS_VERIFICATION_ENABLED=true with a live provider.
       */
      channel?: "email" | "sms" | "whatsapp";
      /**
       * Email address. Required for channel=email without identifier.
       */
      email?: string;
      /**
       * Single Email-or-phone identifier. Containing `@` sends an email code (the selected flow: signup and login codes go to email); a phone number selects the dormant WhatsApp channel, which answers not_available until configured. phone/email/channel below remain for existing clients.
       */
      identifier?: string;
      /**
       * Language for the SMS. Defaults to Nepali (`ne`).
       */
      language?: "en" | "ne";
      /**
       * Nepali mobile number. Required for channel=sms/whatsapp without identifier. Normalized to E.164.
       */
      phone?: string;
      /**
       * Why the code is being issued. `change_phone` is not public: it is issued to an authenticated user from the profile flow.
       */
      purpose: "signup" | "login" | "reset_password";
    };
    /**
     * Identical whether or not an account exists for the phone, whether a code was actually sent, and whether the resend cooldown is active. Any difference would be an account-enumeration oracle.
     */
    OtpRequestResponse: {
      ok: true;
      /**
       * Seconds to wait before requesting another code for this phone and purpose.
       */
      resendAfterSeconds: number;
    };
    /**
     * Exchange a one-time code for a session.
     */
    OtpVerifyBody: {
      /**
       * Channel the code was sent on. With identifier it must agree with the identifier kind; without, defaults to email when email is present, else sms.
       */
      channel?: "email" | "sms" | "whatsapp";
      /**
       * The six-digit code that was sent.
       */
      code: string;
      /**
       * Free-text device label stored with the session, e.g. "Pixel 8".
       */
      deviceInfo?: string;
      /**
       * Email address. Required at signup; the code is sent here.
       */
      email?: string;
      /**
       * Optional for `signup` (defaults to ""); rejected for `login`.
       */
      fullName?: string;
      /**
       * Single Email-or-phone identifier the code was sent to. Signup codes go to email only, so at signup this is the email (with `phone` also required); a phone identifier is the dormant WhatsApp login path.
       */
      identifier?: string;
      /**
       * Mobile number. Required at signup (stored format-validated, unverified — the code goes to the email).
       */
      phone?: string;
      /**
       * Signup only. Defaults to Nepali (`ne`), the database default.
       */
      preferredLanguage?: "en" | "ne";
      /**
       * `signup` creates a customer or rider account; `login` signs an existing one in. `reset_password` codes are consumed by the console password reset, not here, and are rejected with 422.
       */
      purpose: "signup" | "login";
      /**
       * Required for `signup`; rejected for `login`. Only `customer` and `rider` may self-register here — `admin`, `store_owner` and `store_staff` are a 422, never a created account.
       */
      role?: "customer" | "rider";
    };
    PackageReservation: {
      assignmentId: string | null;
      confirmedAt: string | null;
      earning: components["schemas"]["EarningBreakdown"];
      expiresAt: string;
      id: string;
      mapDeepLink: string;
      orderId: string;
      orderNumber: string;
      reservedAt: string;
      secondsRemaining: number;
      status: "reserved" | "confirmed" | "released" | "expired";
    };
    /**
     * Set one cart line’s quantity.
     */
    PatchCartItem: {
      /**
       * The line’s new quantity in sold units, decimal string. `"0"` removes the line (a stepper decrementing to zero). Any other value is validated against min/max/step and current stock.
       */
      quantity: string;
    };
    /**
     * Payments created in the range for one method/purpose/status. Combinations with no payments are omitted, not zero-filled.
     */
    PaymentAggregate: {
      /**
       * Sum of payment amounts, NPR decimal string.
       */
      amount: string;
      count: number;
      method: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * `order` payments, or `wallet_topup` payments funding a wallet.
       */
      purpose: "order" | "wallet_topup";
      /**
       * The payments’ current status.
       */
      status: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
    };
    /**
     * The provider handoff for a pending online payment.
     */
    PaymentRedirect: {
      /**
       * Form fields to POST to `url`, or null for a plain GET redirect.
       */
      fields: Record<string, string> | null;
      /**
       * The provider page the customer pays on.
       */
      url: string;
    };
    /**
     * A verified provider callback, accepted.
     */
    PaymentWebhookAck: {
      /**
       * What the callback did: marked the payment `paid` or `failed`, or `duplicate` — already judged, no change.
       */
      outcome: "paid" | "failed" | "duplicate";
      /**
       * The payment the callback named.
       */
      paymentId: string;
      received: true;
    };
    /**
     * The admin payments report for a Kathmandu date range, with current reconciliation findings beside it.
     */
    PaymentsReport: {
      /**
       * Resolved first day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      from: string;
      payments: Array<components["schemas"]["PaymentAggregate"]>;
      reconciliation: components["schemas"]["MoneyReconciliation"];
      refunds: Array<components["schemas"]["RefundAggregate"]>;
      summary: components["schemas"]["PaymentsReportSummary"];
      timezone: "Asia/Kathmandu";
      /**
       * Resolved last day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      to: string;
      walletMovements: Array<components["schemas"]["WalletMovementAggregate"]>;
    };
    /**
     * Admin payments-report query. Whole Asia/Kathmandu days, inclusive at both ends, at most 366 days.
     */
    PaymentsReportQuery: {
      /**
       * First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to 30 days ending at `to`.
       */
      from?: string;
      /**
       * Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.
       */
      to?: string;
    };
    /**
     * The report’s headline totals.
     */
    PaymentsReportSummary: {
      /**
       * Collected (order + top-up) minus refunds processed; may be negative when a refund settles in range for a payment created before it. Signed NPR decimal string.
       */
      netCollected: string;
      /**
       * Order payments created in range whose money was taken (paid/partially_refunded/refunded), NPR decimal string.
       */
      orderPaymentsCollected: string;
      /**
       * Amount currently pending in the refund queue, NPR decimal string.
       */
      pendingRefundAmount: string;
      /**
       * Refunds currently pending, all ages — a current value, not a range value.
       */
      pendingRefundCount: number;
      /**
       * Refunds processed in range (by processed_at), NPR decimal string.
       */
      refundsProcessed: string;
      /**
       * Sum of all wallet balances right now — the platform’s wallet liability. A current value, not a range value.
       */
      walletBalanceTotal: string;
      /**
       * Wallets that exist right now.
       */
      walletCount: number;
      /**
       * Wallet top-up payments created in range whose money was taken, NPR decimal string.
       */
      walletTopupsCollected: string;
    };
    /**
     * An order-placement request: one store, one selection (cart or items), one saved address, one payment method. Send with a required `Idempotency-Key` header.
     */
    PlaceOrderRequest: {
      /**
       * A saved address of the caller’s to deliver to. The order snapshots recipient, text and pin, so later address edits do not move a placed order. Another customer’s address is the same 404 as a missing one.
       */
      addressId: string;
      /**
       * The caller’s active cart at this store; it becomes `converted` when the order places. Exactly one of `cartId` and `items`.
       */
      cartId?: string;
      /**
       * Free-text instructions for the rider, at most 500 characters.
       */
      deliveryInstructions?: string;
      /**
       * Lines selected directly, 1–100 (the cart line cap), each variant once. Exactly one of `cartId` and `items`.
       */
      items?: Array<components["schemas"]["CheckoutQuoteItem"]>;
      /**
       * A coupon code to apply (case-insensitive). With a code, that offer applies or placement refuses with its code — no silent fallback. Without one, the best eligible auto-applied offer (a sale with no code) applies.
       */
      offerCode?: string;
      /**
       * `cod` (cash at the door, subject to the `cod_enabled` platform setting) and `wallet` (debited from the wallet ledger in the placement transaction) place now; `esewa` and `khalti` answer 501 `NOT_IMPLEMENTED` until their provider adapters go live (T11.05).
       */
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * When delivery is wanted, ISO 8601 with offset: at least 30 minutes ahead and at most 7 days out. Store-open is judged at that time (the store’s hours in its timezone); prices, stock and offers are judged at placement.
       */
      scheduledFor?: string;
      /**
       * The store being ordered from.
       */
      storeId: string;
    };
    /**
     * The placed order summary. 201 on first placement; 200 with the same body (but `deliveryCode: null`) on an idempotent replay.
     */
    PlaceOrderResponse: {
      /**
       * The 4-digit handover code, returned once on the 201. Only its HMAC is stored, so an idempotent replay answers null.
       */
      deliveryCode: string | null;
      /**
       * Delivery fee waived — by an applied free-delivery offer or the store’s free-delivery threshold — NPR decimal string.
       */
      deliveryDiscount: string;
      /**
       * Delivery fee the DB derived, NPR decimal string.
       */
      deliveryFee: string;
      /**
       * Goods discount from the applied offer, NPR decimal string.
       */
      discount: string;
      id: string;
      /**
       * Lines in cart/input order.
       */
      items: Array<components["schemas"]["PlacedOrderItem"]>;
      /**
       * The applied offer (coupon or auto-applied sale), or null.
       */
      offerId: string | null;
      /**
       * The human order number (`order_number_seq`), as a decimal string.
       */
      orderNumber: string;
      /**
       * Always `"0.00"` in the pilot (no packaging config source).
       */
      packagingFee: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * `pending` for COD (cash at the door); `paid` for a wallet order.
       */
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * When the order was placed, ISO 8601 UTC.
       */
      placedAt: string;
      /**
       * The scheduled delivery time, ISO 8601 UTC, or null for as-soon-as-possible.
       */
      scheduledFor: string | null;
      /**
       * `pending` at placement.
       */
      status: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      storeId: string;
      /**
       * Sum of the rounded line totals, NPR decimal string.
       */
      subtotal: string;
      /**
       * Always `"0.00"` in the pilot (no tax config source).
       */
      taxTotal: string;
      /**
       * `subtotal - discount + deliveryFee - deliveryDiscount`, NPR decimal string — the DB-derived total, equal to a verdict-free quote at the same prices.
       */
      total: string;
    };
    /**
     * One placed order line at its placement snapshot.
     */
    PlacedOrderItem: {
      /**
       * Line-level discount snapshot (deal saving on a cap-straddling line), NPR decimal string.
       */
      discountAmount: string;
      /**
       * The flash deal that priced this line, or null.
       */
      flashDealId: string | null;
      /**
       * Quantity priced at the deal price, decimal string; the rest priced regular. Null without a deal.
       */
      flashDealQty: string | null;
      /**
       * What the line charges, rounded half-up, NPR decimal string.
       */
      lineTotal: string;
      /**
       * Regular price at placement when a flash deal priced (part of) the line, else null.
       */
      originalUnitPrice: string | null;
      productNameEn: string;
      productNameNe: string;
      /**
       * Ordered quantity in sold units, decimal string (3dp).
       */
      quantity: string;
      /**
       * What one sold unit of this variant is.
       */
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * Price at placement, NPR decimal string (the flash-deal price when the whole line was inside the deal cap).
       */
      unitPrice: string;
      variantId: string;
      variantNameEn: string;
      variantNameNe: string;
    };
    /**
     * One allowlisted platform setting with its default and provenance.
     */
    PlatformSetting: {
      /**
       * The seeded default for this key.
       */
      defaultValue: boolean | number | string | ({
        android: string;
        ios: string;
      });
      /**
       * What the setting controls.
       */
      description: string;
      /**
       * The allowlisted setting key.
       */
      key: string;
      /**
       * When the row was last written, or null when never written.
       */
      updatedAt: string | null;
      /**
       * The admin who last wrote it, or null for a seed/never written.
       */
      updatedBy: string | null;
      /**
       * The current value (the seeded default when no row exists yet).
       */
      value: boolean | number | string | ({
        android: string;
        ios: string;
      });
    };
    /**
     * Every allowlisted platform setting, in catalog order. Internal platform_settings rows are never included.
     */
    PlatformSettingsResponse: {
      settings: Array<components["schemas"]["PlatformSetting"]>;
    };
    /**
     * Mark a `requested`/`processing` payout `paid` (the DB guard refuses unless the amount equals the linked earnings, and the earnings flip to `paid` with it). Processing an already-decided payout is 409 `PAYOUT_STATUS_CONFLICT`. The body may be empty.
     */
    ProcessRiderPayoutBody: {
      /**
       * The bank/wallet transaction reference for the payment, recorded on the payout and shown to the rider.
       */
      reference?: string;
    };
    /**
     * Mark a `pending`/`processing` settlement `paid`. A paid settlement is immutable and a failed one is final: deciding either is 409 `SETTLEMENT_STATUS_CONFLICT`. The body may be empty.
     */
    ProcessSettlementBody: {
      /**
       * The bank/wallet transaction reference for the payment, recorded on the settlement and shown to the store.
       */
      reference?: string;
    };
    /**
     * One product with its variants embedded (creation order).
     */
    ProductDetailResponse: components["schemas"]["ProductResponse"] & ({
      variants: Array<components["schemas"]["VariantResponse"]>;
    });
    /**
     * Product list query.
     */
    ProductListQuery: {
      /**
       * Only products in this category. An unknown category simply has no products; subcategories are not rolled up.
       */
      categoryId?: string;
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Management view: also list inactive products (and list an unapproved store at all). Requires a signed-in caller with access to the store (owner, staff or admin); anonymous is 401, anyone else 404.
       */
      includeInactive?: "true" | "false";
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Case-insensitive substring match over the English name, Nepali name and search keywords.
       */
      q?: string;
    };
    /**
     * One keyset page of products, ordered by `sortOrder`, then `nameEn`, then `id`. Publicly: active products of an approved store only.
     */
    ProductListResponse: {
      items: Array<components["schemas"]["ProductResponse"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One product, with its cheapest active variant price for the shelf.
     */
    ProductResponse: {
      attributes: Record<string, string | number | boolean | null>;
      baseUnit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      categoryId: string | null;
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      /**
       * System default-image slug when the main image is a system default, else null.
       */
      defaultImage: string | null;
      descriptionEn: string | null;
      descriptionNe: string | null;
      extraImages: Array<{
        /**
         * Storage key of the attached upload, when one is attached.
         */
        fileKey: string | null;
        /**
         * Public URL of the image.
         */
        url: string;
      }>;
      id: string;
      /**
       * Storage key of the attached main image upload, when one is attached.
       */
      imageFileKey: string | null;
      /**
       * Public URL of the main image, when one is set.
       */
      imageUrl: string | null;
      /**
       * Whether any stock is available (on hand minus reserved, in `baseUnit`). A flag, never a quantity.
       */
      inStock: boolean;
      isActive: boolean;
      isOrganic: boolean;
      isPerishable: boolean;
      isRefundable: boolean;
      isReturnable: boolean;
      /**
       * Cheapest active variant’s price, NPR decimal string (2dp), for “from Rs …” shelf display. Null when the product has no active variant. The variants themselves are their own resource; the product detail embeds them.
       */
      minVariantPrice: string | null;
      nameEn: string;
      nameNe: string;
      origin: string | null;
      returnPolicyNoteEn: string | null;
      returnPolicyNoteNe: string | null;
      returnWindowHours: number;
      searchKeywords: string | null;
      shelfLifeDays: number | null;
      sortOrder: number;
      storageNoteEn: string | null;
      storageNoteNe: string | null;
      storeId: string;
      /**
       * ISO 8601 timestamp.
       */
      updatedAt: string;
    };
    /**
     * The signed-in user’s own profile.
     */
    ProfileResponse: {
      /**
       * The account email, or null when none is set.
       */
      email: string | null;
      fullName: string;
      id: string;
      /**
       * The full phone number. This is the caller’s own profile, so unlike the auth responses it is not masked.
       */
      phone: string;
      /**
       * Whether possession of the phone number has been proved by OTP.
       */
      phoneVerified: boolean;
      preferredLanguage: "en" | "ne";
      role: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
      status: "pending_verification" | "active" | "suspended" | "deleted";
    };
    /**
     * One live banner on the public carousel.
     */
    PublicBanner: {
      id: string;
      /**
       * Public URL of the banner image (null only when the storage adapter cannot mint one).
       */
      imageUrl: string | null;
      linkTarget: string | null;
      linkType: "none" | "product" | "category" | "store" | "offer" | "url";
      sortOrder: number;
      titleEn: string;
      titleNe: string;
    };
    /**
     * The public carousel: active banners inside their window, ordered by `sortOrder`, then creation time, then `id`.
     */
    PublicBannerListResponse: Array<components["schemas"]["PublicBanner"]>;
    /**
     * An approved, active, in-window offer a shopper can use at this store (its own, plus platform offers). Summary only — minimum-order, first-order and per-user eligibility are quote-time verdicts.
     */
    PublicOffer: components["schemas"]["OfferSummary"] & ({
      /**
       * True when `code` is null: the sale applies without a code at checkout.
       */
      autoApplied: boolean;
      descriptionEn: string | null;
      descriptionNe: string | null;
      /**
       * ISO 8601 timestamp the offer started applying.
       */
      startsAt: string;
      /**
       * Targeted products/categories; empty when `appliesTo` is `all_products`.
       */
      targets: Array<components["schemas"]["OfferTarget"]>;
    });
    /**
     * One approved, active, in-window offer by id, with its store summary when store-scoped. Summary only — eligibility is a quote-time verdict.
     */
    PublicOfferDetail: components["schemas"]["PublicOffer"] & ({
      /**
       * The selling store for a store offer; null for a platform offer.
       */
      store: {
        id: string;
        nameEn: string;
        nameNe: string;
        /**
         * Open at this moment: switched on and inside today’s hours.
         */
        openNow: boolean;
        slug: string;
      } | null;
    });
    /**
     * One active product of an approved store with variants, offers and store summary. Anything else is the same 404 as missing.
     */
    PublicProductDetail: components["schemas"]["CatalogProduct"] & ({
      attributes: Record<string, string | number | boolean | null>;
      isPerishable: boolean;
      isRefundable: boolean;
      isReturnable: boolean;
      returnPolicyNoteEn: string | null;
      returnPolicyNoteNe: string | null;
      returnWindowHours: number;
      shelfLifeDays: number | null;
      storageNoteEn: string | null;
      storageNoteNe: string | null;
      store: components["schemas"]["CatalogStoreSummary"];
    });
    /**
     * One public review of a store, reviewer masked.
     */
    PublicReview: {
      comment: string | null;
      createdAt: string;
      /**
       * Masked reviewer name: first name plus last initial (“Asha S.”), or “Customer” when no name may be shown.
       */
      customerDisplayName: string;
      id: string;
      storeRating: number;
    };
    /**
     * One approved store as shoppers see it. Pending, suspended, closed, deleted and missing slugs answer the same 404.
     */
    PublicStoreDetail: {
      addressText: string;
      addressTextNe: string | null;
      avgPrepMinutes: number;
      bannerUrl: string | null;
      /**
       * Distance fee tiers, smallest threshold first. The smallest tier covering a distance prices it, unless a zone covers the point.
       */
      deliveryTiers: Array<{
        /**
         * Decimal string, NPR.
         */
        fee: string;
        upToDistanceM: number;
      }>;
      /**
       * Active delivery zones by fee, cheapest first — summary only; the polygon is store config, and the quote is the verdict for a point. A zone never extends the delivery radius.
       */
      deliveryZones: Array<{
        /**
         * Decimal string, NPR.
         */
        fee: string;
        id: string;
        /**
         * Decimal string, NPR.
         */
        minOrderAmount: string;
        name: string;
      }>;
      descriptionEn: string | null;
      descriptionNe: string | null;
      district: string | null;
      email: string | null;
      /**
       * Decimal string, NPR.
       */
      freeDeliveryAbove: string | null;
      hours: {
        /**
         * False when no hours are stored: the store then counts as open whenever it is switched on. `days` is still the full week grid (all empty).
         */
        configured: boolean;
        /**
         * Seven entries, Sunday first.
         */
        days: Array<{
          /**
           * 0 = Sunday … 6 = Saturday.
           */
          dayOfWeek: number;
          intervals: Array<{
            closeTime: string;
            openTime: string;
          }>;
        }>;
      };
      id: string;
      isOpen: boolean;
      latitude: number;
      logoUrl: string | null;
      longitude: number;
      /**
       * Delivery radius in metres; beyond it the quote is `out_of_range`.
       */
      maxDeliveryDistanceM: number;
      /**
       * Base minimum order, decimal string NPR.
       */
      minOrderAmount: string;
      municipality: string | null;
      nameEn: string;
      nameNe: string;
      openNow: boolean;
      /**
       * Store contact phone, E.164.
       */
      phone: string;
      /**
       * Decimal string, 0–5.
       */
      ratingAvg: string;
      ratingCount: number;
      slug: string;
      /**
       * The timezone `hours` are local to.
       */
      timezone: string;
      wardNo: number | null;
    };
    /**
     * One approved store as a discovery card.
     */
    PublicStoreListItem: {
      addressText: string;
      /**
       * Public URL of the cover banner, when one is set. Never the logo.
       */
      bannerUrl: string | null;
      /**
       * Straight-line distance from the store pin, metres. Null without a point.
       */
      distanceM: number | null;
      district: string | null;
      /**
       * Delivery fee for the point, decimal string NPR, before any free-delivery threshold. Present when a zone/tier priced the point, even if the store is closed; null when unpriced or no point was sent.
       */
      fee: string | null;
      /**
       * Which config priced the point: a covering zone wins over tiers.
       */
      feeSource: "zone" | "tier" | null;
      /**
       * Store free-delivery threshold, decimal string NPR, when set.
       */
      freeDeliveryAbove: string | null;
      id: string;
      /**
       * The owner’s open switch, regardless of hours. `openNow` is the verdict.
       */
      isOpen: boolean;
      /**
       * Public URL of the logo, when one is set.
       */
      logoUrl: string | null;
      /**
       * Minimum order, decimal string NPR: the quote’s minimum for the point when priced (a zone may raise it), otherwise the store’s base minimum.
       */
      minOrderAmount: string;
      municipality: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * Open at this moment: switched on and inside today’s hours.
       */
      openNow: boolean;
      /**
       * Decimal string, 0–5.
       */
      ratingAvg: string;
      ratingCount: number;
      reason: components["schemas"]["StoreDiscoveryReason"] & string | null;
      /**
       * True when the store can deliver to the point right now (priced and open). Null when no point was sent: not evaluated.
       */
      serviceable: boolean | null;
      slug: string;
      wardNo: number | null;
    };
    /**
     * One keyset page of approved stores.
     */
    PublicStoreListResponse: {
      items: Array<components["schemas"]["PublicStoreListItem"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * Whether traffic should be sent here. Served with 200 when healthy and 503 otherwise.
     */
    Readiness: {
      checks: Array<components["schemas"]["ReadinessCheck"]>;
      /**
       * "ok" only when every configured dependency is up.
       */
      status: "ok" | "degraded" | "down";
      uptimeSeconds: number;
    };
    /**
     * The result of one readiness check.
     */
    ReadinessCheck: {
      /**
       * How long this check took, for spotting a degrading dependency.
       */
      latencyMs?: number;
      /**
       * "redis" is reported only when REDIS_URL is configured; the in-process memory adapter is never probed because it cannot fail.
       */
      name: "database" | "redis" | "storage";
      status: "up" | "down";
    };
    /**
     * Rotate a refresh token.
     */
    RefreshBody: {
      /**
       * The opaque refresh token issued by a previous verify or refresh. An unknown or expired value is `REFRESH_INVALID`, not a validation error, so any non-empty string is accepted here and judged by the session service.
       */
      refreshToken: string;
    };
    /**
     * Refunds queued (created) in the range for one status.
     */
    RefundAggregate: {
      /**
       * Sum of refund amounts, NPR decimal string.
       */
      amount: string;
      count: number;
      /**
       * The refunds’ current status.
       */
      status: "pending" | "processed" | "failed";
    };
    /**
     * Register (or refresh) this device for push notifications. Idempotent: registering the same token again updates its platform and last-seen time, and a token previously registered to another user on a shared device is reassigned to the caller.
     */
    RegisterDeviceBody: {
      /**
       * The platform the token was issued for.
       */
      platform: "ios" | "android" | "web";
      /**
       * The provider-issued push token for this device installation. 1–4096 characters, no whitespace or control characters. It is treated as a secret: it is never echoed back or logged.
       */
      pushToken: string;
    };
    RegistrationDocument: {
      createdAt: string;
      docType: "nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie";
      status: "pending" | "approved" | "rejected" | "expired";
      updatedAt: string;
      uploadId: string | null;
    };
    /**
     * A store rejection: the reason is the whole body.
     */
    RejectOrderRequest: {
      /**
       * Why the store is rejecting, required, stored verbatim (trimmed) on the order and shown to the customer. A client may send a canned choice or free text; the column is text, not an enum.
       */
      reason: string;
    };
    /**
     * Reject a return. Terminal, and it frees the claimed quantities for a corrected claim inside the window.
     */
    RejectReturnBody: {
      /**
       * Why the claim is refused. Stored as the review note — the customer sees it — and in the audit log, so it must not contain secrets.
       */
      reason: string;
    };
    /**
     * Reject a rider deletion request, with the reason the rider sees.
     */
    RejectRiderDeletionRequestBody: {
      /**
       * Why the request is rejected. Required, shown to the rider, and recorded in the audit log.
       */
      reason: string;
    };
    /**
     * Reject KYC from `pending`, `approved` (revocation) or `expired`, forcing the rider `offline` in the same statement. Rejecting an already-rejected rider is 409 `KYC_STATUS_CONFLICT`. `reason` is required, stored on the profile and shown to the rider.
     */
    RejectRiderKycBody: {
      /**
       * Why the decision is being made. Recorded in the audit log (and, for a KYC rejection, shown to the rider), so it must not contain secrets.
       */
      reason: string;
      reasonCode?: "document_unreadable" | "document_mismatch" | "license_expired" | "vehicle_mismatch" | "photo_unclear" | "duplicate_account" | "other";
    };
    RejectRiderKycWithCodeBody: {
      reason: string;
      reasonCode?: "document_unreadable" | "document_mismatch" | "license_expired" | "vehicle_mismatch" | "photo_unclear" | "duplicate_account" | "other";
    };
    /**
     * Reject a `requested`/`processing` payout. The bundled earnings are released back to unpaid and can be requested again. `reason` is required, stored on the payout and shown to the rider. Rejecting an already-decided payout is 409 `PAYOUT_STATUS_CONFLICT`.
     */
    RejectRiderPayoutBody: {
      /**
       * Why the decision is being made. Recorded in the audit log (and, for a KYC rejection, shown to the rider), so it must not contain secrets.
       */
      reason: string;
    };
    /**
     * The fresh cart built from the source order (the cart envelope), plus what was skipped and whether a previous cart was replaced. Any source status reorders — cancelled and replacement orders included; a replacement’s lines become a normally-priced cart.
     */
    ReorderResponse: {
      /**
       * Distinct source lines added to the fresh cart. `0` means nothing was written; read `skippedItems` for why.
       */
      addedItemCount: number;
      cart: components["schemas"]["CartSummary"] & Record<string, unknown> | null;
      /**
       * Distinct lines in the resulting cart.
       */
      itemCount: number;
      /**
       * The resulting cart’s lines at current prices, in source-order line order. A line’s `unitPriceAtAdd` is the source order’s snapshot price, so `priceChanged` flags a price that moved since that order. When nothing could be added these are the pre-existing cart’s untouched lines.
       */
      items: Array<components["schemas"]["CartItem"]>;
      /**
       * Whether an existing active cart at the store was abandoned and replaced by the fresh reorder cart. False when there was none, and false when nothing could be added (the existing cart is then left untouched).
       */
      replacedExistingCart: boolean;
      /**
       * Source lines that could not be added, each with its reason.
       */
      skippedItems: Array<components["schemas"]["ReorderSkippedItem"]>;
      /**
       * The order that was reordered from.
       */
      sourceOrderId: string;
      /**
       * The source order’s store; the cart belongs to it.
       */
      storeId: string;
      /**
       * Sum of the rounded line totals at current prices, NPR.
       */
      subtotal: string;
    };
    /**
     * One source-order line reorder could not add, with the reason.
     */
    ReorderSkippedItem: {
      /**
       * Orderable units right now, decimal string trimmed; `"0"` when the variant/product/store is no longer live (the cart view’s mask). On `insufficient_stock` this is what a client may offer to add instead — reorder never clamps.
       */
      availableUnits: string;
      /**
       * The variant’s price right now, NPR decimal string.
       */
      currentUnitPrice: string;
      /**
       * The source order’s snapshot unit price, NPR decimal string.
       */
      originalUnitPrice: string;
      /**
       * Snapshot name from the source order.
       */
      productNameEn: string;
      /**
       * Snapshot name from the source order.
       */
      productNameNe: string;
      /**
       * The ordered quantity that could not be added, decimal string (3dp).
       */
      quantity: string;
      /**
       * Why the line was skipped: the store is no longer approved; the variant/product is inactive or deleted (or no longer sold by this store); no stock; some stock but less than the ordered quantity; the ordered quantity no longer satisfies the variant’s min/max/step rules; or the fresh cart’s 100-line cap was already reached.
       */
      reason: "store_unavailable" | "variant_unavailable" | "out_of_stock" | "insufficient_stock" | "quantity_not_orderable" | "cart_limit_reached";
      /**
       * Snapshot unit from the source order.
       */
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      variantId: string;
      /**
       * Snapshot name from the source order.
       */
      variantNameEn: string;
      /**
       * Snapshot name from the source order.
       */
      variantNameNe: string;
    };
    /**
     * Replace the whole week. Exactly seven day entries, each `dayOfWeek` once; a day with no intervals is closed that day. At least one interval in the week is required — an empty grid would mean "no hours configured", which the store reads as open around the clock; to close entirely, close the store instead.
     */
    ReplaceStoreHoursBody: {
      days: Array<{
        /**
         * 0 = Sunday … 6 = Saturday.
         */
        dayOfWeek: number;
        /**
         * Opening intervals that day, any order (stored sorted). Empty means closed that day. Intervals must not overlap; adjacent is fine.
         */
        intervals: Array<{
          /**
           * Store-local time, `HH:MM` (24-hour). Hours do not cross midnight.
           */
          closeTime: string;
          /**
           * Store-local time, `HH:MM` (24-hour). Hours do not cross midnight.
           */
          openTime: string;
        }>;
      }>;
    };
    /**
     * Report a failed delivery after pickup (customer unreachable, refused, wrong address…). The order stays `picked_up` with the report stamped until an admin or the store confirms, which cancels it. Reporting again updates the reason.
     */
    ReportDeliveryFailureBody: {
      /**
       * Why the delivery failed, 1–500 characters. Stored on the order/audit record.
       */
      reason: string;
    };
    /**
     * One issue report on one of the caller’s orders.
     */
    ReportOrderIssueBody: {
      /**
       * What went wrong. Labels are the shared `support.issueCategory.*` strings (en+ne); the value is stored on the report and shown to admins in their language.
       */
      category: "missing_items" | "quality" | "late_delivery" | "rider_behaviour" | "payment" | "other";
      /**
       * What happened, in the customer’s words (1–1000 characters). Stored in the admin audit trail for support to read; never logged, never pushed. Warn the customer not to include passwords, delivery codes or identity numbers.
       */
      description: string;
    };
    /**
     * The filed (or deduplicated) order issue report.
     */
    ReportOrderIssueResponse: {
      /**
       * The category as filed.
       */
      category: "missing_items" | "quality" | "late_delivery" | "rider_behaviour" | "payment" | "other";
      /**
       * True when this order + category was already reported today (Asia/Kathmandu): nothing new was written, `referenceId` and `reportedAt` are the original report’s, and the description just sent was discarded.
       */
      deduplicated: boolean;
      /**
       * The order the report is about.
       */
      orderId: string;
      /**
       * The report’s reference id — quote it to support. It is the audit-row id of the durable record admins read.
       */
      referenceId: string;
      /**
       * When the (original) report was filed, ISO 8601 UTC.
       */
      reportedAt: string;
    };
    /**
     * Report date range. Whole Asia/Kathmandu days, inclusive at both ends, at most 366 days.
     */
    ReportRangeQuery: {
      /**
       * First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to 30 days ending at `to`.
       */
      from?: string;
      /**
       * Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.
       */
      to?: string;
    };
    /**
     * The return’s customer.
     */
    ReturnCustomer: {
      fullName: string;
      id: string;
      /**
       * E.164. Shown so the store can reach the customer.
       */
      phone: string;
    };
    /**
     * One return claim in full.
     */
    ReturnDetail: {
      /**
       * Claimed share of the order’s goods value, NPR decimal string: line totals less their pro-rata coupon share, times claimed/fulfilled quantity, floored to the paisa. The refund or store-credit amount on completion; the value replaced for a replacement claim.
       */
      amount: string;
      /**
       * When the claim was made, ISO 8601 UTC.
       */
      createdAt: string;
      customer: components["schemas"]["ReturnCustomer"];
      description: string | null;
      id: string;
      items: Array<components["schemas"]["ReturnItem"]>;
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      photos: Array<components["schemas"]["ReturnPhoto"]>;
      reason: "damaged" | "poor_quality" | "not_fresh" | "wrong_item" | "missing_item" | "other";
      /**
       * The refund row completion queued (refund/store-credit), or null before completion, for a replacement, or when the claimed amount is zero.
       */
      refundId: string | null;
      /**
       * The zero-total replacement order completion created, or null.
       */
      replacementOrderId: string | null;
      /**
       * The replacement order’s human number, or null.
       */
      replacementOrderNumber: string | null;
      resolution: "refund" | "replacement" | "store_credit";
      /**
       * The approval note or rejection reason, or null.
       */
      reviewNote: string | null;
      /**
       * When it was reviewed, ISO 8601 UTC, or null.
       */
      reviewedAt: string | null;
      /**
       * Who approved or rejected the return, or null while requested.
       */
      reviewedBy: string | null;
      status: "requested" | "approved" | "rejected" | "pickup_scheduled" | "received" | "completed" | "cancelled";
      storeId: string;
      /**
       * When the return last changed, ISO 8601 UTC.
       */
      updatedAt: string;
    };
    /**
     * One claimed order line.
     */
    ReturnItem: {
      /**
       * This line’s claimed share, NPR decimal string.
       */
      amount: string;
      /**
       * Snapshot line total, NPR decimal string.
       */
      lineTotal: string;
      orderItemId: string;
      productNameEn: string;
      productNameNe: string;
      /**
       * Claimed quantity in sold units, decimal string (3dp).
       */
      quantity: string;
      /**
       * Actually delivered quantity of the line, decimal string (3dp).
       */
      quantityFulfilled: string;
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * Snapshot unit price, NPR decimal string.
       */
      unitPrice: string;
      variantId: string;
      variantNameEn: string;
      variantNameNe: string;
    };
    /**
     * Return list query. The customer list is newest first; the store queue is oldest first (`status=requested` is the review queue).
     */
    ReturnListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only returns in this status. Omit for every return.
       */
      status?: "requested" | "approved" | "rejected" | "pickup_scheduled" | "received" | "completed" | "cancelled";
    };
    /**
     * One keyset page of returns.
     */
    ReturnListResponse: {
      items: Array<components["schemas"]["ReturnSummary"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * One return evidence photo.
     */
    ReturnPhoto: {
      /**
       * The `return_photo` upload id, downloadable by its owner or an admin through `/me/uploads/:id/download`. Null only if the upload row is gone; the photo is private either way.
       */
      uploadId: string | null;
    };
    /**
     * One return claim, summarised.
     */
    ReturnSummary: {
      /**
       * Claimed share of the order’s goods value, NPR decimal string: line totals less their pro-rata coupon share, times claimed/fulfilled quantity, floored to the paisa. The refund or store-credit amount on completion; the value replaced for a replacement claim.
       */
      amount: string;
      /**
       * When the claim was made, ISO 8601 UTC.
       */
      createdAt: string;
      customer: components["schemas"]["ReturnCustomer"];
      description: string | null;
      id: string;
      /**
       * Claimed lines.
       */
      itemCount: number;
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * Attached evidence photos.
       */
      photoCount: number;
      reason: "damaged" | "poor_quality" | "not_fresh" | "wrong_item" | "missing_item" | "other";
      /**
       * The refund row completion queued (refund/store-credit), or null before completion, for a replacement, or when the claimed amount is zero.
       */
      refundId: string | null;
      /**
       * The zero-total replacement order completion created, or null.
       */
      replacementOrderId: string | null;
      /**
       * The replacement order’s human number, or null.
       */
      replacementOrderNumber: string | null;
      resolution: "refund" | "replacement" | "store_credit";
      /**
       * The approval note or rejection reason, or null.
       */
      reviewNote: string | null;
      /**
       * When it was reviewed, ISO 8601 UTC, or null.
       */
      reviewedAt: string | null;
      /**
       * Who approved or rejected the return, or null while requested.
       */
      reviewedBy: string | null;
      status: "requested" | "approved" | "rejected" | "pickup_scheduled" | "received" | "completed" | "cancelled";
      storeId: string;
      /**
       * When the return last changed, ISO 8601 UTC.
       */
      updatedAt: string;
    };
    RevealIdentity: {
      field: "citizenshipNumber" | "licenseNumber";
      revealedAt: string;
      riderId: string;
      /**
       * The full number. Handle as KYC secret; do not log or store.
       */
      value: string;
    };
    /**
     * Admin-only full reveal of one identity number. Every reveal writes an audit row naming the admin, rider and field (never the number).
     */
    RevealIdentityBody: {
      field: "citizenshipNumber" | "licenseNumber";
      reason?: string;
    };
    /**
     * One review of a delivered order, with the maintained store and rider rating aggregates as they stand after it.
     */
    Review: {
      comment: string | null;
      createdAt: string;
      id: string;
      orderId: string;
      /**
       * The order’s human number, as a string (BIGINT on the wire).
       */
      orderNumber: string;
      riderRating: number | null;
      /**
       * Decimal string, 0–5, two places; null when the order had no rider.
       */
      riderRatingAvg: string | null;
      riderRatingCount: number | null;
      storeId: string;
      storeNameEn: string;
      storeNameNe: string;
      storeRating: number | null;
      /**
       * Decimal string, 0–5, two places.
       */
      storeRatingAvg: string;
      storeRatingCount: number;
    };
    /**
     * Review list query: newest first.
     */
    ReviewListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
    };
    /**
     * Review one attached document. `reason` is required when rejecting and recorded in the audit log. Moving a document out of `approved` on an approved profile returns the profile to `pending` and forces the rider offline; approving a document never auto-approves the profile.
     */
    ReviewRiderDocumentBody: {
      /**
       * Why the decision is being made. Recorded in the audit log (and, for a KYC rejection, shown to the rider), so it must not contain secrets.
       */
      reason?: string;
      /**
       * The document’s new review status. `expired` is not an admin decision (licence expiry is a job, T6.03). Setting the status it already has is 409 `KYC_STATUS_CONFLICT`.
       */
      status: "pending" | "approved" | "rejected";
    };
    RiderAdmin360: {
      addressText: string;
      /**
       * Masked to the last 3 digits in Rider Admin lists.
       */
      citizenshipNumberMasked: string | null;
      /**
       * COD cash held.
       */
      codHeld: string;
      codOverdue: boolean;
      /**
       * Pending COD deposits.
       */
      codPendingDeposit: string;
      commissionPct: string;
      createdAt: string;
      currentOrderId: string | null;
      currentOrderNumber: string | null;
      currentOrderStatus: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled" | null;
      currentStoreNameEn: string | null;
      currentStoreNameNe: string | null;
      /**
       * Earnings today (Kathmandu).
       */
      earningsToday: string;
      /**
       * Lifetime earnings.
       */
      earningsTotal: string;
      fullName: string;
      kycSlaBreached: boolean;
      kycSlaDueAt: string | null;
      kycStatus: "pending" | "approved" | "rejected" | "expired";
      kycSubmittedAt: string | null;
      latitude: number | null;
      licenseExpiry: string;
      licenseNumberMasked: string | null;
      locationAgeSeconds: number | null;
      locationUpdatedAt: string | null;
      longitude: number | null;
      /**
       * Unpaid earnings minus COD held.
       */
      netPayable: string;
      /**
       * Per-delivery bonus.
       */
      perDeliveryBonus: string;
      phone: string;
      ratingAvg: string;
      registrationStatus: "draft" | "submitted" | "under_review" | "approved" | "rejected" | null;
      rejectionReasonCode: "document_unreadable" | "document_mismatch" | "license_expired" | "vehicle_mismatch" | "photo_unclear" | "duplicate_account" | "other" | null;
      riderId: string;
      riderStatus: "offline" | "online" | "busy";
      totalDeliveries: number;
      userId: string;
      vehicleNumber: string;
      vehicleType: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    RiderAdminList: {
      items: Array<components["schemas"]["RiderAdmin360"]>;
      summary: {
        busy: number;
        /**
         * Total COD cash held by listed riders.
         */
        codHeldTotal: string;
        codOverdue: number;
        /**
         * Total earnings today.
         */
        earningsTodayTotal: string;
        kycPending: number;
        online: number;
        riders: number;
      };
      total: number;
      zones: Array<{
        deliveredToday: number;
        district: string | null;
        municipality: string | null;
        packagesActive: number;
        /**
         * Rider fees earned today in the zone.
         */
        riderFeesToday: string;
        stores: number;
        zoneName: string | null;
      }>;
    };
    RiderAdminListQuery: {
      /**
       * Filter to COD-overdue riders when true.
       */
      codOverdue?: "true" | "false";
      /**
       * Filter by KYC status; pending is the review queue.
       */
      kycStatus?: "pending" | "approved" | "rejected" | "expired";
      /**
       * Page size (default 50).
       */
      limit?: number;
      /**
       * Page offset.
       */
      offset?: number | null;
      /**
       * Search name, phone or vehicle number.
       */
      q?: string;
      /**
       * Filter by availability status.
       */
      riderStatus?: "offline" | "online" | "busy";
    };
    /**
     * One assignment after an accept, reject or admin manual assign. Pickup and drop details are the current-order read (T6.06).
     */
    RiderAssignment: {
      expiresAt: string;
      id: string;
      offeredAt: string;
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * The order’s status after the call (`rider_assigned` on accept).
       */
      orderStatus: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      /**
       * ISO 8601 time the offer was accepted or rejected, or null.
       */
      respondedAt: string | null;
      riderId: string;
      status: "offered" | "accepted" | "rejected" | "expired" | "cancelled";
    };
    /**
     * One open dispatch offer. Carries no customer name, phone, address or drop location — those follow acceptance.
     */
    RiderAssignmentOffer: {
      /**
       * Metres from the store to the customer (the order’s delivery snapshot), or null when it was not recorded. No customer address or pin is disclosed before acceptance.
       */
      deliveryDistanceM: number | null;
      /**
       * ISO 8601 time the offer lapses (30 seconds after it was made).
       */
      expiresAt: string;
      /**
       * The assignment (offer) id to accept or reject.
       */
      id: string;
      /**
       * How many order lines to collect.
       */
      itemCount: number;
      /**
       * ISO 8601 time the offer was made.
       */
      offeredAt: string;
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * The order total, NPR decimal string (the COD amount to collect).
       */
      orderTotal: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * Metres from the rider’s current pin to the store, rounded.
       */
      pickupDistanceM: number;
      /**
       * ISO 8601 time the store marked the order ready.
       */
      readyAt: string | null;
      /**
       * What the rider earns for this delivery, NPR decimal string: the gross delivery fee at the rider’s commission rate plus the per-delivery bonus — the same formula the DB snapshots as `rider_fee` at delivery.
       */
      riderFeeEstimate: string;
      /**
       * Always `offered` in this list.
       */
      status: "offered" | "accepted" | "rejected" | "expired" | "cancelled";
      store: {
        /**
         * The store address, for the pickup.
         */
        addressText: string;
        id: string;
        latitude: number;
        longitude: number;
        nameEn: string;
        nameNe: string;
      };
    };
    /**
     * The rider’s open dispatch offers.
     */
    RiderAssignmentOffers: {
      /**
       * Open, unexpired offers, soonest to expire first (at most 50).
       */
      items: Array<components["schemas"]["RiderAssignmentOffer"]>;
    };
    /**
     * The rider’s availability and current pin after an online/offline call.
     */
    RiderAvailability: {
      kycStatus: "pending" | "approved" | "rejected" | "expired";
      /**
       * The rider’s current latitude, or null before the first ping.
       */
      latitude: number | null;
      /**
       * ISO 8601 time of the last location ping, or null.
       */
      locationUpdatedAt: string | null;
      /**
       * The rider’s current longitude, or null.
       */
      longitude: number | null;
      /**
       * Availability after the call.
       */
      status: "offline" | "online" | "busy";
    };
    /**
     * One ready, unassigned order near the rider. Carries no customer name, phone, address or drop location — those follow claiming.
     */
    RiderAvailableOrder: {
      /**
       * Metres from the store to the customer (the order’s delivery snapshot), or null when it was not recorded. No customer address or pin is disclosed before claiming.
       */
      deliveryDistanceM: number | null;
      /**
       * How many order lines to collect.
       */
      itemCount: number;
      /**
       * The ready order to claim.
       */
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * The order total, NPR decimal string (the COD amount to collect).
       */
      orderTotal: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * Metres from the rider’s current pin to the store, rounded.
       */
      pickupDistanceM: number;
      /**
       * Seconds since the order became ready, judged by the server clock.
       */
      readyAgeSeconds: number | null;
      /**
       * ISO 8601 time the store marked the order ready.
       */
      readyAt: string | null;
      /**
       * What the rider earns for this delivery, NPR decimal string: the gross delivery fee at the rider’s commission rate plus the per-delivery bonus — the same formula the DB snapshots as `rider_fee` at delivery.
       */
      riderFeeEstimate: string;
      store: {
        /**
         * The store address, for the pickup.
         */
        addressText: string;
        id: string;
        latitude: number;
        longitude: number;
        nameEn: string;
        nameNe: string;
      };
    };
    /**
     * Orders the rider may claim right now.
     */
    RiderAvailableOrders: {
      /**
       * Ready, unassigned orders, nearest first (at most 50).
       */
      items: Array<components["schemas"]["RiderAvailableOrder"]>;
      /**
       * The effective pickup radius judged, in metres.
       */
      radiusM: number;
    };
    /**
     * The rider’s money position: earnings, COD cash held, what is payable and what has been paid.
     */
    RiderBalance: {
      /**
       * What a new payout request may bundle against: net payable minus open payouts. A request bundles every unpaid earning, so it succeeds only when that bundle fits here.
       */
      availableBalance: string;
      /**
       * COD cash collected from customers, all time.
       */
      codCollected: string;
      /**
       * COD cash the rider still holds: collected minus remitted.
       */
      codOutstanding: string;
      /**
       * COD collection per day for the last seven Kathmandu days that have any, newest first.
       */
      codRecentDays: Array<components["schemas"]["RiderCodDay"]>;
      /**
       * COD cash handed back to the platform, all time.
       */
      codRemitted: string;
      codToday: components["schemas"]["RiderCodDay"];
      /**
       * Earnings not yet paid out (pending/approved), including any already bundled into an open payout. Decimal string NPR.
       */
      earningsUnpaid: string;
      /**
       * Unpaid earnings minus COD cash held (`v_rider_balance`). Negative while the rider holds more cash than earnings.
       */
      netPayable: string;
      /**
       * Total of payout requests still open (`requested`/`processing`).
       */
      openPayoutAmount: string;
      /**
       * Payouts already paid to the rider, all time.
       */
      paidOutTotal: string;
      /**
       * The rider profile id.
       */
      riderId: string;
    };
    /**
     * One day of COD cash collected (`v_rider_cod_daily`).
     */
    RiderCodDay: {
      /**
       * COD cash collected that day, decimal string NPR.
       */
      codCollected: string;
      /**
       * The Asia/Kathmandu calendar day, `YYYY-MM-DD`.
       */
      date: string;
      /**
       * COD orders collected that day.
       */
      orders: number;
    };
    /**
     * The rider’s active delivery: pickup store, drop-off, items, payment and COD amount. No delivery code, no full customer name, and the customer phone is masked until pickup.
     */
    RiderCurrentOrder: {
      /**
       * Cash to collect at the door, NPR decimal string: the total for COD, `"0.00"` for prepaid.
       */
      codAmountToCollect: string;
      /**
       * The rider’s pending failed-delivery report, awaiting admin/store confirm, or null.
       */
      deliveryFailure: {
        reason: string;
        reportedAt: string;
      } | null;
      /**
       * When the handover code was verified, or null. Never the code itself.
       */
      deliveryVerifiedAt: string | null;
      dropOff: {
        addressText: string;
        /**
         * The recipient’s first name only; the full name stays private.
         */
        customerFirstName: string;
        /**
         * Masked (`+977********678`) until pickup, the full number after — see `customerPhoneMasked`.
         */
        customerPhone: string;
        /**
         * True while `customerPhone` is masked (before pickup).
         */
        customerPhoneMasked: boolean;
        /**
         * Store-to-customer metres from the order snapshot, or null.
         */
        distanceM: number | null;
        instructions: string | null;
        latitude: number;
        longitude: number;
      };
      itemCount: number;
      items: Array<{
        productNameEn: string;
        productNameNe: string;
        /**
         * Ordered quantity, decimal string.
         */
        quantity: string;
        /**
         * Weighed/packed quantity, decimal string, or null.
         */
        quantityFulfilled: string | null;
        unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
        variantNameEn: string;
        variantNameNe: string;
      }>;
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * The order total, NPR decimal string.
       */
      orderTotal: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      pickedUpAt: string | null;
      readyAt: string | null;
      /**
       * What the rider earns for this delivery, NPR decimal string — the same formula the DB snapshots as `rider_fee` at delivery.
       */
      riderFeeEstimate: string;
      /**
       * The active delivery state; a delivered/dropped order leaves this read.
       */
      status: "rider_assigned" | "picked_up";
      store: {
        /**
         * The pickup address.
         */
        addressText: string;
        id: string;
        latitude: number;
        longitude: number;
        nameEn: string;
        nameNe: string;
        /**
         * The store phone, for pickup coordination.
         */
        phone: string;
      };
    };
    /**
     * One rider deletion request, as the rider sees their own.
     */
    RiderDeletionRequest: {
      createdAt: string;
      id: string;
      /**
       * The reason the rider gave, or null.
       */
      reason: string | null;
      /**
       * Why an admin rejected the request. Null otherwise.
       */
      reviewReason: string | null;
      /**
       * When an admin decided, or the rider cancelled. Null while pending.
       */
      reviewedAt: string | null;
      status: components["schemas"]["RiderDeletionRequestStatus"];
    };
    /**
     * The pending deletion request. On an idempotent repeat this is the request that already existed, unchanged.
     */
    RiderDeletionRequestCreated: {
      createdAt: string;
      id: string;
      reason: string | null;
      status: "pending";
    };
    /**
     * The rider’s latest deletion request, if any.
     */
    RiderDeletionRequestState: {
      request: components["schemas"]["RiderDeletionRequest"] & Record<string, unknown> | null;
    };
    /**
     * Where a rider deletion request stands.
     */
    RiderDeletionRequestStatus: "pending" | "approved" | "rejected" | "cancelled";
    /**
     * A completed delivery. The database wrote the earning and, for COD, the paid payment collected by the rider; repeating the call answers the same completion.
     */
    RiderDeliveryCompletion: {
      /**
       * COD cash recorded as collected by the rider, NPR decimal string; `"0.00"` for prepaid.
       */
      codCollectedAmount: string;
      deliveredAt: string;
      orderId: string;
      orderNumber: string;
      orderTotal: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * The earning the database recorded for this delivery, NPR decimal string.
       */
      riderFee: string;
      /**
       * Availability after delivery: `online` again unless the rider was forced offline mid-delivery (KYC/licence), which delivery does not undo.
       */
      riderStatus: "offline" | "online" | "busy";
      status: "delivered";
    };
    /**
     * One attached KYC document. Private: no file key, no public URL.
     */
    RiderDocument: {
      /**
       * ISO 8601 timestamp of the current attachment.
       */
      createdAt: string;
      docType: "nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie";
      /**
       * Per-document review status; `pending` until an admin reviews (T6.02).
       */
      status: "pending" | "approved" | "rejected" | "expired";
      /**
       * The confirmed `rider_document` upload holding the bytes, downloadable by the owner or an admin through `/me/uploads/:id/download`. Null only if the upload row is gone. There is no public URL.
       */
      uploadId: string | null;
    };
    /**
     * The reviewed document and the profile state it left behind.
     */
    RiderDocumentReviewResponse: {
      docType: "nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie";
      reviewedAt: string | null;
      reviewedBy: string | null;
      /**
       * The profile KYC status after the review (may have reset to `pending`).
       */
      riderKycStatus: "pending" | "approved" | "rejected" | "expired";
      /**
       * The rider availability after the review.
       */
      riderStatus: "offline" | "online" | "busy";
      status: "pending" | "approved" | "rejected" | "expired";
    };
    /**
     * One delivered order’s earning, with its breakdown.
     */
    RiderEarning: {
      /**
       * Manual adjustment; may be negative (a deduction).
       */
      adjustment: string;
      /**
       * The delivery-fee share snapshotted at delivery (commission rate on the gross fee, plus the per-delivery bonus).
       */
      baseFee: string;
      /**
       * Frozen commission breakdown (0028); null for pre-redesign earnings.
       */
      breakdown: {
        /**
         * Per-delivery bonus snapshotted at delivery.
         */
        bonusAmount: string;
        /**
         * deliveryFee x commissionPct.
         */
        commissionAmount: string;
        /**
         * Commission % snapshotted at delivery.
         */
        commissionPct: string;
        /**
         * Gross delivery fee snapshotted at delivery.
         */
        deliveryFee: string;
        ruleId: string | null;
        /**
         * commissionAmount + bonusAmount.
         */
        totalAmount: string;
      } | null;
      /**
       * ISO 8601 timestamp the earning was written.
       */
      createdAt: string;
      /**
       * ISO 8601 delivery time of the order.
       */
      deliveredAt: string | null;
      /**
       * Distance bonus; 0.00 in the pilot.
       */
      distanceBonus: string;
      id: string;
      /**
       * The delivered order.
       */
      orderId: string;
      /**
       * The order’s human number.
       */
      orderNumber: string;
      /**
       * The payout this earning is bundled into, when it is.
       */
      payoutId: string | null;
      status: "pending" | "approved" | "paid" | "voided";
      /**
       * Customer tip; always 0.00 in the pilot (no tip source, gap G11).
       */
      tipAmount: string;
      /**
       * baseFee + distanceBonus + tipAmount + adjustment.
       */
      totalAmount: string;
    };
    /**
     * Earnings list query. Pages are newest first (`createdAt`, then `id`).
     */
    RiderEarningsListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only earnings in this status.
       */
      status?: "pending" | "approved" | "paid" | "voided";
    };
    /**
     * One keyset page of earnings, newest first.
     */
    RiderEarningsListResponse: {
      items: Array<components["schemas"]["RiderEarning"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * One location ping. Updates the rider’s current location on every call and appends to the retained history at most once per 30 seconds (judged in the database). Requires approved KYC; allowed while `offline` (pre-online positioning), `online` and `busy`.
     */
    RiderLocationBody: {
      /**
       * Current latitude, within Nepal (26.3 to 30.5).
       */
      latitude: number;
      /**
       * Current longitude, within Nepal (80 to 88.3).
       */
      longitude: number;
    };
    /**
     * A recorded location ping and the history-throttle state.
     */
    RiderLocationResponse: {
      /**
       * Whether this ping also appended a retained-history row (at most one per 30 seconds); the current location updates either way.
       */
      historyAppended: boolean;
      /**
       * The recorded current latitude.
       */
      latitude: number;
      /**
       * ISO 8601 time this ping was recorded.
       */
      locationUpdatedAt: string;
      /**
       * The recorded current longitude.
       */
      longitude: number;
      /**
       * ISO 8601 earliest time a ping will append history again. Pings before it still update the current location.
       */
      nextHistoryAt: string;
      /**
       * Availability (unchanged by a ping).
       */
      status: "offline" | "online" | "busy";
    };
    /**
     * Go online. The body may be empty when a location ping landed within the last 5 minutes; otherwise send the current `latitude`/`longitude` pair with the call (recorded like a location ping) or ping first. Without a fresh location the answer is 422 `LOCATION_REQUIRED`; without approved KYC it is 403 `KYC_REQUIRED`; mid-delivery (`busy`) it is 409 `RIDER_BUSY`. Already online is an idempotent success.
     */
    RiderOnlineBody: {
      /**
       * Current latitude, within Nepal (26.3 to 30.5).
       */
      latitude?: number;
      /**
       * Current longitude, within Nepal (80 to 88.3).
       */
      longitude?: number;
    };
    /**
     * A dropped order, back to waiting for a rider and re-dispatched.
     */
    RiderOrderDropResult: {
      orderId: string;
      orderNumber: string;
      /**
       * How many other riders the re-dispatch offered the order to.
       */
      reofferedCount: number;
      /**
       * Availability after the drop (`online` unless forced offline mid-delivery).
       */
      riderStatus: "offline" | "online" | "busy";
      status: "ready_for_pickup";
    };
    /**
     * One payout request or COD remittance.
     */
    RiderPayout: {
      /**
       * The account reference masked to the last four: `****1234`. Never the full reference, for any role. Null for cash and for rows whose ciphertext cannot be decrypted.
       */
      accountRefMasked: string | null;
      /**
       * Signed decimal string NPR: positive for a payout, negative for a COD remittance.
       */
      amount: string;
      /**
       * Earnings bundled into this payout (0 for a remittance).
       */
      earningsCount: number;
      id: string;
      /**
       * How it is paid; null only on legacy/ops rows.
       */
      method: "bank" | "esewa" | "khalti" | "cash" | null;
      /**
       * The admin rejection reason (shown to the rider) or a remittance note, when one was recorded.
       */
      note: string | null;
      /**
       * ISO 8601 decision time, once processed or rejected.
       */
      processedAt: string | null;
      /**
       * The payment/remittance reference an admin recorded when processing or remitting, when one was given.
       */
      reference: string | null;
      /**
       * ISO 8601 request time.
       */
      requestedAt: string;
      /**
       * The rider profile id.
       */
      riderId: string;
      status: "requested" | "processing" | "paid" | "rejected" | "cancelled";
      /**
       * `payout` pays earnings to the rider (positive amount); `cod_remittance` records COD cash handed back (negative amount, already `paid`).
       */
      type: "payout" | "cod_remittance";
    };
    /**
     * One payout with the earnings it bundles.
     */
    RiderPayoutDetail: components["schemas"]["RiderPayout"] & ({
      /**
       * The bundled earnings, oldest first; empty for a remittance.
       */
      earnings: Array<components["schemas"]["RiderPayoutEarning"]>;
    });
    /**
     * One earning bundled into a payout.
     */
    RiderPayoutEarning: {
      id: string;
      orderId: string;
      orderNumber: string;
      status: "pending" | "approved" | "paid" | "voided";
      /**
       * The earning’s total, decimal string NPR.
       */
      totalAmount: string;
    };
    /**
     * Payout list query. Pages are newest first (`requestedAt`, then `id`); COD remittances are included as negative rows.
     */
    RiderPayoutListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only payouts in this status.
       */
      status?: "requested" | "processing" | "paid" | "rejected" | "cancelled";
    };
    /**
     * One keyset page of payouts, newest first.
     */
    RiderPayoutListResponse: {
      items: Array<components["schemas"]["RiderPayout"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * The caller’s rider profile. Identity numbers are masked last-4 only.
     */
    RiderProfile: {
      addressText: string;
      /**
       * Citizenship number, masked to the last four: `****1234`. Never the full number. Null when the stored ciphertext cannot be decrypted (legacy seed/lost key) — never a 500.
       */
      citizenshipNumberMasked: string | null;
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      /**
       * Attached KYC documents, at most one per docType.
       */
      documents: Array<components["schemas"]["RiderDocument"]>;
      /**
       * The rider profile id (distinct from the user id).
       */
      id: string;
      /**
       * Why KYC was rejected, when it was; cleared on resubmission.
       */
      kycRejectionReason: string | null;
      /**
       * `pending` at onboarding; only `approved` riders may go online.
       */
      kycStatus: "pending" | "approved" | "rejected" | "expired";
      /**
       * Home latitude.
       */
      latitude: number;
      /**
       * License expiry date, `YYYY-MM-DD`.
       */
      licenseExpiry: string;
      /**
       * License number, masked to the last four: `****1234`. Never the full number. Null when undecryptable, as above.
       */
      licenseNumberMasked: string | null;
      /**
       * Home longitude.
       */
      longitude: number;
      /**
       * Flat per-delivery bonus in NPR, decimal string.
       */
      perDeliveryBonus: string;
      /**
       * Maintained review average, decimal string.
       */
      ratingAvg: string;
      ratingCount: number;
      /**
       * Percentage of the delivery fee the rider keeps, decimal string. Seeded from `default_rider_commission_pct` at onboarding; admin-edited only (T6.02).
       */
      riderCommissionRate: string;
      /**
       * Availability: `offline` until T6.03.
       */
      status: "offline" | "online" | "busy";
      totalDeliveries: number;
      /**
       * ISO 8601 timestamp.
       */
      updatedAt: string;
      /**
       * Canonical compact vehicle number.
       */
      vehicleNumber: string;
      vehicleType: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    /**
     * The caller’s rider registration draft and review state. Identity numbers are masked last-4 only.
     */
    RiderRegistration: {
      addressText: string | null;
      citizenshipNumberMasked: string | null;
      consentAt: string | null;
      consentVersion: string | null;
      createdAt: string;
      currentStep: number;
      documents: Array<components["schemas"]["RegistrationDocument"]>;
      fullName: string | null;
      id: string;
      kycStatus: "pending" | "approved" | "rejected" | "expired" | null;
      latitude: number | null;
      licenseExpiry: string | null;
      licenseNumberMasked: string | null;
      longitude: number | null;
      missingDocuments: Array<"nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie">;
      rejectionNote: string | null;
      rejectionReasonCode: "document_unreadable" | "document_mismatch" | "license_expired" | "vehicle_mismatch" | "photo_unclear" | "duplicate_account" | "other" | null;
      requiredDocuments: Array<"nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie">;
      resubmitCount: number;
      reviewSlaDueAt: string | null;
      reviewedAt: string | null;
      riderId: string | null;
      status: "draft" | "submitted" | "under_review" | "approved" | "rejected";
      submittedAt: string | null;
      updatedAt: string;
      vehicleNumber: string | null;
      vehicleType: "bicycle" | "motorcycle" | "scooter" | "electric_bike" | null;
    };
    /**
     * One rider with deliveries in range or COD outstanding now. Id only; no name or phone.
     */
    RiderReportRow: {
      /**
       * COD cash the rider still holds right now — a current value, not a range value. NPR decimal string.
       */
      codOutstanding: string;
      /**
       * Orders delivered in the range.
       */
      deliveries: number;
      /**
       * Rider earnings those deliveries created (base fee, bonus, tip, adjustment). NPR decimal string.
       */
      earnings: string;
      riderId: string;
    };
    /**
     * Partial draft save (any step, resumable). Sending `consentVersion` records consent to KYC processing at that version.
     */
    SaveRegistrationDraftBody: {
      addressText?: string;
      /**
       * Citizenship number as printed. Spaces/hyphens ignored; stored AES-256-GCM encrypted with an HMAC duplicate hash; never returned in full.
       */
      citizenshipNumber?: string;
      consentVersion?: string;
      currentStep?: number;
      fullName?: string;
      /**
       * Latitude within Nepal.
       */
      latitude?: number;
      licenseExpiry?: string;
      /**
       * Driving license number as printed. Spaces/hyphens ignored; stored AES-256-GCM encrypted with an HMAC duplicate hash; never returned in full.
       */
      licenseNumber?: string;
      /**
       * Longitude within Nepal.
       */
      longitude?: number;
      vehicleNumber?: string;
      vehicleType?: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    SearchSuggestions: {
      expandedTerms: Array<string>;
      query: string;
      suggestions: Array<{
        nameEn: string;
        nameNe: string;
        productId: string;
      }>;
    };
    SearchSuggestionsQuery: {
      /**
       * Search text; romanised/Nepali synonyms expand it.
       */
      q: string;
    };
    /**
     * One store settlement batch.
     */
    Settlement: {
      /**
       * Manual adjustment; signed.
       */
      adjustment: string;
      /**
       * Sum of item commission amounts (DB-derived).
       */
      commissionAmount: string;
      /**
       * ISO 8601 creation time.
       */
      createdAt: string;
      /**
       * Why the batch failed, shown to the store; null unless `failed`.
       */
      failureReason: string | null;
      /**
       * Sum of item gross amounts (DB-derived).
       */
      grossAmount: string;
      id: string;
      /**
       * grossAmount - commissionAmount - refundAmount + adjustment (DB-derived).
       */
      netAmount: string;
      /**
       * The admin create note, when one was recorded.
       */
      note: string | null;
      /**
       * Orders in the batch. A failed batch keeps its count — the items are history, released for re-settlement.
       */
      ordersCount: number;
      /**
       * Settlement period end, `YYYY-MM-DD`.
       */
      periodEnd: string | null;
      /**
       * Settlement period start, `YYYY-MM-DD`; null on legacy/ops rows.
       */
      periodStart: string | null;
      /**
       * ISO 8601 decision time, once paid or failed.
       */
      processedAt: string | null;
      /**
       * The payment reference an admin recorded when processing, when given.
       */
      reference: string | null;
      /**
       * Refund deduction applied to the batch.
       */
      refundAmount: string;
      status: "pending" | "processing" | "paid" | "failed";
      /**
       * Whose settlement this is.
       */
      store: {
        id: string;
        nameEn: string;
        nameNe: string;
        slug: string;
      };
      storeId: string;
    };
    /**
     * One delivered order not yet settled, with the full money breakdown (`v_order_settlement` plus its refunds).
     */
    SettlementCandidate: {
      /**
       * Platform commission snapshotted at delivery.
       */
      commissionAmount: string;
      /**
       * What the customer paid in total, delivery included.
       */
      customerTotal: string;
      /**
       * ISO 8601 delivery time.
       */
      deliveredAt: string;
      /**
       * Delivery-fee discount (free-delivery promo).
       */
      deliveryDiscount: string;
      /**
       * The gross delivery fee charged.
       */
      deliveryFee: string;
      /**
       * deliveryFee - deliveryDiscount - riderFee: the platform’s delivery margin. Signed; a free-delivery promo can make it negative.
       */
      deliveryMargin: string;
      /**
       * What the store is owed before commission (goods + packaging, minus any store-funded discount). Excludes the delivery fee.
       */
      grossAmount: string;
      /**
       * storeNetAmount - refundedAmount. Signed: a refund larger than the store net (it can cover the delivery fee too) goes negative.
       */
      netAfterRefundsAmount: string;
      /**
       * The delivered, unsettled order.
       */
      orderId: string;
      /**
       * The order’s human number.
       */
      orderNumber: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * Refunds still pending against this order — not deducted until processed; settle after they decide, or override `refundAmount` knowingly.
       */
      pendingRefundAmount: string;
      /**
       * Processed refunds against this order so far. Deducted by default when the order is settled.
       */
      refundedAmount: string;
      /**
       * What the rider earned from the delivery fee.
       */
      riderFee: string;
      /**
       * grossAmount - commissionAmount.
       */
      storeNetAmount: string;
    };
    /**
     * Settlement candidates query. Pages are oldest delivery first (`deliveredAt`, then `orderId`) — settle the oldest money first.
     */
    SettlementCandidatesQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only orders delivered on/before this Asia/Kathmandu date, inclusive.
       */
      periodEnd?: string;
      /**
       * Only orders delivered on/after this Asia/Kathmandu date. Send both period bounds or neither.
       */
      periodStart?: string;
      /**
       * The store to settle.
       */
      storeId: string;
    };
    /**
     * One keyset page of candidates plus whole-filter totals.
     */
    SettlementCandidatesResponse: {
      items: Array<components["schemas"]["SettlementCandidate"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
      summary: components["schemas"]["SettlementCandidatesSummary"];
    };
    /**
     * Totals over every candidate matching the filter, not just this page.
     */
    SettlementCandidatesSummary: {
      /**
       * Sum of candidate commission amounts.
       */
      commissionAmount: string;
      /**
       * Sum of candidate gross amounts.
       */
      grossAmount: string;
      /**
       * storeNetAmount - refundedAmount over the whole filter. Signed.
       */
      netAfterRefundsAmount: string;
      /**
       * Candidates matching the filter, all pages.
       */
      orderCount: number;
      /**
       * Sum of processed refunds on the candidates.
       */
      refundedAmount: string;
      /**
       * Sum of candidate store net amounts.
       */
      storeNetAmount: string;
    };
    /**
     * One settlement with its orders.
     */
    SettlementDetail: components["schemas"]["Settlement"] & ({
      /**
       * The batched orders, oldest delivery first.
       */
      items: Array<components["schemas"]["SettlementItem"]>;
    });
    /**
     * One order inside a settlement batch, snapshot amounts.
     */
    SettlementItem: {
      /**
       * The order snapshot commission.
       */
      commissionAmount: string;
      /**
       * ISO 8601 delivery time of the order.
       */
      deliveredAt: string | null;
      /**
       * The order snapshot gross copied at batch creation.
       */
      grossAmount: string;
      id: string;
      /**
       * grossAmount - commissionAmount.
       */
      netAmount: string;
      orderId: string;
      /**
       * The order’s human number.
       */
      orderNumber: string;
      /**
       * When a failed batch released this order for re-settlement; null while the batch holds it.
       */
      releasedAt: string | null;
    };
    /**
     * One keyset page of settlements.
     */
    SettlementListResponse: {
      items: Array<components["schemas"]["Settlement"]>;
      /**
       * Cursor for the next page, or null on the last page.
       */
      nextCursor: string | null;
    };
    /**
     * One refund pending for more than 48 hours.
     */
    StalePendingRefund: {
      /**
       * Seconds the refund has waited.
       */
      ageSeconds: number;
      /**
       * Refund amount, NPR decimal string.
       */
      amount: string;
      /**
       * When the refund was queued, ISO 8601 UTC.
       */
      createdAt: string;
      orderId: string;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      refundId: string;
    };
    /**
     * Store discovery query. With a point, approved stores inside the discovery window (the greater of the store’s delivery radius and 10 km) are quoted and ordered serviceable-and-open first, then serviceable-but-closed, then unserviceable, each by distance. Without a point, every approved store is listed by rating.
     */
    StoreDiscoveryQuery: {
      /**
       * Only stores with at least one active product in this category or any of its active subcategories. An unknown or inactive category simply matches no stores.
       */
      categoryId?: string;
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. A cursor is a position in one ordering: restart the walk when the point or filters change.
       */
      cursor?: string;
      /**
       * Delivery point latitude, within Nepal (26.3 to 30.5). Send with `longitude` or not at all.
       */
      latitude?: number;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Delivery point longitude, within Nepal (80 to 88.3). Send with `latitude` or not at all.
       */
      longitude?: number;
      /**
       * Case-insensitive substring match over the English name, Nepali name and slug. `%` and `_` are literal characters, not wildcards.
       */
      query?: string;
    };
    /**
     * Why `serviceable` is false: beyond the delivery radius, no fee tier (and no covering zone) prices the distance, or the store is closed. Geography/config reasons win over `store_closed`; `openNow` always says which.
     */
    StoreDiscoveryReason: "out_of_range" | "no_fee_tier" | "store_closed";
    /**
     * A store’s weekly hours grid.
     */
    StoreHoursResponse: {
      /**
       * False when no hours are stored: the store then counts as open whenever it is switched on. `days` is still the full week grid.
       */
      configured: boolean;
      days: Array<{
        dayOfWeek: number;
        intervals: Array<{
          closeTime: string;
          openTime: string;
        }>;
      }>;
      /**
       * `store_is_open_now()`: approved, switched on, and inside today’s hours.
       */
      openNow: boolean;
      storeId: string;
      /**
       * The timezone the times are local to.
       */
      timezone: string;
    };
    /**
     * Stores the caller owns or staffs, newest first.
     */
    StoreListResponse: Array<components["schemas"]["StoreResponse"]>;
    /**
     * How the caller relates to this store.
     */
    StoreMyRole: "owner" | "manager" | "staff" | "admin";
    /**
     * Store offer list query (public, or management with the flag).
     */
    StoreOfferListQuery: {
      /**
       * Management view only: only this approval state.
       */
      approval?: "pending" | "approved" | "rejected";
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. Restart the walk when the audience or filters change.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Management view: every offer of this store in every approval state, full shape, newest first. Requires a signed-in caller with store access (owner, staff or admin); anonymous is 401, anyone else 404. Omit/false is the public list (approved, active, in-window, soonest-ending first, platform offers included).
       */
      management?: "true" | "false";
    };
    /**
     * One keyset page of store offers. Items are `PublicOffer` in the public view and `OfferResponse` with `management=true` — the flag the client sent decides.
     */
    StoreOfferListResponse: {
      items: Array<components["schemas"]["PublicOffer"] | components["schemas"]["OfferResponse"]>;
      nextCursor: string | null;
    };
    /**
     * One of the store’s orders in full: snapshot lines with weighed quantities, money breakdown, customer contact, delivery snapshot, status history with actors and refunds. Every store operation (accept/reject/preparing/ready/weigh) answers this shape as decided. The delivery code is never returned — only its HMAC is stored and the store has no use for the secret.
     */
    StoreOrderDetail: {
      acceptedAt: string | null;
      /**
       * Why the order was cancelled or rejected; null otherwise.
       */
      cancellationReason: string | null;
      /**
       * When cancelled or rejected, or null.
       */
      cancelledAt: string | null;
      /**
       * Who cancelled or rejected, or null.
       */
      cancelledBy: string | null;
      /**
       * The ordering account.
       */
      customerId: string;
      /**
       * The account’s current name.
       */
      customerName: string;
      /**
       * The account’s current phone, in full: the store may need to call about a substitution or a short item. The delivery snapshot’s recipient phone rides `delivery` and may differ.
       */
      customerPhone: string;
      deliveredAt: string | null;
      delivery: components["schemas"]["OrderDelivery"];
      /**
       * Delivery fee waived, NPR decimal string.
       */
      deliveryDiscount: string;
      /**
       * Delivery fee the DB derived, NPR decimal string.
       */
      deliveryFee: string;
      /**
       * Goods discount from the applied offer, NPR decimal string.
       */
      discount: string;
      id: string;
      /**
       * Snapshot lines, name-ordered. `quantityFulfilled` is null until the line is weighed during `preparing`; every line must be weighed before the order can be marked ready.
       */
      items: Array<components["schemas"]["OrderDetailItem"]>;
      /**
       * The applied offer’s code; null for none or an auto-applied sale.
       */
      offerCode: string | null;
      /**
       * The applied offer, or null.
       */
      offerId: string | null;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      /**
       * NPR decimal string; `"0.00"` in the pilot.
       */
      packagingFee: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      paymentSummary: components["schemas"]["OrderPaymentSummary"];
      pickedUpAt: string | null;
      /**
       * When the order was placed, ISO 8601 UTC.
       */
      placedAt: string;
      readyAt: string | null;
      /**
       * Refunds against the order, oldest first.
       */
      refunds: Array<components["schemas"]["OrderRefund"]>;
      /**
       * Scheduled delivery, ISO 8601 UTC, or null.
       */
      scheduledFor: string | null;
      status: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      /**
       * Every transition with its actor, oldest first.
       */
      statusHistory: Array<components["schemas"]["StoreOrderStatusHistoryEntry"]>;
      storeId: string;
      /**
       * Sum of the rounded line totals, NPR decimal string.
       */
      subtotal: string;
      /**
       * NPR decimal string; `"0.00"` in the pilot.
       */
      taxTotal: string;
      /**
       * `subtotal - discount + deliveryFee - deliveryDiscount + taxTotal + packagingFee`. Follows the weighed quantities once packing starts.
       */
      total: string;
      /**
       * When weighing last changed the total, ISO 8601 UTC, or null.
       */
      totalAdjustedAt: string | null;
      /**
       * Last change to the order row, ISO 8601 UTC — a polling client’s version.
       */
      updatedAt: string;
    };
    /**
     * One `order_status_history` transition with its actor, oldest first on the detail. The customer detail withholds the actor; the store detail keeps it for accountability.
     */
    StoreOrderStatusHistoryEntry: {
      /**
       * When the transition happened, ISO 8601 UTC.
       */
      at: string;
      /**
       * The acting user (customer, store staff, admin), or null for a job.
       */
      changedBy: string | null;
      /**
       * Null on the placement entry.
       */
      fromStatus: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled" | null;
      toStatus: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
    };
    /**
     * One order in the store queue, as a triage card.
     */
    StoreOrderSummary: {
      id: string;
      /**
       * Snapshot lines on the order.
       */
      itemCount: number;
      /**
       * The human order number, as a decimal string.
       */
      orderNumber: string;
      paymentMethod: "cod" | "esewa" | "khalti" | "wallet";
      /**
       * An unpaid online order cannot be accepted (`ORDER_NOT_PAYABLE`).
       */
      paymentStatus: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
      /**
       * When the order was placed, ISO 8601 UTC.
       */
      placedAt: string;
      /**
       * Delivery recipient from the placement snapshot. The phone is on the detail.
       */
      recipientName: string;
      /**
       * The scheduled delivery time, ISO 8601 UTC, or null.
       */
      scheduledFor: string | null;
      status: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      /**
       * Current order total, NPR decimal string.
       */
      total: string;
    };
    /**
     * Store order queue query: pending-priority, oldest first.
     */
    StoreOrdersQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only orders in this status. Omit for the whole queue: `pending` first (oldest first — the decision queue), then every other status oldest first.
       */
      status?: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
    };
    /**
     * One keyset page of the store queue, pending-priority oldest first.
     */
    StoreOrdersResponse: {
      items: Array<components["schemas"]["StoreOrderSummary"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One store as its owner, staff or an admin sees it. The public store profile is discovery by slug (T4.01); this shape is not public.
     */
    StoreResponse: {
      addressText: string;
      addressTextNe: string | null;
      /**
       * ISO 8601 timestamp of that approval; null while never approved.
       */
      approvedAt: string | null;
      /**
       * Admin who last approved/reinstated/reopened the store; null while never approved.
       */
      approvedBy: string | null;
      avgPrepMinutes: number;
      /**
       * System default-image slug for the banner, when it is a system default.
       */
      bannerDefaultImage: string | null;
      bannerFileKey: string | null;
      /**
       * Public URL of the banner, when one is set.
       */
      bannerUrl: string | null;
      /**
       * Decimal string percentage.
       */
      commissionRate: string;
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      descriptionEn: string | null;
      descriptionNe: string | null;
      district: string | null;
      email: string | null;
      /**
       * Decimal string, NPR.
       */
      freeDeliveryAbove: string | null;
      id: string;
      isOpen: boolean;
      latitude: number;
      /**
       * System default-image slug for the logo, when it is a system default.
       */
      logoDefaultImage: string | null;
      /**
       * Storage key of the attached logo upload, when one is attached.
       */
      logoFileKey: string | null;
      /**
       * Public URL of the logo, when one is set.
       */
      logoUrl: string | null;
      longitude: number;
      maxDeliveryDistanceM: number;
      /**
       * Decimal string, NPR.
       */
      minOrderAmount: string;
      municipality: string | null;
      myRole: components["schemas"]["StoreMyRole"];
      nameEn: string;
      nameNe: string;
      ownerId: string;
      /**
       * Normalized to E.164.
       */
      phone: string;
      /**
       * Decimal string, 0–5.
       */
      ratingAvg: string;
      ratingCount: number;
      registrationNumber: string | null;
      slug: string;
      status: "pending" | "approved" | "suspended" | "closed";
      timezone: string;
      /**
       * ISO 8601 timestamp.
       */
      updatedAt: string;
      wardNo: number | null;
    };
    /**
     * One keyset page of a store’s public reviews, newest first.
     */
    StoreReviewsResponse: {
      items: Array<components["schemas"]["PublicReview"]>;
      /**
       * Cursor for the next page, or null when the walk is finished.
       */
      nextCursor: string | null;
    };
    /**
     * One day of store sales. Every day in the range is present, zero-filled, oldest first.
     */
    StoreSalesDay: {
      /**
       * The Kathmandu day, `YYYY-MM-DD`.
       */
      date: string;
      /**
       * Orders delivered that day, whenever placed.
       */
      deliveredOrders: number;
      /**
       * Orders placed at the store that day.
       */
      ordersPlaced: number;
      /**
       * Settlement gross (goods after store-funded discount, plus packaging; delivery fee and tax excluded) of orders delivered that day. NPR decimal string.
       */
      revenue: string;
    };
    /**
     * One store’s sales report for a Kathmandu date range. Owner, manager and plain staff may read it; it carries no commission or settlement-net figures.
     */
    StoreSalesReport: {
      daily: Array<components["schemas"]["StoreSalesDay"]>;
      /**
       * Resolved first day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      from: string;
      storeId: string;
      timezone: "Asia/Kathmandu";
      /**
       * Resolved last day, `YYYY-MM-DD` Asia/Kathmandu.
       */
      to: string;
      /**
       * At most 10, by delivered line revenue descending.
       */
      topProducts: Array<components["schemas"]["StoreTopProduct"]>;
      /**
       * Range totals over the daily rows.
       */
      totals: {
        deliveredOrders: number;
        ordersPlaced: number;
        /**
         * Settlement gross delivered in range. NPR decimal string.
         */
        revenue: string;
      };
    };
    /**
     * Store settlement list query. Pages are newest first (`createdAt`, then `id`). Owner and manager only; plain staff answer 403.
     */
    StoreSettlementListQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
      /**
       * Only settlements in this status.
       */
      status?: "pending" | "processing" | "paid" | "failed";
    };
    /**
     * Staff of the store, oldest first.
     */
    StoreStaffListResponse: Array<components["schemas"]["StoreStaffResponse"]>;
    /**
     * One staff member of a store.
     */
    StoreStaffResponse: {
      /**
       * ISO 8601 timestamp the staff row was created.
       */
      createdAt: string;
      fullName: string;
      /**
       * E.164. Shown to the owner/manager who provisioned them.
       */
      phone: string;
      role: "manager" | "staff";
      /**
       * On create only: true when a new account was provisioned, false on reuse.
       */
      userCreated?: boolean;
      userId: string;
      userStatus: "pending_verification" | "active" | "suspended" | "deleted";
    };
    /**
     * Store lifecycle status, decided by admins (T3.10).
     */
    StoreStatus: "pending" | "approved" | "suspended" | "closed";
    /**
     * One of the store’s top products by delivered line revenue in range.
     */
    StoreTopProduct: {
      /**
       * Delivered orders containing the variant.
       */
      orders: number;
      /**
       * Product name snapshot at sale time.
       */
      productNameEn: string;
      /**
       * Product name snapshot at sale time.
       */
      productNameNe: string;
      /**
       * Fulfilled quantity summed over delivered lines, decimal string.
       */
      quantity: string;
      /**
       * Sum of delivered line totals. Order-level discount and packaging are not allocated into lines. NPR decimal string.
       */
      revenue: string;
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      variantId: string;
      /**
       * Variant name snapshot at sale time.
       */
      variantNameEn: string;
      /**
       * Variant name snapshot at sale time.
       */
      variantNameNe: string;
    };
    /**
     * How to reach support, readable before authenticating.
     */
    SupportInfo: {
      /**
       * Published support number (E.164) from the `support_phone` platform setting, or "" when none is configured — clients hide the call action then. The same value `GET /app/config` publishes.
       */
      supportPhone: string;
    };
    /**
     * Suspend an `approved` store, forcing `isOpen` false in the same statement. A suspended store disappears from public discovery, the shelf and delivery quotes. Suspending from any other status is 409 `STORE_STATUS_CONFLICT` (a pending application is closed, not suspended). `reason` is required.
     */
    SuspendStoreBody: {
      /**
       * Why the change is being made. Recorded verbatim in the audit log, so it must not contain secrets.
       */
      reason: string;
    };
    /**
     * One rider in the Temporary Deleted section, with live permanent blockers.
     */
    TemporaryDeletedRiderItem: {
      /**
       * What currently blocks PERMANENT delete, computed live. Empty means permanent delete would succeed right now.
       */
      blockers: Array<"open_customer_orders" | "open_store_orders" | "active_delivery" | "reserved_package" | "rider_online" | "unpaid_earnings" | "open_payout" | "cod_outstanding" | "unsettled_settlement" | "wallet_balance" | "pending_refund" | "open_return" | "pending_payment">;
      /**
       * The rider user id.
       */
      id: string;
      /**
       * Masked to the last four digits.
       */
      phoneMasked: string;
      /**
       * Alias of `temporaryDeletedReason`, for list renderers.
       */
      reason: string;
      riderName: string;
      temporaryDeletedAt: string;
      /**
       * The admin who temporary-deleted them.
       */
      temporaryDeletedBy: string;
      temporaryDeletedReason: string;
    };
    /**
     * The Temporary Deleted section, newest first (at most 100).
     */
    TemporaryDeletedRiderListResponse: {
      items: Array<components["schemas"]["TemporaryDeletedRiderItem"]>;
    };
    /**
     * A fresh token pair. The previous refresh token is now revoked.
     */
    TokenPairResponse: {
      /**
       * Bearer access token. Short-lived; see `expiresIn`.
       */
      accessToken: string;
      /**
       * Access-token lifetime in seconds.
       */
      expiresIn: number;
      /**
       * Opaque refresh token. Rotates on every use; store the newest one.
       */
      refreshToken: string;
    };
    /**
     * Confirm TOTP enrollment. The spec table lists only `code`; `enrollToken` is required in the no-session flow because otherwise the request names no account.
     */
    TotpEnrollConfirmBody: {
      /**
       * The six-digit code from the authenticator app, proving the secret was stored.
       */
      code: string;
      /**
       * The same enrollment token used to start. Omit it when confirming with an existing session.
       */
      enrollToken?: string;
    };
    /**
     * Enrollment confirmed and a session issued in cookies. Store the recovery codes somewhere safe; they cannot be shown again.
     */
    TotpEnrollConfirmResponse: {
      expiresIn: number;
      /**
       * Ten single-use recovery codes, shown once. Only HMAC hashes are stored.
       */
      recoveryCodes: Array<string>;
      user: components["schemas"]["ConsoleAuthUser"];
    };
    /**
     * Start (or restart) TOTP enrollment. Returns the secret exactly once. Rotating an enabled factor additionally requires `password` plus `code` or `recoveryCode` for the current factor.
     */
    TotpEnrollStartBody: {
      /**
       * Required only when rotating an already-enabled factor: a current code from the existing authenticator. Exactly one of `code` / `recoveryCode`. Omit for first-time enrollment.
       */
      code?: string;
      /**
       * The token from a login that answered `mfaEnrollmentRequired`. Omit it when calling with an existing session (cookie or bearer).
       */
      enrollToken?: string;
      /**
       * Required only when rotating an already-enabled factor: the account password, re-proved so a stolen session alone cannot replace MFA. Omit for first-time enrollment.
       */
      password?: string;
      /**
       * Rotation alternative to `code`: one unused recovery code from the existing enrollment. It is consumed. Exactly one of `code` / `recoveryCode`.
       */
      recoveryCode?: string;
    };
    /**
     * A fresh, unconfirmed TOTP secret. Confirm with a code to enable it.
     */
    TotpEnrollStartResponse: {
      /**
       * `otpauth://` URI to render as a QR code for the authenticator app.
       */
      otpauthUri: string;
      /**
       * The same secret in base32, for manual entry. Shown once; the server stores it encrypted and never returns it again.
       */
      secretBase32: string;
    };
    /**
     * The inbox badge count.
     */
    UnreadCountResponse: {
      /**
       * Exact count of the caller’s unread inbox notifications.
       */
      unreadCount: number;
    };
    /**
     * Unregister this device. Only the caller’s own registration is removed; a token belonging to another user, or to nobody, is the same 204, so the answer never reveals whether a token is registered or to whom.
     */
    UnregisterDeviceBody: {
      /**
       * The provider-issued push token for this device installation. 1–4096 characters, no whitespace or control characters. It is treated as a secret: it is never echoed back or logged.
       */
      pushToken: string;
    };
    /**
     * Partial address update. At least one field is required; `latitude` and `longitude` must be sent together. Optional text fields accept `null` to clear them.
     */
    UpdateAddressBody: {
      addressText?: string;
      district?: string | null;
      /**
       * `true` makes this the default. `false` on the current default promotes the most recently created other address; the only saved address cannot stop being the default (422).
       */
      isDefault?: boolean;
      label?: string | null;
      landmark?: string | null;
      /**
       * Latitude, within Nepal (26.3 to 30.5).
       */
      latitude?: number;
      /**
       * Longitude, within Nepal (80 to 88.3).
       */
      longitude?: number;
      municipality?: string | null;
      recipientName?: string | null;
      /**
       * Recipient’s Nepali mobile number, in any accepted spelling; stored normalized to E.164. `null` clears it.
       */
      recipientPhone?: string | null;
      tole?: string | null;
      /**
       * Ward number, 1–35. `null` clears it.
       */
      wardNo?: number | null;
    };
    /**
     * Partial banner update (admin only). At least one field is required. The link pair and window are judged on the merged banner, so patching one half against an incompatible stored half is 422. `startsAt`/`endsAt: null` clears that bound; the image can be replaced but not cleared.
     */
    UpdateBannerBody: {
      /**
       * ISO 8601 instant the banner stops showing (exclusive), or `null`/omitted for no end bound. Must be after `startsAt` when both are set (422 `banner_window_invalid`). On PATCH, `null` clears the bound.
       */
      endsAt?: string | null;
      /**
       * Id of the caller's own confirmed `banner_image` upload (T3.02). Another user's, an unconfirmed or a wrong-purpose upload is 422 (`not_owned_confirmed_upload`).
       */
      imageUploadId?: string;
      /**
       * Default true. An inactive banner is absent from the public list whatever its window says, but visible to admins.
       */
      isActive?: boolean;
      /**
       * The link destination, judged with `linkType`: omitted/`null` for `none` (a target beside `none` is 422), the target row’s UUID for entity types (a missing target is 422 `link_target_not_found`), an https URL for `url` (anything else — `http:`, `javascript:`, credentials in the URL — is 422 `link_url_invalid`).
       */
      linkTarget?: string | null;
      /**
       * What tapping the banner opens: nothing (`none`, the default), a `product`/`category`/`store`/`offer` by id, or an external https `url`. Mirrors the `banners.link_type` CHECK.
       */
      linkType?: "none" | "product" | "category" | "store" | "offer" | "url";
      /**
       * Carousel order (then creation time, then `id`). Omit on create to append after the current banners. Negative values pin ahead of the default order.
       */
      sortOrder?: number;
      /**
       * ISO 8601 instant the banner starts showing (inclusive), or `null`/omitted for no start bound. On PATCH, `null` clears the bound.
       */
      startsAt?: string | null;
      titleEn?: string;
      titleNe?: string;
    };
    /**
     * Partial batch update; at least one field is required. Rules are checked on the merged state, so lowering `quantity` below the stored `remainingQty`, or moving `expiryDate` before the stored `harvestDate`, is 422 even though the body alone looks fine. A no-op PATCH writes nothing and audits nothing.
     */
    UpdateBatchBody: {
      /**
       * The supplier’s lot/batch code, when the delivery carries one. Free text, not unique. `null` clears it.
       */
      batchNumber?: string | null;
      /**
       * Cost per one `baseUnit`, NPR decimal string, zero or more, or `null` when unknown. Never public.
       */
      costPrice?: string | null;
      /**
       * Expiry calendar date, `YYYY-MM-DD`, or `null` for no recorded expiry. Must not precede `harvestDate`. An `available` batch may not already be past expiry (Kathmandu day; expiring today is fine) — record an expired delivery with `status: "expired"`. The daily expiry job flips `available` batches past this date to `expired`.
       */
      expiryDate?: string | null;
      /**
       * Harvest (or packing) calendar date, `YYYY-MM-DD`, or `null`.
       */
      harvestDate?: string | null;
      /**
       * How much arrived, in the product’s `baseUnit`, decimal string above zero (a JSON number is refused). Recording a batch does not change inventory — record a restock movement for the stock itself.
       */
      quantity?: string;
      /**
       * How much of the batch is believed left, decimal string within `0..quantity`. Defaults to `quantity` on create. Sales do not decrement it (pilot, G8) — correct it by PATCH as the batch is used. `available` requires it positive, `depleted` requires zero.
       */
      remainingQty?: string;
      /**
       * Lifecycle move: `available` → `depleted`/`expired`/`discarded`; `depleted`/`expired` → `available` (a correction — the merged remainder/expiry must then be coherent) or `discarded`. `discarded` is terminal and the batch becomes immutable. Illegal moves are 422 (`illegal_status_transition`).
       */
      status?: "available" | "depleted" | "expired" | "discarded";
      /**
       * Who supplied this batch, free text. `null` clears it.
       */
      supplierName?: string | null;
    };
    /**
     * Partial category update (admin only). At least one field is required. `parentId: null` moves the category to the root; reparenting under itself or a descendant is 422 (`category_cycle`), and the moved subtree must still fit within three levels (`category_depth_exceeded`). `imageFileKey: null` clears the image.
     */
    UpdateCategoryBody: {
      /**
       * Slug of a system default image of kind `categories` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      defaultImage?: string | null;
      /**
       * fileKey of the caller's own confirmed `category_image` upload. Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      imageFileKey?: string | null;
      isActive?: boolean;
      nameEn?: string;
      nameNe?: string;
      /**
       * Parent category id, or `null`/omitted for a root. The parent must exist; the resulting depth may not exceed three levels. On PATCH, `null` moves the category to the root and omitting the field leaves the parent unchanged; parenting a category to itself or a descendant is 422 (`category_cycle`).
       */
      parentId?: string | null;
      /**
       * URL slug: lowercase letters, digits and single hyphens, 3–80 characters. Omit to derive one from `nameEn` (a numeric suffix is added when taken); an explicit slug that is taken is 409 `SLUG_TAKEN`.
       */
      slug?: string;
      /**
       * Order among siblings (then `nameEn`, then `id`). Omit on create to append after the current siblings.
       */
      sortOrder?: number;
    };
    /**
     * Partial tier update; at least one field.
     */
    UpdateDeliveryTierBody: {
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      fee?: string;
      /**
       * This tier’s fee applies up to this distance from the store, in metres. The smallest tier covering the distance wins; two tiers may not share a threshold (422 `tier_overlap`).
       */
      upToDistanceM?: number;
    };
    /**
     * Partial zone update; at least one field. `area` replaces the polygon.
     */
    UpdateDeliveryZoneBody: {
      area?: components["schemas"]["GeoJsonPolygon"];
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      fee?: string;
      isActive?: boolean;
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      minOrderAmount?: string;
      name?: string;
    };
    /**
     * Partial offer update; at least one field is required and the merged state must satisfy every create rule (so switching to `free_delivery` also sends `discountValue: "0.00"` and `maxDiscountAmount: null`). A material change to a store offer — anything except an `isActive`-only toggle, and except a no-op — returns it to `pending` approval (a `rejected` offer resubmits the same way); platform offers stay `approved`.
     */
    UpdateOfferBody: {
      /**
       * Coupon code, 3–40 letters/digits/`-`/`_`, stored upper-cased. Globally unique across every offer (409 `COUPON_CODE_TAKEN`); `null`/omitted is an auto-applied sale with no code to present.
       */
      code?: string | null;
      descriptionEn?: string | null;
      descriptionNe?: string | null;
      /**
       * `percentage` (value is a percent), `fixed_amount` (value is NPR off the eligible subtotal) or `free_delivery` (the whole fee is waived; value must be `"0.00"`/omitted and `maxDiscountAmount` must be null — a cap cannot partially waive a fee, phase4-notes §5).
       */
      discountType?: "percentage" | "fixed_amount" | "free_delivery";
      /**
       * Decimal string: percent for `percentage` (above 0, at most 100), NPR for `fixed_amount` (above 0), `"0.00"` for `free_delivery`. Required unless the type is `free_delivery`.
       */
      discountValue?: string;
      /**
       * ISO 8601 instant the offer stops applying; must be after `startsAt`. Redemption is inclusive of this instant; the public list stops advertising at it.
       */
      endsAt?: string;
      /**
       * Only a customer’s first order qualifies. Default false.
       */
      firstOrderOnly?: boolean;
      /**
       * Who funds the discount. Store offers are always `store` (sending `platform` is 422); platform offers default to `platform` and an admin may choose `store`.
       */
      fundedBy?: "platform" | "store";
      /**
       * Default true. An inactive offer is invisible publicly and unredeemable; DELETE deactivates, PATCH `true` reactivates.
       */
      isActive?: boolean;
      /**
       * Cap on the computed discount, NPR decimal string above 0, or `null` for no cap. Refused with `free_delivery`.
       */
      maxDiscountAmount?: string | null;
      /**
       * Whole-cart subtotal the offer needs, NPR decimal string. Default `"0.00"` (no minimum). Compared pre-discount, as placement compares it.
       */
      minOrderAmount?: string;
      /**
       * ISO 8601 instant the offer starts applying (inclusive).
       */
      startsAt?: string;
      /**
       * Targeted products or categories, at most 100, one kind only, no duplicates. Empty/omitted covers every product. On PATCH the array replaces the targets wholesale (`[]` back to all products); omitting it leaves them unchanged.
       */
      targets?: Array<components["schemas"]["OfferTargetInput"]>;
      titleEn?: string;
      titleNe?: string;
      /**
       * Redemptions per customer. Default 1 (the column default); explicit `null` is unlimited. May not exceed `usageLimitTotal` when both are set.
       */
      usageLimitPerUser?: number | null;
      /**
       * Total redemptions across all customers, or `null`/omitted for unlimited. May not be set below the already-used count.
       */
      usageLimitTotal?: number | null;
    };
    /**
     * A partial map of platform-setting key to new value. Only allowlisted keys; an unknown key or a value outside its per-key schema is a 422 naming the key, and nothing is written. An empty object is a no-op success.
     */
    UpdatePlatformSettingsBody: {
      /**
       * Cash on delivery offered. False refuses COD placement (422).
       */
      cod_enabled?: boolean;
      /**
       * Language for new users / first launch.
       */
      default_language?: "en" | "ne";
      /**
       * Default % of the delivery fee a new rider keeps (0–100, ≤2 decimals).
       */
      default_rider_commission_pct?: number;
      /**
       * Default commission % copied to new stores (0–100, ≤2 decimals).
       */
      default_store_commission_pct?: number;
      /**
       * Metres from the store within which riders are offered a ready order.
       */
      dispatch_radius_m?: number;
      /**
       * Maintenance switch: published on GET /app/config and refuses new order placement (503 MAINTENANCE_MODE) while in-flight work drains.
       */
      maintenance_mode?: boolean;
      /**
       * Force-update gate per platform (dotted triples). Both platforms are required together so one cannot be reset by omission.
       */
      min_app_version?: {
        android: string;
        ios: string;
      };
      /**
       * Minutes a store has to accept a pending order before auto-cancel.
       */
      order_accept_timeout_minutes?: number;
      /**
       * Minutes a ready order may wait unassigned before operations is alerted.
       */
      stale_ready_order_alert_minutes?: number;
      /**
       * Published support number (Nepali mobile, stored E.164), or "" to clear.
       */
      support_phone?: string;
      /**
       * COD items may be packed up to this % above the ordered quantity (0–50; prepaid: 0).
       */
      weight_tolerance_pct?: number;
    };
    /**
     * Partial product update; at least one field is required. `baseUnit` is immutable and is not accepted. `isActive` toggles public visibility. Renaming onto another live product’s English name in the same store is 409 `PRODUCT_NAME_TAKEN`. `imageFileKey: null` clears the main image; `extraImageFileKeys: []` clears the extras.
     */
    UpdateProductBody: {
      /**
       * Flat display attributes (brand, grade, …): at most 32 keys, scalar values only. On PATCH the object replaces the attributes wholesale.
       */
      attributes?: Record<string, string | number | boolean | null>;
      /**
       * Category the product belongs to, or `null`/omitted for uncategorized. The category must exist and be active — including every ancestor — or the write is 422 (`category_not_found` / `category_inactive`). On PATCH, omitting the field leaves the category unchanged (even if it has since been deactivated); `null` uncategorizes.
       */
      categoryId?: string | null;
      /**
       * Slug of a system default image of kind `products` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      defaultImage?: string | null;
      descriptionEn?: string | null;
      descriptionNe?: string | null;
      /**
       * fileKeys of the caller's own confirmed `product_image` uploads, at most 8, in display order. On PATCH the array replaces the extras wholesale (`[]` clears them). Duplicates, or an extra repeating the main image, are 422 (`duplicate_image`).
       */
      extraImageFileKeys?: Array<string>;
      /**
       * fileKey of the caller's own confirmed `product_image` upload (the main image). Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      imageFileKey?: string | null;
      /**
       * Default true. An inactive product is hidden from the public list and detail; the owner, staff and admins still see it.
       */
      isActive?: boolean;
      isOrganic?: boolean;
      isPerishable?: boolean;
      /**
       * Money back for quality complaints. Default true.
       */
      isRefundable?: boolean;
      /**
       * The goods are physically picked up again on a return. Default false.
       */
      isReturnable?: boolean;
      nameEn?: string;
      nameNe?: string;
      /**
       * Where the product comes from, e.g. a district or farm name.
       */
      origin?: string | null;
      returnPolicyNoteEn?: string | null;
      returnPolicyNoteNe?: string | null;
      /**
       * Hours after delivery during which a return/refund claim is accepted. Default 24. Must be above zero while the product is returnable or refundable (the schema’s `chk_claim_window`).
       */
      returnWindowHours?: number;
      /**
       * Romanized names and aliases shoppers search by (e.g. "golbheda tamatar tomato"). Matched by the list `q` filter.
       */
      searchKeywords?: string | null;
      /**
       * Typical shelf life in days, when known.
       */
      shelfLifeDays?: number | null;
      /**
       * Shelf order within the store (then `nameEn`, then `id`). Omit on create to append after the store’s current products.
       */
      sortOrder?: number;
      storageNoteEn?: string | null;
      storageNoteNe?: string | null;
    };
    /**
     * Partial profile update. At least one field is required. The phone number and role cannot be changed here.
     */
    UpdateProfileBody: {
      /**
       * Email address. Stored lowercased and compared case-insensitively. Changing it clears email verification; send `null` to remove it.
       */
      email?: string | null;
      /**
       * 2–100 characters.
       */
      fullName?: string;
      preferredLanguage?: "en" | "ne";
    };
    /**
     * Partial rider-profile update. At least one field is required; `latitude` and `longitude` move together. Changing an identity number re-encrypts and re-hashes it (duplicates still 409). Changing identity/vehicle/license fields — or replacing a document — after KYC approval returns the profile to `pending` and forces the rider offline until re-approved; address/home changes do not. Commission and KYC status are not editable here.
     */
    UpdateRiderBody: {
      addressText?: string;
      /**
       * Citizenship number as printed on the document. Spaces and hyphens are allowed and ignored. Stored encrypted; never returned — responses carry only the masked last four digits.
       */
      citizenshipNumber?: string;
      /**
       * Home latitude, within Nepal (26.3 to 30.5).
       */
      latitude?: number;
      /**
       * Driving license expiry date, `YYYY-MM-DD`. Must be in the future (Asia/Kathmandu) at onboarding and on every change.
       */
      licenseExpiry?: string;
      /**
       * Driving license number as printed on the document. Spaces and hyphens are allowed and ignored. Stored encrypted; never returned — responses carry only the masked last four digits.
       */
      licenseNumber?: string;
      /**
       * Home longitude, within Nepal (80 to 88.3).
       */
      longitude?: number;
      /**
       * Vehicle registration number as printed on the plate. Spaces and hyphens are allowed and ignored; the canonical compact form is stored and returned. Required for every vehicle type (the schema column is NOT NULL UNIQUE) — bicycle riders enter a frame or other identifying number.
       */
      vehicleNumber?: string;
      /**
       * Vehicle the rider delivers with.
       */
      vehicleType?: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
    };
    /**
     * Edit a rider’s commission config; at least one field is required. Allowed in any KYC status, so terms can be agreed before approval. A changed value is audited by the DB trigger (`riders.update`); sending the current values is a no-op success.
     */
    UpdateRiderCommissionBody: {
      /**
       * Flat per-delivery bonus in NPR, decimal string, 0–10000.
       */
      perDeliveryBonus?: string;
      /**
       * Percentage of the net delivery fee the rider keeps, decimal string 0–100. Seeded from `default_rider_commission_pct` at onboarding; this edit is per-rider.
       */
      riderCommissionRate?: string;
    };
    /**
     * Partial store update (owner or admin; staff are read-only). At least one field is required; `latitude` and `longitude` move together. The slug may change only while the store is `pending` (an admin may always change it); `commissionRate` is admin-only. Optional fields accept `null` to clear.
     */
    UpdateStoreBody: {
      addressText?: string;
      addressTextNe?: string | null;
      /**
       * Average preparation time in minutes (default 20).
       */
      avgPrepMinutes?: number;
      /**
       * Slug of a system default image of kind `store` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      bannerDefaultImage?: string | null;
      /**
       * fileKey of the caller's own confirmed `store_banner` upload. Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      bannerFileKey?: string | null;
      /**
       * Commission percentage as a decimal string, 0–100. Admin only.
       */
      commissionRate?: string;
      descriptionEn?: string | null;
      descriptionNe?: string | null;
      district?: string | null;
      /**
       * Store contact email. `null` clears it.
       */
      email?: string | null;
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      freeDeliveryAbove?: string | null;
      /**
       * Latitude, within Nepal (26.3 to 30.5).
       */
      latitude?: number;
      /**
       * Slug of a system default image of kind `store` from `GET /default-images` (e.g. "tomato"), chosen instead of uploading a photo. Unknown slug or wrong kind is 422 (`unknown_default_image`); sending both a fileKey and a default image is 422 (`conflicting_image`). `null` clears the image on PATCH.
       */
      logoDefaultImage?: string | null;
      /**
       * fileKey of the caller's own confirmed `store_logo` upload. Another user's, an unconfirmed or a wrong-purpose key is 422. `null` clears the image on PATCH.
       */
      logoFileKey?: string | null;
      /**
       * Longitude, within Nepal (80 to 88.3).
       */
      longitude?: number;
      /**
       * Delivery radius in metres (default 5000).
       */
      maxDeliveryDistanceM?: number;
      /**
       * Money amount in NPR as a decimal string, e.g. "500.00".
       */
      minOrderAmount?: string;
      municipality?: string | null;
      nameEn?: string;
      nameNe?: string;
      /**
       * Store phone, a Nepali mobile in any accepted spelling; stored as E.164.
       */
      phone?: string;
      registrationNumber?: string | null;
      /**
       * URL slug: lowercase letters, digits and single hyphens, 3–80 characters. Omit to derive one from `nameEn` (a numeric suffix is added when taken); an explicit slug that is taken is 409 `SLUG_TAKEN`.
       */
      slug?: string;
      /**
       * Ward number, 1–35. `null` clears it.
       */
      wardNo?: number | null;
    };
    /**
     * Set the store’s commission percentage (decimal string, 0–100, the column CHECK). Allowed in any status, so a rate can be agreed before approval. A changed rate is audited by the DB trigger (`stores.update`); sending the current rate is a no-op success.
     */
    UpdateStoreCommissionBody: {
      /**
       * Commission percentage as a decimal string, 0–100. Admin only.
       */
      commissionRate: string;
    };
    /**
     * Change a staff member’s store-level role (owner only).
     */
    UpdateStoreStaffBody: {
      role: "manager" | "staff";
    };
    /**
     * Set one product’s low-stock threshold. Nothing else is accepted.
     */
    UpdateThresholdBody: {
      /**
       * Low-stock alert threshold in the product’s `baseUnit`, decimal string, zero or more. `"0.000"` disables the alert. This is the only inventory field a PATCH may touch — quantities change only through movements.
       */
      lowStockThreshold: string;
    };
    /**
     * Partial variant update; at least one field is required. Rules are checked on the merged state, so raising `price` above the stored `mrp` (or flipping `allowFractional` off over fractional quantities) is 422 even though the body alone looks fine. Renaming/re-SKU-ing onto a sibling variant is 409. Price, mrp and `isActive` changes are audited by the database trigger.
     */
    UpdateVariantBody: {
      /**
       * May be ordered in fractions of the sold unit (0.5 kg). Default false: whole units only, so `minOrderQty`, `qtyStep` and `maxOrderQty` must then be whole numbers (422 `whole_only`). `baseQty` may still be fractional (a 500 g pack).
       */
      allowFractional?: boolean;
      /**
       * Barcode (EAN/UPC/internal code). Not unique — the same barcode may appear on other variants and in other stores. `null` clears it.
       */
      barcode?: string | null;
      /**
       * Stock consumed per one sold unit, in the product’s `baseUnit` (a 500 g pack of a kg-stocked product is `"0.500"`). Decimal string, above zero. When `unit` differs from `baseUnit` inside one family (g of kg stock, dozen of piece stock) this must be the exact conversion or the write is 422.
       */
      baseQty?: string;
      /**
       * Default true. An inactive variant is hidden from the public list and detail; the owner, staff and admins still see it. DELETE deactivates; PATCH `isActive: true` reactivates.
       */
      isActive?: boolean;
      /**
       * Largest orderable quantity, in sold units, or `null` for no cap. Must be at least `minOrderQty` (422 `max_below_min`).
       */
      maxOrderQty?: string | null;
      /**
       * Smallest orderable quantity, in sold units. Decimal string above zero; must be a multiple of `qtyStep`. Default `"1.000"`.
       */
      minOrderQty?: string;
      /**
       * Maximum retail price per sold unit, NPR decimal string, or `null`. Must be at least `price` (422 `mrp_below_price`).
       */
      mrp?: string | null;
      nameEn?: string;
      nameNe?: string;
      /**
       * Price per one sold unit, NPR as a decimal string. Above zero; a JSON number is refused (floats never carry money).
       */
      price?: string;
      /**
       * Order quantities are multiples of this, in sold units. Decimal string above zero. Default `"1.000"`.
       */
      qtyStep?: string;
      /**
       * Store SKU code, unique within this product (409 `VARIANT_SKU_TAKEN`); the same SKU on another product is fine. `null` clears it.
       */
      sku?: string | null;
      /**
       * What the customer buys (kg, pack, dozen…). Must be compatible with the product’s `baseUnit`: mass {kg, g} (plus bunch/pack), count {piece, dozen}, litre, bunch; `pack` draws on any stock, and pack-stocked products sell only as packs. Incompatible is 422 (`unit_incompatible_with_base_unit`).
       */
      unit?: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * Shipping/packing weight of one sold unit in grams, when known.
       */
      weightGrams?: number | null;
    };
    /**
     * The raw bytes were stored. Call confirm next.
     */
    UploadContentResponse: {
      sizeBytes: number;
      /**
       * Bytes received; the upload is still pending until confirm verifies them.
       */
      status: "pending";
      uploadId: string;
    };
    /**
     * One upload grant and its state. Only its owner (or an admin download) sees it.
     */
    UploadResponse: {
      confirmedAt: string | null;
      /**
       * The declared content type. Images accept image/jpeg, image/png and image/webp; rider_document also accepts application/pdf. The bytes are magic-byte checked against this declaration at confirm.
       */
      contentType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
      createdAt: string;
      expiresAt: string;
      fileKey: string;
      /**
       * Public URL of the confirmed file, for public purposes only. Always null for rider_document and return_photo, and null while pending.
       */
      publicUrl: string | null;
      /**
       * What the file is for. store_logo, store_banner, product_image, category_image and banner_image are public imagery; rider_document and return_photo are private and never receive a public URL.
       */
      purpose: "store_logo" | "store_banner" | "product_image" | "category_image" | "banner_image" | "rider_document" | "return_photo";
      sizeBytes: number;
      /**
       * pending: grant issued, bytes not yet confirmed. confirmed: bytes verified, fileKey may be attached. expired: the one-hour upload window closed before confirm; create a new upload.
       */
      status: "pending" | "confirmed" | "expired";
      uploadId: string;
    };
    /**
     * One field that failed validation.
     */
    ValidationFieldError: {
      /**
       * Dotted path of the offending field, e.g. "address.latitude".
       */
      field: string;
      /**
       * Which rule failed, e.g. "too_small". Never the submitted value.
       */
      rule: string;
    };
    /**
     * Variant list query.
     */
    VariantListQuery: {
      /**
       * Management view: also list inactive variants. Requires a signed-in caller with access to the store (owner, staff or admin); anonymous is 401, anyone else 404.
       */
      includeInactive?: "true" | "false";
    };
    /**
     * All variants of the product in creation order. Publicly: active variants of an active product of an approved store only.
     */
    VariantListResponse: {
      items: Array<components["schemas"]["VariantResponse"]>;
    };
    /**
     * One sellable variant. Money and quantities are decimal strings, never JSON numbers.
     */
    VariantResponse: {
      allowFractional: boolean;
      barcode: string | null;
      /**
       * Stock per sold unit in the product’s baseUnit, decimal string (3dp).
       */
      baseQty: string;
      /**
       * ISO 8601 timestamp.
       */
      createdAt: string;
      id: string;
      isActive: boolean;
      /**
       * Decimal string (3dp), in sold units.
       */
      maxOrderQty: string | null;
      /**
       * Decimal string (3dp), in sold units.
       */
      minOrderQty: string;
      /**
       * NPR maximum retail price, decimal string (2dp).
       */
      mrp: string | null;
      nameEn: string;
      nameNe: string;
      /**
       * NPR price per sold unit, decimal string (2dp).
       */
      price: string;
      productId: string;
      /**
       * Decimal string (3dp), in sold units.
       */
      qtyStep: string;
      sku: string | null;
      unit: "kg" | "g" | "piece" | "dozen" | "bunch" | "litre" | "pack";
      /**
       * ISO 8601 timestamp.
       */
      updatedAt: string;
      weightGrams: number | null;
    };
    /**
     * Verify the delivery code. Only after pickup. A wrong code is 422 `DELIVERY_CODE_INVALID` and spends one of the order’s attempts; exhausting them locks verification (429 `DELIVERY_CODE_LOCKED`). Re-verifying an already-verified order is an idempotent success.
     */
    VerifyDeliveryCodeBody: {
      /**
       * The 4-digit handover code the customer reads out at the door. Compared against the stored HMAC; never stored, returned or logged.
       */
      code: string;
    };
    /**
     * One wallet whose balance disagrees with its ledger sum.
     */
    WalletBalanceMismatch: {
      /**
       * Null when ledger rows exist with no wallet row.
       */
      balance: string | null;
      /**
       * Balance minus ledger sum, signed NPR decimal string.
       */
      difference: string;
      /**
       * Sum of the wallet ledger, signed NPR decimal string.
       */
      ledgerSum: string;
      userId: string;
    };
    /**
     * One wallet ledger entry.
     */
    WalletLedgerEntry: {
      /**
       * Signed NPR decimal string: credits positive, debits negative.
       */
      amount: string;
      /**
       * The wallet balance immediately after this entry — the ledger sum up to and including it, NPR decimal string.
       */
      balanceAfter: string;
      /**
       * When the entry was written, ISO 8601 UTC.
       */
      createdAt: string;
      /**
       * Ledger entry id (a string: the key is a 64-bit serial).
       */
      id: string;
      /**
       * The order this entry paid for or refunded, or null.
       */
      orderId: string | null;
      /**
       * The `wallet_topup` payment that funded this credit, or null for entries no payment funded.
       */
      paymentId: string | null;
      /**
       * `topup` credit, `order_payment` debit, `refund`/`store_credit` credit, `payout` or `adjustment`.
       */
      reason: "topup" | "order_payment" | "refund" | "store_credit" | "payout" | "adjustment";
    };
    /**
     * Wallet ledger entries created in the range for one reason — `topup` credits, `order_payment` debits, `refund`/`store_credit` credits are visible separately, never netted away.
     */
    WalletMovementAggregate: {
      count: number;
      /**
       * Sum of positive ledger entries, NPR decimal string.
       */
      credits: string;
      /**
       * Sum of negative ledger entries as a positive amount, NPR decimal string.
       */
      debits: string;
      /**
       * Credits minus debits, signed NPR decimal string.
       */
      net: string;
      reason: "topup" | "order_payment" | "refund" | "store_credit" | "payout" | "adjustment";
    };
    /**
     * Wallet read query: the ledger page to return, newest first.
     */
    WalletQuery: {
      /**
       * Opaque keyset cursor from a previous response’s `ledger.nextCursor`. Omit for the first page; never construct one.
       */
      cursor?: string;
      /**
       * Ledger page size, default 20, clamped to 1–100.
       */
      limit?: number | null;
    };
    /**
     * The caller’s wallet balance and ledger page.
     */
    WalletResponse: {
      /**
       * Current balance, NPR decimal string. `0.00` before the first ledger entry — the wallet row is created lazily by the ledger.
       */
      balance: string;
      /**
       * The wallet currency. Always NPR.
       */
      currency: "NPR";
      /**
       * One keyset page of the ledger.
       */
      ledger: {
        /**
         * Ledger entries, newest first.
         */
        items: Array<components["schemas"]["WalletLedgerEntry"]>;
        /**
         * Cursor for the next (older) page, or null when the walk is finished.
         */
        nextCursor: string | null;
      };
    };
    /**
     * One wallet top-up attempt.
     */
    WalletTopup: {
      /**
       * The top-up amount, NPR decimal string.
       */
      amount: string;
      /**
       * When the attempt was created, ISO 8601 UTC.
       */
      createdAt: string;
      id: string;
      method: "esewa" | "khalti";
      /**
       * When the provider payment was confirmed, ISO 8601 UTC, or null.
       */
      paidAt: string | null;
      /**
       * The provider name — the same as `method`.
       */
      provider: string;
      purpose: "wallet_topup";
      redirect: components["schemas"]["PaymentRedirect"] & Record<string, unknown> | null;
      /**
       * `pending` awaiting the provider, `paid` once the verified callback credited the wallet, or `failed`.
       */
      status: "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
    };
    /**
     * A wallet top-up request. Send with a required `Idempotency-Key` header.
     */
    WalletTopupRequest: {
      /**
       * How much to add, NPR decimal string, between `10.00` and `100000.00` per top-up. The wallet is credited only when the provider callback verifies this exact amount.
       */
      amount: string;
      /**
       * The provider to pay through. Until the provider adapters go live (T11.05) initiation answers 501 `NOT_IMPLEMENTED` and nothing is recorded.
       */
      method: "esewa" | "khalti";
    };
    /**
     * The signed-in customer.
     */
    WebAuthUser: {
      /**
       * The account email, or null when none is set.
       */
      email: string | null;
      fullName: string;
      id: string;
      /**
       * Masked, e.g. `+977********678`. The full number is never returned here.
       */
      phone: string;
      preferredLanguage: "en" | "ne";
      /**
       * Always `customer`: this surface serves no other role.
       */
      role: "customer";
      status: "pending_verification" | "active" | "suspended" | "deleted";
    };
    /**
     * No fields.
     */
    WebEmptyBody: Record<string, never>;
    /**
     * Exchange a one-time code for a customer web session (cookies).
     */
    WebOtpVerifyBody: {
      /**
       * Channel the code was sent on.
       */
      channel?: "email" | "sms" | "whatsapp";
      /**
       * The six-digit code that was sent.
       */
      code: string;
      /**
       * Email address. Required at signup; the code is sent here.
       */
      email?: string;
      /**
       * Optional for `signup` (defaults to ""); rejected for `login`.
       */
      fullName?: string;
      /**
       * Single Email-or-phone identifier the code was sent to. Signup codes go to email only, so at signup this is the email (with `phone` also required); a phone identifier is the dormant WhatsApp login path.
       */
      identifier?: string;
      /**
       * Mobile number. Required at signup (stored format-validated, unverified — the code goes to the email).
       */
      phone?: string;
      /**
       * Signup only. Defaults to Nepali (`ne`), the database default.
       */
      preferredLanguage?: "en" | "ne";
      /**
       * `signup` creates a customer account; `login` signs an existing customer in. The code must have been requested for the same purpose via `POST /auth/otp/request`.
       */
      purpose: "signup" | "login";
    };
    /**
     * A session was issued in cookies; this is who it belongs to.
     */
    WebSessionResponse: {
      /**
       * Access-cookie lifetime in seconds. Refresh before it lapses.
       */
      expiresIn: number;
      user: components["schemas"]["WebAuthUser"];
    };
    /**
     * Weigh one line of a preparing order.
     */
    WeighOrderItemRequest: {
      /**
       * Actually weighed/packed quantity in sold units, decimal string (never a JSON number), `"0"` for a line that could not be packed at all. Only during `preparing`. Over the ordered quantity: COD allows the `weight_tolerance_pct` platform setting (seeded 5%) and the total follows; prepaid allows no excess at all (`WEIGHT_TOLERANCE_EXCEEDED`). Under is always allowed and the total drops — a prepaid difference is queued as a refund when the order is marked ready.
       */
      quantityFulfilled: string;
    };
  };
}

export interface operations {
  /**
   * Accept a dispatch offer
   *
   * Rider role only. Accepting assigns the order to the caller, marks them busy and cancels the other open offers, atomically. The loser of an accept race, an expired offer and an already-decided offer are the one 409 `ASSIGNMENT_NOT_AVAILABLE` (params name the status); drop the card. Re-accepting your own live assignment is an idempotent success. Another rider’s assignment is 404. No body. Cookie-authenticated callers must send the CSRF header.
   */
  acceptRiderAssignment: {
    parameters: {
      path: {
        /**
         * The assignment (offer) id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Accepted; the order is `rider_assigned`.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAssignment"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is no longer approved.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such assignment for this rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ASSIGNMENT_NOT_AVAILABLE`: the offer expired, was decided, or another rider took the order.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Accept a pending order
   *
   * Accepts a `pending` order. Any staff of the store may accept — orders are operations, not configuration. An unpaid online order cannot be accepted: 409 `ORDER_NOT_PAYABLE` until its payment is confirmed (COD accepts unpaid; the cash comes at the door). Accepting from any other status, a repeat included, is 409 `INVALID_ORDER_STATE`. Answers the order detail as accepted. Cookie-authenticated callers must send the CSRF header.
   */
  acceptStoreOrder: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The order id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The order detail as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOrderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller, or no such order at this store (another store’s order is the same).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE` (the order is not `pending`) or `ORDER_NOT_PAYABLE` (online payment not confirmed). Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Add or increment a cart line
   *
   * Creates the active cart for the store if needed and adds the variant, **incrementing** its line when already present; the merged quantity is validated against min/max/step and current stock (validated, not reserved). The first add snapshots `unitPriceAtAdd`; increments keep it. At most 100 distinct lines. Answers 200 with the whole cart whether the cart, the line, or neither was created. A live variant of another store is 422; an inactive variant/product or unapproved store is 404. Cookie-authenticated callers must send the CSRF header.
   */
  addCartItem: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["AddCartItem"];
      };
    };
    responses: {
      /**
       * The whole cart envelope as it now stands.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CartResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live store, or no live variant (inactive, deleted-product and unapproved-store variants included).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `OUT_OF_STOCK`: the resulting quantity exceeds current stock (`params.availableUnits` is what can still be ordered; the cart does not reserve). On add, `CART_LIMIT_REACHED` is also a 409: 100 distinct lines already.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `QTY_MIN_INVALID` / `QTY_MAX_INVALID` / `QTY_STEP_INVALID`: the resulting quantity breaks the variant’s min/max/step rules (the bound is in `params`). Also `VALIDATION_ERROR` for a malformed body, and on add a live variant of another store (`variant_store_mismatch`).
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Save a product to favorites
   *
   * Idempotent: saving an already-saved product answers the same 200 with the same favorite (original `favoritedAt`, current price/stock), so a retry is safe and the list order does not move. The product must be live — active, not deleted, of an approved store — or the answer is the same 404 as a missing product. At most 500 favorites per customer; saving a new one beyond that is 409 `FAVORITE_LIMIT_REACHED` (a repeat save at the cap still succeeds). Cookie-authenticated callers must send the CSRF header.
   */
  addFavorite: {
    parameters: {
      path: {
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The favorite, as the list renders it.
       */
      200: {
        content: {
          "application/json": components["schemas"]["FavoriteItem"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live product with that id (inactive, deleted and unapproved-store products included).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FAVORITE_LIMIT_REACHED`: 500 favorites already saved.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Provision a staff member
   *
   * Owner only. A new phone creates a passwordless `store_staff` account (first login via the `reset_password` OTP flow); an existing staff account is reused and may staff several stores. Another role’s phone is 409 `ROLE_MISMATCH`; already staffing this store is 409 `STORE_STAFF_EXISTS`.
   */
  addStoreStaff: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateStoreStaffBody"];
      };
    };
    responses: {
      /**
       * The staff member; `userCreated` says whether the account is new.
       */
      201: {
        content: {
          "application/json": components["schemas"]["StoreStaffResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ROLE_MISMATCH`, `STORE_STAFF_EXISTS` or `ACCOUNT_STATUS_CONFLICT`.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Anonymise an account (admin)
   *
   * Admin-mediated erasure for any non-admin role (ADR 0023): name, phone and email scrubbed, password/MFA/recovery material removed, sessions revoked, owned stores closed, rider KYC expired with identity numbers overwritten. Order and financial rows are retained anonymised. Blocked with 409 `ACCOUNT_ANONYMISATION_BLOCKED` while work or money is open — `params.blockers` names every blocker comma-joined (`open_customer_orders`, `open_store_orders`, `active_delivery`, `unpaid_earnings`, `open_payout`, `cod_outstanding`, `unsettled_settlement`, `wallet_balance`, `pending_refund`, `open_return`, `pending_payment`, `reserved_package`, `rider_online`). For a RIDER this refuses 409 `ACCOUNT_STATUS_CONFLICT` unless they are already temporary-deleted — rider deletion is two-stage, there is no one-step erasure. The reason is required and recorded in the audit log. An admin cannot target themselves or another admin (403); a missing or deleted target is 404. Cookie-authenticated callers must send the CSRF header.
   */
  adminAnonymiseUser: {
    parameters: {
      path: {
        /**
         * The target user id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdminAnonymiseUserBody"];
      };
    };
    responses: {
      /**
       * The account after anonymisation.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminAnonymiseUserResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (self-target or another admin) or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live account with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_ANONYMISATION_BLOCKED`: open work/money, `params.blockers` names each blocker; `ACCOUNT_STATUS_CONFLICT`: a rider who is not temporary-deleted yet.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Approve a rider deletion request (admin)
   *
   * Stage 1: moves the rider to temporary-deleted (suspended, forced offline, sessions revoked, login blocked, nothing erased) — NOT permanent deletion. Refused 409 `ACCOUNT_ANONYMISATION_BLOCKED` naming the working blockers while the rider is online/busy, on an active delivery or holding a reserved package; the request stays pending. Remaining COD/unpaid earnings/open payout do not block approval. A decided request is 409 `ACCOUNT_STATUS_CONFLICT`.
   */
  adminApproveRiderDeletionRequest: {
    parameters: {
      path: {
        /**
         * The deletion request id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The approved request; the rider is temporary-deleted.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderDeletionRequestDecision"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such deletion request.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_ANONYMISATION_BLOCKED`: rider working, `params.blockers` names each; `ACCOUNT_STATUS_CONFLICT`: already decided.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Approve a rider’s KYC
   *
   * Admin only. `pending`/`rejected`/`expired` → `approved`; approving an approved rider is 409. Requires the `nid_front` and `license` documents attached and not rejected and a licence expiry still in the future, otherwise 422. Stamps the reviewer, clears any rejection reason, and never puts the rider online. An optional `reason` is recorded in the audit log (`rider.kyc_approve`). Cookie-authenticated callers must send the CSRF header.
   */
  adminApproveRiderKyc: {
    parameters: {
      path: {
        /**
         * The rider profile id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ApproveRiderKycBody"];
      };
    };
    responses: {
      /**
       * The approved rider.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderSummary"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider profile.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `KYC_STATUS_CONFLICT`: the rider’s current KYC status does not allow this decision (params carry `fromStatus`/`toStatus`).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VALIDATION_ERROR` or `KYC_DOCUMENTS_INCOMPLETE`: required documents are missing/rejected (params name them) or the licence has expired. Nothing changed.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Approve, reinstate or reopen a store
   *
   * Admin only. `pending` → `approved` (first approval), `suspended` → `approved` (reinstate), `closed` → `approved` (reopen). Sets `approvedBy`/`approvedAt`; the store stays closed until the owner opens it. Approving an already-approved store is 409. An optional `reason` is recorded in the audit log (`store.approve`).
   */
  adminApproveStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ApproveStoreBody"];
      };
    };
    responses: {
      /**
       * The approved store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminStoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such live store (soft-deleted stores are gone from admin surfaces too).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `STORE_STATUS_CONFLICT`: the store’s current status does not allow this transition (params carry `fromStatus`/`toStatus`).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Manually assign a ready order to a rider
   *
   * Admin only. The dispatch fallback: creates an already-accepted assignment through the same database guards a rider accept passes — the order becomes `rider_assigned`, the rider busy, open offers cancelled. There is no availability override: the rider must be KYC-approved (403 `KYC_REQUIRED`) and online (409 `RIDER_OFFLINE`, or `RIDER_BUSY` mid-delivery), so an offline rider must go online first. A rider who rejected or let lapse this order’s offer may still be assigned. An order not waiting for a rider is 409 `INVALID_ORDER_STATE`. Cookie-authenticated callers must send the CSRF header.
   */
  adminAssignOrder: {
    parameters: {
      path: {
        /**
         * The ready order to assign.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["AdminAssignOrderBody"];
      };
    };
    responses: {
      /**
       * Assigned; the order is `rider_assigned`.
       */
      201: {
        content: {
          "application/json": components["schemas"]["RiderAssignment"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` for other roles; `KYC_REQUIRED` when the rider is not KYC-approved.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order, or no such rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE` when the order is not waiting for a rider; `RIDER_OFFLINE` / `RIDER_BUSY` when the rider cannot take it.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Close a store (reject, shut or make suspension permanent)
   *
   * Admin only. `pending`/`approved`/`suspended` → `closed`, forcing `isOpen` false in the same statement. Closing is not deletion: the row, catalog and history remain, and approve reopens. Closing a closed store is 409. `reason` is required and audited (`store.close`).
   */
  adminCloseStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CloseStoreBody"];
      };
    };
    responses: {
      /**
       * The closed store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminStoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such live store (soft-deleted stores are gone from admin surfaces too).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `STORE_STATUS_CONFLICT`: the store’s current status does not allow this transition (params carry `fromStatus`/`toStatus`).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a store settlement batch (admin)
   *
   * Admin only. Batches the named delivered orders of one store into a `pending` settlement: the DB copies each order snapshot into an item and derives the header totals (net = gross - commission - refund + adjustment). Every order must belong to the store, be delivered, and fall inside the period, or the whole batch is refused 422 naming the orders; an already-settled order is 409 `SETTLEMENT_CONFLICT` naming them. `refundAmount` defaults to the orders’ processed refunds; the net may reach zero, never below. The body `idempotencyKey` is scoped to the store: first request 201, a replay with the same payload 200 with the original settlement, the same key with a different payload 409 `IDEMPOTENCY_CONFLICT`. Cookie-authenticated callers must send the CSRF header.
   */
  adminCreateSettlement: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CreateSettlementBody"];
      };
    };
    responses: {
      /**
       * Idempotent replay: the settlement the key created.
       */
      200: {
        content: {
          "application/json": components["schemas"]["Settlement"];
        };
      };
      /**
       * The settlement batch, totals derived.
       */
      201: {
        content: {
          "application/json": components["schemas"]["Settlement"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `SETTLEMENT_CONFLICT` (an order is already settled; params name the orders) or `IDEMPOTENCY_CONFLICT` (the key already created a different batch). Nothing was settled.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Fail a store settlement (release its orders)
   *
   * Admin only. `pending`/`processing` → `failed`; the required `reason` is stored on the batch and shown to the store, and its orders are released back to the candidates list for re-settlement. The batch remains as history with its totals. Failing a paid/failed settlement is 409 `SETTLEMENT_STATUS_CONFLICT`. Cookie-authenticated callers must send the CSRF header.
   */
  adminFailSettlement: {
    parameters: {
      path: {
        /**
         * The settlement id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["FailSettlementBody"];
      };
    };
    responses: {
      /**
       * The failed settlement; orders released.
       */
      200: {
        content: {
          "application/json": components["schemas"]["Settlement"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such settlement for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `SETTLEMENT_STATUS_CONFLICT`: the settlement is already decided (params carry `fromStatus`); paid is immutable and failed is final, never re-stamped.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one account with linkage summaries (admin)
   *
   * Profile (phone masked last-4, email in full), wallet balance, order counts as customer/store/rider, owned and staffed stores, and the linked rider summary. Never password/MFA/TOTP/OTP material. A missing or deleted account is 404.
   */
  adminGetUser: {
    parameters: {
      path: {
        /**
         * The target user id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The account detail.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminUserDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live account with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List rider deletion requests (admin)
   *
   * Newest first, optionally one `status`. Pending items carry live blockers: `blockers` stops approval (working only — `rider_online`, `active_delivery`, `reserved_package`), `permanentBlockers` would stop permanent delete (the full set, including `cod_outstanding`, `unpaid_earnings`, `open_payout`). Phone masked to last four.
   */
  adminListRiderDeletionRequests: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Only requests in this status. Omit for every status.
         */
        status?: components["schemas"]["RiderDeletionRequestStatus"];
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The deletion-request queue.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderDeletionRequestListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List the Temporary Deleted section (admin)
   *
   * Riders in stage-1 deletion, newest first, each with the live blockers that still stop permanent delete. Restore or permanently delete from here.
   */
  adminListTemporaryDeletedRiders: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The Temporary Deleted section.
       */
      200: {
        content: {
          "application/json": components["schemas"]["TemporaryDeletedRiderListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List/search accounts (admin)
   *
   * Keyset page, newest first. Filter by `role`/`status`; `query` searches name/email substring, or — digits only, at least 4 — the end of the stored phone number. Phone numbers are masked to the last four digits in every answer; deleted accounts are never listed.
   */
  adminListUsers: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Free-text search, at least 3 characters. A digits-only query (optional leading `+`, spaces/dashes ignored) of at least 4 digits matches the END of the stored phone number; anything else matches a case-insensitive substring of the name or email. Answers stay masked either way.
         */
        query?: string;
        /**
         * Only accounts with this role.
         */
        role?: "admin" | "store_owner" | "store_staff" | "customer" | "rider";
        /**
         * Only accounts in this status. Deleted (anonymised) accounts are never listed, so `deleted` is not an accepted filter.
         */
        status?: "pending_verification" | "active" | "suspended";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of accounts.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminUserListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Permanently delete a temporary-deleted rider (admin, stage 2)
   *
   * Only from temporary-deleted: an active rider answers 409 `ACCOUNT_STATUS_CONFLICT` (temporary-delete first). Blocked 409 `ACCOUNT_ANONYMISATION_BLOCKED` naming every blocker while COD, work or money is open (`cod_outstanding`, `rider_online`, `active_delivery`, `reserved_package`, `unpaid_earnings`, `open_payout`, …). When clear, the rider is anonymised (KYC scrubbed, sessions revoked, history retained anonymised) — irreversible.
   */
  adminPermanentDeleteRider: {
    parameters: {
      path: {
        /**
         * The rider user id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdminPermanentDeleteBody"];
      };
    };
    responses: {
      /**
       * The account after permanent deletion.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminAnonymiseUserResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (self-target) or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live account with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_ANONYMISATION_BLOCKED`: COD/work/money open; `ACCOUNT_STATUS_CONFLICT`: not temporary-deleted.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Process a rider payout (mark paid)
   *
   * Admin only. `requested`/`processing` → `paid`, recording the optional transaction `reference`; the DB guard refuses unless the amount equals the linked earnings, which flip to `paid` with it. An already-decided payout is 409 `PAYOUT_STATUS_CONFLICT` — double-process never re-stamps. The body may be empty. Cookie-authenticated callers must send the CSRF header.
   */
  adminProcessRiderPayout: {
    parameters: {
      path: {
        /**
         * The payout id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["ProcessRiderPayoutBody"];
      };
    };
    responses: {
      /**
       * The paid payout.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderPayout"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such payout for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PAYOUT_STATUS_CONFLICT`: the payout is already decided (params carry `fromStatus`); double-process is refused, never re-stamped.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Process a store settlement (mark paid)
   *
   * Admin only. `pending`/`processing` → `paid`, recording the optional transaction `reference` shown to the store. A paid settlement is immutable and a failed one final: deciding either is 409 `SETTLEMENT_STATUS_CONFLICT` — double-process never re-stamps. The body may be empty. Cookie-authenticated callers must send the CSRF header.
   */
  adminProcessSettlement: {
    parameters: {
      path: {
        /**
         * The settlement id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["ProcessSettlementBody"];
      };
    };
    responses: {
      /**
       * The paid settlement.
       */
      200: {
        content: {
          "application/json": components["schemas"]["Settlement"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such settlement for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `SETTLEMENT_STATUS_CONFLICT`: the settlement is already decided (params carry `fromStatus`); paid is immutable and failed is final, never re-stamped.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Record COD cash handed back by a rider
   *
   * Admin only. Records a negative, already-`paid` payout row (method `cash`) for COD cash the rider handed in; `reference` is required and shown to the rider. Partial remittances are allowed; more than the COD outstanding is 422 `COD_REMITTANCE_EXCEEDS_OUTSTANDING`. Answers the remittance row. Cookie-authenticated callers must send the CSRF header.
   */
  adminRecordCodRemittance: {
    parameters: {
      path: {
        /**
         * The rider profile id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CodRemittanceBody"];
      };
    };
    responses: {
      /**
       * The recorded remittance.
       */
      201: {
        content: {
          "application/json": components["schemas"]["AdminRiderPayout"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider profile.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COD_REMITTANCE_EXCEEDS_OUTSTANDING` (params carry the outstanding amount) or `VALIDATION_ERROR` for the body.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject a rider deletion request (admin)
   *
   * Reason required and shown to the rider. The account is unchanged. A decided request is 409 `ACCOUNT_STATUS_CONFLICT`.
   */
  adminRejectRiderDeletionRequest: {
    parameters: {
      path: {
        /**
         * The deletion request id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RejectRiderDeletionRequestBody"];
      };
    };
    responses: {
      /**
       * The rejected request.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderDeletionRequestDecision"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such deletion request.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_STATUS_CONFLICT`: already decided.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject (or revoke) a rider’s KYC
   *
   * Admin only. `pending`/`approved`/`expired` → `rejected`, forcing the rider `offline` in the same statement; rejecting a rejected rider is 409. `reason` is required, stored on the profile, shown to the rider on `GET /me/rider`, and audited (`rider.kyc_reject`). Cookie-authenticated callers must send the CSRF header.
   */
  adminRejectRiderKyc: {
    parameters: {
      path: {
        /**
         * The rider profile id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RejectRiderKycBody"];
      };
    };
    responses: {
      /**
       * The rejected rider, offline.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderSummary"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider profile.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `KYC_STATUS_CONFLICT`: the rider’s current KYC status does not allow this decision (params carry `fromStatus`/`toStatus`).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject a rider payout
   *
   * Admin only. `requested`/`processing` → `rejected`; the required `reason` is stored on the payout and shown to the rider, and the bundled earnings are released back to unpaid so they can be requested again. An already-decided payout is 409 `PAYOUT_STATUS_CONFLICT`. Cookie-authenticated callers must send the CSRF header.
   */
  adminRejectRiderPayout: {
    parameters: {
      path: {
        /**
         * The payout id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["RejectRiderPayoutBody"];
      };
    };
    responses: {
      /**
       * The rejected payout; earnings released.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderPayout"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such payout for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PAYOUT_STATUS_CONFLICT`: the payout is already decided (params carry `fromStatus`); double-process is refused, never re-stamped.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Restore a temporary-deleted rider (admin)
   *
   * Account active again; rider stays offline until they go online themselves; old sessions stay revoked. A rider who is not temporary-deleted is 409 `ACCOUNT_STATUS_CONFLICT`.
   */
  adminRestoreTemporaryDeletedRider: {
    parameters: {
      path: {
        /**
         * The rider user id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdminRestoreTemporaryDeleteBody"];
      };
    };
    responses: {
      /**
       * The restored rider account.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRestoreTemporaryDeleteResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (self-target) or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live account with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_STATUS_CONFLICT`: not temporary-deleted.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Review one KYC document
   *
   * Admin only. Sets one attached document to `pending`, `approved` or `rejected` (`reason` required when rejecting, audited as `rider.document_review`); the status it already has is 409, and a document type never attached is 404. Moving a document out of `approved` on an approved profile returns the profile to `pending` and forces the rider offline; approving a document never auto-approves the profile. Cookie-authenticated callers must send the CSRF header.
   */
  adminReviewRiderDocument: {
    parameters: {
      path: {
        /**
         * Which KYC document this is; one per type.
         */
        docType: "nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie";
        /**
         * The rider profile id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ReviewRiderDocumentBody"];
      };
    };
    responses: {
      /**
       * The reviewed document and profile state.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderDocumentReviewResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider, or no such document attached.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `KYC_STATUS_CONFLICT`: the rider’s current KYC status does not allow this decision (params carry `fromStatus`/`toStatus`).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Suspend an approved store
   *
   * Admin only. `approved` → `suspended`, forcing `isOpen` false in the same statement. The store disappears from public discovery, the shelf and delivery quotes (404, like a missing store). Suspending from any other status is 409 — a pending application is closed, not suspended. `reason` is required and audited (`store.suspend`).
   */
  adminSuspendStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SuspendStoreBody"];
      };
    };
    responses: {
      /**
       * The suspended store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminStoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such live store (soft-deleted stores are gone from admin surfaces too).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `STORE_STATUS_CONFLICT`: the store’s current status does not allow this transition (params carry `fromStatus`/`toStatus`).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Temporary-delete a rider (admin, stage 1)
   *
   * Moves a rider to the Temporary Deleted section: suspended, forced offline, sessions revoked, login/refresh blocked, nothing erased, restorable. Refused 409 `ACCOUNT_ANONYMISATION_BLOCKED` while working (`rider_online`, `active_delivery`, `reserved_package`); remaining COD/unpaid/payout do not block this stage. Non-rider or already temporary-deleted is 409 `ACCOUNT_STATUS_CONFLICT`.
   */
  adminTemporaryDeleteRider: {
    parameters: {
      path: {
        /**
         * The rider user id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdminTemporaryDeleteBody"];
      };
    };
    responses: {
      /**
       * The rider in temporary-deleted.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminTemporaryDeleteResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (self-target) or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live account with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_ANONYMISATION_BLOCKED`: rider working; `ACCOUNT_STATUS_CONFLICT`: non-rider or already temporary-deleted.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Edit a rider’s commission config
   *
   * Admin only. `riderCommissionRate` is a decimal-string percentage 0–100 and `perDeliveryBonus` a decimal-string NPR amount 0–10000; at least one is required. Allowed in any KYC status. A changed value is audited by the DB trigger (`riders.update`); sending the current values is a no-op success. Cookie-authenticated callers must send the CSRF header.
   */
  adminUpdateRiderCommission: {
    parameters: {
      path: {
        /**
         * The rider profile id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateRiderCommissionBody"];
      };
    };
    responses: {
      /**
       * The rider with the new commission config.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderSummary"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider profile.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Set a store’s commission rate
   *
   * Admin only. Decimal-string percentage, 0–100. Allowed in any status. A changed rate is audited by the DB trigger (`stores.update`); sending the current rate is a no-op success.
   */
  adminUpdateStoreCommission: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateStoreCommissionBody"];
      };
    };
    responses: {
      /**
       * The store with its new commission rate.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminStoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such live store (soft-deleted stores are gone from admin surfaces too).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Suspend or reactivate an account (admin)
   *
   * The reason is required and recorded in the audit log. Suspending revokes every session of the target, so their next request is 401; suspending a rider also forces them offline (the temporary deactivate — reactivating is reversible and does not flip them back online). An admin cannot target themselves (403) or suspend another admin (403); a missing or deleted target is 404; an account still pending verification, or a temporary-deleted rider (restore is its own endpoint), is 409 `ACCOUNT_STATUS_CONFLICT`.
   */
  adminUpdateUserStatus: {
    parameters: {
      path: {
        /**
         * The target user id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AdminUserStatusBody"];
      };
    };
    responses: {
      /**
       * The account after the change.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminUserStatusResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (self-target or suspending an admin) or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live account with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_STATUS_CONFLICT`: the account is pending verification.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Approve a store offer
   *
   * Admin only. `pending`/`rejected` → `approved`, stamping the admin as approver; the offer becomes publicly listed and redeemable in its window. Approving an approved or a platform offer is 409 `OFFER_STATUS_CONFLICT`. The body may be empty; an optional `reason` is recorded in the audit log (`offer.approve`).
   */
  approveStoreOffer: {
    parameters: {
      path: {
        /**
         * The offer id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["OfferDecisionBody"];
      };
    };
    responses: {
      /**
       * The approved offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `OFFER_STATUS_CONFLICT`: the offer’s approval state does not allow this decision (params carry `fromStatus`/`toStatus`); platform offers cannot be approved/rejected.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Approve a requested return
   *
   * Store owner/manager or admin (plain staff 403). `requested → approved`, stamping reviewer and the optional note the customer sees. Cookie-authenticated callers must send the CSRF header.
   */
  approveStoreReturn: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The return id.
         */
        returnId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["ApproveReturnBody"];
      };
    };
    responses: {
      /**
       * The return as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RETURN_STATUS_CONFLICT`: the return’s current status does not allow that transition (params carry `fromStatus`/`toStatus`) — decisions are never replayed, so a repeat complete never writes a second refund or replacement order.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Attach or replace a KYC document
   *
   * Rider role only; 404 before onboarding. The body names a confirmed `rider_document` upload owned by the caller (upload and confirm through `/me/uploads` first); another user’s upload, an unconfirmed one or a different purpose is the same 422. One document per docType: attaching again replaces it and resets that document’s review status to `pending` — and, on a non-pending profile, returns KYC to `pending` and forces the rider offline. Re-attaching the upload already attached is a no-op. Documents are private: no public URL exists; bytes download through `/me/uploads/:id/download` (owner/admin, audited). Answers the whole profile. Cookie-authenticated callers must send the CSRF header.
   */
  attachRiderDocument: {
    parameters: {
      path: {
        /**
         * Which KYC document this is; one per type.
         */
        docType: "nid_front" | "nid_back" | "license" | "vehicle_registration" | "vehicle_photo" | "selfie";
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["AttachRiderDocumentBody"];
      };
    };
    responses: {
      /**
       * The rider profile with the document attached.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderProfile"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Attach registration document
   *
   * Attach a confirmed `rider_document` upload as a registration document (replace semantics).
   */
  attachRiderRegistrationDocument: {
    parameters: {
      path: {
        /**
         * Document type: nid_front, nid_back, license, selfie, vehicle_photo, vehicle_registration.
         */
        docType: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["AttachRegistrationDocumentBody"];
      };
    };
    responses: {
      /**
       * The registration with documents.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderRegistration"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Cancel one of my orders
   *
   * Cancels the caller’s order from `pending`, `accepted` or `preparing` — once packed (`ready_for_pickup` and beyond) the customer can no longer cancel. The `reason` is required and stored on the order. The database releases the stock reservation and any coupon usage and queues a pending refund for prepaid money (wallet orders included); the answer is the order detail as cancelled, refund row included. Cancelling an order in any other state — a repeat cancel included — is 409 `INVALID_ORDER_STATE` naming the current status; it is not idempotent. Another customer’s order is the same 404 as a missing one. Cookie-authenticated callers must send the CSRF header.
   */
  cancelOrder: {
    parameters: {
      path: {
        /**
         * The order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CancelOrderRequest"];
      };
    };
    responses: {
      /**
       * The order as cancelled, with any queued refund.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OrderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order of the caller’s.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: the order is not `pending`, `accepted` or `preparing` (already cancelled included). Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Withdraw the pending deletion request
   *
   * Rider only. Cancels the pending request (kept as cancelled history). 404 when none is pending.
   */
  cancelRiderDeletionRequest: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The pending request is cancelled. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no pending deletion request.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Claim a ready order
   *
   * Rider role only. Claiming creates the assignment and accepts it in one transaction: the order becomes `rider_assigned`, the caller busy, and the order’s other open offers cancelled, atomically. Claiming an order the caller already holds an open offer on accepts that offer; claiming their own live assignment again is an idempotent success. A taken or no-longer-ready order is 409 `ASSIGNMENT_NOT_AVAILABLE` — the loser of a claim race gets the same code; drop the card and re-list. The caller must be KYC-approved (403 `KYC_REQUIRED`), online (409 `RIDER_OFFLINE` / `RIDER_BUSY`) with a fresh pin (422 `LOCATION_REQUIRED`), and the pickup must lie within 50 km of that pin. No body. Cookie-authenticated callers must send the CSRF header.
   */
  claimRiderAvailableOrder: {
    parameters: {
      path: {
        /**
         * The ready order to claim.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Claimed; the order is `rider_assigned`.
       */
      201: {
        content: {
          "application/json": components["schemas"]["RiderAssignment"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is not approved.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order, or not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ASSIGNMENT_NOT_AVAILABLE` when the order was taken or is no longer ready; `RIDER_OFFLINE` / `RIDER_BUSY` when the caller cannot take work.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `LOCATION_REQUIRED` without a fresh pin.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Clear (abandon) the cart at a store
   *
   * Abandons the active cart at the store and answers the empty envelope; the next add mints a fresh cart. Idempotent: no cart is the same answer, and the store need not still be approved — a customer can always clear their own cart. Cookie-authenticated callers must send the CSRF header.
   */
  clearCart: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * The store whose cart to read. Carts are per store: a customer may hold one active cart at each store they shop from.
         */
        storeId: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The whole cart envelope as it now stands.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CartResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Close the store
   *
   * Owner, any staff of the store, or admin. Idempotent. Opening a store that is not `approved` is 409 `STORE_NOT_APPROVED`.
   */
  closeStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The store in its new open state.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `STORE_NOT_APPROVED`: only an approved store can open.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Complete a return and settle it
   *
   * Store owner/manager or admin (plain staff 403). `approved`/`pickup_scheduled`/`received → completed`, settling in the same transaction: a `refund` or `store_credit` claim queues a pending refund of the claimed `amount` (money moves when an admin processes it — wallet credit for wallet/COD/store-credit, back through the provider otherwise); a `replacement` claim creates a zero-total replacement order for the claimed quantities, stock reserved like a normal order. A refund beyond the amount paid refuses completion whole (409 `PAYMENT_AMOUNT_MISMATCH`, return uncompleted); insufficient replacement stock likewise (409 `OUT_OF_STOCK`). A zero claimed amount completes without a refund row. Cookie-authenticated callers must send the CSRF header.
   */
  completeStoreReturn: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The return id.
         */
        returnId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The return as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RETURN_STATUS_CONFLICT` (wrong status for completion), `PAYMENT_AMOUNT_MISMATCH` (the refund would exceed the amount paid), or `OUT_OF_STOCK` (the replacement cannot be stocked). The return is unchanged and uncompleted.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Confirm a COD deposit
   *
   * Admin only. Writes the remittance and confirms the deposit in one transaction; held COD drops by the amount.
   */
  confirmCodDeposit: {
    parameters: {
      path: {
        /**
         * The row id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The confirmed deposit.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CodDeposit"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COD_DEPOSIT_STATUS_CONFLICT`: already decided.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Confirm a reported failed delivery
   *
   * Admin, store owner or store manager (plain staff 403; a cross-store order is 404). Confirms the rider’s failed-delivery report and cancels the order from `picked_up`: prepaid money is queued as a refund, the coupon released and the rider freed, all by the database. The optional reason replaces the report reason as the cancellation reason shown to the customer. Confirming an order with no report is 409; repeating a confirm answers the same cancellation. Cookie-authenticated callers must send the CSRF header.
   */
  confirmFailedDelivery: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The reported order id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["ConfirmDeliveryFailureBody"];
      };
    };
    responses: {
      /**
       * Cancelled; refund queued for prepaid money.
       */
      200: {
        content: {
          "application/json": components["schemas"]["FailedDeliveryConfirmation"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN`: plain staff may not confirm a cancellation.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store/order for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: not picked up, or no failed-delivery report to confirm.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Confirm-take a reserved package
   *
   * Converts a live reservation into the assignment. An expired hold answers `PACKAGE_RESERVATION_EXPIRED` and the package returns to the pool.
   */
  confirmPackage: {
    parameters: {
      path: {
        /**
         * The order (package) id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The confirmed reservation with assignment id.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PackageReservation"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PACKAGE_RESERVATION_EXPIRED` or `ASSIGNMENT_NOT_AVAILABLE`.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Confirm TOTP enrollment and sign in
   *
   * Verifies a code against the pending secret (for rotation, the pending secret replaces the enabled one only here), enables MFA, mints ten single-use recovery codes (shown once; only HMAC hashes are stored) and completes the login. Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, scoped to the console auth routes) and `et_csrf` (readable CSRF cookie; echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). All three are `SameSite=Strict`.
   */
  confirmTotpEnrollment: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["TotpEnrollConfirmBody"];
      };
    };
    responses: {
      /**
       * MFA enabled, session in cookies, recovery codes in the body (once).
       */
      200: {
        content: {
          "application/json": components["schemas"]["TotpEnrollConfirmResponse"];
        };
      };
      /**
       * `UNAUTHORIZED` or `MFA_INVALID`: wrong code or bad/stale enroll token.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN`, `ACCOUNT_SUSPENDED`, or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Confirm an upload
   *
   * Verifies the stored object exists, is exactly the declared size, and its magic bytes match the declared content type, then marks the grant confirmed. The returned fileKey is what other records store to attach the file; public purposes also return a publicUrl, private purposes never do. Idempotent. An expired grant answers 422. Cookie-authenticated callers must send the CSRF header.
   */
  confirmUpload: {
    parameters: {
      path: {
        /**
         * The upload id from the grant.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The confirmed upload.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ConfirmUploadResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CSRF_INVALID`: cookie session without the CSRF header.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such upload for this caller. Another user’s upload id answers identically, so existence is not revealed.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Sign in to the console with a password
   *
   * Identifier is an email or Nepali mobile. Unknown identifier, wrong password and a locked account are the same 401 `INVALID_CREDENTIALS` (five failures lock the account for 15 minutes). Admins must have TOTP: without a confirmed factor the answer is `mfaEnrollmentRequired`, with one it is `mfaRequired` — in both cases no session or cookie is issued yet. Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, scoped to the console auth routes) and `et_csrf` (readable CSRF cookie; echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). All three are `SameSite=Strict`.
   */
  consoleLogin: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ConsoleLoginBody"];
      };
    };
    responses: {
      /**
       * Either a session (cookies set), `mfaRequired`, or `mfaEnrollmentRequired` (no cookies in the MFA shapes).
       */
      200: {
        content: {
          "application/json": components["schemas"]["ConsoleLoginResponse"];
        };
      };
      /**
       * `INVALID_CREDENTIALS`: see the operation description.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_SUSPENDED`: correct password, suspended account.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Complete a console login with a second factor
   *
   * Presents the `mfaToken` from login plus exactly one of a TOTP `code` or a single-use `recoveryCode`. A replayed TOTP code (same 30-second step spent twice) is refused. Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, scoped to the console auth routes) and `et_csrf` (readable CSRF cookie; echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). All three are `SameSite=Strict`.
   */
  consoleLoginTotp: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ConsoleLoginTotpBody"];
      };
    };
    responses: {
      /**
       * Signed in. Session in cookies.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ConsoleSessionResponse"];
        };
      };
      /**
       * `MFA_INVALID`: wrong/replayed code, spent recovery code, or an expired/wrong-purpose `mfaToken`.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_SUSPENDED`: the account was suspended after the password step.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * End the console session
   *
   * Revokes the session family and clears all three cookies. Cookie-authenticated calls need `X-CSRF-Token`.
   */
  consoleLogout: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["ConsoleEmptyBody"];
      };
    };
    responses: {
      /**
       * The session is ended and the cookies are cleared. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (non-console role) or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Change the signed-in console password
   *
   * Verifies the current password, sets the new one, and revokes every other session; this session continues. Cookie-authenticated calls need `X-CSRF-Token`.
   */
  consolePasswordChange: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ConsolePasswordChangeBody"];
      };
    };
    responses: {
      /**
       * Password changed; other sessions revoked. No body.
       */
      204: {
        content?: never;
      };
      /**
       * `UNAUTHORIZED`, or `INVALID_CREDENTIALS` for a wrong current password.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reset a console password with an SMS code
   *
   * Verifies a `reset_password` OTP (request one via `POST /auth/otp/request`), sets the new password, clears any lockout and revokes every session. Console accounts only; a customer/rider phone is the same `OTP_INVALID` as a wrong code. No session is issued — sign in with the new password.
   */
  consolePasswordReset: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ConsolePasswordResetBody"];
      };
    };
    responses: {
      /**
       * Password reset; all sessions revoked and cookies cleared. No body.
       */
      204: {
        content?: never;
      };
      /**
       * `OTP_INVALID`: the code or the account cannot reset this way.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Rotate the console session
   *
   * Reads the `et_rt` cookie, rotates it (each refresh token is single-use; presenting a rotated one revokes the whole session family as suspected theft) and resets all three cookies. Exempt from CSRF: no access cookie is involved and `SameSite=Strict` withholds `et_rt` cross-site. Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, scoped to the console auth routes) and `et_csrf` (readable CSRF cookie; echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). All three are `SameSite=Strict`.
   */
  consoleRefresh: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["ConsoleEmptyBody"];
      };
    };
    responses: {
      /**
       * A fresh session in cookies. The presented refresh token is now revoked.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ConsoleSessionResponse"];
        };
      };
      /**
       * `REFRESH_INVALID`, `REFRESH_REUSED` or `ACCOUNT_UNAVAILABLE`.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Save a delivery address
   *
   * Coordinates must fall inside Nepal. At most 10 active addresses; the eleventh is 409 `ADDRESS_LIMIT_REACHED`. The first address becomes the default automatically.
   */
  createAddress: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateAddressBody"];
      };
    };
    responses: {
      /**
       * The saved address.
       */
      201: {
        content: {
          "application/json": components["schemas"]["AddressResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ADDRESS_LIMIT_REACHED`: 10 active addresses already saved.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a banner
   *
   * Admin only. Both titles and `imageUploadId` (the caller’s own confirmed `banner_image` upload) are required. `linkType`/`linkTarget` are judged as a pair: `none` carries no target, entity types carry an existing row’s UUID, `url` carries an https URL only. The window bounds are independently nullable; a closed window must end after it starts. Omit `sortOrder` to append after the current banners.
   */
  createBanner: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateBannerBody"];
      };
    };
    responses: {
      /**
       * The created banner.
       */
      201: {
        content: {
          "application/json": components["schemas"]["BannerResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a category
   *
   * Admin only. Both names are required. Omit `slug` to derive one from `nameEn` (suffixed when taken); an explicit taken slug is 409 `SLUG_TAKEN`. The tree is at most three levels deep; creating under a grandchild, or under a parent that does not exist, is 422. `imageFileKey` must be the caller’s own confirmed `category_image` upload.
   */
  createCategory: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateCategoryBody"];
      };
    };
    responses: {
      /**
       * The created category.
       */
      201: {
        content: {
          "application/json": components["schemas"]["CategoryResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `SLUG_TAKEN`: the explicit slug is already in use.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a commission rule
   *
   * Admin only. Active non-default rules win by priority when zone/distance/peak match; snapshots on delivered orders never change.
   */
  createCommissionRule: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CommissionRuleBody"];
      };
    };
    responses: {
      /**
       * The created rule.
       */
      201: {
        content: {
          "application/json": components["schemas"]["CommissionRule"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a delivery fee tier
   *
   * Admin, the owner, or a manager of the store. Plain staff are read-only (403); another owner’s store is 404. A threshold another tier already holds is 422 (`tier_overlap`); gaps quote `no_fee_tier`.
   */
  createDeliveryTier: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateDeliveryTierBody"];
      };
    };
    responses: {
      /**
       * The created tier.
       */
      201: {
        content: {
          "application/json": components["schemas"]["DeliveryTierResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a delivery zone
   *
   * Admin, the owner, or a manager of the store. Plain staff are read-only (403); another owner’s store is 404. The polygon must be closed, inside Nepal, valid (no self-intersection) and of sane area; violations are 422. A covering active zone overrides the distance tiers in the quote.
   */
  createDeliveryZone: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateDeliveryZoneBody"];
      };
    };
    responses: {
      /**
       * The created zone.
       */
      201: {
        content: {
          "application/json": components["schemas"]["DeliveryZoneResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a flash deal (admin)
   *
   * Admin only. Original price snapshots from the variant; deal price must be below it.
   */
  createFlashDeal: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateFlashDealBody"];
      };
    };
    responses: {
      /**
       * The created flash deal.
       */
      201: {
        content: {
          "application/json": components["schemas"]["FlashDeal"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Record an inventory movement
   *
   * Admin, the store owner, or a manager of the store; plain staff get 403 and another store’s owner 404. Only the store-writable reasons (`restock`, `spoilage`, `return`, `adjustment`) — `sale`, `reservation` and `reservation_release` are written by the database for orders and are 422 here. `quantity` is a signed decimal string in the product’s `baseUnit`: restock/return positive, spoilage negative, adjustment either sign, never zero. The append-only ledger row is attributed to the caller and the database trigger applies it to the balances; a movement that would drive on-hand below zero or below the reserved quantity is 409 `OUT_OF_STOCK`. Allowed in any store status and on an inactive product.
   */
  createInventoryMovement: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateMovementBody"];
      };
    };
    responses: {
      /**
       * The recorded movement and the new balances.
       */
      201: {
        content: {
          "application/json": components["schemas"]["CreateMovementResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `OUT_OF_STOCK`: the movement would drive on-hand below zero or below the reserved quantity (stock already promised to orders). Nothing was recorded.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a platform offer (starts approved)
   *
   * Admin only. A platform offer runs at every store and starts `approved` with the admin as approver of record. `fundedBy` defaults to `platform`; choosing `store` charges the discount to each store. Targets may name any product or category. Code uniqueness and validation match store offers. Cookie-authenticated callers must send the CSRF header.
   */
  createPlatformOffer: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateOfferBody"];
      };
    };
    responses: {
      /**
       * The created platform offer, `approval: approved`.
       */
      201: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COUPON_CODE_TAKEN`: another offer already holds that code (codes are globally unique).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a product
   *
   * Admin, the store owner, or a manager of the store; plain staff get 403 and another store’s owner 404. Both names are required; the English name must be unique among the store’s live products (case-insensitive) or the create is 409 `PRODUCT_NAME_TAKEN` — the same name in another store is fine. A `categoryId` must exist and be active through its ancestors (422). Images must be the caller’s own confirmed `product_image` uploads. No variant is created with the product (`minVariantPrice` starts null); an inventory row at zero is.
   */
  createProduct: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateProductBody"];
      };
    };
    responses: {
      /**
       * The created product.
       */
      201: {
        content: {
          "application/json": components["schemas"]["ProductResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PRODUCT_NAME_TAKEN`: a live product of this store already has that English name.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a product variant
   *
   * Admin, the store owner, or a manager of the store; plain staff get 403 and another store’s owner 404. Both names are required; the English name and SKU must each be unique within the product (409). Money (`price`, `mrp`) and quantities (`baseQty`, `minOrderQty`, `qtyStep`, `maxOrderQty`) are decimal strings, never JSON numbers. `price` must be above zero, `mrp` at least `price`, whole-only variants need whole min/step/max, `minOrderQty` must be a multiple of `qtyStep`, and `unit` must be compatible with the product’s `baseUnit` — violations are 422 with field errors. Allowed in any store status and on an inactive product.
   */
  createProductVariant: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateVariantBody"];
      };
    };
    responses: {
      /**
       * The created variant.
       */
      201: {
        content: {
          "application/json": components["schemas"]["VariantResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or variant — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VARIANT_NAME_TAKEN` / `VARIANT_SKU_TAKEN`: a sibling variant of this product already has that English name or SKU.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Claim a return against a delivered order
   *
   * Customer only, own delivered order only. Each claimed line must be inside its claim window (hours from delivery, frozen at sale time), its frozen policy must admit the resolution (money resolutions need a refundable item, replacement a returnable one), and cumulative claims against a line never exceed the fulfilled quantity — rejected claims free their quantities. `amount` in the answer is the claimed share: line totals less their pro-rata share of the order coupon, times claimed/fulfilled quantity, floored to the paisa; delivery fee, tax and packaging are not refunded. Evidence photos are confirmed `return_photo` upload ids owned by the caller (private; download through `/me/uploads/:id/download`). Cookie-authenticated callers must send the CSRF header.
   */
  createReturn: {
    parameters: {
      path: {
        /**
         * The delivered order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CreateReturnBody"];
      };
    };
    responses: {
      /**
       * The return as requested.
       */
      201: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order for this customer (another customer’s order is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RETURN_NOT_ELIGIBLE`: the claim is refused — order not delivered, an item’s claim window closed, the item’s frozen policy does not admit the resolution, or cumulative claims exceed the fulfilled quantity. Params carry `reason` and, per item, `orderItemId`. Also `VALIDATION_ERROR` for a malformed body, duplicate lines, or a photo upload id that is not the caller’s own confirmed `return_photo` upload.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Review a delivered order
   *
   * Customer only, own delivered order only, once: `storeRating` (integer 1–5) is required, `riderRating` and `comment` (at most 1000 characters, shown publicly) are optional. The answer carries the store and rider rating aggregates as maintained after this review — averages are decimal strings (`"4.50"`), as on discovery. There is no edit or delete: a second review is 409 `REVIEW_ALREADY_EXISTS`. An undelivered order is 409 `INVALID_ORDER_STATE` naming its status. Cookie-authenticated callers must send the CSRF header.
   */
  createReview: {
    parameters: {
      path: {
        /**
         * The delivered order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CreateReviewBody"];
      };
    };
    responses: {
      /**
       * The review, with the maintained rating aggregates.
       */
      201: {
        content: {
          "application/json": components["schemas"]["Review"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order for this customer (another customer’s order is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: the order is not delivered (params carry `status`), or `REVIEW_ALREADY_EXISTS`: this order already carries its one review. Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Ask an admin to delete the rider account
   *
   * Rider only. Creates a pending deletion request for admin review — the account is NOT deleted by asking. Idempotent: asking again while one is pending returns the existing request unchanged (201 either way). Approval moves the rider to temporary-deleted (stage 1), never straight to permanent erasure, and is refused while the rider is working (online/busy, active delivery, reserved package).
   */
  createRiderDeletionRequest: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CreateRiderDeletionRequestBody"];
      };
    };
    responses: {
      /**
       * The pending request (new, or the existing one on a repeat ask).
       */
      201: {
        content: {
          "application/json": components["schemas"]["RiderDeletionRequestCreated"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Register a store
   *
   * Owner only. The store starts `pending` and closed, with commission copied from the platform default. Omit `slug` to derive one from `nameEn` (suffixed when taken); an explicit taken slug is 409 `SLUG_TAKEN`. Logo/banner fileKeys must be the caller’s own confirmed uploads.
   */
  createStore: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateStoreBody"];
      };
    };
    responses: {
      /**
       * The created store, pending approval.
       */
      201: {
        content: {
          "application/json": components["schemas"]["StoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `SLUG_TAKEN`: the explicit slug is already in use.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Record a stock batch
   *
   * Admin, the store owner, or a manager of the store; plain staff get 403 and another store’s owner 404. Records one received batch: `quantity` (decimal string in the product’s `baseUnit`, above zero), `remainingQty` (defaults to `quantity`), `costPrice` (NPR per base unit, money string), `harvestDate`/`expiryDate` (calendar dates, expiry not before harvest), `supplierName`, `batchNumber`. An `available` batch may not already be past expiry (Kathmandu day) — record an expired delivery with `status: "expired"`. Visibility only: inventory balances do not change (record a restock movement for stock; sales do not decrement `remainingQty` in the pilot). Allowed in any store status and on an inactive product. Audited (`batch.create`).
   */
  createStoreBatch: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateBatchBody"];
      };
    };
    responses: {
      /**
       * The recorded batch.
       */
      201: {
        content: {
          "application/json": components["schemas"]["BatchResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or batch — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Create a store offer (starts pending approval)
   *
   * Admin, the store owner, or a manager of the store; plain staff get 403 and another store’s owner 404. The offer always starts `pending` — invisible in the public list and unredeemable at checkout — until an admin approves it. `code: null` is an auto-applied sale; a code is stored upper-cased and must be globally unique (409 `COUPON_CODE_TAKEN`). Targets are one kind (products of this store only, or categories); mixing kinds, a cross-store product, a free-delivery cap, or `fundedBy: platform` is 422. Cookie-authenticated callers must send the CSRF header.
   */
  createStoreOffer: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateOfferBody"];
      };
    };
    responses: {
      /**
       * The created offer, `approval: pending`.
       */
      201: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COUPON_CODE_TAKEN`: another offer already holds that code (codes are globally unique).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Request an upload grant
   *
   * Validates purpose, content type and exact size against the per-purpose policy (images 5 MiB; rider_document 10 MiB with PDF; return_photo 5 MiB images) and returns a one-hour grant: PUT the raw bytes to uploadUrl with the returned headers, then confirm. No filename is accepted; the fileKey is server-generated. Minting is purpose-gated by role: banner/category images are admin-only; store logo/banner and product images need admin or a user who owns/staffs a store; rider_document is rider-only; return_photo is customer-only (403 `FORBIDDEN` otherwise). Cookie-authenticated callers must send the CSRF header.
   */
  createUpload: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateUploadBody"];
      };
    };
    responses: {
      /**
       * The upload grant.
       */
      201: {
        content: {
          "application/json": components["schemas"]["CreateUploadResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (this role may not mint this purpose) or `CSRF_INVALID` (cookie session without the CSRF header).
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Deactivate a category
   *
   * Admin only. Sets `isActive` to false and returns the category; the row is never deleted. Idempotent. Children keep their own active flag and products keep their category — the subtree is hidden from the public tree only while an ancestor is inactive, so reactivating (PATCH `isActive: true`) restores it exactly.
   */
  deactivateCategory: {
    parameters: {
      path: {
        /**
         * The category id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The deactivated category.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CategoryResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such category.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Deactivate a platform offer
   *
   * Admin only, platform offers only. DELETE deactivates and returns the offer; history and the code stay. Idempotent.
   */
  deactivatePlatformOffer: {
    parameters: {
      path: {
        /**
         * The offer id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The deactivated platform offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Deactivate a store offer
   *
   * Admin, the owner, or a manager; plain staff 403, cross-store 404. DELETE deactivates (`isActive: false`) and returns the offer — the row, targets and redemption history stay, the code stays taken, and approval is untouched. Idempotent: deactivating an inactive offer returns it unchanged. PATCH `isActive: true` reactivates without re-approval.
   */
  deactivateStoreOffer: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The offer id.
         */
        offerId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The deactivated offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete the signed-in customer’s account
   *
   * CUSTOMER ONLY. A rider cannot self-delete (403): a rider asks via `POST /me/deletion-request` and only an admin may approve, moving them to temporary-deleted first. For a customer this anonymises the account, scrubs saved addresses, removes device tokens, notifications and favourites, and revokes every session, in one transaction. Order and financial history is kept for accounting. The same phone can register again afterwards. Blocked with 409 `ACCOUNT_HAS_ACTIVE_ORDERS` while a non-terminal order exists, and 409 `ACCOUNT_ANONYMISATION_BLOCKED` (`params.blockers`: `pending_refund`, `open_return`) while money is still in motion. Cookie-authenticated callers must send the CSRF header.
   */
  deleteAccount: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The account is deleted and every session revoked. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_HAS_ACTIVE_ORDERS`: an order is still in progress; `ACCOUNT_ANONYMISATION_BLOCKED`: a refund or return is still open.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete a saved delivery address
   *
   * Soft delete. Deleting the default promotes the most recently created remaining address, so exactly one default remains whenever any address does.
   */
  deleteAddress: {
    parameters: {
      path: {
        /**
         * The address id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The address is deleted. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such address — including one belonging to another customer.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete a banner
   *
   * Admin only. Removes the row and returns the banner as it was; the `banner.delete` audit row keeps the record. To take a banner down reversibly, PATCH `isActive: false` instead.
   */
  deleteBanner: {
    parameters: {
      path: {
        /**
         * The banner id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The deleted banner, as it was.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BannerResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such banner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete a delivery fee tier
   *
   * Admin, the owner, or a manager of the store. Plain staff are read-only (403); another owner’s store is 404.
   */
  deleteDeliveryTier: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The delivery tier id.
         */
        tierId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The tier is deleted. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or no such tier on it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete a delivery zone
   *
   * Admin, the owner, or a manager of the store. Plain staff are read-only (403); another owner’s store is 404.
   */
  deleteDeliveryZone: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The delivery zone id.
         */
        zoneId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The zone is deleted. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or no such zone on it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete a product (soft)
   *
   * Admin, the store owner, or a manager; plain staff 403, cross-store 404. Soft-delete: the product leaves every API view, its history (inventory, order items) stays, and its English name is freed for a new product in the store. Deleting an already-deleted product is 404.
   */
  deleteProduct: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The product was soft-deleted.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete a variant (deactivate)
   *
   * Admin, the store owner, or a manager; plain staff 403, cross-store 404. Deactivates the variant and returns it: the row and its cart/order history stay, it leaves the public shelf, and its name and SKU stay taken. Idempotent — deleting an inactive variant answers it unchanged. PATCH `isActive: true` reactivates.
   */
  deleteProductVariant: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
        /**
         * The variant id.
         */
        variantId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The deactivated variant.
       */
      200: {
        content: {
          "application/json": components["schemas"]["VariantResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or variant — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Delete a store
   *
   * Owner only. Soft delete, refused with 409 `STORE_HAS_OPEN_ORDERS` while any non-terminal order exists. The slug is freed for reuse.
   */
  deleteStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The store is deleted. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `STORE_HAS_OPEN_ORDERS`: orders are still in progress.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Complete my delivery
   *
   * Rider role only, own picked-up order only. Requires the code verified first (409 `DELIVERY_CODE_NOT_VERIFIED`). The database records the rider earning, the paid COD payment collected by the rider, and frees the rider back to online (unless forced offline mid-delivery). Repeating answers the same completion. No body. Cookie-authenticated callers must send the CSRF header.
   */
  deliverRiderOrder: {
    parameters: {
      path: {
        /**
         * The assigned order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Delivered; earning and COD recorded.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderDeliveryCompletion"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order for this rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `DELIVERY_CODE_NOT_VERIFIED` before verification, or `INVALID_ORDER_STATE` when not picked up.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Discard a stock batch
   *
   * Admin, the store owner, or a manager; plain staff 403, cross-store 404. DELETE discards (`status: "discarded"`) and returns the row — the table has no soft-delete and order history references batches, so the row stays as the disposal record, remainder included. Idempotent: discarding a discarded batch answers it unchanged. No spoilage movement is written; reconcile stock with a spoilage movement. Audited (`batch.update`).
   */
  discardStoreBatch: {
    parameters: {
      path: {
        /**
         * The batch id.
         */
        batchId: string;
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The discarded batch.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BatchResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or batch — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Download a confirmed upload
   *
   * The confirmed bytes for the owner, or for an admin reviewing a private document. Private downloads are audited and served no-store. An unconfirmed grant answers 422.
   */
  downloadUpload: {
    parameters: {
      path: {
        /**
         * The upload id from the grant.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The file bytes, with the verified content type.
       */
      200: {
        content: {
          "application/pdf": string;
          "image/jpeg": string;
          "image/png": string;
          "image/webp": string;
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such upload for this caller. Another user’s upload id answers identically, so existence is not revealed.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Drop my assigned order before pickup
   *
   * Rider role only, own assigned order only, before pickup only — after pickup, report a failed delivery instead. The order returns to `ready_for_pickup`, the rider is freed, and the order is immediately re-offered to other riders; the dropper is never re-offered it and cannot claim it from the pull listing. The optional reason is audited. Cookie-authenticated callers must send the CSRF header.
   */
  dropRiderOrder: {
    parameters: {
      path: {
        /**
         * The assigned order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["DropOrderBody"];
      };
    };
    responses: {
      /**
       * Dropped and re-dispatched.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderOrderDropResult"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order for this rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: not assigned, or already picked up (report a failed delivery instead).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Auto-submit eSewa form page for URL-only clients
   *
   * Re-issues the signed eSewa form for one pending payment as an auto-submit HTML page, for clients that can only open URLs (the mobile app cannot POST the initiation form). The caller presents the initiation form’s `signature`; the form is re-derived from the stored payment and the signature must match it exactly, so the page can only ever re-post that same payment’s form. Nothing is written and no outcome is judged here — the return route decides. A disabled provider answers 501, an unknown or non-eSewa payment 404, a decided attempt 409, a mismatched signature 401. Rate-limited per IP; `no-store` and `no-referrer` so the signature is neither cached nor leaked to eSewa.
   */
  esewaPaymentHandoff: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * The pending eSewa payment (its `transaction_uuid`).
         */
        paymentId: string;
        /**
         * The `signature` field from the initiation redirect.
         */
        signature: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The auto-submit form page posting to eSewa.
       */
      200: {
        content: {
          "text/html": string;
        };
      };
      /**
       * `UNAUTHORIZED`: the signature does not match this payment’s form.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such eSewa payment.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PAYMENT_STATUS_CONFLICT`: the attempt is already decided or was never handed out.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_IMPLEMENTED`: eSewa is disabled.
       */
      501: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Browser return from a failed eSewa payment
   *
   * eSewa’s `failure_url`. It carries no documented signed payload and names no payment, so it judges nothing: the attempt stays `pending` until superseded or a verified callback decides it. Answers a JSON acknowledgement, or a 302 to `PAYMENT_RETURN_REDIRECT_URL` with `outcome=failed` when configured.
   */
  esewaPaymentReturnFailure: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Acknowledged; nothing was judged.
       */
      200: {
        content: {
          "application/json": {
            outcome: "failed";
            paymentId: null;
            received: true;
          };
        };
      };
      /**
       * Redirect to the configured storefront landing page.
       */
      302: {
        content?: never;
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Fail a pending refund (admin)
   *
   * Admin only. Terminal: a failed refund cannot later be processed, and its amount is freed under the refund cap so a corrected refund can be queued. The required `reason` is stored on the refund — the customer sees it on the order detail — and the decision is audited with the queued reason preserved. Failing an already-decided refund is 409. Cookie-authenticated callers must send the CSRF header.
   */
  failAdminRefund: {
    parameters: {
      path: {
        /**
         * The refund id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["FailRefundBody"];
      };
    };
    responses: {
      /**
       * The refund as failed.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRefund"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such refund.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `REFUND_STATUS_CONFLICT`: the refund is already decided (params carry `fromStatus`/`toStatus`) — processed and failed are terminal, so a repeat decision never moves money twice.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one saved delivery address
   *
   * One of the caller’s own addresses. An id belonging to another customer answers the same 404 as a missing one.
   */
  getAddress: {
    parameters: {
      path: {
        /**
         * The address id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The address.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AddressResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such address — including one belonging to another customer.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one banner (admin)
   *
   * Admin only. Inactive and expired banners are returned.
   */
  getAdminBanner: {
    parameters: {
      path: {
        /**
         * The banner id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The banner.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BannerResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such banner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one category (admin)
   *
   * Admin only. Inactive categories are returned.
   */
  getAdminCategory: {
    parameters: {
      path: {
        /**
         * The category id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The category.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CategoryResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such category.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one offer (admin)
   *
   * Admin only. Any scope, every state.
   */
  getAdminOffer: {
    parameters: {
      path: {
        /**
         * The offer id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Ops dashboard summary (admin)
   *
   * Admin only. One screen of operations: today (Asia/Kathmandu) orders placed/delivered/cancelled and GMV, payments paid and refunds processed, dispatch offers/accepts and riders online/busy; the live alert signals (inventory drift, refunds pending over 48h, low-stock count, stale ready orders, queue depths) read exactly as the alert-evaluation job judges them; readiness; and this process’s alert dispatch + maintenance-job health (on a split api/worker deployment those live on the worker — `evaluatedInThisProcess` says which truth the answer carries). Range history stays on `/admin/reports/*`; queue drill-down on `/admin/queues`. Counts and money totals only: no PII, ids, webhook URLs or DSNs.
   */
  getAdminOpsSummary: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The ops summary snapshot.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminOpsSummary"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Platform overview report (admin)
   *
   * Admin only. Aggregates for a whole-Asia/Kathmandu-day range (`from`/`to`, inclusive, at most 366 days; defaults to the last 30 days): orders placed in range by current status (every status, zero-filled) with the cancellation rate, and the delivered cohort’s money — GMV (settlement gross: goods after store-funded discount plus packaging, delivery fee and tax excluded), average order value, commission earned and delivery margin from `v_order_settlement` — plus refunds processed in range and new users by role, stores and riders created in range. Money is NPR decimal strings; an inverted or over-long range is 422.
   */
  getAdminOverviewReport: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to 30 days ending at `to`.
         */
        from?: string;
        /**
         * Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.
         */
        to?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The admin overview report.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminOverviewReport"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Payments report + money reconciliation findings (admin)
   *
   * Admin only. Aggregates for a whole-Asia/Kathmandu-day range (`from`/`to`, inclusive, at most 366 days; defaults to the last 30 days): payments created in range by method/purpose/status, refunds queued in range by status, wallet ledger movements in range by reason with credits/debits split, and headline totals (collected split order vs wallet top-up, refunds processed in range, net). Beside the range, current values: the pending refund queue, total wallet liability, and the live reconciliation findings — orders whose stored payment status disagrees with their payments/refunds, wallets whose balance disagrees with their ledger, refunds pending over 48 hours — the same checks the nightly money-reconciliation job alerts on, computed in the same read-only snapshot. Report-only: nothing is auto-fixed. Money is NPR decimal strings; an inverted or over-long range is 422.
   */
  getAdminPaymentsReport: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to 30 days ending at `to`.
         */
        from?: string;
        /**
         * Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.
         */
        to?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The payments report with current reconciliation findings.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PaymentsReport"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Approval-queue summary (admin)
   *
   * Admin only. One snapshot of every back-office queue — pending stores, pending offers, pending rider KYC, pending refunds (with the >48h stale subset), requested returns, requested rider payouts, pending settlements, unconfirmed failed-delivery reports, stale ready orders and today’s customer support issue reports — each as a count plus the oldest waiting item’s queue-entry instant (`oldestAt`, null when empty). All counts are read in one statement against `generatedAt`, and each matches its underlying list’s queue filter (e.g. `stores` is `GET /admin/stores?status=pending`). Counts and timestamps only: no PII, ids or amounts.
   */
  getAdminQueues: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The queue summary snapshot.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminQueuesResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one refund (admin)
   *
   * Admin only. The queue row in full, decided or pending.
   */
  getAdminRefund: {
    parameters: {
      path: {
        /**
         * The refund id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The refund.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRefund"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such refund.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one rider with signed document URLs (admin)
   *
   * Admin only. The full profile with masked identity numbers and each attached document carrying a signed download URL minted for this read, expiring within five minutes and bound to the requesting admin. The URL is a bearer capability — never log or share it; fetching it is audited. There is no public URL.
   */
  getAdminRider: {
    parameters: {
      path: {
        /**
         * The rider profile id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The rider with documents and signed URLs.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider profile.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read one rider payout (admin)
   *
   * Admin only. The payout, its rider, and the earnings it bundles (their sum is what processing pays). Account reference masked.
   */
  getAdminRiderPayout: {
    parameters: {
      path: {
        /**
         * The payout id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The payout with rider and earnings.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderPayoutDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such payout for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Riders report: deliveries, earnings, COD outstanding (admin)
   *
   * Admin only. For a whole-Asia/Kathmandu-day range (`from`/`to`, inclusive, at most 366 days; defaults to the last 30 days): deliveries and the rider earnings they created, per rider and in total, beside each rider’s COD cash still held — a current value from `v_rider_balance`, not a range value. Rows are riders with deliveries in range or COD outstanding now, at most 100 with the true total; ids only, no names or phones. Money is NPR decimal strings; an inverted or over-long range is 422.
   */
  getAdminRidersReport: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to 30 days ending at `to`.
         */
        from?: string;
        /**
         * Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.
         */
        to?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The admin riders report.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRidersReport"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List platform settings (admin)
   *
   * Admin only. Every allowlisted setting with its current value, seeded default, description and last-writer provenance, in catalog order. Internal platform_settings rows are never included.
   */
  getAdminSettings: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The allowlisted settings.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PlatformSettingsResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read one store settlement (admin)
   *
   * Admin only. The batch, its store, and the orders it holds (snapshot amounts; a failed batch’s items carry `releasedAt`).
   */
  getAdminSettlement: {
    parameters: {
      path: {
        /**
         * The settlement id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The settlement with its orders.
       */
      200: {
        content: {
          "application/json": components["schemas"]["SettlementDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such settlement for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one store (admin)
   *
   * Admin only. Full profile plus owner and product/staff counts.
   */
  getAdminStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminStoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such live store (soft-deleted stores are gone from admin surfaces too).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Startup configuration for mobile clients
   *
   * The force-update gate, maintenance switch, support phone, default language and COD availability. Public because a client must read this before it can authenticate. Reads the settings table per request, so an admin settings patch is visible immediately.
   */
  getAppConfig: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The current values.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AppConfig"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Support contact information
   *
   * The published support phone from the `support_phone` platform setting ("" when none is configured; hide the call action). Public, like `GET /app/config`: a customer who cannot sign in is exactly who needs it. No support email or hours exist in settings, so none are published. Briefly cacheable (`Cache-Control: public, max-age=30`); the origin reads the setting per request.
   */
  getAppSupport: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The current support contact information.
       */
      200: {
        headers: {
          "Cache-Control"?: string;
        };
        content: {
          "application/json": components["schemas"]["SupportInfo"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read the active cart at a store
   *
   * One active cart per customer per store. With no active cart at an approved store the answer is the empty envelope (`cart: null`, no items, `"0.00"` subtotal) and nothing is written — the cart row is created by the first add. Lines are priced and stocked live: totals use current prices, `unitPriceAtAdd` keeps the first-add snapshot and `priceChanged` flags a moved price per line. A cart at a store since suspended stays readable; a missing or unapproved store with no cart is 404.
   */
  getCart: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * The store whose cart to read. Carts are per store: a customer may hold one active cart at each store they shop from.
         */
        storeId: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The whole cart envelope as it now stands.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CartResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no live store with that id and no cart there.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get the public category tree
   *
   * Public: anonymous shoppers browse the taxonomy before login. Active roots with nested active children, siblings ordered by `sortOrder`, then `nameEn`, then `id`. An inactive category hides its whole subtree. Briefly cacheable (`Cache-Control: public, max-age=60`).
   */
  getCategoryTree: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The active category tree.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CategoryTreeResponse"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * One system default image file
   *
   * Serves exactly the manifest files (`<slug>.webp`); anything else is 404. Immutable cache headers.
   */
  getDefaultImageFile: {
    parameters: {
      path: {
        /**
         * File name from the manifest URL, e.g. "tomato.webp".
         */
        file: string;
        /**
         * Image kind.
         */
        kind: "products" | "categories" | "store";
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The WebP image bytes.
       */
      200: {
        content: {
          "image/webp": string;
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Quote delivery to a point
   *
   * Public for approved stores (anonymous shoppers quote before login); a pending, suspended, closed or missing store is the same 404. The verdict is always 200: `serviceable` plus `reason` (`out_of_range` / `no_fee_tier` / `store_closed`), distance, fee and minimum order. A covering active zone prices before tiers; a zone does not extend the delivery radius.
   */
  getDeliveryQuote: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Latitude, within Nepal (26.3 to 30.5).
         */
        latitude: number;
        /**
         * Longitude, within Nepal (80 to 88.3).
         */
        longitude: number;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The quote verdict.
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeliveryQuoteResponse"];
        };
      };
      /**
       * `NOT_FOUND`: no approved store with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one delivery fee tier
   *
   * Admin, the owner, or any staff of the store. Another owner’s store is 404.
   */
  getDeliveryTier: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The delivery tier id.
         */
        tierId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The tier.
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeliveryTierResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or no such tier on it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one delivery zone
   *
   * Admin, the owner, or any staff of the store. Another owner’s store is 404.
   */
  getDeliveryZone: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The delivery zone id.
         */
        zoneId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The zone.
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeliveryZoneResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or no such zone on it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Liveness probe
   *
   * Reports that the process is running. Deliberately checks no dependency: a liveness probe that reads the database makes an orchestrator restart healthy processes during a database blip.
   */
  getHealth: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The process is alive.
       */
      200: {
        content: {
          "application/json": components["schemas"]["Liveness"];
        };
      };
    };
  };
  /**
   * Home feed
   *
   * Targeted banners, live flash deals, ordered featured categories, just-for-you products and nearby stores for a pin (defaults to Kathmandu centre).
   */
  getHomeFeed: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Banner audience: all, new or returning.
         */
        audience?: "all" | "new" | "returning";
        /**
         * Banner targeting district, e.g. Kathmandu.
         */
        district?: string;
        /**
         * Pin latitude; defaults to Kathmandu centre.
         */
        latitude?: number;
        /**
         * Pin longitude; defaults to Kathmandu centre.
         */
        longitude?: number;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The home feed.
       */
      200: {
        content: {
          "application/json": components["schemas"]["HomeFeed"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one of my returns
   *
   * Customer only. The claim in full: lines with their claimed shares, evidence photo upload ids (private — download as owner through `/me/uploads/:id/download`), review state and settlement.
   */
  getMyReturn: {
    parameters: {
      path: {
        /**
         * The return id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The return.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read my rider balance
   *
   * Rider role only; 404 before onboarding. Unpaid earnings, open payouts, COD cash collected/remitted/still held, net payable (earnings minus cash held — negative while the rider holds more cash than earnings), the available balance a payout request is judged against, paid-out total, and COD collection today plus the last seven Asia/Kathmandu days. All money is a decimal string. No KYC gate: a rider whose KYC lapsed still reaches their money.
   */
  getMyRiderBalance: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The money position.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderBalance"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read one of my payouts with its earnings
   *
   * Rider role only. The payout plus the earnings it bundles. Another rider’s payout is the same 404 as a missing one.
   */
  getMyRiderPayout: {
    parameters: {
      path: {
        /**
         * The payout id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The payout with bundled earnings.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderPayoutDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such payout for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read my rider profile
   *
   * Rider role only. The profile with KYC status, rejection reason, masked identity numbers and attached documents (status + upload id; documents are private and have no public URL). Before onboarding this is 404.
   */
  getMyRiderProfile: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The rider profile.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderProfile"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read one of my orders in full
   *
   * The caller’s order with its snapshot lines (including fulfilled quantities once packed), money breakdown, store summary, delivery snapshot, status history, payment method/status with the payment summary (captured, refunded, pending-refund, net, amount due and the split by method), schedule and any refunds with their destinations. Another customer’s order, a missing id and a malformed id are the same 404. The delivery code is never returned: only its HMAC is stored, so the code from the placement 201 is the only copy and the client stores it. This is the status-polling surface (ADR 0022): the response carries a weak `ETag` over the representation and `Cache-Control: private, no-cache`; a poll sending the tag back as `If-None-Match` answers 304 with no body while nothing changed, and the full detail the moment it has.
   */
  getOrder: {
    parameters: {
      path: {
        /**
         * The order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: {
        /**
         * The `ETag` from the previous poll of this order. A match answers 304; ownership is judged first, so a tag never confirms another customer’s order.
         */
        "If-None-Match"?: string;
      };
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The order in full.
       */
      200: {
        headers: {
          "Cache-Control"?: string;
          ETag?: string;
        };
        content: {
          "application/json": components["schemas"]["OrderDetail"];
        };
      };
      /**
       * Nothing changed since the `If-None-Match` tag; no body.
       */
      304: {
        headers: {
          ETag?: string;
        };
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order of the caller’s.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Track one of my orders live
   *
   * The caller’s order as live tracking renders it: status, timeline stamps, store pin/name/phone, the delivery snapshot pin, an ETA range, and — only while the order is `rider_assigned` or `picked_up` — the rider card (first name, vehicle type, rating) with their current pin and its freshness (`locationUpdatedAt`, `stale` past three minutes). Before assignment and after delivery or cancellation `rider` is null: no rider location outside the active delivery, and the phone, full name and plate are never returned in any status. The ETA is a five-minute-bucketed range from remaining prep (`avgPrepMinutes`), straight-line distance and an assumed speed, or null when not estimable (terminal order, missing/stale rider pin, far-future schedule). Replacement and cancelled orders answer normally with their timeline. Another customer’s order, a missing id and a malformed id are the same 404. Polling per ADR 0022: weak `ETag` over the representation (it moves with every rider ping), `Cache-Control: private, no-cache`, 304 on a matching `If-None-Match`; ownership is judged before the tag.
   */
  getOrderTracking: {
    parameters: {
      path: {
        /**
         * The order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: {
        /**
         * The `ETag` from the previous poll of this tracking read. A match answers 304; ownership is judged first, so a tag never confirms another customer’s order.
         */
        "If-None-Match"?: string;
      };
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The order’s live tracking representation.
       */
      200: {
        headers: {
          "Cache-Control"?: string;
          ETag?: string;
        };
        content: {
          "application/json": components["schemas"]["OrderTracking"];
        };
      };
      /**
       * Nothing changed since the `If-None-Match` tag; no body.
       */
      304: {
        headers: {
          ETag?: string;
        };
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order of the caller’s.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one variant
   *
   * Public when the variant and product are active and the store approved. An inactive variant, inactive product, or unapproved store is visible only to a signed-in caller with store access (owner, staff, admin) and is the same 404 as missing for everyone else.
   */
  getProductVariant: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
        /**
         * The variant id.
         */
        variantId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The variant.
       */
      200: {
        content: {
          "application/json": components["schemas"]["VariantResponse"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or variant — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get the signed-in user’s profile
   *
   * The full phone number is returned: it is the caller’s own. A session whose account no longer exists answers 401.
   */
  getProfile: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The caller’s profile.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ProfileResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get a public offer by id
   *
   * Public. One approved, active, in-window, not-exhausted offer addressed by id — the landing for banner `offer` targets. A store offer carries its store summary (slug for the canonical storefront link) and answers only while that store is approved; a platform offer carries `store: null` and applies everywhere. Pending, rejected, inactive, out-of-window, exhausted and missing ids answer the same 404. Briefly cacheable (`Cache-Control: public, max-age=30`).
   */
  getPublicOffer: {
    parameters: {
      path: {
        /**
         * The offer id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The public offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PublicOfferDetail"];
        };
      };
      /**
       * `NOT_FOUND`: no currently-public offer with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get a public product by id
   *
   * Public. One active product of an approved store: variants with live `availableUnits`, applicable offers summarized, freshness/return policy, and a store summary (`slug`, names, `openNow`). Inactive, deleted and unapproved-store products answer the same 404 as missing. Briefly cacheable (`Cache-Control: public, max-age=30`).
   */
  getPublicProduct: {
    parameters: {
      path: {
        /**
         * The product id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The public product.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PublicProductDetail"];
        };
      };
      /**
       * `NOT_FOUND`: no active product of an approved store with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Fetch a confirmed public file
   *
   * Public-purpose imagery (store logos/banners, product/category/banner images) for anonymous shoppers, with immutable cache headers. Private purposes, unconfirmed grants and absent keys all answer the same 404.
   */
  getPublicUpload: {
    parameters: {
      path: {
        /**
         * The <uuid>.<ext> segment of the fileKey.
         */
        fileName: string;
        /**
         * The public purpose segment of the fileKey.
         */
        purpose: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The file bytes, with the verified content type.
       */
      200: {
        content: {
          "image/jpeg": string;
          "image/png": string;
          "image/webp": string;
        };
      };
      /**
       * `NOT_FOUND`: no such upload for this caller. Another user’s upload id answers identically, so existence is not revealed.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Readiness probe
   *
   * Reports whether this instance should receive traffic. Checks the database always, and the cache only when REDIS_URL is configured. Returns 503 when any check fails, because a load balancer reads the status code and ignores the body.
   */
  getReadiness: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Every configured dependency is up.
       */
      200: {
        content: {
          "application/json": components["schemas"]["Readiness"];
        };
      };
      /**
       * At least one dependency is down. The body names which.
       */
      503: {
        content: {
          "application/json": components["schemas"]["Readiness"];
        };
      };
    };
  };
  /**
   * Rider Admin 360 detail
   *
   * One rider 360. Signed document URLs live on `GET /admin/riders/{id}`.
   */
  getRiderAdminRider: {
    parameters: {
      path: {
        /**
         * The row id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The rider 360.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAdmin360"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * My COD ledger
   *
   * Collected/deposited/held per Kathmandu day, pending deposits, deadline hour, cap and overdue state.
   */
  getRiderCodLedger: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The COD ledger.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CodLedger"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get my active delivery
   *
   * Rider role only; 404 before onboarding and when no delivery is active. The assigned/picked-up order with pickup store, drop-off, items, payment method and the COD amount to collect. The customer is named by first name only and the phone is masked until pickup, full after. The delivery code is never returned — only its hash exists server-side.
   */
  getRiderCurrentOrder: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The active delivery.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderCurrentOrder"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: not onboarded, or no active delivery.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get the rider’s latest deletion request
   *
   * Rider only. `{ request: null }` when the rider has never asked; otherwise the latest request with its status and, on rejection, the admin’s reason.
   */
  getRiderDeletionRequest: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The latest deletion request, or null.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderDeletionRequestState"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * My rider registration
   *
   * Draft/submitted/under-review/approved/rejected state with masked identity numbers, documents and review SLA. `status: none` when never started.
   */
  getRiderRegistration: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The registration state.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderRegistration"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Search suggestions (synonym-aware)
   *
   * Romanised/Nepali synonyms expand the query (golbheda → tomato) before product matching.
   */
  getSearchSuggestions: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Search text; romanised/Nepali synonyms expand it.
         */
        q: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Suggestions.
       */
      200: {
        content: {
          "application/json": components["schemas"]["SearchSuggestions"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Fetch a private file with a signed URL
   *
   * No session: the signed URL itself is the credential (minted for an admin by the KYC review detail read, expiring within five minutes, bound to the minting admin). Expired, tampered, malformed and absent grants all answer the same 404; public purposes are refused here. A successful fetch is audited under the minting admin and served no-store.
   */
  getSignedUpload: {
    parameters: {
      path: {
        /**
         * The <uuid>.<ext> segment of the fileKey.
         */
        fileName: string;
        /**
         * The private purpose segment of the fileKey.
         */
        purpose: string;
      };
      query: {
        /**
         * The admin the URL was minted for.
         */
        actor: string;
        /**
         * Unix expiry seconds, as minted.
         */
        expires: string;
        /**
         * The HMAC signature, as minted.
         */
        signature: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The file bytes, with the verified content type.
       */
      200: {
        content: {
          "application/pdf": string;
          "image/jpeg": string;
          "image/png": string;
          "image/webp": string;
        };
      };
      /**
       * `NOT_FOUND`: no such upload for this caller. Another user’s upload id answers identically, so existence is not revealed.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one store
   *
   * Owner, staff of the store, or admin. Not public: the customer-facing profile is discovery by slug (`GET /stores/{slug}`, T4.01).
   */
  getStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one stock batch
   *
   * Admin, the store owner, or any staff of the store; cross-store 404, including a batch named under the wrong product.
   */
  getStoreBatch: {
    parameters: {
      path: {
        /**
         * The batch id.
         */
        batchId: string;
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The batch.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BatchResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or batch — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get an approved store by id
   *
   * Public. The slug profile addressed by id, for UUID references (banner `store` targets, deep links) that must resolve to the canonical slug page. Pending, suspended, closed, deleted and missing ids answer the same 404; the console read (`GET /stores/{id}`) remains the owner’s view of every state. Briefly cacheable (`Cache-Control: public, max-age=30`).
   */
  getStoreById: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The approved store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PublicStoreDetail"];
        };
      };
      /**
       * `NOT_FOUND`: no approved store with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get an approved store by slug
   *
   * Public. The shopper-facing profile: contact, pin, rating, open verdict, hours grid, delivery tiers and active-zone summary. Pending, suspended, closed, deleted and missing slugs answer the same 404. A UUID segment is the console read (`GET /stores/{id}`), not this operation. Briefly cacheable (`Cache-Control: public, max-age=30`).
   */
  getStoreBySlug: {
    parameters: {
      path: {
        /**
         * The store slug, as listed by discovery.
         */
        slug: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The approved store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PublicStoreDetail"];
        };
      };
      /**
       * `NOT_FOUND`: no approved store with that slug.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Browse and search an approved store’s catalog
   *
   * Public. Active products of an approved store only — a pending, suspended, closed, deleted or missing store is the same 404. Each product embeds its active variants with live `availableUnits` (out-of-stock variants show `"0"`, never hidden), `minVariantPrice`, `inStock`, and the approved, in-window offers applicable to it (store, platform and targeted; summarized, no discount computed). `categoryId` rolls up active subcategories. `query` is ranked trigram search over the English name, Nepali name and search keywords (`golbheda`, `गोलभेडा` and `tomato` all find the tomato); with a query the order is relevance, without one shelf order. Keyset pagination; briefly cacheable (`Cache-Control: public, max-age=30`). The management-shaped shelf (`GET /stores/{id}/products`) remains the owner’s view.
   */
  getStoreCatalog: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Only products in this category or any of its active subcategories (products are filed in leaf categories, so a parent rolls up). An unknown or inactive category simply matches no products.
         */
        categoryId?: string;
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. A cursor is a position in one ordering (relevance with a query, shelf order without): restart the walk when the query or filters change.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Ranked search over the English name, Nepali name and search keywords: substring matches plus trigram similarity, so `golbheda`, `गोलभेडा` and `tomato` all find the tomato and a typo like `tomto` still ranks it first. `%` and `_` are literal characters. With a query, results order by relevance; without one, by shelf order.
         */
        query?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One keyset page of the store’s catalog.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CatalogResponse"];
        };
      };
      /**
       * `NOT_FOUND`: no approved store with that id.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get the weekly hours grid
   *
   * Admin, the owner, or any staff of the store. Another owner’s store is 404. Always the full seven-day grid; `configured: false` means no hours are stored and the store counts as open whenever switched on.
   */
  getStoreHours: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The hours grid.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreHoursResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one product’s stock position
   *
   * Admin, the store owner, or any staff of the store; cross-store 404. On-hand, reserved and available quantities as decimal strings, the low-stock threshold and flag, and `inStock`. A soft-deleted product is 404.
   */
  getStoreInventoryItem: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The stock position.
       */
      200: {
        content: {
          "application/json": components["schemas"]["InventoryItemResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one store offer (management)
   *
   * Admin, the owner, or staff of the store (plain staff included — reads are not manager-only). Another store’s offer, and a platform offer, are the same 404 as missing.
   */
  getStoreOffer: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The offer id.
         */
        offerId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read one store order in full
   *
   * The order with its snapshot lines (including weighed quantities), money breakdown, customer name and phone in full (the store may need to call about a substitution), delivery snapshot, status history with actors, payment method/status, schedule and any refunds. Another store’s order, a missing id and a malformed id are the same 404. The delivery code is never returned: only its HMAC is stored and the store has no use for the secret.
   */
  getStoreOrder: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The order id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The order in full.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOrderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller, or no such order at this store (another store’s order is the same).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one product
   *
   * Public when the product is active and the store approved. An inactive product, or one of an unapproved store, is visible only to a signed-in caller with store access (owner, staff, admin) and is the same 404 as missing for everyone else. A soft-deleted product is 404 for everyone. The detail embeds the variants in creation order — active only publicly, inactive included for store access.
   */
  getStoreProduct: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The product with its variants.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ProductDetailResponse"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get one store return
   *
   * Admin, the store owner, or store staff. The claim in full, including the customer’s phone and evidence photo upload ids (the bytes download through `/me/uploads/:id/download` for the photo’s owner or an admin — photos are private).
   */
  getStoreReturn: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The return id.
         */
        returnId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The return.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Store sales report: daily orders/revenue, top products
   *
   * The store’s owner, managers and plain staff (and admins). For a whole-Asia/Kathmandu-day range (`from`/`to`, inclusive, at most 366 days; defaults to the last 30 days): one zero-filled row per day with orders placed that day and orders delivered that day with their settlement-gross revenue (goods after store-funded discount plus packaging; delivery fee and tax excluded), range totals, and the top 10 products by delivered line revenue. No commission or settlement-net figures — those stay owner/manager. Another store’s people answer 404. Money is NPR decimal strings; an inverted or over-long range is 422.
   */
  getStoreSalesReport: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * First day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to 30 days ending at `to`.
         */
        from?: string;
        /**
         * Last day of the range, `YYYY-MM-DD` in Asia/Kathmandu, inclusive. Defaults to today in Asia/Kathmandu. The span may not exceed 366 days.
         */
        to?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The store sales report.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreSalesReport"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or the caller has no relationship to it (existence is not confirmed).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read one of my store’s settlements
   *
   * Store owner and manager only — financial visibility. Plain staff answer 403; another store’s settlement is the same 404 as a missing one. The batch plus its orders (a failed batch shows its reason and released items). Admins may read here too.
   */
  getStoreSettlement: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The settlement id.
         */
        settlementId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The settlement with its orders.
       */
      200: {
        content: {
          "application/json": components["schemas"]["SettlementDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN`: plain staff cannot see store finances, or the role cannot reach this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such settlement for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Count my unread notifications
   *
   * The exact number of unread in-app notifications in the caller’s inbox — the badge count. Delivery copies never count.
   */
  getUnreadNotificationCount: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The unread count.
       */
      200: {
        content: {
          "application/json": components["schemas"]["UnreadCountResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Read one upload grant
   *
   * The owner’s view of a grant, including its status and, for a confirmed public-purpose file, its publicUrl.
   */
  getUpload: {
    parameters: {
      path: {
        /**
         * The upload id from the grant.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The upload grant.
       */
      200: {
        content: {
          "application/json": components["schemas"]["UploadResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such upload for this caller. Another user’s upload id answers identically, so existence is not revealed.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * My wallet balance and ledger
   *
   * The caller’s wallet balance (NPR decimal string) with one newest-first, keyset-paginated page of the ledger that produced it: signed amounts, the running `balanceAfter` per entry, and the order/payment each entry belongs to. Balance and page are one snapshot. The balance only ever moves through ledger entries; a customer who has never transacted reads `0.00` with an empty ledger — the wallet row is created lazily by the first entry, never by this read. Page with `ledger.nextCursor` until it is null.
   */
  getWallet: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `ledger.nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Ledger page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The balance and one ledger page, newest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["WalletResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Go offline (unavailable for dispatch)
   *
   * Rider role only; 404 before onboarding. Refused with 409 `RIDER_BUSY` while a delivery is in hand (`busy`, or an assigned/picked-up order) — finish or drop it first. Open dispatch offers are cancelled with the flip. Already offline is an idempotent success. No body. Cookie-authenticated callers must send the CSRF header.
   */
  goRiderOffline: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Offline, with the last known pin.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAvailability"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RIDER_BUSY`: a delivery is in progress.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Go online (available for dispatch)
   *
   * Rider role only; 404 before onboarding. Requires approved KYC (403 `KYC_REQUIRED` otherwise, including a licence date that has passed) and a current location: send the `latitude`/`longitude` pair with the call, or ping `POST /me/rider/location` within the last 5 minutes first — without a fresh pin the answer is 422 `LOCATION_REQUIRED`. Mid-delivery (`busy`) is 409 `RIDER_BUSY`; already online is an idempotent success. Cookie-authenticated callers must send the CSRF header.
   */
  goRiderOnline: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["RiderOnlineBody"];
      };
    };
    responses: {
      /**
       * Online, with the current pin.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAvailability"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is not approved.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RIDER_BUSY`: a delivery is in progress.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `LOCATION_REQUIRED` without a fresh pin, or `VALIDATION_ERROR` for coordinates outside Nepal / an unpaired coordinate.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Initiate a payment for one of my orders
   *
   * Starts paying the caller’s order by `method`. The amount is never the client’s: it is the order’s current total, read under the order lock inside the initiating transaction, so a weighed total is charged as weighed. `wallet` debits the wallet ledger and pays immediately (a COD order switches to wallet); `esewa`/`khalti` create a `pending` payment, switch the order’s method — an unpaid online order cannot be accepted by the store — and answer the provider `redirect` (eSewa form fields to POST, Khalti payment URL). A provider disabled for lack of merchant credentials answers 501 `NOT_IMPLEMENTED` before writing anything: no pending payment, no method switch, order unpaid. `cod` needs no initiation (cash is recorded at delivery) and is refused 409 `ORDER_NOT_PAYABLE` with `reason: cod_needs_no_initiation`; there is no switch back to COD here. The `Idempotency-Key` header is required and scoped to the payer: first initiation answers 201, a replay with the same key/order/method answers 200 with the same payment, the same key for a different order or method is 409 `IDEMPOTENCY_CONFLICT`. A live `pending` attempt for the same method at the current total is reused (200); any other pending attempt is superseded to `failed`. Payable means a non-terminal order (`pending`…`picked_up`) whose `payment_status` is `pending`/`failed` with nothing captured yet — a paid, cancelled, rejected or delivered order is 409 `ORDER_NOT_PAYABLE` naming the reason. Another customer’s order is the same 404 as a missing one. Cookie-authenticated callers must send the CSRF header.
   */
  initiateOrderPayment: {
    parameters: {
      path: {
        /**
         * The order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: {
        /**
         * Client-minted key for this payment attempt, 8–100 characters of `[A-Za-z0-9._~-]` (a UUID fits). Reuse it only to retry the same order and method; mint a fresh key for a new attempt.
         */
        "Idempotency-Key": string;
      };
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["InitiatePaymentRequest"];
      };
    };
    responses: {
      /**
       * Idempotent replay of the payment this key created, or the live pending attempt for this method and total, reused.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OrderPayment"];
        };
      };
      /**
       * The created payment: `pending` for `esewa`/`khalti` with the provider `redirect`, `paid` for `wallet`.
       */
      201: {
        content: {
          "application/json": components["schemas"]["OrderPayment"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INSUFFICIENT_WALLET_BALANCE`: a wallet payment beyond the balance. Nothing was debited and no pending attempt was superseded.
       */
      402: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order of the caller’s.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ORDER_NOT_PAYABLE` (the `reason` param says why: `cod_needs_no_initiation`, `order_terminal`, `already_paid`, `already_refunded`, `nothing_to_pay` or `partially_paid`) or `IDEMPOTENCY_CONFLICT` (the key already initiated a different order or method). Nothing was charged.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VALIDATION_ERROR`: malformed shape, or a missing/malformed `Idempotency-Key` header.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_IMPLEMENTED`: the provider is disabled (no merchant credentials). Nothing was written — no pending payment, no method switch, order unpaid; pay by `wallet` or keep `cod`.
       */
      501: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Top up my wallet through a provider
   *
   * Starts adding `amount` (NPR 10–100,000 per top-up) to the caller’s wallet through `esewa` or `khalti`: a `pending` top-up payment is recorded and the provider `redirect` answered. The wallet is credited only when the verified provider callback confirms the exact amount — never at initiation — and exactly once, however often the callback is delivered. A disabled provider answers 501 `NOT_IMPLEMENTED` before writing anything: no pending top-up is recorded and the balance is untouched. The `Idempotency-Key` header is required and scoped to the payer (shared with order payments): first initiation answers 201, a replay with the same key/amount/method answers 200 with the same top-up (redirect re-issued while it is still pending), the same key for a different amount, method or purpose is 409 `IDEMPOTENCY_CONFLICT`. Top-ups are independent: several may pend at once and none supersedes another. Cookie-authenticated callers must send the CSRF header.
   */
  initiateWalletTopup: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: {
        /**
         * Client-minted key for this top-up attempt, 8–100 characters of `[A-Za-z0-9._~-]` (a UUID fits). Reuse it only to retry the same amount and method; mint a fresh key for a new top-up.
         */
        "Idempotency-Key": string;
      };
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["WalletTopupRequest"];
      };
    };
    responses: {
      /**
       * Idempotent replay of the top-up this key created, in whatever state it has since reached.
       */
      200: {
        content: {
          "application/json": components["schemas"]["WalletTopup"];
        };
      };
      /**
       * The created top-up: `pending`, with the provider `redirect`.
       */
      201: {
        content: {
          "application/json": components["schemas"]["WalletTopup"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `IDEMPOTENCY_CONFLICT`: the key already initiated a different amount, method or purpose. Nothing was charged.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VALIDATION_ERROR`: malformed shape, an amount outside NPR 10–100,000 (the field rule names the bound), or a missing/malformed `Idempotency-Key` header.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_IMPLEMENTED`: the provider is disabled (no merchant credentials). Nothing was written; balance untouched.
       */
      501: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List saved delivery addresses
   *
   * Default first, then most recently created. Deleted addresses never appear.
   */
  listAddresses: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The caller’s saved addresses.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AddressListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Browse the audit trail (admin)
   *
   * Admin only. Keyset pages over `audit_logs`, newest first, filterable by `entityType`/`entityId`, `actorId`, `action` and a half-open `from`/`to` instant window. `action` and `entityType` are closed allowlists spanning the API catalog (`store.approve`, entity `store`) and the DB-trigger snapshots (`stores.update`, entity `stores`); an unknown value is a 422, never an empty page. Payloads cross as stored with known secret/PII keys redacted on read; the actor is a summary with the phone masked last-4, null for system rows.
   */
  listAdminAudit: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Only this action: an API catalog action (`store.approve`, `settings.update`) or a DB-trigger snapshot action (`stores.update`). An unknown action is a 422, not an empty page.
         */
        action?: "assignment.accept" | "assignment.expire" | "assignment.offer" | "assignment.reject" | "auth.admin_created" | "auth.login" | "auth.login_blocked" | "auth.login_failed" | "auth.logout" | "auth.logout_all" | "auth.mfa_enrolled" | "auth.password_change" | "auth.password_reset" | "auth.recovery_code_used" | "auth.refresh_reuse" | "banner.create" | "banner.delete" | "banner.update" | "batch.create" | "batch.expire" | "batch.update" | "category.create" | "category.deactivate" | "category.update" | "cod.deposit_confirm" | "cod.deposit_reject" | "cod.deposit_submit" | "cod.remit" | "commission_rule.update" | "flash_deal.update" | "inventory.threshold_update" | "offer.approve" | "offer.reject" | "offer.update" | "offers.insert" | "offers.update" | "order.accept" | "order.auto_cancel" | "order.cancel" | "order.deliver" | "order.delivery_code_verify" | "order.delivery_failure_confirm" | "order.delivery_failure_report" | "order.drop" | "order.pickup" | "order.place" | "order.preparing" | "order.ready" | "order.reject" | "order.reorder" | "order.report_issue" | "order.weigh" | "package.confirm" | "package.release" | "package.reserve" | "payment.initiate" | "payment.webhook" | "payout.process" | "payout.reject" | "payout.request" | "platform_settings.insert" | "platform_settings.update" | "product.create" | "product.delete" | "product.update" | "product_variants.update" | "refund.fail" | "refund.process" | "return.approve" | "return.complete" | "return.pickup_schedule" | "return.receive" | "return.reject" | "return.request" | "review.create" | "rider.deletion_request" | "rider.deletion_request_approve" | "rider.deletion_request_cancel" | "rider.deletion_request_reject" | "rider.document_review" | "rider.identity_reveal" | "rider.kyc_approve" | "rider.kyc_reject" | "rider.license_expired" | "rider.offline" | "rider.online" | "rider.permanent_delete" | "rider.registration_submit" | "rider.restore_temporary_delete" | "rider.temporary_delete" | "rider.update" | "rider_payouts.insert" | "rider_payouts.update" | "riders.insert" | "riders.update" | "settings.update" | "settlement.create" | "settlement.fail" | "settlement.process" | "store.approve" | "store.close" | "store.hours_update" | "store.staff_add" | "store.staff_remove" | "store.staff_update" | "store.suspend" | "store.tier_create" | "store.tier_delete" | "store.tier_update" | "store.update" | "store.zone_create" | "store.zone_delete" | "store.zone_update" | "store_payouts.insert" | "store_payouts.update" | "stores.insert" | "stores.update" | "upload.confirm" | "upload.create" | "upload.download" | "user.anonymise" | "user.delete_account" | "user.status_change" | "users.update" | "variant.create" | "variant.update" | "wallet.credit" | "wallet.topup_initiate";
        /**
         * Only rows this user acted in. System rows have no actor and never match.
         */
        actorId?: string;
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Only rows about this entity id (usually with `entityType`).
         */
        entityId?: string;
        /**
         * Only rows about this entity type. API-written rows use the singular (`store`, `order`); DB-trigger rows use the table name (`stores`, `product_variants`). An unknown type is a 422, not an empty page.
         */
        entityType?: "assignment" | "banner" | "batch" | "category" | "cod_deposit" | "commission_rule" | "flash_deal" | "inventory" | "offer" | "offers" | "order" | "package" | "payment" | "payout" | "platform_settings" | "product" | "product_variants" | "refund" | "registration" | "return" | "review" | "rider" | "rider_deletion_request" | "rider_payouts" | "riders" | "session" | "settings" | "settlement" | "store" | "store_payouts" | "stores" | "support" | "upload" | "user" | "users" | "variant";
        /**
         * Only rows at or after this instant (ISO 8601). Inclusive.
         */
        from?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only rows before this instant (ISO 8601). Exclusive, so `from`/`to` tile adjacent windows without overlap.
         */
        to?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One keyset page of audit rows, newest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AuditListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List banners (admin)
   *
   * Admin only. Keyset pages in carousel order (`sortOrder`, then creation time, then `id`), inactive and expired banners included. Filter by derived `state` (live/scheduled/expired/inactive) and/or `linkType`.
   */
  listAdminBanners: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * What tapping the banner opens: nothing (`none`, the default), a `product`/`category`/`store`/`offer` by id, or an external https `url`. Mirrors the `banners.link_type` CHECK.
         */
        linkType?: "none" | "product" | "category" | "store" | "offer" | "url";
        /**
         * Only banners in this derived state. `inactive` wins over the window; an active banner is `expired` at/after `endsAt`, `scheduled` before `startsAt`, else `live`.
         */
        state?: "live" | "scheduled" | "expired" | "inactive";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of banners.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BannerAdminListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List categories (admin, flat)
   *
   * Admin only. Flat keyset pages ordered by `sortOrder`, then `nameEn`, then `id`, inactive categories included. Omit `parentId` for every category, pass `root` for roots only, or a category id for its children.
   */
  listAdminCategories: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Omit for every category (flat, inactive included); `root` for roots only; a category id for that category’s children. Anything else is 422.
         */
        parentId?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of categories.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CategoryAdminListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List offers (admin, approval queue)
   *
   * Admin only. Every scope, newest first, keyset-paginated; filter by `scope`, `approval` (`pending` is the approval queue) and `storeId`.
   */
  listAdminOffers: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Only this approval state (`pending` is the approval queue).
         */
        approval?: "pending" | "approved" | "rejected";
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. Restart the walk when the audience or filters change.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Page order by creation. Default `newest` (the original list); `oldest` works the approval queue front to back like every other admin queue. Restart the cursor walk when it changes.
         */
        order?: "newest" | "oldest";
        /**
         * Only this scope.
         */
        scope?: "platform" | "store";
        /**
         * Alias of `approval`, so every admin queue list filters by `status` (T7.04). Sending both with different values is a 422.
         */
        status?: "pending" | "approved" | "rejected";
        /**
         * Only this store’s offers.
         */
        storeId?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of offers.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminOfferListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List refunds (admin queue, oldest first)
   *
   * Admin only. Keyset pages oldest first — the refund waiting longest is first, and `status=pending` is the processing queue. Weight-adjustment and cancellation refunds the database queued appear automatically; there is no create. Each row carries the order, customer, original payment `method`, where processing sends the money (`destination`: wallet credit for wallet/COD, store credit for a store-credit return, back through the provider for eSewa/Khalti), the amount, reason and queue `ageSeconds`.
   */
  listAdminRefunds: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only refunds in this status. Omit for every refund; `status=pending` is the processing queue.
         */
        status?: "pending" | "processed" | "failed";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of refunds, oldest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRefundListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List all returns (admin review queue, oldest first)
   *
   * Admin only. The global returns queue (T7.04): every store’s claims, keyset pages oldest first, `status=requested` is the review queue behind the `returns` count in `GET /admin/queues`, optionally scoped with `storeId`. Read-only — decisions stay on the store routes, where the admin override already lives.
   */
  listAdminReturns: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only returns in this status. Omit for every return; `status=requested` is the review queue.
         */
        status?: "requested" | "approved" | "rejected" | "pickup_scheduled" | "received" | "completed" | "cancelled";
        /**
         * Only this store’s.
         */
        storeId?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of returns, oldest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List rider payouts (admin queue)
   *
   * Admin only. Keyset pages oldest first; `status=requested` is the process queue, filterable by rider. Account references are masked last-4 for admins too; COD remittances appear as negative rows.
   */
  listAdminRiderPayouts: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only this rider’s payouts.
         */
        riderId?: string;
        /**
         * Only payouts in this status. Omit for every payout; `status=requested` is the process queue.
         */
        status?: "requested" | "processing" | "paid" | "rejected" | "cancelled";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of payouts.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderPayoutListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List riders (admin KYC queue)
   *
   * Admin only. Keyset pages oldest first; `kycStatus=pending` is the review queue in onboarding order, filterable further by availability and vehicle type. Identity numbers are masked last-4 (null for undecryptable seed rows); no document URLs are minted for a list.
   */
  listAdminRiders: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Only riders in this KYC status. Omit for every rider; `kycStatus=pending` is the review queue.
         */
        kycStatus?: "pending" | "approved" | "rejected" | "expired";
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only riders in this availability status.
         */
        status?: "offline" | "online" | "busy";
        /**
         * Only riders registered with this vehicle type.
         */
        vehicleType?: "bicycle" | "motorcycle" | "scooter" | "electric_bike";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of riders.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRiderListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List unsettled delivered orders for a store (admin)
   *
   * Admin only. Delivered orders not yet settled (`v_order_settlement` where not settled), oldest delivery first, optionally bounded to a settlement period (Asia/Kathmandu dates, both bounds or neither). Each row carries the full breakdown: store gross, commission, store net, customer total, delivery fee/discount, rider fee, delivery margin, processed and pending refunds, and net after refunds. The summary totals the whole filter, not just the page.
   */
  listAdminSettlementCandidates: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only orders delivered on/before this Asia/Kathmandu date, inclusive.
         */
        periodEnd?: string;
        /**
         * Only orders delivered on/after this Asia/Kathmandu date. Send both period bounds or neither.
         */
        periodStart?: string;
        /**
         * The store to settle.
         */
        storeId: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of candidates plus totals.
       */
      200: {
        content: {
          "application/json": components["schemas"]["SettlementCandidatesResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List store settlements (admin queue)
   *
   * Admin only. Keyset pages oldest first; `status=pending` is the process queue, filterable by store.
   */
  listAdminSettlements: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only settlements in this status. Omit for every settlement; `status=pending` is the process queue.
         */
        status?: "pending" | "processing" | "paid" | "failed";
        /**
         * Only this store’s.
         */
        storeId?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of settlements.
       */
      200: {
        content: {
          "application/json": components["schemas"]["SettlementListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List stores (admin approval queue)
   *
   * Admin only. Keyset pages oldest first; `status=pending` is the approval queue in application order. Each row carries the owner and live product/staff counts. Soft-deleted stores never appear.
   */
  listAdminStores: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only stores in this status. Omit for every live store; `status=pending` is the approval queue.
         */
        status?: components["schemas"]["StoreStatus"];
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of stores.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminStoreListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Available packages near me
   *
   * Ready unassigned packages within dispatch radius, each with store pin, coarse drop area, distances, COD amount, earning breakdown and map deep-link. Packages reserved by another rider are hidden.
   */
  listAvailablePackages: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Available packages.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AvailablePackages"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COD_OVERDUE` when held COD is past the deposit deadline/cap, or `FORBIDDEN`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List every active cart
   *
   * All of the caller’s active carts — one per store — most recently active first, each in the per-store envelope shape plus a store summary (slug, bilingual name, logo, status, open-now). This is the discovery read the per-store cart cannot provide: `GET /me/cart` needs a `storeId`, so carts built on another surface or in an earlier session were unfindable. Empty active carts are included; converted and abandoned carts are not. Never writes.
   */
  listCarts: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Every active cart the caller holds.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CartListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * COD deposits queue (admin)
   *
   * Admin only. Deposits newest first; filter `?status=pending` for the reconciliation queue.
   */
  listCodDeposits: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Filter by deposit status; pending is the reconciliation queue.
         */
        status?: "pending" | "confirmed" | "rejected";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * COD deposits.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CodDepositList"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Commission rules
   *
   * Admin only. Default 85% + Rs 15 plus zone/distance/peak tiers.
   */
  listCommissionRules: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Commission rules.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CommissionRules"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * System default-image library
   *
   * Curated images a store owner/admin can pick by item name (English, Nepali, romanized keywords) instead of uploading a photo. Public: the same library for everyone, and catalog imagery must load for anonymous shoppers. Optionally narrow with `?kind=`.
   */
  listDefaultImages: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Narrow to one kind.
         */
        kind?: "products" | "categories" | "store";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The library (or one kind of it).
       */
      200: {
        content: {
          "application/json": components["schemas"]["DefaultImageList"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List delivery fee tiers
   *
   * Admin, the owner, or any staff of the store. Another owner’s store is 404. Keyset pages ordered by threshold, then id.
   */
  listDeliveryTiers: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of tiers.
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeliveryTierListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List delivery zones
   *
   * Admin, the owner, or any staff of the store. Another owner’s store is 404. Keyset pages ordered by creation time, then id.
   */
  listDeliveryZones: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of zones.
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeliveryZoneListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List saved favorites with current price and stock
   *
   * The caller’s saved products across stores, newest saved first, keyset-paginated. Price and stock are read live on every list — `minVariantPrice`, `inStock` and the cheapest variant’s `availableUnits` are current, never snapshotted at save time. A product that is no longer live (inactive, deleted, or its store not approved) drops out of the list; the save itself is kept and the item returns, in its original position, if the product is restored.
   */
  listFavorites: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One keyset page of the caller’s favorites.
       */
      200: {
        content: {
          "application/json": components["schemas"]["FavoritesResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List flash deals (admin)
   *
   * Admin only. All flash deals, newest window first.
   */
  listFlashDeals: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Flash deals.
       */
      200: {
        content: {
          "application/json": components["schemas"]["FlashDealList"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List inventory movement history
   *
   * Admin, the store owner, or any staff of the store; cross-store 404. Newest first in ledger order, keyset-paginated, optionally filtered by `productId` (another store’s product is 404; a soft-deleted product of this store keeps its history) and by `reason` — every reason, including the database-written `sale` / `reservation` / `reservation_release` order movements.
   */
  listInventoryMovements: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only movements of this product. A product of another store is 404, not an empty page; a soft-deleted product of this store keeps its history.
         */
        productId?: string;
        /**
         * Only movements with this reason. History may filter on every reason, including the ones only the database writes (`sale`, `reservation`, `reservation_release`).
         */
        reason?: "restock" | "sale" | "reservation" | "reservation_release" | "spoilage" | "return" | "adjustment";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The movement history page.
       */
      200: {
        content: {
          "application/json": components["schemas"]["MovementListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my returns (newest first)
   *
   * Customer only. Keyset pages newest first, optionally one status. Each row carries the claimed `amount`, the settlement ids once completed (`refundId` / `replacementOrderId`), and the review note — a rejection reason is visible here.
   */
  listMyReturns: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only returns in this status. Omit for every return.
         */
        status?: "requested" | "approved" | "rejected" | "pickup_scheduled" | "received" | "completed" | "cancelled";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of returns, newest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my reviews (newest first)
   *
   * Customer only. Keyset pages newest first, each row with the store’s and rider’s current maintained aggregates.
   */
  listMyReviews: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of reviews, newest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["MyReviewsResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my earnings
   *
   * Rider role only; 404 before onboarding. One row per delivered order with its breakdown (base fee share, distance bonus, tip, adjustment, total), status and the payout it is bundled into. Keyset pages newest first, filterable by status.
   */
  listMyRiderEarnings: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only earnings in this status.
         */
        status?: "pending" | "approved" | "paid" | "voided";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of earnings.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderEarningsListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my payouts and COD remittances
   *
   * Rider role only; 404 before onboarding. Keyset pages newest first, filterable by status. COD remittances are included as negative `cod_remittance` rows; a rejection reason rides in `note`. Account references are masked.
   */
  listMyRiderPayouts: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only payouts in this status.
         */
        status?: "requested" | "processing" | "paid" | "rejected" | "cancelled";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of payouts.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderPayoutListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List stores the caller owns or staffs
   *
   * Newest first; each row carries `myRole` (owner, manager or staff).
   */
  listMyStores: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The caller’s stores.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List batches near expiry
   *
   * Admin, the store owner, or any staff of the store; another store’s people get 404. The console’s expiry list: `available` batches expiring within `days` (default 7, max 365) of today (Asia/Kathmandu), already-overdue included and first, soonest expiry first, keyset-paginated, each with its product’s names and `baseUnit`. Undated and non-`available` batches are absent; a soft-deleted product’s batches are absent with it. (Low stock is the inventory list’s `?lowStock=true` filter.)
   */
  listNearExpiryBatches: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Horizon in calendar days from today (Asia/Kathmandu), default 7, at most 365. `available` batches expiring on or before today + `days` are listed — already-overdue batches included, first. `days=0` lists what expires today or earlier.
         */
        days?: number | null;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The near-expiry page.
       */
      200: {
        content: {
          "application/json": components["schemas"]["NearExpiryListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or batch — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my notification inbox
   *
   * The caller’s in-app notifications, newest first, keyset-paginated (`cursor`/`limit`, limit clamped to 1–100). `unread=true` lists only unread rows. Push/SMS delivery copies of the same events never appear. Each item carries the rendered title/body snapshot plus `templateKey` and `params` so a client can re-render after a language switch, and `data` deep-link ids.
   */
  listNotifications: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * When `true`, only unread notifications. Absent or `false` lists read and unread together, newest first.
         */
        unread?: "true" | "false";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of the caller’s inbox.
       */
      200: {
        content: {
          "application/json": components["schemas"]["NotificationsResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List the payment attempts for one of my orders
   *
   * Every payment attempt against the caller’s order, oldest first — pending, paid, failed and superseded alike. `redirect` is always null here (it is an initiation-time handoff, never stored) and no provider payload is exposed. Another customer’s order, a missing id and a malformed id are the same 404.
   */
  listOrderPayments: {
    parameters: {
      path: {
        /**
         * The order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The order’s payment attempts, oldest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OrderPaymentsResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order of the caller’s.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my orders, newest first
   *
   * The caller’s orders as summary cards, newest placed first, keyset-paginated, optionally filtered to one `status`. Only the caller’s own orders ever appear. The delivery code is not on the card — it was returned once by placement and only its HMAC is stored, so no read can redisplay it.
   */
  listOrders: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only orders in this status. Omit for every status; clients group active vs past orders themselves.
         */
        status?: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One keyset page of the caller’s orders.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OrdersResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List a product’s variants
   *
   * Public: anonymous shoppers list the active variants of an active product of an approved store, in creation order. A signed-in caller with access to the store (owner, staff, admin) may pass `includeInactive=true` for the management view — inactive variants included, any store/product status; anonymous is 401 there, anyone else 404. An unapproved store or inactive product is 404 to everyone without store access.
   */
  listProductVariants: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: {
        /**
         * Management view: also list inactive variants. Requires a signed-in caller with access to the store (owner, staff or admin); anonymous is 401, anyone else 404.
         */
        includeInactive?: "true" | "false";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The variants.
       */
      200: {
        content: {
          "application/json": components["schemas"]["VariantListResponse"];
        };
      };
      /**
       * `UNAUTHORIZED`: `includeInactive` needs a signed-in caller.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or variant — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Get the public banner carousel
   *
   * Public: anonymous shoppers see the home screen before login. Active banners inside their window only, ordered by `sortOrder`, then creation time, then `id`. Briefly cacheable (`Cache-Control: public, max-age=30`).
   */
  listPublicBanners: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The live banners, in carousel order.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PublicBannerListResponse"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Rider Admin list / KYC queue
   *
   * Rider 360 rows (location age, current package, earnings, COD held, masked identity last-3) with summary and zone aggregates. Filter `kycStatus=pending` for the SLA-ordered KYC queue.
   */
  listRiderAdminRiders: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Filter to COD-overdue riders when true.
         */
        codOverdue?: "true" | "false";
        /**
         * Filter by KYC status; pending is the review queue.
         */
        kycStatus?: "pending" | "approved" | "rejected" | "expired";
        /**
         * Page size (default 50).
         */
        limit?: number;
        /**
         * Page offset.
         */
        offset?: number | null;
        /**
         * Search name, phone or vehicle number.
         */
        q?: string;
        /**
         * Filter by availability status.
         */
        riderStatus?: "offline" | "online" | "busy";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Riders, summary and zones.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAdminList"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my open dispatch offers
   *
   * Rider role only; 404 before onboarding. Open, unexpired offers made to the caller, soonest to expire first (at most 50). Offers live 30 seconds and are made to the nearest online KYC-approved riders when an order becomes ready; poll while online. Each offer carries the store, pickup and delivery distances and the fee estimate — no customer name, phone, address or drop location before acceptance.
   */
  listRiderAssignments: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The open offers.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAssignmentOffers"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List ready orders near me to claim
   *
   * Rider role only; 404 before onboarding. Ready, unassigned orders within `radiusM` of the caller’s current pin (default: the platform dispatch radius), nearest first, at most 50. This is a work queue, not a browse: the caller must be KYC-approved (403 `KYC_REQUIRED`), online (409 `RIDER_OFFLINE`; `RIDER_BUSY` mid-delivery) with a location ping no older than 5 minutes (422 `LOCATION_REQUIRED`) — an empty list only means no ready work in radius. Orders already offered to the caller are excluded (they are on the assignments list); orders the caller previously rejected may appear and be claimed. Each item carries the store, pickup and delivery distances, fee estimate, total, item count and ready age — no customer name, phone, address or drop location before claiming.
   */
  listRiderAvailableOrders: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Pickup radius in metres from the rider’s current pin, 100 to 50000. Omit for the platform dispatch radius.
         */
        radiusM?: number;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The claimable orders and the effective radius.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAvailableOrders"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is not approved.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RIDER_OFFLINE` / `RIDER_BUSY`: not available for work.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `LOCATION_REQUIRED` without a fresh pin, or `VALIDATION_ERROR` for a radius outside 100–50000 metres.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Browse a store’s audit trail
   *
   * The store’s owner and managers (and admins); plain staff answer 403, a caller with no relationship to the store answers 404. Only rows about the store’s own entities: the store itself (staff events included), its products, variants, inventory thresholds, stock batches, offers, orders and their payments, refunds, returns, reviews and assignments, and its settlements — judged by the entity row’s current ownership. Same filters, page shape and read-side redaction as the admin trail; filtering by a platform entity type (e.g. `settings`) answers an empty page.
   */
  listStoreAudit: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Only this action: an API catalog action (`store.approve`, `settings.update`) or a DB-trigger snapshot action (`stores.update`). An unknown action is a 422, not an empty page.
         */
        action?: "assignment.accept" | "assignment.expire" | "assignment.offer" | "assignment.reject" | "auth.admin_created" | "auth.login" | "auth.login_blocked" | "auth.login_failed" | "auth.logout" | "auth.logout_all" | "auth.mfa_enrolled" | "auth.password_change" | "auth.password_reset" | "auth.recovery_code_used" | "auth.refresh_reuse" | "banner.create" | "banner.delete" | "banner.update" | "batch.create" | "batch.expire" | "batch.update" | "category.create" | "category.deactivate" | "category.update" | "cod.deposit_confirm" | "cod.deposit_reject" | "cod.deposit_submit" | "cod.remit" | "commission_rule.update" | "flash_deal.update" | "inventory.threshold_update" | "offer.approve" | "offer.reject" | "offer.update" | "offers.insert" | "offers.update" | "order.accept" | "order.auto_cancel" | "order.cancel" | "order.deliver" | "order.delivery_code_verify" | "order.delivery_failure_confirm" | "order.delivery_failure_report" | "order.drop" | "order.pickup" | "order.place" | "order.preparing" | "order.ready" | "order.reject" | "order.reorder" | "order.report_issue" | "order.weigh" | "package.confirm" | "package.release" | "package.reserve" | "payment.initiate" | "payment.webhook" | "payout.process" | "payout.reject" | "payout.request" | "platform_settings.insert" | "platform_settings.update" | "product.create" | "product.delete" | "product.update" | "product_variants.update" | "refund.fail" | "refund.process" | "return.approve" | "return.complete" | "return.pickup_schedule" | "return.receive" | "return.reject" | "return.request" | "review.create" | "rider.deletion_request" | "rider.deletion_request_approve" | "rider.deletion_request_cancel" | "rider.deletion_request_reject" | "rider.document_review" | "rider.identity_reveal" | "rider.kyc_approve" | "rider.kyc_reject" | "rider.license_expired" | "rider.offline" | "rider.online" | "rider.permanent_delete" | "rider.registration_submit" | "rider.restore_temporary_delete" | "rider.temporary_delete" | "rider.update" | "rider_payouts.insert" | "rider_payouts.update" | "riders.insert" | "riders.update" | "settings.update" | "settlement.create" | "settlement.fail" | "settlement.process" | "store.approve" | "store.close" | "store.hours_update" | "store.staff_add" | "store.staff_remove" | "store.staff_update" | "store.suspend" | "store.tier_create" | "store.tier_delete" | "store.tier_update" | "store.update" | "store.zone_create" | "store.zone_delete" | "store.zone_update" | "store_payouts.insert" | "store_payouts.update" | "stores.insert" | "stores.update" | "upload.confirm" | "upload.create" | "upload.download" | "user.anonymise" | "user.delete_account" | "user.status_change" | "users.update" | "variant.create" | "variant.update" | "wallet.credit" | "wallet.topup_initiate";
        /**
         * Only rows this user acted in. System rows have no actor and never match.
         */
        actorId?: string;
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Only rows about this entity id (usually with `entityType`).
         */
        entityId?: string;
        /**
         * Only rows about this entity type. API-written rows use the singular (`store`, `order`); DB-trigger rows use the table name (`stores`, `product_variants`). An unknown type is a 422, not an empty page.
         */
        entityType?: "assignment" | "banner" | "batch" | "category" | "cod_deposit" | "commission_rule" | "flash_deal" | "inventory" | "offer" | "offers" | "order" | "package" | "payment" | "payout" | "platform_settings" | "product" | "product_variants" | "refund" | "registration" | "return" | "review" | "rider" | "rider_deletion_request" | "rider_payouts" | "riders" | "session" | "settings" | "settlement" | "store" | "store_payouts" | "stores" | "support" | "upload" | "user" | "users" | "variant";
        /**
         * Only rows at or after this instant (ISO 8601). Inclusive.
         */
        from?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only rows before this instant (ISO 8601). Exclusive, so `from`/`to` tile adjacent windows without overlap.
         */
        to?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One keyset page of the store’s audit rows, newest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AuditListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or the caller has no relationship to it (existence is not confirmed).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List a product’s batches
   *
   * Admin, the store owner, or any staff of the store; cross-store 404. One keyset page in expiry order (soonest first, undated last, then received order — FEFO order), optionally filtered by `status`. Every status is listed without the filter, discarded included: the list is the batch history.
   */
  listStoreBatches: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only batches in this status. Omit for every status.
         */
        status?: "available" | "depleted" | "expired" | "discarded";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The batch page.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BatchListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or batch — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List a store’s inventory
   *
   * Admin, the store owner, or any staff of the store; another store’s people get 404. One keyset page of the store’s live products (inactive included) in shelf order, each with on-hand, reserved and available quantities as decimal strings in the product’s `baseUnit`, the low-stock threshold and flag, and `inStock`. `?lowStock=true` is the console’s low-stock list (only products at or below a positive threshold); `false` lists the rest. Exact stock is never public.
   */
  listStoreInventory: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * The console’s low-stock list (T3.09): `true` lists only products at or below a positive threshold (the `lowStock` flag’s definition); `false` lists only the rest. Omit for every product. The literal `true`/`false` spelling only.
         */
        lowStock?: "true" | "false";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The inventory page.
       */
      200: {
        content: {
          "application/json": components["schemas"]["InventoryListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List a store’s offers (public, or management)
   *
   * Public: anonymous shoppers list the approved, active, in-window, not-exhausted offers usable at an approved store — its own plus platform offers — soonest-ending first, keyset-paginated. `code: null` (`autoApplied: true`) is a sale that applies without a code; a code offer must be presented at checkout. With `management=true` a signed-in caller with store access (owner, staff, admin) instead gets every offer of this store in every approval state, full shape, newest first (anonymous 401, anyone else 404); `approval` filters that view only. An unapproved store is 404 in the public view.
   */
  listStoreOffers: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Management view only: only this approval state.
         */
        approval?: "pending" | "approved" | "rejected";
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. Restart the walk when the audience or filters change.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Management view: every offer of this store in every approval state, full shape, newest first. Requires a signed-in caller with store access (owner, staff or admin); anonymous is 401, anyone else 404. Omit/false is the public list (approved, active, in-window, soonest-ending first, platform offers included).
         */
        management?: "true" | "false";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of offers.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOfferListResponse"];
        };
      };
      /**
       * `UNAUTHORIZED`: `management=true` needs a signed-in caller.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List the store order queue
   *
   * The store’s orders as triage cards, keyset-paginated: `pending` first, oldest placed first inside each band — pending orders await a decision, everything else is work in progress. Filter to one `status` for a plain oldest-first list. Admin, the owner, or any staff of the store; a cross-store probe is the same 404 as a missing store. Cards carry the recipient name, not the phone — contact details are on the detail.
   */
  listStoreOrders: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only orders in this status. Omit for the whole queue: `pending` first (oldest first — the decision queue), then every other status oldest first.
         */
        status?: "pending" | "accepted" | "rejected" | "preparing" | "ready_for_pickup" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One keyset page of the queue, pending-priority oldest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOrdersResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller, or no such order at this store (another store’s order is the same).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List a store’s products
   *
   * Public: anonymous shoppers list the active products of an approved store, ordered by `sortOrder`, then `nameEn`, then `id`, keyset-paginated, with optional `categoryId` and `q` (substring over both names and search keywords) filters. Each product carries an `inStock` flag (never a quantity) and `minVariantPrice`, the cheapest active variant’s price or null. A signed-in caller with access to the store (owner, staff, admin) may pass `includeInactive=true` for the management view — inactive products included, any store status; anonymous is 401 there, anyone else 404. An unapproved store is 404 to everyone without store access.
   */
  listStoreProducts: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Only products in this category. An unknown category simply has no products; subcategories are not rolled up.
         */
        categoryId?: string;
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Management view: also list inactive products (and list an unapproved store at all). Requires a signed-in caller with access to the store (owner, staff or admin); anonymous is 401, anyone else 404.
         */
        includeInactive?: "true" | "false";
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Case-insensitive substring match over the English name, Nepali name and search keywords.
         */
        q?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of products.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ProductListResponse"];
        };
      };
      /**
       * `UNAUTHORIZED`: `includeInactive` needs a signed-in caller.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List store returns (review queue, oldest first)
   *
   * Admin, the store owner, or store staff. Keyset pages oldest first — the claim waiting longest is first, and `status=requested` is the review queue. A store the caller does not belong to is the ownership 404.
   */
  listStoreReturns: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only returns in this status. Omit for every return.
         */
        status?: "requested" | "approved" | "rejected" | "pickup_scheduled" | "received" | "completed" | "cancelled";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of returns, oldest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List a store’s public reviews (newest first)
   *
   * Public. Approved, live stores only; pending, suspended, closed, deleted and missing stores answer the same 404, with no management widening for the owner. Reviewers are masked to first name plus last initial — no customer id, order reference or rider rating crosses. Keyset pagination; briefly cacheable (`Cache-Control: public, max-age=30`).
   */
  listStoreReviews: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of public reviews, newest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreReviewsResponse"];
        };
      };
      /**
       * `NOT_FOUND`: no public store with that id (pending, suspended, closed and deleted stores included).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Discover approved stores
   *
   * Public. Approved, live stores only. With `latitude`+`longitude`, stores inside the discovery window (the greater of the store’s delivery radius and 10 km) are quoted in one query and ordered serviceable-and-open first, then serviceable-but-closed, then unserviceable (`out_of_range` / `no_fee_tier`), each by distance. Without a point, every approved store is listed by rating and the quote fields are null (not evaluated). `query` matches name/slug; `categoryId` keeps stores with an active product in that category subtree. Keyset pagination; briefly cacheable (`Cache-Control: public, max-age=30`).
   */
  listStores: {
    parameters: {
      path: Record<string, never>;
      query: {
        /**
         * Only stores with at least one active product in this category or any of its active subcategories. An unknown or inactive category simply matches no stores.
         */
        categoryId?: string;
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one. A cursor is a position in one ordering: restart the walk when the point or filters change.
         */
        cursor?: string;
        /**
         * Delivery point latitude, within Nepal (26.3 to 30.5). Send with `longitude` or not at all.
         */
        latitude?: number;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Delivery point longitude, within Nepal (80 to 88.3). Send with `latitude` or not at all.
         */
        longitude?: number;
        /**
         * Case-insensitive substring match over the English name, Nepali name and slug. `%` and `_` are literal characters, not wildcards.
         */
        query?: string;
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One keyset page of approved stores.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PublicStoreListResponse"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List my store’s settlements
   *
   * Store owner and manager only — financial visibility. Plain staff answer 403; another store’s people answer 404. Keyset pages newest first, filterable by status. Admins may read here too.
   */
  listStoreSettlements: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: {
        /**
         * Opaque keyset cursor from a previous response’s `nextCursor`. Omit for the first page; never construct one.
         */
        cursor?: string;
        /**
         * Page size, default 20, clamped to 1–100.
         */
        limit?: number | null;
        /**
         * Only settlements in this status.
         */
        status?: "pending" | "processing" | "paid" | "failed";
      };
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * One page of settlements.
       */
      200: {
        content: {
          "application/json": components["schemas"]["SettlementListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN`: plain staff cannot see store finances, or the role cannot reach this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * List store staff
   *
   * The owner, or a manager of the store. Plain staff get 403.
   */
  listStoreStaff: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Staff of the store, oldest first.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreStaffListResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * End the current session
   *
   * Always ends the session named by the access token. A presented `refreshToken` belonging to the caller ends that session too; a presented `pushToken` is unregistered for the caller. Idempotent.
   */
  logout: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["LogoutBody"];
      };
    };
    responses: {
      /**
       * The session is ended. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * End every session of the caller
   *
   * Revokes every refresh-token family of the caller and deny-lists their live access tokens, including the one making this request.
   */
  logoutAll: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["LogoutAllBody"];
      };
    };
    responses: {
      /**
       * Every session is ended. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Mark all my notifications read
   *
   * Marks every unread in-app notification in the caller’s inbox read and answers how many flipped; a repeat call answers 0. Cookie-authenticated callers must send the CSRF header.
   */
  markAllNotificationsRead: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * How many notifications were marked read.
       */
      200: {
        content: {
          "application/json": components["schemas"]["MarkAllReadResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CSRF_INVALID`: cookie session without the CSRF header.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Mark one notification read
   *
   * Idempotent: marking an already-read notification answers the same item with its first `readAt`. Another user’s notification, a delivery copy, a missing or malformed id are the same 404. Cookie-authenticated callers must send the CSRF header.
   */
  markNotificationRead: {
    parameters: {
      path: {
        /**
         * The notification id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The notification, now read.
       */
      200: {
        content: {
          "application/json": components["schemas"]["NotificationItem"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CSRF_INVALID`: cookie session without the CSRF header.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such notification in the caller’s inbox. Another user’s notification, a push/SMS delivery copy and a malformed id answer the same.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Onboard as a rider (create the KYC profile)
   *
   * Rider role only (chosen at OTP signup; onboarding does not grant the role, so other roles are 403). Creates the profile in KYC `pending`, `offline`, commission seeded from `default_rider_commission_pct`. Citizenship and license numbers are stored AES-256-GCM encrypted with HMAC duplicate hashes and are never returned — the answer carries masked last-4 only. A number already registered to another rider is that field’s 409 (`CITIZENSHIP_TAKEN` / `DRIVING_LICENSE_TAKEN` / `VEHICLE_NUMBER_TAKEN`) without revealing the holder; a second onboarding is 409 `RIDER_ALREADY_ONBOARDED` (PATCH instead). Cookie-authenticated callers must send the CSRF header.
   */
  onboardRider: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CreateRiderBody"];
      };
    };
    responses: {
      /**
       * The new rider profile, KYC pending, numbers masked.
       */
      201: {
        content: {
          "application/json": components["schemas"]["RiderProfile"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CITIZENSHIP_TAKEN`, `DRIVING_LICENSE_TAKEN`, `VEHICLE_NUMBER_TAKEN` or `RIDER_ALREADY_ONBOARDED`. Nothing was created.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Open the store
   *
   * Owner, any staff of the store, or admin. Idempotent. Opening a store that is not `approved` is 409 `STORE_NOT_APPROVED`.
   */
  openStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The store in its new open state.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `STORE_NOT_APPROVED`: only an approved store can open.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Set a cart line’s quantity
   *
   * Sets the line to the given quantity, validated against min/max/step and current stock; `"0"` removes the line. The `unitPriceAtAdd` snapshot is unchanged. A line whose variant/product/store stopped being live can still be resized or removed (stock check skipped; checkout refuses it). Another customer’s line is the same 404 as a missing one. Cookie-authenticated callers must send the CSRF header.
   */
  patchCartItem: {
    parameters: {
      path: {
        /**
         * The cart-item id from a cart response.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["PatchCartItem"];
      };
    };
    responses: {
      /**
       * The whole cart envelope as it now stands.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CartResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such line in the caller’s active cart.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `OUT_OF_STOCK`: the resulting quantity exceeds current stock (`params.availableUnits` is what can still be ordered; the cart does not reserve). On add, `CART_LIMIT_REACHED` is also a 409: 100 distinct lines already.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `QTY_MIN_INVALID` / `QTY_MAX_INVALID` / `QTY_STEP_INVALID`: the resulting quantity breaks the variant’s min/max/step rules (the bound is in `params`). Also `VALIDATION_ERROR` for a malformed body, and on add a live variant of another store (`variant_store_mismatch`).
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Browser return from the provider payment page
   *
   * Where the customer’s browser lands after paying: eSewa’s `success_url` (`?data=<base64>`, signature- and status-checked) and Khalti’s `return_url` (unsigned parameters confirmed by secret-key lookup against the stored `pidx`). Judged exactly like the webhook POST. Answers the JSON acknowledgement, or a 302 to `PAYMENT_RETURN_REDIRECT_URL` with `paymentId` and `outcome` when configured. A judgement error answers the error envelope, never a success-looking redirect.
   */
  paymentProviderReturn: {
    parameters: {
      path: {
        /**
         * The calling provider.
         */
        provider: "esewa" | "khalti";
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Verified and judged (or no landing redirect configured).
       */
      200: {
        content: {
          "application/json": components["schemas"]["PaymentWebhookAck"];
        };
      };
      /**
       * Redirect to the configured storefront landing page.
       */
      302: {
        content?: never;
      };
      /**
       * `UNAUTHORIZED`: the callback did not verify.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: unknown provider or payment.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PAYMENT_AMOUNT_MISMATCH` or `PAYMENT_STATUS_CONFLICT`; the payment stays pending.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_IMPLEMENTED`: the provider is disabled.
       */
      501: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PAYMENT_PROVIDER_UNAVAILABLE`: the provider status check could not confirm the payment yet; it stays pending.
       */
      502: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Provider payment callback (signature-gated)
   *
   * The server-to-server callback a payment provider sends when a customer pays or fails to pay. Public because the provider has no session: the adapter verifies the signature over the raw request bytes before any state is read, and only a verified callback is judged. A verified `paid` callback marks the pending payment paid (storing the provider transaction id and the redacted payload), the order payment status recomputes, and a wallet top-up is credited to the wallet in the same transaction, exactly once; `failed` fails the attempt. Re-delivery of the same callback is a duplicate no-op ack. An amount that differs from the payment is 409 `PAYMENT_AMOUNT_MISMATCH` and the payment stays pending; a callback naming an unknown payment is 404 so the provider keeps retrying; a paid callback for an already failed/superseded attempt is 409 `PAYMENT_STATUS_CONFLICT`. The body shape is the provider’s own (eSewa base64 `data`, Khalti parameters confirmed by secret-key lookup). A disabled provider answers 501 `NOT_IMPLEMENTED`; an unknown provider name is 404. Rate-limited per IP.
   */
  paymentProviderWebhook: {
    parameters: {
      path: {
        /**
         * The calling provider.
         */
        provider: "esewa" | "khalti";
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": Record<string, unknown>;
        "application/x-www-form-urlencoded": Record<string, unknown>;
      };
    };
    responses: {
      /**
       * Verified and accepted: the payment was marked `paid` or `failed`, or the callback was a `duplicate` of one already judged.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PaymentWebhookAck"];
        };
      };
      /**
       * `UNAUTHORIZED`: the callback signature did not verify. Nothing was read or written.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: unknown provider name, or a verified callback naming a payment that does not exist here — the provider should keep retrying/alerting.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PAYMENT_AMOUNT_MISMATCH` (the callback amount differs from the payment; it stays pending) or `PAYMENT_STATUS_CONFLICT` (the attempt already failed, was superseded, or the transaction id was replayed against another payment).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_IMPLEMENTED`: the provider is disabled (no merchant credentials); no signature was checked and nothing changed.
       */
      501: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Mark my assigned order picked up
   *
   * Rider role only, own assigned order only (another rider’s is 404). Moves `rider_assigned` to `picked_up` and unmasks the customer phone in the answer. Repeating while picked up is an idempotent success. No body. Cookie-authenticated callers must send the CSRF header.
   */
  pickUpRiderOrder: {
    parameters: {
      path: {
        /**
         * The assigned order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Picked up; phone unmasked.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderCurrentOrder"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order for this rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: the order is not `rider_assigned`.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Place an order (idempotent)
   *
   * Places one order at one store from the caller’s active cart or direct `items`, delivered to a saved address, in one transaction: stock is reserved, a coupon usage consumed, the cart converted, a wallet payment debited. The `Idempotency-Key` header is required and scoped to the customer: the first placement answers 201 with the 4-digit delivery code (returned once; only its HMAC is stored), a replay with the same key and the same order answers 200 with the original order and `deliveryCode: null`, and the same key with a different order is 409 `IDEMPOTENCY_CONFLICT`. Placement re-validates everything the quote judged and refuses with the quote’s verdict codes (`STORE_CLOSED`, `OUT_OF_RANGE`, `MIN_ORDER_NOT_MET`, `OUT_OF_STOCK`, the coupon codes, …). `maintenance_mode` refuses new placement with 503 `MAINTENANCE_MODE` (after the replay check, so retries still answer). `cod` honours the `cod_enabled` platform setting; `wallet` debits the wallet ledger; `esewa`/`khalti` answer 501 `NOT_IMPLEMENTED` until the provider adapters go live (T11.05). `scheduledFor` (30 minutes to 7 days ahead) judges store-open at that time. Cookie-authenticated callers must send the CSRF header.
   */
  placeOrder: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: {
        /**
         * Client-minted key for this placement attempt, 8–100 characters of `[A-Za-z0-9._~-]` (a UUID fits). Reuse it only to retry the same order; mint a fresh key for a new order.
         */
        "Idempotency-Key": string;
      };
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["PlaceOrderRequest"];
      };
    };
    responses: {
      /**
       * Idempotent replay: the order this key already placed, with `deliveryCode: null`.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PlaceOrderResponse"];
        };
      };
      /**
       * The placed order, with the delivery code returned once.
       */
      201: {
        content: {
          "application/json": components["schemas"]["PlaceOrderResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INSUFFICIENT_WALLET_BALANCE`: a wallet order beyond the balance. Nothing was placed or debited.
       */
      402: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no approved store with that id, no such cart or address of the caller’s (another customer’s is the same), a non-active cart, or a missing variant.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `IDEMPOTENCY_CONFLICT` (the key already placed a different order), `STORE_CLOSED`, `ITEM_UNAVAILABLE`, `OUT_OF_STOCK` or `COUPON_LIMIT_REACHED`. Nothing was placed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VALIDATION_ERROR` (malformed shape, missing/malformed `Idempotency-Key`, both/neither of `cartId`/`items`, duplicate variants, a variant or cart of another store, an empty cart, `scheduledFor` inside 30 minutes or beyond 7 days), `OUT_OF_RANGE`, `DELIVERY_UNAVAILABLE`, `MIN_ORDER_NOT_MET`, a `QTY_*` line rule, a coupon rejection (`COUPON_INVALID` and kin), or `PAYMENT_METHOD_UNAVAILABLE` (COD switched off).
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_IMPLEMENTED`: `esewa`/`khalti` payments do not exist yet (T11.05); use `cod` or `wallet`.
       */
      501: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Start preparing an accepted order
   *
   * Moves an `accepted` order to `preparing` — the packing bench starts, and lines may now be weighed. Any staff of the store. From any other status, a repeat included, 409 `INVALID_ORDER_STATE`. Answers the order detail as preparing. Cookie-authenticated callers must send the CSRF header.
   */
  prepareStoreOrder: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The order id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The order detail as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOrderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller, or no such order at this store (another store’s order is the same).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: the order is not `accepted`. Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Process a pending refund (admin)
   *
   * Admin only. Routes by the original payment method: a wallet, COD or store-credit refund credits the customer’s wallet (collected COD cash becomes wallet credit — it is never handed back through a rider); an eSewa/Khalti refund is asked of the provider adapter first and transitions only when the provider confirms, storing its `providerRef`. Until the adapters go live (T11.05) a provider refund answers 501 `NOT_IMPLEMENTED` and stays `pending`, unchanged. A provider that accepts without settling answers the still-`pending` refund with its reference recorded. `processedBy`/`processedAt` stamp the decision, the payment and order payment status sync, and the decision is audited. Processing an already-decided refund is 409 — it never credits twice. Cookie-authenticated callers must send the CSRF header.
   */
  processAdminRefund: {
    parameters: {
      path: {
        /**
         * The refund id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The refund as decided — or still `pending` with a `providerRef` when the provider accepted without settling.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AdminRefund"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such refund.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `REFUND_STATUS_CONFLICT`: the refund is already decided (params carry `fromStatus`/`toStatus`) — processed and failed are terminal, so a repeat decision never moves money twice.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_IMPLEMENTED`: the eSewa/Khalti adapter is not live yet (T11.05). The refund is unchanged and still `pending`; process it once the provider is live.
       */
      501: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Quote a checkout (advisory, writes nothing)
   *
   * Itemised estimate for one store, one selection (`cartId` xor `items`) and one delivery point (`addressId` xor coordinates), shaped as placement (T4.07) will accept it. State placement would refuse — closed store, out-of-range or unpriced point, minimum not met, unavailable/short/mis-quantitied lines, a rejected coupon — is a 200 body whose `verdicts` name every reason; totals are still itemised, with `total: null` when the point is unpriced. A supplied `offerCode` applies or is rejected (no fallback); without one the best eligible auto-applied offer applies. `scheduledFor` judges store-open at that time. Nothing is written, reserved or consumed, and placement re-validates everything. Cookie-authenticated callers must send the CSRF header.
   */
  quoteCheckout: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CheckoutQuoteRequest"];
      };
    };
    responses: {
      /**
       * The itemised quote with its verdicts (empty when placeable).
       */
      200: {
        content: {
          "application/json": components["schemas"]["CheckoutQuoteResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no approved store with that id, no such cart or address of the caller’s (another customer’s is the same), a non-active cart, or a missing variant.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VALIDATION_ERROR`: malformed shape, both/neither of `cartId`/`items` or `addressId`/coordinates, duplicate variants, a variant or cart of another store (`variant_store_mismatch` / `cart_store_mismatch`), an empty cart (`cart_empty`), or a past `scheduledFor`.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Mark a weighed order ready for pickup
   *
   * Moves a `preparing` order to `ready_for_pickup`. Every line must be weighed first: an unweighed line is 409 `ORDER_ITEMS_UNWEIGHED` naming how many remain. The database converts the stock reservation to a sale at the weighed quantities and queues a pending refund when a prepaid order packed under its paid total. Any staff of the store. From any other status, a repeat included, 409 `INVALID_ORDER_STATE`. Answers the order detail as ready. Cookie-authenticated callers must send the CSRF header.
   */
  readyStoreOrder: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The order id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The order detail as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOrderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller, or no such order at this store (another store’s order is the same).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE` (the order is not `preparing`) or `ORDER_ITEMS_UNWEIGHED` (a line has no weighed quantity). Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Mark returned goods received
   *
   * Any store staff, owner, manager or admin. `approved` or `pickup_scheduled → received`. Optional tracking: spoiled produce verified by photo need not travel, and completion settles from any approved state. Once received, the return can no longer be rejected. Cookie-authenticated callers must send the CSRF header.
   */
  receiveStoreReturn: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The return id.
         */
        returnId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The return as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RETURN_STATUS_CONFLICT`: the return’s current status does not allow that transition (params carry `fromStatus`/`toStatus`) — decisions are never replayed, so a repeat complete never writes a second refund or replacement order.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Record a location ping
   *
   * Rider role only; 404 before onboarding. Requires approved KYC (403 `KYC_REQUIRED`; an expired rider with a delivery still in hand keeps pinging until it ends). Allowed while `offline` (pre-online positioning), `online` and `busy`. Every ping updates the current location; the retained history appends at most once per 30 seconds, judged in the database — the answer says whether it appended and when it may again. Coordinates must be inside Nepal. Pings are never audited or logged. Cookie-authenticated callers must send the CSRF header.
   */
  recordRiderLocation: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["RiderLocationBody"];
      };
    };
    responses: {
      /**
       * Recorded, with the history-throttle state.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderLocationResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` for other roles; `KYC_REQUIRED` when KYC is not approved.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Rotate a refresh token
   *
   * Each refresh token is single-use. Presenting an already-rotated token is treated as theft: the whole session family is revoked and the answer is 401 `REFRESH_REUSED`. Clients must serialize refresh calls.
   */
  refreshSession: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RefreshBody"];
      };
    };
    responses: {
      /**
       * A fresh token pair. The presented refresh token is now revoked.
       */
      200: {
        content: {
          "application/json": components["schemas"]["TokenPairResponse"];
        };
      };
      /**
       * `REFRESH_INVALID`, `REFRESH_REUSED` or `ACCOUNT_UNAVAILABLE`.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Register this device for push notifications
   *
   * Idempotent upsert keyed by the push token: registering the same token again refreshes its platform and last-seen time, and a token previously registered to another user on a shared device is reassigned to the caller. Answers 200 for both a first registration and a refresh, so the response never reveals whether the token was already registered. At most 20 devices per user; registering beyond that prunes the least recently seen. The token is never echoed back. Cookie-authenticated callers must send the CSRF header.
   */
  registerDevice: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RegisterDeviceBody"];
      };
    };
    responses: {
      /**
       * The registered device (platform and last-seen time; never the token).
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeviceResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CSRF_INVALID`: cookie session without the CSRF header.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Register a store owner
   *
   * Verifies a `signup` OTP for the phone (request one via `POST /auth/otp/request`), validates the password policy, and creates an active `store_owner`. Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, scoped to the console auth routes) and `et_csrf` (readable CSRF cookie; echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). All three are `SameSite=Strict`.
   */
  registerStoreOwner: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ConsoleRegisterBody"];
      };
    };
    responses: {
      /**
       * Registered and signed in. Session in cookies; phone masked in the body.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ConsoleSessionResponse"];
        };
      };
      /**
       * `OTP_INVALID`: the code is wrong, expired, exhausted or already used.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PHONE_TAKEN` or `EMAIL_TAKEN`: a live account already uses it.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject a COD deposit
   *
   * Admin only. Reason required; no money moves.
   */
  rejectCodDeposit: {
    parameters: {
      path: {
        /**
         * The row id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["DecideCodDepositBody"];
      };
    };
    responses: {
      /**
       * The rejected deposit.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CodDeposit"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COD_DEPOSIT_STATUS_CONFLICT`: already decided.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject a dispatch offer
   *
   * Rider role only. Rejecting immediately re-offers the order to the next-nearest eligible riders in the same transaction. An already-decided offer is 409 `ASSIGNMENT_NOT_AVAILABLE`; re-rejecting your own rejection is an idempotent success. Another rider’s assignment is 404. No body. Cookie-authenticated callers must send the CSRF header.
   */
  rejectRiderAssignment: {
    parameters: {
      path: {
        /**
         * The assignment (offer) id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * Rejected; the order was re-dispatched.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderAssignment"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such assignment for this rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ASSIGNMENT_NOT_AVAILABLE`: the offer was already decided.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject a store offer
   *
   * Admin only. `pending`/`approved` → `rejected` (rejecting an approved offer is the takedown the owner cannot undo by reactivating; a material edit resubmits it as `pending`). Rejecting a rejected or a platform offer is 409 `OFFER_STATUS_CONFLICT`. The body may be empty; an optional `reason` is recorded in the audit log (`offer.reject`).
   */
  rejectStoreOffer: {
    parameters: {
      path: {
        /**
         * The offer id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["OfferDecisionBody"];
      };
    };
    responses: {
      /**
       * The rejected offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `OFFER_STATUS_CONFLICT`: the offer’s approval state does not allow this decision (params carry `fromStatus`/`toStatus`); platform offers cannot be approved/rejected.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject a pending order
   *
   * Rejects a `pending` order with a required `reason`, stored on the order and shown to the customer. **Manager, owner or admin only** — plain staff operate the bench but do not refuse revenue (403). The database releases the stock reservation and any coupon usage and queues a pending refund for prepaid money. Rejecting from any other status, a repeat included, is 409 `INVALID_ORDER_STATE`; once accepted, the store cannot silently un-accept. Answers the order detail as rejected, refund row included. Cookie-authenticated callers must send the CSRF header.
   */
  rejectStoreOrder: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The order id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["RejectOrderRequest"];
      };
    };
    responses: {
      /**
       * The order as rejected, with any queued refund.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOrderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN`: plain staff may not reject — a manager, the owner or an admin decides. Also the wrong-role answer.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller, or no such order at this store (another store’s order is the same).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: the order is not `pending`. Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reject a return
   *
   * Store owner/manager or admin (plain staff 403). Terminal: the required `reason` is stored as the review note the customer sees, and the claimed quantities are freed for a corrected claim inside the window. Rejecting is allowed from `requested`, `approved` and `pickup_scheduled`, never once goods are `received`. Cookie-authenticated callers must send the CSRF header.
   */
  rejectStoreReturn: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The return id.
         */
        returnId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["RejectReturnBody"];
      };
    };
    responses: {
      /**
       * The return as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RETURN_STATUS_CONFLICT`: the return’s current status does not allow that transition (params carry `fromStatus`/`toStatus`) — decisions are never replayed, so a repeat complete never writes a second refund or replacement order.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Release my package reservation
   *
   * Releases the caller’s live hold; the package returns to the pool.
   */
  releasePackageReservation: {
    parameters: {
      path: {
        /**
         * The order (package) id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The released reservation.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PackageReservation"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Remove a cart line
   *
   * Removes the line and answers the resulting cart (which stays active even when now empty). Another customer’s line is the same 404 as a missing one. Cookie-authenticated callers must send the CSRF header.
   */
  removeCartItem: {
    parameters: {
      path: {
        /**
         * The cart-item id from a cart response.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The whole cart envelope as it now stands.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CartResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such line in the caller’s active cart.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Remove a product from favorites
   *
   * Removes only the caller’s own save. Answers 204 whether or not a row was removed — a product saved by another customer, one never saved, and one no longer live (hidden from the list) are indistinguishable, so the endpoint cannot probe anyone’s list and a retry is safe. Cookie-authenticated callers must send the CSRF header.
   */
  removeFavorite: {
    parameters: {
      path: {
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The product is not in the caller’s favorites. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Remove a staff member
   *
   * Owner only. Removes the staff row; the user account remains.
   */
  removeStoreStaff: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The staff member’s user id.
         */
        userId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The staff member is removed. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or that user is not staff of it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reorder from a past order into a fresh cart
   *
   * Builds a fresh cart at the source order’s store from its snapshot lines at **current** prices, answering the cart envelope plus a skip report. An existing active cart at that store is abandoned and replaced (never merged, so quantities cannot silently double); when no line can be added nothing is written and the existing cart answers untouched with `addedItemCount: 0`. A line a plain cart add would refuse today — store no longer approved, variant/product inactive or deleted, out of stock, stock short of the ordered quantity, or a quantity the variant’s min/max/step rules no longer admit — is skipped and reported in `skippedItems` with its reason and available units; quantities are never clamped. Each added line’s `unitPriceAtAdd` is the source order’s snapshot unit price, so `priceChanged` flags a price that moved since that order while totals use current prices. Any source status reorders — cancelled, rejected and zero-total replacement orders included (a replacement’s lines become a normally-priced cart). Another customer’s order is the same 404 as a missing one. Cookie-authenticated callers must send the CSRF header.
   */
  reorderOrder: {
    parameters: {
      path: {
        /**
         * The source order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The resulting cart with `addedItemCount`, `skippedItems` and `replacedExistingCart`.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReorderResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order of the caller’s.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Replace the weekly hours grid
   *
   * Admin, the owner, or a manager of the store. Plain staff are read-only (403); another owner’s store is 404. Exactly seven day entries; empty intervals close that day; at least one interval in the week (an empty grid would read as open around the clock). No midnight crossing, no overlapping intervals.
   */
  replaceStoreHours: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ReplaceStoreHoursBody"];
      };
    };
    responses: {
      /**
       * The stored hours grid.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreHoursResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Report an issue with one of my orders
   *
   * Files a support issue on the caller’s own order, in any status (in-flight, delivered, cancelled): the report is recorded on the admin audit trail and every live admin gets an in-app notification (order number + category only — the description is read by admins on the trail, never pushed). One report per order + category per Asia/Kathmandu day: a repeat the same day answers 200 with the original reference and `deduplicated: true`, writing nothing (the new description is discarded — call support to add detail). A different category, or the same category on a later day, is a new report. Another customer’s order is the same 404 as a missing one. Cookie-authenticated callers must send the CSRF header.
   */
  reportOrderIssue: {
    parameters: {
      path: {
        /**
         * The order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ReportOrderIssueBody"];
      };
    };
    responses: {
      /**
       * Already reported today for this order + category: the original report replays with `deduplicated: true`.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReportOrderIssueResponse"];
        };
      };
      /**
       * The report was filed; `referenceId` quotes it to support.
       */
      201: {
        content: {
          "application/json": components["schemas"]["ReportOrderIssueResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order of the caller’s.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Report a failed delivery
   *
   * Rider role only, own picked-up order only, with a required reason (customer unreachable, refused, wrong address…). The order stays `picked_up` with the report stamped until an admin or the store confirms, which cancels it; reporting again updates the reason. Cookie-authenticated callers must send the CSRF header.
   */
  reportRiderDeliveryFailure: {
    parameters: {
      path: {
        /**
         * The assigned order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["ReportDeliveryFailureBody"];
      };
    };
    responses: {
      /**
       * Reported; awaiting admin/store confirm.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderCurrentOrder"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order for this rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: the order is not picked up.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Request a payout of my unpaid earnings
   *
   * Rider role only; 404 before onboarding. Bundles every unpaid earning into one payout request — the amount is never the client’s. `accountRef` is required for bank/esewa/khalti, refused for cash, stored encrypted and answered masked last-4 only. Refused 422 `PAYOUT_EXCEEDS_BALANCE` when nothing is unpaid or COD cash held / an open payout leaves the bundle above the available balance (params name the reason and amounts) — remit the cash first. The body `idempotencyKey` is scoped to the rider: first request 201, a replay with the same method/account 200 with the original payout, the same key with a different payload 409 `IDEMPOTENCY_CONFLICT`. Cookie-authenticated callers must send the CSRF header.
   */
  requestMyRiderPayout: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["CreateRiderPayoutBody"];
      };
    };
    responses: {
      /**
       * Idempotent replay: the payout the key created.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderPayout"];
        };
      };
      /**
       * The payout request, earnings bundled.
       */
      201: {
        content: {
          "application/json": components["schemas"]["RiderPayout"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `IDEMPOTENCY_CONFLICT`: the key already requested a different method/account. Nothing was bundled.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PAYOUT_EXCEEDS_BALANCE` (nothing unpaid, or COD cash held / an open payout blocks the bundle) or `VALIDATION_ERROR` for the body shape.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Request a one-time code by SMS
   *
   * The response is identical whether or not an account exists for the phone, whether a code was sent, and whether the resend cooldown is active.
   */
  requestOtp: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["OtpRequestBody"];
      };
    };
    responses: {
      /**
       * The request was accepted. A code may or may not have been sent.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OtpRequestResponse"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reserve a package (15-minute hold)
   *
   * Holds the package for this rider only; one live hold per package, capped active packages per rider. Idempotent for the holder.
   */
  reservePackage: {
    parameters: {
      path: {
        /**
         * The order (package) id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The reservation.
       */
      201: {
        content: {
          "application/json": components["schemas"]["PackageReservation"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ASSIGNMENT_NOT_AVAILABLE` (held/taken) or `PACKAGE_LIMIT_REACHED`.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Resubmit registration after rejection
   *
   * Validates completeness (identity, vehicle, consent, required documents), rejects duplicate citizenship/license/vehicle, creates/updates the pending rider profile and starts the review SLA.
   */
  resubmitRiderRegistration: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The submitted registration.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderRegistration"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * duplicate-identity codes / `REGISTRATION_STATUS_CONFLICT`.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `REGISTRATION_INCOMPLETE` with the missing fields/documents, or `VALIDATION_ERROR`.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Reveal full identity number (audited)
   *
   * Admin only. Decrypts one citizenship/license number; every reveal writes an audit row naming admin, rider, field and reason — never the value.
   */
  revealRiderIdentity: {
    parameters: {
      path: {
        /**
         * The row id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["RevealIdentityBody"];
      };
    };
    responses: {
      /**
       * The revealed value, once.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RevealIdentity"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Save registration draft
   *
   * Partial save of one registration step. Identity numbers are encrypted + HMAC-hashed on save and only ever returned masked. Editable while draft or rejected.
   */
  saveRiderRegistrationDraft: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SaveRegistrationDraftBody"];
      };
    };
    responses: {
      /**
       * The saved draft.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderRegistration"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `REGISTRATION_STATUS_CONFLICT` while under review; `CITIZENSHIP_TAKEN`/`DRIVING_LICENSE_TAKEN`/`VEHICLE_NUMBER_TAKEN` for a number already registered.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Schedule return pickup
   *
   * Any store staff, owner, manager or admin. `approved → pickup_scheduled`: the physical walk is staff work. Optional — completion settles from any approved state. Cookie-authenticated callers must send the CSRF header.
   */
  scheduleStoreReturnPickup: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The return id.
         */
        returnId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The return as decided.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ReturnDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such return in this scope (another customer’s or another store’s return is the same answer).
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `RETURN_STATUS_CONFLICT`: the return’s current status does not allow that transition (params carry `fromStatus`/`toStatus`) — decisions are never replayed, so a repeat complete never writes a second refund or replacement order.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Start TOTP enrollment
   *
   * Callable with an `enrollToken` (admin first login) or an existing console session. First-time enrollment creates or replaces the unconfirmed secret and returns it exactly once. Rotating an already-enabled factor additionally requires `password` plus a current `code` or `recoveryCode`; the new secret stays pending and the existing factor keeps working until confirm swaps it in. Cookie-authenticated calls need `X-CSRF-Token`.
   */
  startTotpEnrollment: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["TotpEnrollStartBody"];
      };
    };
    responses: {
      /**
       * The `otpauth://` URI and base32 secret, shown once.
       */
      200: {
        content: {
          "application/json": components["schemas"]["TotpEnrollStartResponse"];
        };
      };
      /**
       * `UNAUTHORIZED` (no session/token), `INVALID_CREDENTIALS` (rotation password missing/wrong) or `MFA_INVALID` (bad/stale enroll token, or rotation factor proof missing/wrong/replayed).
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (non-console role) or `CSRF_INVALID` (missing CSRF header).
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Submit a COD deposit
   *
   * Records a cash/bank/eSewa/Khalti deposit with optional proof upload for admin reconciliation. Money moves only on admin confirmation. Idempotent per rider + idempotencyKey.
   */
  submitCodDeposit: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CreateCodDepositBody"];
      };
    };
    responses: {
      /**
       * The pending deposit.
       */
      201: {
        content: {
          "application/json": components["schemas"]["CodDeposit"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Submit registration for KYC review
   *
   * Validates completeness (identity, vehicle, consent, required documents), rejects duplicate citizenship/license/vehicle, creates/updates the pending rider profile and starts the review SLA.
   */
  submitRiderRegistration: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    responses: {
      /**
       * The submitted registration.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderRegistration"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * duplicate-identity codes / `REGISTRATION_STATUS_CONFLICT`.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `REGISTRATION_INCOMPLETE` with the missing fields/documents, or `VALIDATION_ERROR`.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Unregister this device from push notifications
   *
   * Removes only the caller’s own registration of the token in the request body. Answers 204 whether or not a row was removed — a token belonging to another user and a token registered to nobody are indistinguishable, so the endpoint cannot probe registrations. The token travels in the body, never the URL, where it would land in logs. Cookie-authenticated callers must send the CSRF header.
   */
  unregisterDevice: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UnregisterDeviceBody"];
      };
    };
    responses: {
      /**
       * The device is unregistered (or never was the caller’s). No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CSRF_INVALID`: cookie session without the CSRF header.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a saved delivery address
   *
   * Partial update; `latitude` and `longitude` move together or not at all. `isDefault: true` switches the default atomically; `isDefault: false` on the current default promotes the most recent other address, and is 422 on the only saved address.
   */
  updateAddress: {
    parameters: {
      path: {
        /**
         * The address id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateAddressBody"];
      };
    };
    responses: {
      /**
       * The updated address.
       */
      200: {
        content: {
          "application/json": components["schemas"]["AddressResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such address — including one belonging to another customer.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Patch platform settings (admin)
   *
   * Admin only. A partial map of allowlisted key to new value, each value judged by its per-key schema (bounds mirror the consumers). An unknown key or invalid value is a 422 naming the key and nothing is written — the patch is all-or-nothing; an empty object and already-current values are no-op successes. A committed change is visible immediately: GET /app/config, order placement (cod_enabled, maintenance_mode) and the jobs read the table per request/run, with no cache to bust. Changed rows are snapshotted by the DB trigger (`platform_settings.update`) beside one API `settings.update` audit row carrying every changed key old → new. Cookie-authenticated callers must send the CSRF header.
   */
  updateAdminSettings: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdatePlatformSettingsBody"];
      };
    };
    responses: {
      /**
       * The full allowlisted list as committed.
       */
      200: {
        content: {
          "application/json": components["schemas"]["PlatformSettingsResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a banner
   *
   * Admin only. Partial update; at least one field is required. The link pair and window are judged on the merged banner, so patching one half against an incompatible stored half is 422. `startsAt`/`endsAt: null` clears that bound; the image can be replaced (own confirmed `banner_image` upload) but not cleared.
   */
  updateBanner: {
    parameters: {
      path: {
        /**
         * The banner id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateBannerBody"];
      };
    };
    responses: {
      /**
       * The updated banner.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BannerResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such banner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a category
   *
   * Admin only. Partial update; at least one field is required. `parentId: null` moves the category to the root; parenting it to itself or a descendant is 422 (`category_cycle`), and the moved subtree must still fit within three levels (`category_depth_exceeded`). A slug change onto a taken slug is 409 `SLUG_TAKEN`. `imageFileKey: null` clears the image.
   */
  updateCategory: {
    parameters: {
      path: {
        /**
         * The category id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateCategoryBody"];
      };
    };
    responses: {
      /**
       * The updated category.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CategoryResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such category.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `SLUG_TAKEN`: the new slug is already in use.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a commission rule
   *
   * Admin only. Applies to future deliveries only; earning snapshots are immutable.
   */
  updateCommissionRule: {
    parameters: {
      path: {
        /**
         * The row id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CommissionRuleBody"];
      };
    };
    responses: {
      /**
       * The updated rule.
       */
      200: {
        content: {
          "application/json": components["schemas"]["CommissionRule"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such rule.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a delivery fee tier
   *
   * Admin, the owner, or a manager of the store. Plain staff are read-only (403); another owner’s store is 404. Moving onto another tier’s threshold is 422.
   */
  updateDeliveryTier: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The delivery tier id.
         */
        tierId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateDeliveryTierBody"];
      };
    };
    responses: {
      /**
       * The updated tier.
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeliveryTierResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or no such tier on it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a delivery zone
   *
   * Admin, the owner, or a manager of the store. Plain staff are read-only (403); another owner’s store is 404. `area` replaces the polygon under the same rules as create.
   */
  updateDeliveryZone: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The delivery zone id.
         */
        zoneId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateDeliveryZoneBody"];
      };
    };
    responses: {
      /**
       * The updated zone.
       */
      200: {
        content: {
          "application/json": components["schemas"]["DeliveryZoneResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or no such zone on it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Set the low-stock threshold
   *
   * Admin, the store owner, or a manager; plain staff 403, cross-store 404. Sets `lowStockThreshold` only — quantities change exclusively through movements, and reserved stock is never touched here. `"0.000"` disables the alert. The change is audited (`inventory.threshold_update`); setting the value it already has is a no-op.
   */
  updateLowStockThreshold: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateThresholdBody"];
      };
    };
    responses: {
      /**
       * The updated stock position.
       */
      200: {
        content: {
          "application/json": components["schemas"]["InventoryItemResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update my rider profile
   *
   * Rider role only; 404 before onboarding. Partial update — `latitude`/`longitude` move together. Identity-number changes re-encrypt and re-hash (duplicates are the same field 409s; keeping your own number is fine). Changing identity, vehicle or license fields after KYC approval/rejection/expiry returns KYC to `pending` and forces the rider offline until re-approved; address/home changes do not. Commission and KYC status are not editable here. Cookie-authenticated callers must send the CSRF header.
   */
  updateMyRiderProfile: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["UpdateRiderBody"];
      };
    };
    responses: {
      /**
       * The updated rider profile.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderProfile"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: this rider account has not onboarded yet.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CITIZENSHIP_TAKEN`, `DRIVING_LICENSE_TAKEN` or `VEHICLE_NUMBER_TAKEN`. Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a platform offer
   *
   * Admin only, platform offers only (a store offer here is 404 — approve/reject is its admin surface). The merged state must satisfy every create rule; the offer stays `approved`. Cookie-authenticated callers must send the CSRF header.
   */
  updatePlatformOffer: {
    parameters: {
      path: {
        /**
         * The offer id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateOfferBody"];
      };
    };
    responses: {
      /**
       * The updated platform offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COUPON_CODE_TAKEN`: another offer already holds that code (codes are globally unique).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a product
   *
   * Admin, the store owner, or a manager; plain staff 403, cross-store 404. Partial update; at least one field is required. `baseUnit` is immutable and not accepted. `isActive` toggles public visibility. Renaming onto another live product’s English name in the same store is 409 `PRODUCT_NAME_TAKEN`. Changing `categoryId` re-validates the category (exists, active through its ancestors); leaving it unchanged keeps a since-deactivated category.
   */
  updateProduct: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateProductBody"];
      };
    };
    responses: {
      /**
       * The updated product.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ProductResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or product — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `PRODUCT_NAME_TAKEN`: a live product of this store already has that English name.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a variant
   *
   * Admin, the store owner, or a manager; plain staff 403, cross-store 404. Partial update; at least one field is required. Rules are checked on the merged state (raising `price` above the stored `mrp` is 422). Renaming or re-SKU-ing onto a sibling variant is 409. `isActive` toggles public visibility. Price, mrp and `isActive` changes are audited by the database trigger.
   */
  updateProductVariant: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
        /**
         * The variant id.
         */
        variantId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateVariantBody"];
      };
    };
    responses: {
      /**
       * The updated variant.
       */
      200: {
        content: {
          "application/json": components["schemas"]["VariantResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or variant — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VARIANT_NAME_TAKEN` / `VARIANT_SKU_TAKEN`: a sibling variant of this product already has that English name or SKU.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update the signed-in user’s profile
   *
   * Partial update of `fullName`, `preferredLanguage` and `email`. Changing the email clears its verification; sending the current email back does not. A duplicate live email is 409 `EMAIL_TAKEN`. Cookie-authenticated callers must send the CSRF header.
   */
  updateProfile: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateProfileBody"];
      };
    };
    responses: {
      /**
       * The updated profile.
       */
      200: {
        content: {
          "application/json": components["schemas"]["ProfileResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CSRF_INVALID`: cookie session without the CSRF header.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `EMAIL_TAKEN`: another live account uses that email.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a store
   *
   * Owner or admin; staff are read-only (403). The slug may change only while `pending` (admins exempt); `commissionRate` is admin-only (403 for an owner). Logo/banner fileKeys must be the caller’s own confirmed uploads.
   */
  updateStore: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateStoreBody"];
      };
    };
    responses: {
      /**
       * The updated store.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store — including one belonging to another owner.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `SLUG_TAKEN`: the new slug is already in use.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a stock batch
   *
   * Admin, the store owner, or a manager; plain staff 403, cross-store 404. Partial update judged on the merged state: `remainingQty` within `0..quantity`, expiry not before harvest, an `available` batch neither empty nor past expiry, a `depleted` batch empty. Status moves: `available` → `depleted`/`expired`/`discarded`; `depleted`/`expired` → `available` (correction) or `discarded`; `discarded` is terminal and immutable (422). Illegal moves are 422 (`illegal_status_transition`). Audited (`batch.update`); a no-op PATCH writes and audits nothing. Inventory does not change.
   */
  updateStoreBatch: {
    parameters: {
      path: {
        /**
         * The batch id.
         */
        batchId: string;
        /**
         * The store id.
         */
        id: string;
        /**
         * The product id.
         */
        productId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateBatchBody"];
      };
    };
    responses: {
      /**
       * The updated batch.
       */
      200: {
        content: {
          "application/json": components["schemas"]["BatchResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, product or batch — including one belonging to another store.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Update a store offer (material edits re-pend)
   *
   * Admin, the owner, or a manager; plain staff 403, cross-store 404. The merged state must satisfy every create rule. A material change — anything except an `isActive`-only toggle, and except a no-op — returns an approved offer to `pending` approval and resubmits a rejected one, so approved terms cannot be edited under the approval. `targets` replaces wholesale. Cookie-authenticated callers must send the CSRF header.
   */
  updateStoreOffer: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The offer id.
         */
        offerId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateOfferBody"];
      };
    };
    responses: {
      /**
       * The updated offer.
       */
      200: {
        content: {
          "application/json": components["schemas"]["OfferResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store or offer — including an offer belonging to another store, a platform offer under a store path, or a store offer under the admin CRUD.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `COUPON_CODE_TAKEN`: another offer already holds that code (codes are globally unique).
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Change a staff member’s role
   *
   * Owner only. Promotes to manager or demotes to staff.
   */
  updateStoreStaff: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The staff member’s user id.
         */
        userId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UpdateStoreStaffBody"];
      };
    };
    responses: {
      /**
       * The staff member with their new role.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreStaffResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store, or that user is not staff of it.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Upload the raw bytes (local adapter target)
   *
   * The uploadUrl the local storage adapter mints. The body is the raw file, streamed to storage under the grant’s declared size: Content-Type must match the grant and the byte count must match sizeBytes exactly. With the S3 adapter bytes go straight to the bucket under a presigned URL and this route refuses. Cookie-authenticated callers must send the CSRF header.
   */
  uploadContent: {
    parameters: {
      path: {
        /**
         * The upload id from the grant.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/pdf": string;
        "image/jpeg": string;
        "image/png": string;
        "image/webp": string;
      };
    };
    responses: {
      /**
       * Bytes stored; confirm next.
       */
      200: {
        content: {
          "application/json": components["schemas"]["UploadContentResponse"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `CSRF_INVALID`: cookie session without the CSRF header.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such upload for this caller. Another user’s upload id answers identically, so existence is not revealed.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Exchange a one-time code for a session (signup or login)
   *
   * Signup requires `fullName` and a `role` of `customer` or `rider`; other roles are a 422 and no account is created. A suspended account is refused with 403 only after a correct code. Every other failure — wrong, expired or exhausted code, unknown phone, console-role account — is the same 401 `OTP_INVALID`.
   */
  verifyOtp: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["OtpVerifyBody"];
      };
    };
    responses: {
      /**
       * A session and the signed-in user (phone masked).
       */
      200: {
        content: {
          "application/json": components["schemas"]["MobileAuthResponse"];
        };
      };
      /**
       * `OTP_INVALID`: the code or the account cannot sign in this way.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_SUSPENDED`: correct code, suspended account.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Verify the customer delivery code
   *
   * Rider role only, own picked-up order only. Judges the 4-digit code against the stored HMAC and stamps `deliveryVerifiedAt`, which delivery requires. A wrong code is 422 `DELIVERY_CODE_INVALID` and spends one of the order’s attempts (rate-limited per order and rider); exhausting them locks verification with 429 `DELIVERY_CODE_LOCKED`, even for the correct code. Verifying before pickup is 409; re-verifying is an idempotent success. Cookie-authenticated callers must send the CSRF header.
   */
  verifyRiderDeliveryCode: {
    parameters: {
      path: {
        /**
         * The assigned order id.
         */
        id: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["VerifyDeliveryCodeBody"];
      };
    };
    responses: {
      /**
       * Verified; the order may be delivered.
       */
      200: {
        content: {
          "application/json": components["schemas"]["RiderCurrentOrder"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such order for this rider.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: not picked up yet.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `DELIVERY_CODE_INVALID` for a wrong code (params carry `attemptsRemaining`), or `VALIDATION_ERROR` for a malformed code.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `DELIVERY_CODE_LOCKED` when the attempts are spent, or `RATE_LIMITED` for trying too fast.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Sign in to the web store with a one-time code
   *
   * Verifies a `signup` or `login` code requested via `POST /auth/otp/request`. Signup creates a customer account; login signs an existing customer in. Customer only: a rider or console account presenting a valid code gets the same `OTP_INVALID` as a wrong code. Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, scoped to the web auth routes) and `et_csrf` (readable CSRF cookie; echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). All three are `SameSite=Strict`.
   */
  verifyWebOtp: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["WebOtpVerifyBody"];
      };
    };
    responses: {
      /**
       * Signed in. Session in cookies; phone masked in the body.
       */
      200: {
        content: {
          "application/json": components["schemas"]["WebSessionResponse"];
        };
      };
      /**
       * `OTP_INVALID`: the code is wrong, expired, exhausted or already used.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `ACCOUNT_SUSPENDED`: correct code, suspended account.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * End the customer web session
   *
   * Revokes the session family and clears all three cookies. Cookie-authenticated calls need `X-CSRF-Token`.
   */
  webLogout: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["WebEmptyBody"];
      };
    };
    responses: {
      /**
       * The session is ended and the cookies are cleared. No body.
       */
      204: {
        content?: never;
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `FORBIDDEN` (non-customer role) or `CSRF_INVALID`.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Rotate the customer web session
   *
   * Reads the `et_rt` cookie, rotates it (each refresh token is single-use; presenting a rotated one revokes the whole session family as suspected theft) and resets all three cookies. Only a customer web session rotates here: a mobile or console refresh token is `REFRESH_INVALID` and its family is left untouched. Exempt from CSRF: no access cookie is involved and `SameSite=Strict` withholds `et_rt` cross-site. Sets `et_at` (httpOnly access cookie), `et_rt` (httpOnly refresh cookie, scoped to the web auth routes) and `et_csrf` (readable CSRF cookie; echo it in `X-CSRF-Token` on unsafe cookie-authenticated requests). All three are `SameSite=Strict`.
   */
  webRefresh: {
    parameters: {
      path: Record<string, never>;
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["WebEmptyBody"];
      };
    };
    responses: {
      /**
       * A fresh session in cookies. The presented refresh token is now revoked.
       */
      200: {
        content: {
          "application/json": components["schemas"]["WebSessionResponse"];
        };
      };
      /**
       * `REFRESH_INVALID`, `REFRESH_REUSED` or `ACCOUNT_UNAVAILABLE`.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * The request body failed validation. `params.fields` names each offending field and the rule it broke.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
  /**
   * Weigh one line of a preparing order
   *
   * Sets a line’s actually weighed/packed quantity, during `preparing` only (otherwise 409 `INVALID_ORDER_STATE`). Any staff of the store. Over the ordered quantity: COD allows the `weight_tolerance_pct` platform setting (seeded 5%) and the total follows the weighed quantity; prepaid allows no excess (`WEIGHT_TOLERANCE_EXCEEDED`) because the customer already paid for the ordered quantity. Under-weighing — `"0"` included — is always allowed and the total drops; a prepaid difference is queued as a refund at `ready`. Re-weighing to correct a line is allowed while preparing. Answers the order detail with the re-derived totals. Cookie-authenticated callers must send the CSRF header.
   */
  weighStoreOrderItem: {
    parameters: {
      path: {
        /**
         * The store id.
         */
        id: string;
        /**
         * The order line id.
         */
        itemId: string;
        /**
         * The order id.
         */
        orderId: string;
      };
      query: Record<string, never>;
      header: Record<string, never>;
      cookie: Record<string, never>;
    };
    requestBody?: {
      content: {
        "application/json": components["schemas"]["WeighOrderItemRequest"];
      };
    };
    responses: {
      /**
       * The order detail with the line weighed and totals re-derived.
       */
      200: {
        content: {
          "application/json": components["schemas"]["StoreOrderDetail"];
        };
      };
      /**
       * Missing, malformed or expired credentials.
       */
      401: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Authenticated, but this role may not use this route.
       */
      403: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `NOT_FOUND`: no such store for this caller, no such order at this store, or no such line on the order.
       */
      404: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `INVALID_ORDER_STATE`: the order is not `preparing`. Nothing changed.
       */
      409: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * `VALIDATION_ERROR` (malformed quantity) or `WEIGHT_TOLERANCE_EXCEEDED` (packed quantity beyond the tolerance for this payment method). Nothing changed.
       */
      422: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * Too many requests. Wait for the seconds given in Retry-After.
       */
      429: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
      /**
       * An unexpected error. The body carries a code and a request id, never detail.
       */
      500: {
        content: {
          "application/json": components["schemas"]["ErrorEnvelope"];
        };
      };
    };
  };
}

/** Runtime dispatch table for the typed client: operationId -> method + path template. */
export const OPERATION_ROUTES = {
  acceptRiderAssignment: { method: "POST", path: "/api/v1/me/rider/assignments/{id}/accept" },
  acceptStoreOrder: { method: "POST", path: "/api/v1/stores/{id}/orders/{orderId}/accept" },
  addCartItem: { method: "POST", path: "/api/v1/me/cart/items" },
  addFavorite: { method: "PUT", path: "/api/v1/me/favorites/{productId}" },
  addStoreStaff: { method: "POST", path: "/api/v1/stores/{id}/staff" },
  adminAnonymiseUser: { method: "POST", path: "/api/v1/admin/users/{id}/anonymise" },
  adminApproveRiderDeletionRequest: { method: "POST", path: "/api/v1/admin/rider-deletion-requests/{id}/approve" },
  adminApproveRiderKyc: { method: "POST", path: "/api/v1/admin/riders/{id}/kyc/approve" },
  adminApproveStore: { method: "POST", path: "/api/v1/admin/stores/{id}/approve" },
  adminAssignOrder: { method: "POST", path: "/api/v1/admin/orders/{id}/assign" },
  adminCloseStore: { method: "POST", path: "/api/v1/admin/stores/{id}/close" },
  adminCreateSettlement: { method: "POST", path: "/api/v1/admin/settlements" },
  adminFailSettlement: { method: "POST", path: "/api/v1/admin/settlements/{id}/fail" },
  adminGetUser: { method: "GET", path: "/api/v1/admin/users/{id}" },
  adminListRiderDeletionRequests: { method: "GET", path: "/api/v1/admin/rider-deletion-requests" },
  adminListTemporaryDeletedRiders: { method: "GET", path: "/api/v1/admin/temporary-deleted-riders" },
  adminListUsers: { method: "GET", path: "/api/v1/admin/users" },
  adminPermanentDeleteRider: { method: "POST", path: "/api/v1/admin/users/{id}/permanent-delete" },
  adminProcessRiderPayout: { method: "POST", path: "/api/v1/admin/rider-payouts/{id}/process" },
  adminProcessSettlement: { method: "POST", path: "/api/v1/admin/settlements/{id}/process" },
  adminRecordCodRemittance: { method: "POST", path: "/api/v1/admin/riders/{id}/cod-remittance" },
  adminRejectRiderDeletionRequest: { method: "POST", path: "/api/v1/admin/rider-deletion-requests/{id}/reject" },
  adminRejectRiderKyc: { method: "POST", path: "/api/v1/admin/riders/{id}/kyc/reject" },
  adminRejectRiderPayout: { method: "POST", path: "/api/v1/admin/rider-payouts/{id}/reject" },
  adminRestoreTemporaryDeletedRider: { method: "POST", path: "/api/v1/admin/users/{id}/restore-temporary-delete" },
  adminReviewRiderDocument: { method: "PATCH", path: "/api/v1/admin/riders/{id}/documents/{docType}" },
  adminSuspendStore: { method: "POST", path: "/api/v1/admin/stores/{id}/suspend" },
  adminTemporaryDeleteRider: { method: "POST", path: "/api/v1/admin/users/{id}/temporary-delete" },
  adminUpdateRiderCommission: { method: "PATCH", path: "/api/v1/admin/riders/{id}/commission" },
  adminUpdateStoreCommission: { method: "PATCH", path: "/api/v1/admin/stores/{id}/commission" },
  adminUpdateUserStatus: { method: "PATCH", path: "/api/v1/admin/users/{id}/status" },
  approveStoreOffer: { method: "POST", path: "/api/v1/admin/offers/{id}/approve" },
  approveStoreReturn: { method: "POST", path: "/api/v1/stores/{id}/returns/{returnId}/approve" },
  attachRiderDocument: { method: "PUT", path: "/api/v1/me/rider/documents/{docType}" },
  attachRiderRegistrationDocument: { method: "PUT", path: "/api/v1/me/rider/registration/documents/{docType}" },
  cancelOrder: { method: "POST", path: "/api/v1/me/orders/{id}/cancel" },
  cancelRiderDeletionRequest: { method: "DELETE", path: "/api/v1/me/deletion-request" },
  claimRiderAvailableOrder: { method: "POST", path: "/api/v1/me/rider/available-orders/{orderId}/claim" },
  clearCart: { method: "DELETE", path: "/api/v1/me/cart" },
  closeStore: { method: "POST", path: "/api/v1/stores/{id}/close" },
  completeStoreReturn: { method: "POST", path: "/api/v1/stores/{id}/returns/{returnId}/complete" },
  confirmCodDeposit: { method: "POST", path: "/api/v1/admin/rider-admin/cod-deposits/{id}/confirm" },
  confirmFailedDelivery: { method: "POST", path: "/api/v1/stores/{id}/orders/{orderId}/failed-delivery/confirm" },
  confirmPackage: { method: "POST", path: "/api/v1/me/rider/packages/{orderId}/confirm" },
  confirmTotpEnrollment: { method: "POST", path: "/api/v1/auth/console/totp/enroll/confirm" },
  confirmUpload: { method: "POST", path: "/api/v1/me/uploads/{id}/confirm" },
  consoleLogin: { method: "POST", path: "/api/v1/auth/console/login" },
  consoleLoginTotp: { method: "POST", path: "/api/v1/auth/console/login/totp" },
  consoleLogout: { method: "POST", path: "/api/v1/auth/console/logout" },
  consolePasswordChange: { method: "POST", path: "/api/v1/auth/console/password/change" },
  consolePasswordReset: { method: "POST", path: "/api/v1/auth/console/password/reset" },
  consoleRefresh: { method: "POST", path: "/api/v1/auth/console/refresh" },
  createAddress: { method: "POST", path: "/api/v1/me/addresses" },
  createBanner: { method: "POST", path: "/api/v1/admin/banners" },
  createCategory: { method: "POST", path: "/api/v1/admin/categories" },
  createCommissionRule: { method: "POST", path: "/api/v1/admin/rider-admin/commission-rules" },
  createDeliveryTier: { method: "POST", path: "/api/v1/stores/{id}/delivery-tiers" },
  createDeliveryZone: { method: "POST", path: "/api/v1/stores/{id}/delivery-zones" },
  createFlashDeal: { method: "POST", path: "/api/v1/admin/flash-deals" },
  createInventoryMovement: { method: "POST", path: "/api/v1/stores/{id}/inventory/movements" },
  createPlatformOffer: { method: "POST", path: "/api/v1/admin/offers" },
  createProduct: { method: "POST", path: "/api/v1/stores/{id}/products" },
  createProductVariant: { method: "POST", path: "/api/v1/stores/{id}/products/{productId}/variants" },
  createReturn: { method: "POST", path: "/api/v1/me/orders/{id}/returns" },
  createReview: { method: "POST", path: "/api/v1/me/orders/{id}/review" },
  createRiderDeletionRequest: { method: "POST", path: "/api/v1/me/deletion-request" },
  createStore: { method: "POST", path: "/api/v1/stores" },
  createStoreBatch: { method: "POST", path: "/api/v1/stores/{id}/products/{productId}/batches" },
  createStoreOffer: { method: "POST", path: "/api/v1/stores/{id}/offers" },
  createUpload: { method: "POST", path: "/api/v1/me/uploads" },
  deactivateCategory: { method: "DELETE", path: "/api/v1/admin/categories/{id}" },
  deactivatePlatformOffer: { method: "DELETE", path: "/api/v1/admin/offers/{id}" },
  deactivateStoreOffer: { method: "DELETE", path: "/api/v1/stores/{id}/offers/{offerId}" },
  deleteAccount: { method: "DELETE", path: "/api/v1/me" },
  deleteAddress: { method: "DELETE", path: "/api/v1/me/addresses/{id}" },
  deleteBanner: { method: "DELETE", path: "/api/v1/admin/banners/{id}" },
  deleteDeliveryTier: { method: "DELETE", path: "/api/v1/stores/{id}/delivery-tiers/{tierId}" },
  deleteDeliveryZone: { method: "DELETE", path: "/api/v1/stores/{id}/delivery-zones/{zoneId}" },
  deleteProduct: { method: "DELETE", path: "/api/v1/stores/{id}/products/{productId}" },
  deleteProductVariant: { method: "DELETE", path: "/api/v1/stores/{id}/products/{productId}/variants/{variantId}" },
  deleteStore: { method: "DELETE", path: "/api/v1/stores/{id}" },
  deliverRiderOrder: { method: "POST", path: "/api/v1/me/rider/orders/{id}/delivered" },
  discardStoreBatch: { method: "DELETE", path: "/api/v1/stores/{id}/products/{productId}/batches/{batchId}" },
  downloadUpload: { method: "GET", path: "/api/v1/me/uploads/{id}/download" },
  dropRiderOrder: { method: "POST", path: "/api/v1/me/rider/orders/{id}/drop" },
  esewaPaymentHandoff: { method: "GET", path: "/api/v1/webhooks/payments/esewa/handoff" },
  esewaPaymentReturnFailure: { method: "GET", path: "/api/v1/webhooks/payments/esewa/return/failure" },
  failAdminRefund: { method: "POST", path: "/api/v1/admin/refunds/{id}/fail" },
  getAddress: { method: "GET", path: "/api/v1/me/addresses/{id}" },
  getAdminBanner: { method: "GET", path: "/api/v1/admin/banners/{id}" },
  getAdminCategory: { method: "GET", path: "/api/v1/admin/categories/{id}" },
  getAdminOffer: { method: "GET", path: "/api/v1/admin/offers/{id}" },
  getAdminOpsSummary: { method: "GET", path: "/api/v1/admin/ops/summary" },
  getAdminOverviewReport: { method: "GET", path: "/api/v1/admin/reports/overview" },
  getAdminPaymentsReport: { method: "GET", path: "/api/v1/admin/reports/payments" },
  getAdminQueues: { method: "GET", path: "/api/v1/admin/queues" },
  getAdminRefund: { method: "GET", path: "/api/v1/admin/refunds/{id}" },
  getAdminRider: { method: "GET", path: "/api/v1/admin/riders/{id}" },
  getAdminRiderPayout: { method: "GET", path: "/api/v1/admin/rider-payouts/{id}" },
  getAdminRidersReport: { method: "GET", path: "/api/v1/admin/reports/riders" },
  getAdminSettings: { method: "GET", path: "/api/v1/admin/settings" },
  getAdminSettlement: { method: "GET", path: "/api/v1/admin/settlements/{id}" },
  getAdminStore: { method: "GET", path: "/api/v1/admin/stores/{id}" },
  getAppConfig: { method: "GET", path: "/api/v1/app/config" },
  getAppSupport: { method: "GET", path: "/api/v1/app/support" },
  getCart: { method: "GET", path: "/api/v1/me/cart" },
  getCategoryTree: { method: "GET", path: "/api/v1/categories" },
  getDefaultImageFile: { method: "GET", path: "/api/v1/default-images/{kind}/{file}" },
  getDeliveryQuote: { method: "GET", path: "/api/v1/stores/{id}/delivery-quote" },
  getDeliveryTier: { method: "GET", path: "/api/v1/stores/{id}/delivery-tiers/{tierId}" },
  getDeliveryZone: { method: "GET", path: "/api/v1/stores/{id}/delivery-zones/{zoneId}" },
  getHealth: { method: "GET", path: "/health" },
  getHomeFeed: { method: "GET", path: "/api/v1/home/feed" },
  getMyReturn: { method: "GET", path: "/api/v1/me/returns/{id}" },
  getMyRiderBalance: { method: "GET", path: "/api/v1/me/rider/balance" },
  getMyRiderPayout: { method: "GET", path: "/api/v1/me/rider/payouts/{id}" },
  getMyRiderProfile: { method: "GET", path: "/api/v1/me/rider" },
  getOrder: { method: "GET", path: "/api/v1/me/orders/{id}" },
  getOrderTracking: { method: "GET", path: "/api/v1/me/orders/{id}/tracking" },
  getProductVariant: { method: "GET", path: "/api/v1/stores/{id}/products/{productId}/variants/{variantId}" },
  getProfile: { method: "GET", path: "/api/v1/me" },
  getPublicOffer: { method: "GET", path: "/api/v1/offers/{id}" },
  getPublicProduct: { method: "GET", path: "/api/v1/products/{id}" },
  getPublicUpload: { method: "GET", path: "/api/v1/uploads/{purpose}/{fileName}" },
  getReadiness: { method: "GET", path: "/ready" },
  getRiderAdminRider: { method: "GET", path: "/api/v1/admin/rider-admin/riders/{id}" },
  getRiderCodLedger: { method: "GET", path: "/api/v1/me/rider/cod-ledger" },
  getRiderCurrentOrder: { method: "GET", path: "/api/v1/me/rider/orders/current" },
  getRiderDeletionRequest: { method: "GET", path: "/api/v1/me/deletion-request" },
  getRiderRegistration: { method: "GET", path: "/api/v1/me/rider/registration" },
  getSearchSuggestions: { method: "GET", path: "/api/v1/home/search-suggestions" },
  getSignedUpload: { method: "GET", path: "/api/v1/uploads/signed/{purpose}/{fileName}" },
  getStore: { method: "GET", path: "/api/v1/stores/{id}" },
  getStoreBatch: { method: "GET", path: "/api/v1/stores/{id}/products/{productId}/batches/{batchId}" },
  getStoreById: { method: "GET", path: "/api/v1/stores/by-id/{id}" },
  getStoreBySlug: { method: "GET", path: "/api/v1/stores/{slug}" },
  getStoreCatalog: { method: "GET", path: "/api/v1/stores/{id}/catalog" },
  getStoreHours: { method: "GET", path: "/api/v1/stores/{id}/hours" },
  getStoreInventoryItem: { method: "GET", path: "/api/v1/stores/{id}/inventory/{productId}" },
  getStoreOffer: { method: "GET", path: "/api/v1/stores/{id}/offers/{offerId}" },
  getStoreOrder: { method: "GET", path: "/api/v1/stores/{id}/orders/{orderId}" },
  getStoreProduct: { method: "GET", path: "/api/v1/stores/{id}/products/{productId}" },
  getStoreReturn: { method: "GET", path: "/api/v1/stores/{id}/returns/{returnId}" },
  getStoreSalesReport: { method: "GET", path: "/api/v1/stores/{id}/reports/sales" },
  getStoreSettlement: { method: "GET", path: "/api/v1/stores/{id}/settlements/{settlementId}" },
  getUnreadNotificationCount: { method: "GET", path: "/api/v1/me/notifications/unread-count" },
  getUpload: { method: "GET", path: "/api/v1/me/uploads/{id}" },
  getWallet: { method: "GET", path: "/api/v1/me/wallet" },
  goRiderOffline: { method: "POST", path: "/api/v1/me/rider/offline" },
  goRiderOnline: { method: "POST", path: "/api/v1/me/rider/online" },
  initiateOrderPayment: { method: "POST", path: "/api/v1/me/orders/{id}/payments" },
  initiateWalletTopup: { method: "POST", path: "/api/v1/me/wallet/topup" },
  listAddresses: { method: "GET", path: "/api/v1/me/addresses" },
  listAdminAudit: { method: "GET", path: "/api/v1/admin/audit" },
  listAdminBanners: { method: "GET", path: "/api/v1/admin/banners" },
  listAdminCategories: { method: "GET", path: "/api/v1/admin/categories" },
  listAdminOffers: { method: "GET", path: "/api/v1/admin/offers" },
  listAdminRefunds: { method: "GET", path: "/api/v1/admin/refunds" },
  listAdminReturns: { method: "GET", path: "/api/v1/admin/returns" },
  listAdminRiderPayouts: { method: "GET", path: "/api/v1/admin/rider-payouts" },
  listAdminRiders: { method: "GET", path: "/api/v1/admin/riders" },
  listAdminSettlementCandidates: { method: "GET", path: "/api/v1/admin/settlements/candidates" },
  listAdminSettlements: { method: "GET", path: "/api/v1/admin/settlements" },
  listAdminStores: { method: "GET", path: "/api/v1/admin/stores" },
  listAvailablePackages: { method: "GET", path: "/api/v1/me/rider/packages/available" },
  listCarts: { method: "GET", path: "/api/v1/me/carts" },
  listCodDeposits: { method: "GET", path: "/api/v1/admin/rider-admin/cod-deposits" },
  listCommissionRules: { method: "GET", path: "/api/v1/admin/rider-admin/commission-rules" },
  listDefaultImages: { method: "GET", path: "/api/v1/default-images" },
  listDeliveryTiers: { method: "GET", path: "/api/v1/stores/{id}/delivery-tiers" },
  listDeliveryZones: { method: "GET", path: "/api/v1/stores/{id}/delivery-zones" },
  listFavorites: { method: "GET", path: "/api/v1/me/favorites" },
  listFlashDeals: { method: "GET", path: "/api/v1/admin/flash-deals" },
  listInventoryMovements: { method: "GET", path: "/api/v1/stores/{id}/inventory/movements" },
  listMyReturns: { method: "GET", path: "/api/v1/me/returns" },
  listMyReviews: { method: "GET", path: "/api/v1/me/reviews" },
  listMyRiderEarnings: { method: "GET", path: "/api/v1/me/rider/earnings" },
  listMyRiderPayouts: { method: "GET", path: "/api/v1/me/rider/payouts" },
  listMyStores: { method: "GET", path: "/api/v1/stores/mine" },
  listNearExpiryBatches: { method: "GET", path: "/api/v1/stores/{id}/batches/near-expiry" },
  listNotifications: { method: "GET", path: "/api/v1/me/notifications" },
  listOrderPayments: { method: "GET", path: "/api/v1/me/orders/{id}/payments" },
  listOrders: { method: "GET", path: "/api/v1/me/orders" },
  listProductVariants: { method: "GET", path: "/api/v1/stores/{id}/products/{productId}/variants" },
  listPublicBanners: { method: "GET", path: "/api/v1/banners" },
  listRiderAdminRiders: { method: "GET", path: "/api/v1/admin/rider-admin/riders" },
  listRiderAssignments: { method: "GET", path: "/api/v1/me/rider/assignments" },
  listRiderAvailableOrders: { method: "GET", path: "/api/v1/me/rider/available-orders" },
  listStoreAudit: { method: "GET", path: "/api/v1/stores/{id}/audit" },
  listStoreBatches: { method: "GET", path: "/api/v1/stores/{id}/products/{productId}/batches" },
  listStoreInventory: { method: "GET", path: "/api/v1/stores/{id}/inventory" },
  listStoreOffers: { method: "GET", path: "/api/v1/stores/{id}/offers" },
  listStoreOrders: { method: "GET", path: "/api/v1/stores/{id}/orders" },
  listStoreProducts: { method: "GET", path: "/api/v1/stores/{id}/products" },
  listStoreReturns: { method: "GET", path: "/api/v1/stores/{id}/returns" },
  listStoreReviews: { method: "GET", path: "/api/v1/stores/{id}/reviews" },
  listStores: { method: "GET", path: "/api/v1/stores" },
  listStoreSettlements: { method: "GET", path: "/api/v1/stores/{id}/settlements" },
  listStoreStaff: { method: "GET", path: "/api/v1/stores/{id}/staff" },
  logout: { method: "POST", path: "/api/v1/auth/logout" },
  logoutAll: { method: "POST", path: "/api/v1/auth/logout-all" },
  markAllNotificationsRead: { method: "POST", path: "/api/v1/me/notifications/read-all" },
  markNotificationRead: { method: "POST", path: "/api/v1/me/notifications/{id}/read" },
  onboardRider: { method: "POST", path: "/api/v1/me/rider" },
  openStore: { method: "POST", path: "/api/v1/stores/{id}/open" },
  patchCartItem: { method: "PATCH", path: "/api/v1/me/cart/items/{id}" },
  paymentProviderReturn: { method: "GET", path: "/api/v1/webhooks/payments/{provider}/return" },
  paymentProviderWebhook: { method: "POST", path: "/api/v1/webhooks/payments/{provider}" },
  pickUpRiderOrder: { method: "POST", path: "/api/v1/me/rider/orders/{id}/picked-up" },
  placeOrder: { method: "POST", path: "/api/v1/me/orders" },
  prepareStoreOrder: { method: "POST", path: "/api/v1/stores/{id}/orders/{orderId}/preparing" },
  processAdminRefund: { method: "POST", path: "/api/v1/admin/refunds/{id}/process" },
  quoteCheckout: { method: "POST", path: "/api/v1/me/checkout/quote" },
  readyStoreOrder: { method: "POST", path: "/api/v1/stores/{id}/orders/{orderId}/ready" },
  receiveStoreReturn: { method: "POST", path: "/api/v1/stores/{id}/returns/{returnId}/receive" },
  recordRiderLocation: { method: "POST", path: "/api/v1/me/rider/location" },
  refreshSession: { method: "POST", path: "/api/v1/auth/refresh" },
  registerDevice: { method: "PUT", path: "/api/v1/me/devices" },
  registerStoreOwner: { method: "POST", path: "/api/v1/auth/console/register" },
  rejectCodDeposit: { method: "POST", path: "/api/v1/admin/rider-admin/cod-deposits/{id}/reject" },
  rejectRiderAssignment: { method: "POST", path: "/api/v1/me/rider/assignments/{id}/reject" },
  rejectStoreOffer: { method: "POST", path: "/api/v1/admin/offers/{id}/reject" },
  rejectStoreOrder: { method: "POST", path: "/api/v1/stores/{id}/orders/{orderId}/reject" },
  rejectStoreReturn: { method: "POST", path: "/api/v1/stores/{id}/returns/{returnId}/reject" },
  releasePackageReservation: { method: "DELETE", path: "/api/v1/me/rider/packages/{orderId}/reservation" },
  removeCartItem: { method: "DELETE", path: "/api/v1/me/cart/items/{id}" },
  removeFavorite: { method: "DELETE", path: "/api/v1/me/favorites/{productId}" },
  removeStoreStaff: { method: "DELETE", path: "/api/v1/stores/{id}/staff/{userId}" },
  reorderOrder: { method: "POST", path: "/api/v1/me/orders/{id}/reorder" },
  replaceStoreHours: { method: "PUT", path: "/api/v1/stores/{id}/hours" },
  reportOrderIssue: { method: "POST", path: "/api/v1/me/orders/{id}/report-issue" },
  reportRiderDeliveryFailure: { method: "POST", path: "/api/v1/me/rider/orders/{id}/failed" },
  requestMyRiderPayout: { method: "POST", path: "/api/v1/me/rider/payouts" },
  requestOtp: { method: "POST", path: "/api/v1/auth/otp/request" },
  reservePackage: { method: "POST", path: "/api/v1/me/rider/packages/{orderId}/reserve" },
  resubmitRiderRegistration: { method: "POST", path: "/api/v1/me/rider/registration/resubmit" },
  revealRiderIdentity: { method: "POST", path: "/api/v1/admin/rider-admin/riders/{id}/reveal-identity" },
  saveRiderRegistrationDraft: { method: "PUT", path: "/api/v1/me/rider/registration/draft" },
  scheduleStoreReturnPickup: { method: "POST", path: "/api/v1/stores/{id}/returns/{returnId}/schedule-pickup" },
  startTotpEnrollment: { method: "POST", path: "/api/v1/auth/console/totp/enroll/start" },
  submitCodDeposit: { method: "POST", path: "/api/v1/me/rider/cod-deposits" },
  submitRiderRegistration: { method: "POST", path: "/api/v1/me/rider/registration/submit" },
  unregisterDevice: { method: "DELETE", path: "/api/v1/me/devices" },
  updateAddress: { method: "PATCH", path: "/api/v1/me/addresses/{id}" },
  updateAdminSettings: { method: "PATCH", path: "/api/v1/admin/settings" },
  updateBanner: { method: "PATCH", path: "/api/v1/admin/banners/{id}" },
  updateCategory: { method: "PATCH", path: "/api/v1/admin/categories/{id}" },
  updateCommissionRule: { method: "PATCH", path: "/api/v1/admin/rider-admin/commission-rules/{id}" },
  updateDeliveryTier: { method: "PATCH", path: "/api/v1/stores/{id}/delivery-tiers/{tierId}" },
  updateDeliveryZone: { method: "PATCH", path: "/api/v1/stores/{id}/delivery-zones/{zoneId}" },
  updateLowStockThreshold: { method: "PATCH", path: "/api/v1/stores/{id}/inventory/{productId}" },
  updateMyRiderProfile: { method: "PATCH", path: "/api/v1/me/rider" },
  updatePlatformOffer: { method: "PATCH", path: "/api/v1/admin/offers/{id}" },
  updateProduct: { method: "PATCH", path: "/api/v1/stores/{id}/products/{productId}" },
  updateProductVariant: { method: "PATCH", path: "/api/v1/stores/{id}/products/{productId}/variants/{variantId}" },
  updateProfile: { method: "PATCH", path: "/api/v1/me" },
  updateStore: { method: "PATCH", path: "/api/v1/stores/{id}" },
  updateStoreBatch: { method: "PATCH", path: "/api/v1/stores/{id}/products/{productId}/batches/{batchId}" },
  updateStoreOffer: { method: "PATCH", path: "/api/v1/stores/{id}/offers/{offerId}" },
  updateStoreStaff: { method: "PATCH", path: "/api/v1/stores/{id}/staff/{userId}" },
  uploadContent: { method: "PUT", path: "/api/v1/me/uploads/{id}/content" },
  verifyOtp: { method: "POST", path: "/api/v1/auth/otp/verify" },
  verifyRiderDeliveryCode: { method: "POST", path: "/api/v1/me/rider/orders/{id}/verify-code" },
  verifyWebOtp: { method: "POST", path: "/api/v1/auth/web/otp/verify" },
  webLogout: { method: "POST", path: "/api/v1/auth/web/logout" },
  webRefresh: { method: "POST", path: "/api/v1/auth/web/refresh" },
  weighStoreOrderItem: { method: "PATCH", path: "/api/v1/stores/{id}/orders/{orderId}/items/{itemId}" },
} as const;

export type OperationId = keyof typeof OPERATION_ROUTES;

export type ApiPath = keyof paths;

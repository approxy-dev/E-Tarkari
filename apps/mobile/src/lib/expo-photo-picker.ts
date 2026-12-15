import type { PhotoPickOutcome, PhotoPicker, PickedPhoto } from './photo-picker';

/**
 * The real photo picker, over `expo-image-picker` (T10.04).
 *
 * The package is NOT installed yet and cannot be added in this
 * environment (pnpm install EPERM; exact version and config in
 * docs/phase10-notes.md §4). The module is loaded with a guarded
 * `require` inside try/catch — Metro treats a require in a try
 * block as an optional dependency and bundles a throwing stub when
 * the package is absent — so the bundle works today and the same
 * code path activates unchanged the day the package lands. Until
 * then every call reports `unavailable / module-missing` and no
 * photo is ever invented; the return form offers the honest
 * no-photo path beside it.
 *
 * The module surface is declared locally
 * ({@link ImagePickerModuleLike}) rather than imported, so
 * typecheck does not depend on the missing package; when it
 * lands, these shapes are the subset of its real API this file
 * uses. Permissions are requested only inside the pick calls,
 * which only ever run from the return form's explicit taps —
 * camera/photo access stays scoped to the return flow.
 */

export interface ImagePickerPermissionLike {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
}

export interface ImagePickerAssetLike {
  uri: string;
  mimeType?: string | null;
  fileSize?: number | null;
  fileName?: string | null;
}

export interface ImagePickerResultLike {
  canceled: boolean;
  assets: ImagePickerAssetLike[] | null;
}

export interface ImagePickerModuleLike {
  requestMediaLibraryPermissionsAsync(): Promise<ImagePickerPermissionLike>;
  requestCameraPermissionsAsync(): Promise<ImagePickerPermissionLike>;
  launchImageLibraryAsync(options: {
    mediaTypes: readonly string[];
    allowsMultipleSelection: boolean;
    selectionLimit: number;
    quality: number;
  }): Promise<ImagePickerResultLike>;
  launchCameraAsync(options: {
    mediaTypes: readonly string[];
    quality: number;
  }): Promise<ImagePickerResultLike>;
}

declare const require: (id: string) => unknown;

/**
 * Loads `expo-image-picker` when present, null when the package
 * is absent (today) or its shape is not what this picker uses.
 */
export function loadExpoImagePickerModule(): ImagePickerModuleLike | null {
  try {
    // Optional dependency by design — see the file header. A static
    // import would break the bundle until the package is installed.
    const loaded = require('expo-image-picker') as Partial<ImagePickerModuleLike> | null;
    if (
      loaded === null ||
      typeof loaded.requestMediaLibraryPermissionsAsync !== 'function' ||
      typeof loaded.requestCameraPermissionsAsync !== 'function' ||
      typeof loaded.launchImageLibraryAsync !== 'function' ||
      typeof loaded.launchCameraAsync !== 'function'
    ) {
      return null;
    }
    return loaded as ImagePickerModuleLike;
  } catch {
    return null;
  }
}

function toPickedPhoto(asset: ImagePickerAssetLike): PickedPhoto {
  return {
    uri: asset.uri,
    type: typeof asset.mimeType === 'string' && asset.mimeType !== '' ? asset.mimeType : null,
    size: typeof asset.fileSize === 'number' && asset.fileSize > 0 ? asset.fileSize : null,
    fileName: typeof asset.fileName === 'string' && asset.fileName !== '' ? asset.fileName : null,
  };
}

function toOutcome(result: ImagePickerResultLike): PhotoPickOutcome {
  if (result.canceled || result.assets === null || result.assets.length === 0) {
    return { kind: 'cancelled' };
  }
  return { kind: 'picked', photos: result.assets.map(toPickedPhoto) };
}

export interface ExpoPhotoPickerDeps {
  /** Null when this runtime lacks the native module. */
  imagePicker: ImagePickerModuleLike | null;
}

export class ExpoPhotoPicker implements PhotoPicker {
  constructor(private readonly deps: ExpoPhotoPickerDeps) {}

  get available(): boolean {
    return this.deps.imagePicker !== null;
  }

  async pickFromLibrary(maxCount: number): Promise<PhotoPickOutcome> {
    const { imagePicker } = this.deps;
    if (imagePicker === null) return { kind: 'unavailable', reason: 'module-missing' };
    try {
      const permission = await imagePicker.requestMediaLibraryPermissionsAsync();
      if (permission.status !== 'granted') return { kind: 'permission-denied' };
      const result = await imagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: maxCount > 1,
        selectionLimit: Math.max(1, maxCount),
        // Full quality: the grant judges exact bytes (≤5 MiB);
        // recompressing here would change size/type under us.
        quality: 1,
      });
      return toOutcome(result);
    } catch {
      return { kind: 'unavailable', reason: 'provider-error' };
    }
  }

  async takePhoto(): Promise<PhotoPickOutcome> {
    const { imagePicker } = this.deps;
    if (imagePicker === null) return { kind: 'unavailable', reason: 'module-missing' };
    try {
      const permission = await imagePicker.requestCameraPermissionsAsync();
      if (permission.status !== 'granted') return { kind: 'permission-denied' };
      const result = await imagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 1,
      });
      return toOutcome(result);
    } catch {
      return { kind: 'unavailable', reason: 'provider-error' };
    }
  }
}

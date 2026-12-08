import {InterfaceError} from '../../i18n/i18n';

export type ImageExportOptions = {
  format: 'original' | 'png' | 'jpeg' | 'webp';
  max_width: number | null;
  max_height: number | null;
  quality: number;
  lossless: boolean;
  background: string;
};

export const defaultExportOptions: ImageExportOptions = {
  format: 'original',
  max_width: null,
  max_height: null,
  quality: 90,
  lossless: false,
  background: '#ffffff',
};

export function attachmentFilename(header: string | null, fallback: string) {
  const extended = header?.match(/(?:^|;)\s*filename\*\s*=\s*(?:"([^"]*)"|([^;]*))/i);
  let name: string | undefined;
  if (extended) {
    const encoded = (extended[1] ?? extended[2]).trim().match(/^UTF-8'[^']*'(.*)$/i);
    if (encoded)
      try {
        name = decodeURIComponent(encoded[1]);
      } catch {
        /* Fall back to the plain filename. */
      }
  }
  if (!name) {
    const plain = header?.match(/(?:^|;)\s*filename\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]*))/i);
    name = plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2]?.trim();
  }
  return name?.replace(/[/\\\u0000-\u001f\u007f]/g, '_').trim() || fallback;
}

export async function downloadImageExport(
  id: string,
  options: ImageExportOptions,
  signal: AbortSignal,
) {
  let response: Response;
  try {
    response = await fetch('/api/assets/' + encodeURIComponent(id) + '/export', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(options),
      signal,
    });
  } catch {
    throw new InterfaceError('imageExport.failed');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (body?.detail != null)
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail));
    throw new InterfaceError(response.status === 503 ? 'imageExport.busy' : 'imageExport.failed');
  }
  let url: string | undefined;
  let link: HTMLAnchorElement | undefined;
  try {
    const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    const extension =
      type === 'image/png'
        ? 'png'
        : type === 'image/jpeg'
          ? 'jpg'
          : type === 'image/webp'
            ? 'webp'
            : null;
    if (!extension) throw new InterfaceError('imageExport.invalidResponse');
    const blob = await response.blob();
    if (signal.aborted) return;
    url = URL.createObjectURL(blob);
    link = document.createElement('a');
    link.href = url;
    link.download = attachmentFilename(
      response.headers.get('Content-Disposition'),
      'image.' + extension,
    );
    document.body.appendChild(link);
    link.click();
  } catch (error) {
    throw error instanceof InterfaceError ? error : new InterfaceError('imageExport.failed');
  } finally {
    link?.remove();
    // Give the browser time to consume the URL before releasing its backing blob.
    if (url) {
      const downloadUrl = url;
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 60_000);
    }
  }
}

export async function downloadProjectExport(
  projectId: string,
  cardOptions: Record<string, ImageExportOptions>,
  signal: AbortSignal,
  excludedCardIds: string[] = [],
  includedAssetIds?: string[],
  includeUnassigned = true,
) {
  let response: Response;
  try {
    response = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/export', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        card_options: cardOptions,
        excluded_card_ids: excludedCardIds,
        included_asset_ids: includedAssetIds,
        ...(!includeUnassigned ? {include_unassigned: false} : {}),
      }),
      signal,
    });
  } catch {
    if (signal.aborted) return;
    throw new InterfaceError('workspace.projectExportFailed');
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (body?.detail != null)
      throw new Error(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail));
    throw new InterfaceError('workspace.projectExportFailed');
  }
  let url: string | undefined;
  let link: HTMLAnchorElement | undefined;
  try {
    if (
      response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/zip'
    ) {
      throw new InterfaceError('workspace.projectExportInvalidResponse');
    }
    const blob = await response.blob();
    if (signal.aborted) return;
    url = URL.createObjectURL(blob);
    link = document.createElement('a');
    link.href = url;
    link.download = attachmentFilename(
      response.headers.get('Content-Disposition'),
      'character-assets.zip',
    );
    document.body.appendChild(link);
    link.click();
  } catch (error) {
    throw error instanceof InterfaceError
      ? error
      : new InterfaceError('workspace.projectExportFailed');
  } finally {
    link?.remove();
    if (url) {
      const downloadUrl = url;
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 60_000);
    }
  }
}

export async function downloadGalleryExport(
  projectId: string,
  assetIds: string[],
  options: ImageExportOptions | null,
) {
  const response = await fetch(
    '/api/projects/' + encodeURIComponent(projectId) + '/assets/batch-export',
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({asset_ids: assetIds, options}),
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (typeof body?.detail === 'string') throw new Error(body.detail);
    throw new InterfaceError('workspace.projectExportFailed');
  }
  if (
    response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/zip'
  )
    throw new InterfaceError('workspace.projectExportInvalidResponse');
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = attachmentFilename(response.headers.get('Content-Disposition'), 'images.zip');
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

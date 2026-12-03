// Pure offline V2V compatibility evaluator aligned with BytePlus Seedance 2.5 contract
// (see shared/byteplus-media-contract.mjs). Safe for both Node desktop host and Vite renderer.

export const SEEDANCE_25_VIDEO_CONTRACT = Object.freeze({
  provider: 'byteplus-modelark',
  canonicalModelId: 'dreamina-seedance-2-5-260628',
  mimes: Object.freeze(['video/mp4', 'video/quicktime']),
  localImportMime: 'video/mp4',
  codec: 'h264',
  pixelFormats: Object.freeze(['yuv420p', 'yuvj420p']),
  maxFileBytes: 200_000_000,
  minDimension: 300,
  maxDimension: 6000,
  localImportMaxLongEdge: 3840,
  localImportMaxShortEdge: 2160,
  minAspectRatio: 0.4,
  maxAspectRatio: 2.5,
  minPixels: 407_696,
  maxPixels: 8_295_044,
  minFps: 24,
  maxFps: 60,
  minDurationMs: 2000,
  editMinDurationMs: 4000,
  maxDurationMs: 30000,
  recommended480p16x9: '854x480',
  recommended720p16x9: '1280x720'
});

function suggestDimensions(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '854x480 (16:9 480p) or 1280x720 (16:9 720p)';
  }
  const ratio = width / height;
  if (ratio >= 1.55) return '854x480 (16:9 480p) or 1280x720 (16:9 720p)';
  if (ratio <= 0.65) return '480x854 (9:16 480p) or 720x1280 (9:16 720p)';
  if (ratio >= 0.9 && ratio <= 1.1) return '640x640 (1:1) or 720x720 (1:1)';
  if (ratio > 1) return '768x576 (4:3) or 1024x768 (4:3)';
  return '576x768 (3:4) or 768x1024 (3:4)';
}

/**
 * Evaluate whether a local video metadata object satisfies BytePlus Seedance 2.5 V2V constraints.
 * @param {object} meta - Media metadata ({ width, height, durationMs, fps, codec, pixelFormat, size, mime })
 */
export function evaluateV2VCompatibility(meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const width = Number(m.width ?? 0);
  const height = Number(m.height ?? 0);
  const fps = Number(m.fps ?? 0);
  const durationMs = Number(m.durationMs ?? 0);
  const size = Number(m.size ?? 0);
  const mime = typeof m.mime === 'string' ? m.mime : '';
  const codec = typeof m.codec === 'string' ? m.codec.toLowerCase() : '';
  const pixelFormat = typeof m.pixelFormat === 'string' ? m.pixelFormat.toLowerCase() : '';
  const pixels = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? Math.round(width * height) : 0;

  const issues = [];
  const C = SEEDANCE_25_VIDEO_CONTRACT;

  if (mime && !C.mimes.includes(mime)) {
    issues.push({
      code: 'BP_MEDIA_MIME',
      message: `Unsupported video container/MIME "${mime}" (requires video/mp4).`,
      fix: 'Transcode to MP4 (H.264 / yuv420p).'
    });
  }

  if (codec && codec !== C.codec) {
    issues.push({
      code: 'BP_MEDIA_CODEC',
      message: `Video codec "${codec}" is not H.264.`,
      fix: 'Re-encode with libx264 (-c:v libx264 -pix_fmt yuv420p).'
    });
  }

  if (pixelFormat && !C.pixelFormats.includes(pixelFormat)) {
    issues.push({
      code: 'BP_MEDIA_PIXEL_FORMAT',
      message: `Pixel format "${pixelFormat}" is not 8-bit yuv420p.`,
      fix: 'Re-encode with -pix_fmt yuv420p.'
    });
  }

  if (!Number.isSafeInteger(size) || size <= 0 || size > C.maxFileBytes) {
    issues.push({
      code: 'BP_MEDIA_BYTES',
      message: size > C.maxFileBytes
        ? `File size ${(size / (1024 * 1024)).toFixed(1)} MiB exceeds BytePlus 200 MB limit.`
        : 'Video file size is missing or invalid.',
      fix: 'Lower bitrate / CRF (e.g. -crf 20) or trim clip to keep file <= 200 MB.'
    });
  }

  const validDims = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0;
  if (!validDims || width < C.minDimension || height < C.minDimension || width > C.maxDimension || height > C.maxDimension) {
    issues.push({
      code: 'BP_MEDIA_GEOMETRY',
      message: `Dimensions ${width}x${height} outside allowed range [${C.minDimension}, ${C.maxDimension}].`,
      fix: `Use ${suggestDimensions(width, height)}.`
    });
  } else {
    if (Math.max(width, height) > C.localImportMaxLongEdge || Math.min(width, height) > C.localImportMaxShortEdge) {
      issues.push({
        code: 'LOCAL_IMPORT_DIMENSION',
        message: `Dimensions ${width}x${height} exceed local MP4 import decoder ceiling (${C.localImportMaxLongEdge}x${C.localImportMaxShortEdge}).`,
        fix: `Scale down to <= ${C.localImportMaxLongEdge}x${C.localImportMaxShortEdge}, e.g. ${suggestDimensions(width, height)}.`
      });
    }
    if (width % 2 !== 0 || height % 2 !== 0) {
      issues.push({
        code: 'BP_MEDIA_GEOMETRY',
        message: `Dimensions ${width}x${height} must both be even integers for H.264 yuv420p.`,
        fix: `Round width and height to even numbers, e.g. ${suggestDimensions(width, height)}.`
      });
    }
    const ratio = width / height;
    if (ratio < C.minAspectRatio || ratio > C.maxAspectRatio) {
      issues.push({
        code: 'BP_MEDIA_GEOMETRY',
        message: `Aspect ratio ${ratio.toFixed(2)} outside allowed range [${C.minAspectRatio}, ${C.maxAspectRatio}].`,
        fix: `Adjust aspect ratio within 0.4–2.5, e.g. ${suggestDimensions(width, height)}.`
      });
    }
    if (pixels < C.minPixels || pixels > C.maxPixels) {
      issues.push({
        code: 'BP_MEDIA_GEOMETRY',
        message: pixels < C.minPixels
          ? `Total pixel area ${width}x${height} = ${pixels.toLocaleString()} px is below Seedance 2.5 minimum ${C.minPixels.toLocaleString()} px.`
          : `Total pixel area ${width}x${height} = ${pixels.toLocaleString()} px exceeds Seedance 2.5 maximum ${C.maxPixels.toLocaleString()} px.`,
        fix: `Render at ${suggestDimensions(width, height)} (note: 16:9 480p must be 854x480 = 409,920 px, not 848x480).`
      });
    }
  }

  if (!Number.isFinite(fps) || fps < C.minFps || fps > C.maxFps) {
    issues.push({
      code: 'BP_MEDIA_FPS',
      message: `Frame rate ${Number.isFinite(fps) ? fps.toFixed(2) : 'unknown'} fps outside allowed range [${C.minFps}, ${C.maxFps}].`,
      fix: 'Render or re-encode at 24 fps or 30 fps.'
    });
  }

  if (!Number.isFinite(durationMs) || durationMs < C.minDurationMs || durationMs > C.maxDurationMs) {
    issues.push({
      code: 'BP_MEDIA_DURATION',
      message: `Duration ${(durationMs / 1000).toFixed(2)}s outside allowed range [2.0s, 30.0s].`,
      fix: 'Render clip between 2s and 30s (recommend 5s for previz, >= 4s for edit mode).'
    });
  }

  const ready = issues.length === 0;
  const editReady = ready && durationMs >= C.editMinDurationMs;

  return {
    byteplusSeedance25: {
      ready,
      editReady,
      issues,
      pixels,
      width: validDims ? width : 0,
      height: validDims ? height : 0,
      fps: Number.isFinite(fps) ? fps : 0,
      durationMs: Number.isFinite(durationMs) ? durationMs : 0,
      size: Number.isSafeInteger(size) ? size : 0
    }
  };
}

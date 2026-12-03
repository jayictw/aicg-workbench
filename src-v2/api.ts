import { ui } from '../shared/ui-locale.mjs';

export type Any = Record<string, any>;

declare global {
  interface Window {
    canvasAPI: Any;
  }
}

export const api: Any = window.canvasAPI;

export async function unwrap<T = any>(promise: Promise<any>): Promise<T> {
  const res = await promise;
  if (!res?.ok) {
    const err = Object.assign(new Error(res?.error?.message ?? ui('操作未完成')), {
      code: res?.error?.code ?? 'UI_ERROR',
      raw: res?.error
    });
    throw err;
  }
  return res.value as T;
}

export const uid = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

export async function copyText(text: string): Promise<boolean> {
  try {
    if (api?.uiClipboardWrite) {
      await unwrap(api.uiClipboardWrite({ text }));
      return true;
    }
  } catch {}
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch {
    return false;
  }
}

export const MODE_LABELS: Record<string, string> = {
  TEXT_TO_IMAGE: '文字生图',
  IMAGE_REFERENCE: '参考图生图',
  TEXT_TO_VIDEO: '文字生视频',
  FIRST_FRAME: '首帧生视频',
  FIRST_LAST_FRAME: '首尾帧生视频',
  MULTI_REFERENCE: '多参考图生视频',
  VIDEO_REFERENCE: '参考视频'
};

export const ROLE_LABELS_ZH: Record<string, string> = {
  FIRST_FRAME: '首帧',
  LAST_FRAME: '尾帧',
  REFERENCE: '参考图',
  firstFrame: '首帧',
  lastFrame: '尾帧',
  reference: '参考图',
  product: '产品',
  character: '人物',
  scene: '场景',
  style: '风格',
  studio: '棚拍',
  prompt: '文字',
  videoRef: '视频参考',
  audioRef: '声音参考'
};

export const modeLabel = (mode: string) => ui(MODE_LABELS[mode] ?? mode);
export const roleLabel = (role: string) => ui(ROLE_LABELS_ZH[role] ?? role);

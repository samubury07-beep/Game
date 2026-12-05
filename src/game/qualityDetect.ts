import type { GraphicsQuality } from '../shared/types.ts';

let cachedSoftwareGl: boolean | null = null;
let cachedMobile: boolean | null = null;

export function detectSoftwareGlCached(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  if (typeof document === 'undefined') {
    cachedSoftwareGl = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      cachedSoftwareGl = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    cachedSoftwareGl = false;
  }
  return cachedSoftwareGl;
}

export function isMobileDevice(): boolean {
  if (cachedMobile !== null) return cachedMobile;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    cachedMobile = false;
    return false;
  }
  const ua = navigator.userAgent || '';
  const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const smallViewport = Math.min(window.innerWidth, window.innerHeight) <= 820;
  cachedMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (hasTouch && smallViewport);
  return cachedMobile;
}

export function detectRecommendedQuality(): GraphicsQuality {
  if (detectSoftwareGlCached()) return 'low';
  if (typeof navigator === 'undefined') return 'medium';

  const mobile = isMobileDevice();
  const cores = navigator.hardwareConcurrency || 4;
  const memGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;

  if (mobile) {
    if (cores <= 4 || (typeof memGb === 'number' && memGb <= 4)) {
      return 'low';
    }
    if (cores >= 8 && (typeof memGb !== 'number' || memGb >= 8)) {
      return 'medium';
    }
    return 'medium';
  }

  if (cores <= 2 || (typeof memGb === 'number' && memGb <= 2)) {
    return 'low';
  }
  if (cores >= 6 && (typeof memGb !== 'number' || memGb >= 8)) {
    return 'high';
  }
  return 'medium';
}

export function getMaxDprForQuality(quality: GraphicsQuality): number {
  const mobile = isMobileDevice();
  if (quality === 'low') return 1.0;
  if (quality === 'medium') return mobile ? 1.35 : 1.5;
  return mobile ? 1.65 : 1.85;
}

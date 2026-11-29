const FB_SDK_SCRIPT_ID = 'facebook-jssdk';
const FB_SDK_SRC = 'https://connect.facebook.net/es_LA/sdk.js#xfbml=1&version=v19.0';

let fbSdkPromise = null;

function ensureFbRoot() {
  if (typeof document === 'undefined') return;
  if (!document.getElementById('fb-root')) {
    const fbRoot = document.createElement('div');
    fbRoot.id = 'fb-root';
    document.body.prepend(fbRoot);
  }
}

/**
 * Carga bajo demanda el SDK de Facebook una sola vez.
 * Reutiliza la promesa en vuelo y permite reintentar si la carga falla.
 */
export function loadFacebookSdk() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  if (window.FB) {
    return Promise.resolve(window.FB);
  }

  if (fbSdkPromise) {
    return fbSdkPromise;
  }

  ensureFbRoot();

  const existingScript = document.getElementById(FB_SDK_SCRIPT_ID);
  if (existingScript) {
    fbSdkPromise = new Promise((resolve, reject) => {
      existingScript.addEventListener('load', () => resolve(window.FB || null), { once: true });
      existingScript.addEventListener('error', () => {
        fbSdkPromise = null;
        reject(new Error('No se pudo cargar Facebook SDK.'));
      }, { once: true });
    });
    return fbSdkPromise;
  }

  fbSdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.id = FB_SDK_SCRIPT_ID;
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.src = FB_SDK_SRC;
    script.onload = () => resolve(window.FB || null);
    script.onerror = () => {
      fbSdkPromise = null;
      reject(new Error('No se pudo cargar Facebook SDK.'));
    };
    document.body.appendChild(script);
  });

  return fbSdkPromise;
}

export function resetFacebookSdkStateForTests() {
  fbSdkPromise = null;
}

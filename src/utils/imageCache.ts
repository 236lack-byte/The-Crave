const IMAGE_LOAD_TIMEOUT_MS = 6_000;

async function waitForServiceWorkerControl(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  try {
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<void>((resolve) => window.setTimeout(resolve, 1_500)),
    ]);

    if (navigator.serviceWorker.controller) return;

    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(done, 1_000);
      function done() {
        window.clearTimeout(timeout);
        navigator.serviceWorker.removeEventListener('controllerchange', done);
        resolve();
      }
      navigator.serviceWorker.addEventListener('controllerchange', done, { once: true });
    });
  } catch {
    // Images still load normally if service workers are unavailable or blocked.
  }
}

function waitForImage(url: string): Promise<void> {
  return new Promise((resolve) => {
    const image = new Image();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      resolve();
    };
    const timeout = window.setTimeout(finish, IMAGE_LOAD_TIMEOUT_MS);

    image.decoding = 'async';
    image.onload = () => {
      image.decode().then(finish, finish);
    };
    image.onerror = finish;
    image.src = url;
    if (image.complete) finish();
  });
}

/** Waits for the first screen's images to load so their requests can be cached on-device. */
export async function warmMenuImages(urls: string[]): Promise<void> {
  const uniqueUrls = [...new Set(urls.map((url) => url?.trim()).filter((url): url is string => Boolean(url)))].slice(0, 6);
  if (uniqueUrls.length === 0) return;

  await waitForServiceWorkerControl();
  await Promise.all(uniqueUrls.map(waitForImage));
}

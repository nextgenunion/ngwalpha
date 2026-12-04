const optionalScripts = new Map();
function loadOptionalScript(path) {
  if (!optionalScripts.has(path)) {
    const pending = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = path;
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('Could not load ' + path)); };
      document.head.appendChild(script);
    }).catch(error => { optionalScripts.delete(path); throw error; });
    optionalScripts.set(path, pending);
  }
  return optionalScripts.get(path);
}
function featureLoadFailed(error) {
  console.warn(error);
  showToast(t('songLoadError'));
}

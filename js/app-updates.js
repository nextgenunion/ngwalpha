// An installed update can take over only after a deliberate restart.
let appUpdateStatus = 'appUpdateHint';
let appUpdateWorker = null;

function renderAppUpdateControls() {
  const check = document.getElementById('check-app-update');
  const restart = document.getElementById('restart-app-update');
  const checking = appUpdateStatus === 'appUpdateChecking';
  const restarting = appUpdateStatus === 'appUpdateRestarting';
  check.disabled = checking;
  check.hidden = appUpdateWorker !== null;
  check.textContent = t(checking ? 'appUpdateChecking' : 'appUpdateCheck');
  restart.disabled = restarting;
  restart.hidden = appUpdateWorker === null;
  restart.title = t('appUpdateRestart');
  restart.setAttribute('aria-label', restart.title);
  document.getElementById('app-update-status').textContent = t(appUpdateStatus);
}

function setAppUpdateStatus(status, worker = null) {
  appUpdateWorker = worker;
  appUpdateStatus = status;
  renderAppUpdateControls();
}

function waitForAppUpdateInstall(worker) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Update installation timed out')), 60000);
    function finish(error) {
      clearTimeout(timer);
      worker.removeEventListener('statechange', checkState);
      if (error) reject(error);
      else resolve();
    }
    function checkState() {
      if (worker.state === 'redundant') finish(new Error('Update installation failed'));
      else if (['installed', 'activating', 'activated'].includes(worker.state)) finish();
    }
    worker.addEventListener('statechange', checkState);
    checkState();
  });
}

// A worker can already serve a newer release while this page still runs old JS.
function getActiveAppVersion(worker) {
  if (!worker) return Promise.reject(new Error('No active worker'));
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => finish(new Error('Worker version check timed out')), 3000);
    function finish(error, version) {
      clearTimeout(timer);
      channel.port1.close();
      if (error) reject(error);
      else resolve(version);
    }
    channel.port1.onmessage = ({ data }) => {
      if (data?.type !== 'NGW_APP_VERSION' || typeof data.version !== 'string'
          || !/^v\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(data.version)) {
        finish(new Error('Invalid worker version'));
      } else finish(null, data.version);
    };
    try {
      worker.postMessage({ type: 'NGW_GET_APP_VERSION' }, [channel.port2]);
    } catch (error) {
      channel.port2.close();
      finish(error);
    }
  });
}

async function checkForAppUpdate() {
  if (!navigator.onLine) {
    setAppUpdateStatus('appUpdateOffline');
    return;
  }
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    setAppUpdateStatus('appUpdateUnavailable');
    return;
  }
  setAppUpdateStatus('appUpdateChecking');
  try {
    const scope = new URL('./', window.location.href).href;
    const reg = await navigator.serviceWorker.getRegistration(scope);
    if (reg?.scope !== scope) {
      setAppUpdateStatus('appUpdateUnavailable');
      return;
    }
    if (!reg.waiting && !reg.installing) await reg.update();
    if (reg.installing) await waitForAppUpdateInstall(reg.installing);
    let worker = reg.waiting;
    if (!worker) {
      const active = reg.active;
      const activeVersion = await getActiveAppVersion(active);
      // Installation may have completed during the version query.
      if (reg.waiting) worker = reg.waiting;
      else if (reg.active !== active) throw new Error('Worker changed during update check');
      else if (activeVersion !== SONGBOOK_APP_VERSION) worker = active;
    }
    const focused = document.activeElement?.id === 'check-app-update';
    setAppUpdateStatus(worker ? 'appUpdateReady' : 'appUpdateCurrent', worker);
    if (worker && focused) document.getElementById('restart-app-update').focus();
  } catch (error) {
    console.warn('Songbook: update check failed', error);
    setAppUpdateStatus('appUpdateFailed');
  }
}

function activateAppUpdate(worker) {
  const serviceWorker = navigator.serviceWorker;
  if (serviceWorker.controller === worker) return Promise.resolve('activated');
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => finish(new Error('Update activation timed out')), 15000);
    function finish(error, result) {
      clearTimeout(timer);
      serviceWorker.removeEventListener('controllerchange', controllerChanged);
      channel.port1.close();
      if (error) reject(error);
      else resolve(result);
    }
    function controllerChanged() {
      if (serviceWorker.controller === worker) finish(null, 'activated');
    }
    serviceWorker.addEventListener('controllerchange', controllerChanged);
    channel.port1.onmessage = ({ data }) => {
      if (data === 'other-windows') finish(null, data);
      if (data === 'failed') finish(new Error('Worker could not activate the update'));
    };
    try {
      worker.postMessage({ type: 'NGW_RESTART_TO_UPDATE' }, [channel.port2]);
    } catch (error) {
      channel.port2.close();
      finish(error);
    }
  });
}

async function restartAppToUpdate() {
  const worker = appUpdateWorker;
  if (!worker) return;
  setAppUpdateStatus('appUpdateRestarting', worker);
  try {
    const result = await activateAppUpdate(worker);
    if (result === 'activated') window.location.reload();
    else setAppUpdateStatus('appUpdateCloseWindows', worker);
  } catch (error) {
    console.warn('Songbook: update activation failed', error);
    setAppUpdateStatus('appUpdateFailed', worker.state === 'installed' ? worker : null);
  }
}

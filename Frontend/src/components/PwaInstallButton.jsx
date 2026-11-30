import { useEffect, useState } from 'react';

export default function PwaInstallButton() {
  const [installPrompt, setInstallPrompt] = useState(null);
  const [installed, setInstalled] = useState(false);
  const [hint, setHint] = useState('');

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    setInstalled(standalone);

    function onBeforeInstall(event) {
      event.preventDefault();
      setInstallPrompt(event);
    }
    function onInstalled() {
      setInstalled(true);
      setInstallPrompt(null);
      setHint('CONNEXUS installed successfully.');
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function installApp() {
    if (installPrompt) {
      await installPrompt.prompt();
      const result = await installPrompt.userChoice;
      if (result?.outcome === 'accepted') setHint('Installing CONNEXUS…');
      setInstallPrompt(null);
      return;
    }
    const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    setHint(isIOS
      ? 'In Safari, tap Share, then “Add to Home Screen”.'
      : 'Open your browser menu and choose “Install app” or “Install CONNEXUS”.');
  }

  if (installed) return <span className="muted" role="status">CONNEXUS installed</span>;

  return (
    <div className="pwa-install">
      <button className="button button-secondary" type="button" onClick={installApp}>
        Install CONNEXUS
      </button>
      {hint && <p className="muted" role="status">{hint}</p>}
    </div>
  );
}

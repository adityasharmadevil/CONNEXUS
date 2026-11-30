import { useEffect, useState } from 'react';
import { registerPushNotifications, disablePushNotifications } from '../lib/pushNotifications.js';

export default function NotificationSettings() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let mounted = true;
    navigator.serviceWorker?.getRegistration('/').then((registration) =>
      registration?.pushManager.getSubscription()
    ).then((subscription) => { if (mounted) setEnabled(Boolean(subscription)); }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  async function toggleNotifications() {
    setBusy(true);
    setMessage('');
    try {
      if (enabled) {
        await disablePushNotifications();
        setEnabled(false);
        setMessage('Browser push notifications disabled.');
      } else {
        await registerPushNotifications();
        setEnabled(true);
        setMessage('Incoming call notifications enabled.');
      }
    } catch (error) {
      setMessage(error.message || 'Could not update notification settings.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel notification-settings" aria-label="Notification settings">
      <div>
        <h2>Call notifications</h2>
        <p className="muted">Get browser alerts when someone calls while CONNEXUS is in the background.</p>
        {message && <p className="muted" role="status">{message}</p>}
      </div>
      <button className="button button-secondary" type="button" disabled={busy} onClick={toggleNotifications}>
        {busy ? 'Please wait…' : enabled ? 'Disable notifications' : 'Enable notifications'}
      </button>
    </section>
  );
}

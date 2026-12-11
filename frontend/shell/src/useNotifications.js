import { useEffect, useRef, useState } from 'react';

// Live server-side notifications over a WebSocket (through the gateway at /ws).
// Every notification is re-broadcast to the micro frontends as a `cat:notification` DOM event,
// so they can refresh their data without knowing anything about WebSockets.
export function useNotifications(token, onNotification) {
  const [status, setStatus] = useState('connecting');
  const [instance, setInstance] = useState(null);
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const callback = useRef(onNotification);
  callback.current = onNotification;

  useEffect(() => {
    let ws;
    let timer;
    let attempt = 0;
    let disposed = false;

    fetch('/api/notifications/history', { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.json() : []))
      .then((history) => !disposed && setItems(history))
      .catch(() => {});

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`);
      ws.onopen = () => {
        attempt = 0;
        setStatus('live');
      };
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'welcome') setInstance(msg.instance);
        if (msg.type === 'notification') {
          setItems((prev) => [msg.notification, ...prev].slice(0, 30));
          setUnread((n) => n + 1);
          window.dispatchEvent(new CustomEvent('cat:notification', { detail: msg.notification }));
          callback.current?.(msg.notification);
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setStatus('reconnecting');
        // Exponential backoff; the gateway will route us to any healthy replica.
        timer = setTimeout(connect, Math.min(1000 * 2 ** attempt++, 15_000));
      };
    };
    connect();

    return () => {
      disposed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [token]);

  return { status, instance, items, unread, markRead: () => setUnread(0) };
}

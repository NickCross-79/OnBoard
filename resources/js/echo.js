import Echo from 'laravel-echo';

import Pusher from 'pusher-js';
window.Pusher = Pusher;

/**
 * Local dev talks to a self-hosted Reverb server (VITE_BROADCASTER unset
 * or "reverb"). A free-hosted deploy sets VITE_BROADCASTER=pusher to use
 * Pusher's hosted Channels service instead — same Echo/event code either
 * way, since Reverb speaks the Pusher protocol.
 */
const broadcaster = import.meta.env.VITE_BROADCASTER ?? 'reverb';

window.Echo = new Echo(
    broadcaster === 'pusher'
        ? {
              broadcaster: 'pusher',
              key: import.meta.env.VITE_PUSHER_APP_KEY,
              cluster: import.meta.env.VITE_PUSHER_APP_CLUSTER,
              forceTLS: true,
          }
        : {
              broadcaster: 'reverb',
              key: import.meta.env.VITE_REVERB_APP_KEY,
              wsHost: import.meta.env.VITE_REVERB_HOST,
              wsPort: import.meta.env.VITE_REVERB_PORT ?? 80,
              wssPort: import.meta.env.VITE_REVERB_PORT ?? 443,
              forceTLS: (import.meta.env.VITE_REVERB_SCHEME ?? 'https') === 'https',
              enabledTransports: ['ws', 'wss'],
          },
);

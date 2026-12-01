import { mountReaderPreview } from './reader-preview.js';

const message = document.getElementById('readerMessage');
const status = document.getElementById('readerStatus');

function showPrivateNotice() {
  document.getElementById('devobaseReaderPreview')?.remove();
  message.hidden = false;
  status.textContent = 'This edition is private. Open this page in the same browser where you’re signed in to DevoBase.';
}

async function openDailyMercies() {
  try {
    const response = await fetch('/.netlify/functions/config', { cache: 'no-store' });
    if (!response.ok) throw new Error('Configuration unavailable');
    const config = await response.json();
    if (!config.url || !config.anonKey || !window.supabase) throw new Error('Configuration unavailable');
    const client = window.supabase.createClient(config.url, config.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });

    let signedOut = false;
    client.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') {
        signedOut = true;
        showPrivateNotice();
      }
    });
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user || signedOut) { showPrivateNotice(); return; }
    const mounting = mountReaderPreview({ client, userId: data.user.id });
    message.hidden = true;
    await mounting;
    if (signedOut) showPrivateNotice();
  } catch {
    status.textContent = 'Daily Mercies couldn’t connect. Try reloading this page.';
  }
}

window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});
void openDailyMercies();

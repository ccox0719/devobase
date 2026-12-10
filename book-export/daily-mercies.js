import { mountReaderPreview } from './reader-preview.js';

const message = document.getElementById('readerMessage');
const status = document.getElementById('readerStatus');
const form = document.getElementById('readerSignIn');
const install = document.getElementById('readerInstall');
const apps = document.getElementById('readerApps');
const themeKey = 'daily_mercies_theme';
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
const installed = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
let savedTheme;
try { savedTheme = localStorage.getItem(themeKey); } catch {}
function setTheme(theme) {
  document.documentElement.dataset.readerTheme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#211f1c' : '#f8f5ef';
}
setTheme(savedTheme || (systemTheme.matches ? 'dark' : 'light'));
systemTheme.addEventListener('change', event => {
  if (!savedTheme) setTheme(event.matches ? 'dark' : 'light');
});
if (installed) message.querySelector('[data-reader-action="install"]').hidden = true;
document.addEventListener('click', event => {
  const action = event.target.closest('button[data-reader-action]')?.dataset.readerAction;
  if (action === 'install' && !install.open) install.showModal();
  if (action === 'apps' && !apps.open) apps.showModal();
  if (action === 'theme') {
    savedTheme = document.documentElement.dataset.readerTheme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(themeKey, savedTheme); } catch {}
    setTheme(savedTheme);
  }
});

async function openDailyMercies() {
  try {
    const response = await fetch('/.netlify/functions/config', { cache: 'no-store' });
    if (!response.ok) throw new Error('Configuration unavailable');
    const config = await response.json();
    if (!config.url || !config.anonKey || !window.supabase) throw new Error('Configuration unavailable');
    const client = window.supabase.createClient(config.url, config.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    let revision = 0;
    function signedOut() {
      revision++;
      document.getElementById('devobaseReaderPreview')?.remove();
      message.hidden = false;
      status.textContent = 'Sign in with your existing DevoBase account to read.';
      form.hidden = false;
    }
    async function showReader(user) {
      const current = ++revision;
      form.hidden = true;
      const mounting = mountReaderPreview({ client, userId: user.id });
      message.hidden = true;
      await mounting;
      if (current !== revision) return;
    }
    client.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') signedOut();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      const email = document.getElementById('readerEmail');
      const password = document.getElementById('readerPassword');
      submit.disabled = true;
      status.textContent = 'Signing in…';
      try {
        const { data, error } = await client.auth.signInWithPassword({email:email.value.trim(),password:password.value});
        if (error || !data?.user) throw new Error('Sign in failed');
        await showReader(data.user);
      } catch {
        status.textContent = 'Couldn’t sign in. Check your email and password and try again.';
      } finally {
        password.value = '';
        submit.disabled = false;
      }
    });
    const initial = revision;
    const { data, error } = await client.auth.getUser();
    if (initial !== revision) return;
    if (error || !data?.user) signedOut();
    else await showReader(data.user);
  } catch {
    status.textContent = 'Daily Mercies couldn’t connect. Try reloading this page.';
  }
}

window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});
void openDailyMercies();

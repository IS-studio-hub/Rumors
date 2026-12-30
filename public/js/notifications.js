// Weekly notifications: the pop-up (5 seconds after the page opens) and the on/off button at /notifications.
(() => {
  'use strict';
  const POPUP_DELAY = 5000;
  const ASK_AGAIN_DAYS = 30; // after "No thanks"
  const KEY = 'rumors_notify';

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const remember = (state) => { try { localStorage.setItem(KEY, JSON.stringify({ state, at: Date.now() })); } catch { /* storage blocked */ } };

  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const isMobile = isIos || /Mobi|Android/i.test(navigator.userAgent);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const IOS_HELP = 'On iPhone and iPad, notifications only work from the Home Screen. Tap Share, choose “Add to Home Screen”, open Rumors from there, then turn notifications on.';
  const BLOCKED_HELP = 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.';
  const UNSUPPORTED_HELP = 'This browser can’t show notifications. Try Chrome, Edge, Firefox or Safari.';

  async function post(path, data) {
    const res = await fetch(`/api/notifications/${path}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('Something went wrong on our side. Please try again in a few minutes.');
    return res.json();
  }

  const currentSub = async () => (supported ? (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() : null);

  /** Turn on. Must run from a click, or browsers refuse to ask for permission. Throws a message for the reader. */
  async function turnOn() {
    if (!supported) throw new Error(isIos ? IOS_HELP : UNSUPPORTED_HELP);
    const permission = await Notification.requestPermission();
    if (permission === 'denied') throw new Error(BLOCKED_HELP);
    if (permission !== 'granted') throw new Error('Your browser needs your permission too. Press the button again and choose Allow.');
    let sub;
    try {
      const { key } = await (await fetch('/api/notifications/key')).json();
      await navigator.serviceWorker.register('/sw.js');
      const reg = await navigator.serviceWorker.ready;
      await (await reg.pushManager.getSubscription())?.unsubscribe(); // always start from a fresh address
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch (e) {
      console.warn(e);
      throw new Error('Your browser couldn’t turn notifications on. Please try again.');
    }
    try { await post('on', { subscription: sub, consent: true, device: isMobile ? 'mobile' : 'desktop' }); } catch (e) { await sub.unsubscribe(); throw e; }
    remember('on');
  }

  async function turnOff() {
    const sub = await currentSub();
    // Unsubscribing in the browser stops notifications even if the server can't be reached.
    const [, server] = await Promise.allSettled([sub?.unsubscribe(), post('off', { endpoint: sub?.endpoint })]);
    if (server.status === 'rejected' && !sub) throw server.reason;
    remember('off');
  }

  // ---------- /notifications page ----------
  const panel = document.getElementById('notify-panel');
  if (panel) {
    const label = panel.querySelector('[data-state]');
    const help = panel.querySelector('[data-help]');
    const btn = panel.querySelector('button');
    let on = false;
    const show = (message = '') => {
      label.textContent = on ? 'On for this device' : 'Off for this device';
      btn.textContent = on ? 'Turn off' : 'Turn on';
      btn.hidden = !supported;
      help.textContent = message;
    };
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await (on ? turnOff() : turnOn());
        on = !on;
        show(on ? 'Done. You’ll get one notification a week.' : 'Done. You won’t get any more notifications, and we’ve erased your IP address.');
      } catch (e) { show(e.message); }
      btn.disabled = false;
    });
    (async () => {
      try {
        const sub = await currentSub();
        on = !!sub && (await post('status', { endpoint: sub.endpoint })).on;
      } catch { /* show as off */ }
      show(!supported ? (isIos ? IOS_HELP : UNSUPPORTED_HELP) : Notification.permission === 'denied' ? BLOCKED_HELP : '');
    })();
    return;
  }

  // ---------- Pop-up ----------
  const tpl = document.getElementById('notify-template');
  if (!tpl) return;

  async function shouldAsk() {
    const { state, at } = read();
    const sub = await currentSub();
    if (state === 'on') {
      // Turned off in the browser's own settings: stop on the server too.
      if (supported && !sub) { await post('off', {}); remember('off'); }
      return false;
    }
    if (state === 'off') return false;
    if (state === 'no' && Date.now() - at < ASK_AGAIN_DAYS * 864e5) return false;
    if (sub && (await post('status', { endpoint: sub.endpoint })).on) { remember('on'); return false; }
    // Don't ask where Yes couldn't work. iPhones are asked, then shown how to add the site to the Home Screen.
    return supported ? Notification.permission !== 'denied' : isIos;
  }

  function openPopup() {
    const box = tpl.content.firstElementChild.cloneNode(true);
    const status = box.querySelector('[role=status]');
    const yes = box.querySelector('[data-yes]');
    const no = box.querySelector('[data-no]');
    let done = false;
    const close = () => { if (!done) remember('no'); box.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    no.addEventListener('click', close);
    yes.addEventListener('click', async () => {
      yes.disabled = true;
      try {
        await turnOn();
        done = true;
        box.querySelector('[data-ask]').remove();
        yes.remove();
        status.textContent = 'You’re in. You’ll get one notification a week. ';
        const a = document.createElement('a');
        a.href = '/notifications';
        a.textContent = 'Turn them off any time.';
        status.append(a);
        no.textContent = 'Close';
        no.focus();
      } catch (e) {
        status.textContent = e.message;
        if (!supported) { yes.remove(); no.textContent = 'Close'; no.focus(); }
      }
      yes.disabled = false;
    });
    document.addEventListener('keydown', onKey);
    document.body.append(box);
  }

  setTimeout(async () => {
    try { if (await shouldAsk()) openPopup(); } catch (e) { console.warn(e); }
  }, POPUP_DELAY);
})();

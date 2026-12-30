// Share pop-up on article pages. Network links work on their own; this handles opening the
// pop-up, copying the link and the QR code. No dependencies, nothing loaded from other sites.
(() => {
  'use strict';
  const open = document.getElementById('share-open');
  const dialog = document.getElementById('share-dialog');
  if (!open || !dialog?.showModal) return;
  const status = document.getElementById('share-status');
  const next = document.getElementById('share-next');
  const qr = document.getElementById('share-qr');
  const field = document.getElementById('share-url');
  const qrButton = dialog.querySelector('[data-share="qr"]');

  const showQr = (on) => { qr.hidden = !on; qrButton.setAttribute('aria-expanded', String(on)); };
  const reset = () => { status.textContent = ''; next.hidden = true; showQr(false); };

  async function copy() {
    try { await navigator.clipboard.writeText(dialog.dataset.url); return true; } catch { /* older browsers */ }
    field.focus(); field.select();
    try { return document.execCommand('copy'); } catch { return false; }
  }

  open.hidden = false;
  open.addEventListener('click', () => { reset(); dialog.showModal(); });
  dialog.addEventListener('click', async (e) => {
    // A click on the dialog element itself, outside its box, is a click on the backdrop.
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
      return;
    }
    if (e.target.closest('[data-share-close]')) { dialog.close(); return; }
    const b = e.target.closest('[data-share]');
    if (!b) return;
    const kind = b.dataset.share;
    if (kind === 'qr') {
      const on = qr.hidden;
      reset();
      const img = qr.querySelector('img');
      if (!img.src) img.src = img.dataset.src;
      showQr(on);
      if (on) qr.scrollIntoView({ block: 'nearest' });
      return;
    }
    reset();
    const copied = await copy();
    if (!copied) { status.textContent = 'Your browser blocked copying. Select the link below and copy it.'; field.focus(); field.select(); }
    else if (kind === 'copy') status.textContent = 'Link copied.';
    else status.textContent = `Link copied. Open ${b.dataset.name} and paste it in a message, story or bio.`;
    if (kind === 'paste') {
      const a = next.querySelector('a');
      a.href = b.dataset.open;
      a.textContent = `Open ${b.dataset.name}`;
      next.hidden = false;
    }
  });
  field.addEventListener('focus', () => field.select());
})();

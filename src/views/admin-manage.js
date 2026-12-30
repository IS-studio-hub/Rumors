// Admin pages for running the site: overview, subscribers, site settings, account.
import { html, timeAgo, formatDate } from '../html.js';
import { adminLayout } from './admin.js';

const csrf = (req) => html`<input type="hidden" name="_csrf" value="${req.admin.csrf}">`;
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`;
const dayLabel = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });

function readsChart(reads) {
  const W = 700; const H = 170; const base = 140; const top = 22;
  const max = Math.max(1, ...reads.map((r) => r.n));
  const step = W / reads.length; const bw = Math.min(24, step - 8);
  const peak = reads.findIndex((r) => r.n === max);
  const total = reads.reduce((x, r) => x + r.n, 0);
  return html`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${plural(total, 'read')} in the last ${reads.length} days">
    <line class="chart-base" x1="0" x2="${W}" y1="${base}" y2="${base}"/>
    ${reads.map((r, i) => {
      const h = r.n ? Math.max(4, (r.n / max) * (base - top)) : 0;
      const x = i * step + (step - bw) / 2; const y = base - h; const c = Math.min(4, h);
      const mid = i * step + step / 2;
      return html`<g class="chart-day"><title>${dayLabel(r.day)}: ${plural(r.n, 'read')}</title>
        <rect class="chart-hit" x="${i * step}" y="0" width="${step}" height="${base}"/>
        ${h ? html`<path class="chart-bar" d="M${x} ${base}V${y + c}q0 ${-c} ${c} ${-c}h${bw - 2 * c}q${c} 0 ${c} ${c}V${base}Z"/>` : ''}
        ${i === peak && r.n ? html`<text x="${mid}" y="${y - 7}" text-anchor="middle" class="chart-value">${r.n}</text>` : ''}
        ${(reads.length - 1 - i) % 3 === 0 ? html`<text x="${mid}" y="${base + 20}" text-anchor="middle">${dayLabel(r.day)}</text>` : ''}</g>`;
    })}
  </svg>
  <details class="chart-table"><summary>Show as a table</summary>
    <table class="table-sm"><thead><tr><th scope="col">Day</th><th scope="col" class="num">Reads</th></tr></thead>
    <tbody>${reads.map((r) => html`<tr><td>${dayLabel(r.day)}</td><td class="num">${r.n}</td></tr>`)}</tbody></table></details>`;
}

export function overviewPage(req, res, { d, aiOn, automationOff, problems }) {
  const todo = [
    d.pendingTips && ['/admin/submissions', `${plural(d.pendingTips, 'rumor tip')} to review`],
    d.pendingComments && ['/admin/comments?status=pending', `${plural(d.pendingComments, 'comment')} to review`],
    d.drafts && ['/admin/articles?status=draft', `${plural(d.drafts, 'draft')} not published`],
    d.newFinds && ['/admin/radar', `${plural(d.newFinds, 'new Web radar find')}`],
    d.noCover && ['/admin/articles?status=published', `${plural(d.noCover, 'published article')} without a cover image`],
  ].filter(Boolean);
  const alerts = [
    !aiOn && 'AI writing is off: no OPENAI_API_KEY or ANTHROPIC_API_KEY is set on this server.',
    automationOff && 'Automation is off on this server (AUTOMATION_DISABLED=true).',
    ...problems,
  ].filter(Boolean);
  return adminLayout(req, res, {
    title: 'Overview', active: 'overview',
    body: html`<div class="page-head"><h1>Overview</h1>
      <div class="row"><a class="btn" href="/admin/settings">Site settings</a><a class="btn btn-primary" href="/admin/articles/new">+ New article</a></div></div>
    <ul class="kpis">
      <li><span>${d.published}</span> live articles${d.scheduled ? ` · ${d.scheduled} scheduled` : ''}</li>
      <li><span>${d.reads.at(-1).n}</span> reads today</li>
      <li><span>${d.reads.slice(-7).reduce((x, r) => x + r.n, 0).toLocaleString('en-CA')}</span> reads in 7 days</li>
      <li><span>${d.subscribers}</span> notification ${d.subscribers === 1 ? 'subscriber' : 'subscribers'}</li>
    </ul>
    <div class="overview">
      <section class="panel"><h2>To do</h2>
        ${todo.length ? html`<ul class="plain">${todo.map(([href, label]) => html`<li><a href="${href}">${label}</a></li>`)}</ul>` : html`<p class="help">All caught up.</p>`}
        ${alerts.length ? html`<h2 class="gap">Check</h2><ul class="plain">${alerts.map((a) => html`<li>${a}</li>`)}</ul>` : ''}
      </section>
      <section class="panel"><h2>Reads, last 14 days</h2>${readsChart(d.reads)}
        <p class="help">Counts articles still on the site. Days change at midnight UTC.</p></section>
      <section class="panel"><h2>Most read this week</h2>
        ${d.top.length ? html`<ol class="plain">${d.top.map((a) => html`<li><a href="/admin/articles/${a.id}/edit">${a.title}</a> <small>${plural(a.n, 'read')}</small></li>`)}</ol>` : html`<p class="help">No reads this week yet.</p>`}
      </section>
      <section class="panel"><h2>Latest comments</h2>
        ${d.comments.length ? html`<ul class="plain">${d.comments.map((c) => html`<li><strong>${c.name}</strong>: ${c.body.length > 110 ? `${c.body.slice(0, 110)}…` : c.body} <small>${c.title} · ${timeAgo(c.created_at)}${c.status !== 'visible' ? ` · ${c.status}` : ''}</small></li>`)}</ul>
        <p><a href="/admin/comments">All comments</a></p>` : html`<p class="help">No comments yet.</p>`}
      </section>
    </div>`,
  });
}

export function subscribersPage(req, res, { subs, push, autoOn, message }) {
  const on = push.mobile + push.desktop;
  let last = null; try { last = JSON.parse(push.last || 'null'); } catch { /* none yet */ }
  return adminLayout(req, res, {
    title: 'Subscribers', active: 'subscribers',
    body: html`<div class="page-head"><h1>Subscribers</h1></div>
    <ul class="kpis"><li><span>${on}</span> on now</li><li><span>${push.mobile}</span> mobile</li><li><span>${push.desktop}</span> desktop</li></ul>
    <section class="panel narrow-panel">
      <h2>Weekly notification</h2>
      <p>Automatic sending is <strong>${autoOn ? 'on (Mondays after noon)' : 'off'}</strong>. Change it under <a href="/admin/radar">Web radar → Automation</a>.
      ${last ? html`Last sent ${timeAgo(last.at)}: ${last.sent} sent, ${last.failed} failed.` : 'Nothing sent yet.'}</p>
      ${message ? html`<p>This week’s message: <strong>${message.title}</strong>, “${message.body}”</p>` : html`<p class="help">Publish an article first: there is nothing to send yet.</p>`}
      <form method="post" action="/admin/subscribers/send" data-confirm="Send this week’s notification now to everyone who hasn’t had it yet?">${csrf(req)}
        <button class="btn btn-primary" ${on && message ? '' : html`disabled`}>Send this week’s notification now</button></form>
      <p class="help">Visitors agreed to one notification a week, so nobody gets a second one in the same week.</p>
    </section>
    ${subs.length ? html`<div class="table-wrap"><table>
      <caption class="visually-hidden">Devices, newest first</caption>
      <thead><tr><th scope="col">Device</th><th scope="col">Status</th><th scope="col">Agreed on</th><th scope="col">Last sent</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${subs.map((s) => html`<tr><td>#${s.id} · ${s.device}</td><td><span class="pill pill-${s.status === 'on' ? 'visible' : 'hidden'}">${s.status}</span></td>
        <td>${formatDate(s.consent_at)}</td><td>${s.last_sent_at ? timeAgo(s.last_sent_at) : 'Never'}</td>
        <td><form method="post" action="/admin/subscribers/${s.id}/delete" data-confirm="Delete this device and its saved data permanently?">${csrf(req)}<button class="btn link danger">Delete</button></form></td></tr>`)}</tbody>
    </table></div>` : html`<p class="empty">Nobody has turned on notifications yet.</p>`}`,
  });
}

export function settingsPage(req, res, { v, error }) {
  const check = (name, label) => html`<label class="check"><input type="checkbox" name="${name}" value="on" ${v[name] === 'on' ? html`checked` : ''}> ${label}</label>`;
  const mode = (key, label) => html`<label class="check"><input type="radio" name="comments_mode" value="${key}" ${v.comments_mode === key ? html`checked` : ''}> ${label}</label>`;
  return adminLayout(req, res, {
    title: 'Site settings', active: 'settings',
    body: html`<div class="page-head"><h1>Site settings</h1></div>
    ${error ? html`<p class="flash flash-err" role="alert">${error}</p>` : ''}
    <form method="post" action="/admin/settings" class="narrow-panel">${csrf(req)}
      <section class="panel"><h2>Announcement bar</h2>
        ${check('site_banner_on', 'Show an announcement at the top of every page')}
        <div class="field"><label for="bt">Text</label><input id="bt" name="site_banner_text" maxlength="200" value="${v.site_banner_text}"></div>
        <div class="field"><label for="bl">Link <small>(optional, starts with / or https://)</small></label><input id="bl" name="site_banner_link" maxlength="300" value="${v.site_banner_link}" placeholder="/send-a-rumor"></div>
      </section>
      <section class="panel"><h2>Header and footer</h2>
        <div class="field"><label for="ht">Line next to the logo</label><input id="ht" name="site_header_tag" maxlength="60" value="${v.site_header_tag}"></div>
        <div class="field"><label for="fa">About text in the footer <small>(blank = the standard text)</small></label><textarea id="fa" name="site_footer_about" rows="3" maxlength="500">${v.site_footer_about}</textarea></div>
        <div class="field"><label for="ce">Contact email in the footer <small>(public; blank = hidden)</small></label><input id="ce" name="site_contact_email" type="email" maxlength="120" value="${v.site_contact_email}"></div>
      </section>
      <section class="panel"><h2>Comments</h2>
        <fieldset class="cat-checks"><legend class="visually-hidden">New comments</legend>
          ${mode('open', 'Publish right away (comments with links wait for review)')}
          ${mode('review', 'Review every comment before it shows')}
          ${mode('closed', 'Closed: nobody can comment, existing comments stay')}
        </fieldset>
        <div class="field"><label for="bw">Words that send a comment to review <small>(comma separated)</small></label><textarea id="bw" name="comments_blocklist" rows="3">${v.comments_blocklist}</textarea></div>
      </section>
      <section class="panel"><h2>Visitors</h2>
        ${check('tips_open', 'Accept rumor tips from readers')}
        ${check('notify_popup', 'Show the pop-up that offers weekly notifications')}
      </section>
      <button class="btn btn-primary">Save settings</button>
    </form>`,
  });
}

export function accountPage(req, res, { error, sessions }) {
  return adminLayout(req, res, {
    title: 'Account', active: 'account',
    body: html`<div class="page-head"><h1>Account and backup</h1></div>
    ${error ? html`<p class="flash flash-err" role="alert">${error}</p>` : ''}
    <div class="narrow-panel">
    <section class="panel"><h2>Change password</h2>
      <form method="post" action="/admin/account/password">${csrf(req)}
        <input type="text" name="username" value="${req.admin.username}" autocomplete="username" hidden>
        <div class="field"><label for="cur">Current password</label><input id="cur" name="current" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="new">New password <small>(at least 10 characters)</small></label><input id="new" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></div>
        <div class="field"><label for="rep">New password again</label><input id="rep" name="repeat" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></div>
        <button class="btn btn-primary">Change password</button>
        <p class="help">Every other device is signed out.</p>
      </form></section>
    <section class="panel"><h2>Signed-in devices</h2>
      <p>${sessions === 1 ? 'Only this device is signed in.' : `${sessions} sign-ins are active, including this one.`} Sign-ins end after 12 hours.</p>
      <form method="post" action="/admin/account/sign-out-others">${csrf(req)}<button class="btn" ${sessions > 1 ? '' : html`disabled`}>Sign out all other devices</button></form></section>
    <section class="panel"><h2>Backup</h2>
      <p>Download everything in one file: articles, comments, settings, images and reader tips.</p>
      <form method="post" action="/admin/backup">${csrf(req)}<button class="btn">Download backup</button></form>
      <p class="help">Keep it private: it includes readers’ emails, subscriber details and the encrypted password.</p></section>
    </div>`,
  });
}

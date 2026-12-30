// Writes a draft from a lead with OpenAI or the Claude API. Web radar finds become factual news stories with
// checked sources (or are refused); reader tips are told as the reader's own unverified account. Then it
// attaches a freely licensed cover photo from Wikimedia Commons. Everything is saved as a
// DRAFT: nothing goes live until an admin reads it and publishes.
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { ROOT } from './config.js';
import { db } from './db.js';
import { uniqueSlug } from './articles.js';
import { coverFor } from './covers.js';
import { STORED } from './categories.js';

const MODEL = 'claude-opus-5-5';

// Read keys from .env each time, so pasting one in works without restarting the server.
const ENV_FILE = path.join(ROOT, '.env');
function envVar(name) {
  try {
    const m = fs.readFileSync(ENV_FILE, 'utf8').match(new RegExp(`^\\s*${name}\\s*=\\s*["']?([^"'\\s#]*)`, 'm'));
    if (m && m[1]) return m[1];
  } catch {}
  return process.env[name] || '';
}
const apiKey = () => envVar('ANTHROPIC_API_KEY');
/** OpenAI wins when its key is set; otherwise Claude. */
export const provider = () => (envVar('OPENAI_API_KEY') ? 'openai' : apiKey() ? 'claude' : null);
export const aiEnabled = () => Boolean(provider());

let client = null; let clientKey = '';
function getClient() {
  const key = apiKey();
  if (!client || key !== clientKey) {
    // Explicit base URL so a stray ANTHROPIC_BASE_URL in the shell can't redirect the site's key.
    client = new Anthropic({ apiKey: key, baseURL: process.env.CLAUDE_API_BASE_URL || 'https://api.anthropic.com', timeout: 10 * 60 * 1000 });
    clientKey = key;
  }
  return client;
}

let oa = null; let oaKey = '';
function getOpenAI() {
  const key = envVar('OPENAI_API_KEY');
  if (!oa || key !== oaKey) { oa = new OpenAI({ apiKey: key, baseURL: process.env.OPENAI_API_BASE_URL || 'https://api.openai.com/v1', timeout: 10 * 60 * 1000 }); oaKey = key; }
  return oa;
}

// ---- Jobs (in memory: a restart simply forgets unfinished ones) ----
const jobs = new Map(); // key -> { state: 'writing'|'done'|'error', articleId?, error?, started }
export const jobFor = (key) => jobs.get(key);
export const anyWriting = () => [...jobs.values()].some((j) => j.state === 'writing');

const SYSTEM = `You write for "Rumors", a Toronto celebrity-sighting site. Stories are first-person accounts of a regular Torontonian who saw (or nearly saw) a celebrity somewhere in the city. You are writing up a reader's tip, which the site labels as unverified: use only what the reader told us and never add events, quotes or details about the celebrity.

Voice and style:
- Sound like a real person telling a friend, not a journalist or a press release. Specific, a little funny, a little self-deprecating. Vary sentence length. Short paragraphs.
- The narrator is the reader who sent the tip. If they gave no name, use "A Rumors reader".
- Never use the em dash or en dash characters. Use commas, periods or parentheses instead.
- No clichés like "little did I know", "in today's fast-paced world", "a testament to". No hashtags or emoji.
- As long as the tip supports, usually 300 to 600 words. Never pad with invented detail. Use 1 to 3 "## " subheadings. Markdown only (no HTML).
- Include real, accurate details about the venue and neighbourhood (what it is known for, the room, the menu, the street). Use web search to check them, and to check the celebrity's current Toronto connection (a shoot, tour date, game, festival) when there is one.
- End with a short section where the narrator admits what they are and aren't sure of.
- No links, URLs, source names in brackets or citations anywhere in the article. Mention an outlet in plain words only if it helps the story.

Safety rules (strict):
- Keep it harmless: what they ate, wore, how they treated staff, who they were with in general terms ("a few friends"). Never claim or hint at crimes, drug use, health issues, pregnancies, affairs, breakups, money trouble or anything that could damage someone's reputation, even if the source mentions it.
- Never name private individuals other than the made-up narrator and generic staff ("our server").
- If the lead is weak, keep the story clearly framed as "I think it was them".
- Facts about the venue must be real. If you can't confirm a detail, leave it out.

FAQ: 3 or 4 questions a searcher might ask (for example "Has <celebrity> been to <venue>?", "Where is <venue>?", "What is <venue> known for?"), each with a 1 to 3 sentence answer. Say that the sighting is unconfirmed.

When you are done researching, call the save_article tool exactly once with the finished article. Do not write the article as plain text.`;

const NEWS_SYSTEM = `You write short entertainment news for "Rumors", a Toronto celebrity site. Every story must be true: it reports only what published news coverage says really happened. You are given a lead (a headline found online). Search the web, find the actual reporting, and write it up.

Truth rules (strict, they override everything else):
- Use only facts you found in published reports during this search. Never invent or guess an event, sighting, detail, scene, reaction or quote. Do not write from memory.
- Third person, plain news voice. No narrator, no "I", no made-up witnesses.
- Attribute the key claims in plain words ("according to CP24", "Billboard reports"). If outlets call something a rumour or unconfirmed, say so.
- Quotes only if a report you read contains them word for word, with the speaker named. At most two, under 15 words each. Otherwise paraphrase. Never copy sentences from a source.
- Say when it happened, with the real month and year, in the first paragraph. If it is more than a month old, write it clearly as a look back. Never make an old event sound new.
- Fill location_name, location_address and neighbourhood only if the reports or the venue's own site confirm them. Otherwise use an empty string.

Set publishable to false, give a reject_reason, and leave the other fields short or empty when any of these is true:
- You cannot find a published report that confirms the lead.
- It has no real Toronto connection, or it is not about a public figure (celebrity, athlete, musician, actor, creator or influencer). For the hot-spots and nightlife sections, news about a well-known Toronto restaurant, bar, hotel, club or public event also counts.
- It is a list, an advertisement, a game recap, or has no actual news in it.
- It is mainly about crime, lawsuits, death, health, pregnancy, breakups, affairs, money trouble or anyone's private home or children.
- It is the same news as one of the already published titles you are given.

Style:
- 200 to 450 words, shorter if there is little to report. Do not pad. 1 to 3 "## " subheadings. Markdown only, no HTML, no links in the text.
- Lively and clear, no hype. Never use the em dash or en dash characters. No hashtags or emoji.
- Categories: choose exactly ONE, the section the story honestly fits best.
- author_name is always "Rumors Toronto".
- FAQ: 2 or 3 questions the reports actually answer.
- sources: every report you relied on, with the outlet name and the full direct URL of the page (not a search or Google News link).

When you are done researching, call the save_article tool exactly once. Do not write the article as plain text.`;

const ARTICLE_TOOL = {
  name: 'save_article',
  description: 'Save the finished article as a draft on the site. Call this exactly once, after any research, with every field filled in.',
  eager_input_streaming: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'excerpt', 'body', 'author_name', 'celebrities', 'location_name', 'location_address', 'neighbourhood', 'tags', 'categories', 'faq', 'meta_title', 'meta_description', 'image_alt'],
    properties: {
      title: { type: 'string', description: 'Headline in the narrator\'s voice, 50 to 110 characters, naming the celebrity and the venue.' },
      excerpt: { type: 'string', description: 'One or two sentences (max 240 characters) that hook the reader, in the narrator\'s voice.' },
      body: { type: 'string', description: 'The full article in Markdown, 700 to 1000 words, with 2 to 4 "## " subheadings.' },
      author_name: { type: 'string', description: 'Narrator pseudonym, first name + last initial, e.g. "Priya S."' },
      celebrities: { type: 'array', items: { type: 'string' }, description: 'Full names of the celebrities in the story.' },
      location_name: { type: 'string', description: 'Venue name exactly as the business writes it.' },
      location_address: { type: 'string', description: 'Full street address, e.g. "120 Avenue Rd, Toronto, ON M5R 2H4". Empty string if not confirmed.' },
      neighbourhood: { type: 'string', description: 'Toronto neighbourhood, e.g. "Yorkville", "King West".' },
      tags: { type: 'array', items: { type: 'string' }, description: '3 to 6 topic tags in Title Case, e.g. "Restaurants", "Music", "Nightlife", "Film", "Influencers", "Sports".' },
      categories: { type: 'array', items: { type: 'string', enum: STORED.map((c) => c.slug) }, description: 'Site sections this story belongs in.' },
      faq: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['q', 'a'], properties: { q: { type: 'string' }, a: { type: 'string' } } } },
      meta_title: { type: 'string', description: 'SEO title, max 60 characters.' },
      meta_description: { type: 'string', description: 'SEO description, 120 to 155 characters.' },
      image_alt: { type: 'string', description: 'Short alt text for a photo of the celebrity, e.g. "Oscar Isaac at a film premiere".' },
    },
  },
};

// News stories use the same fields plus a verdict and the reports they are based on.
const NEWS_TOOL = {
  ...ARTICLE_TOOL,
  input_schema: {
    ...ARTICLE_TOOL.input_schema,
    required: ['publishable', 'reject_reason', ...ARTICLE_TOOL.input_schema.required, 'sources'],
    properties: {
      publishable: { type: 'boolean', description: 'True only if published reports confirm the story and it passes every rule.' },
      reject_reason: { type: 'string', description: 'Why it cannot be published. Empty string if publishable.' },
      ...ARTICLE_TOOL.input_schema.properties,
      title: { type: 'string', description: 'Factual headline, 50 to 110 characters. Nothing the reports do not support.' },
      excerpt: { type: 'string', description: 'One or two factual sentences, max 240 characters.' },
      body: { type: 'string', description: 'The news story in Markdown, 200 to 450 words.' },
      author_name: { type: 'string', description: 'Always "Rumors Toronto".' },
      sources: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['outlet', 'url'], properties: { outlet: { type: 'string' }, url: { type: 'string' } } } },
    },
  },
};
const isNews = (lead) => lead.kind === 'radar';
const systemFor = (lead) => (isNews(lead) ? NEWS_SYSTEM : SYSTEM);
const toolFor = (lead) => (isNews(lead) ? NEWS_TOOL : ARTICLE_TOOL);

/** The lead can't be published truthfully (no confirmation, off topic, duplicate). Not a technical failure. */
export class Rejected extends Error {}

const host = (u) => { try { return new URL(u).hostname.replace(/^(www|m|amp)\./, ''); } catch { return ''; } };
/** Keep only sources on sites the web search really returned, so a made-up link can never be published. */
export function checkNews(article, searchedUrls) {
  if (!article.publishable) throw new Rejected(article.reject_reason || 'No published report confirms it.');
  const seen = new Set(searchedUrls.map(host).filter(Boolean));
  const urls = new Set();
  article.sources = article.sources
    .map((s) => ({ outlet: clean(s.outlet, 80), url: String(s.url).trim().replace(/[?&]utm_source=[^&]*$/, '') }))
    .filter((s) => /^https?:\/\//.test(s.url) && s.outlet && !/(^|\.)google\./.test(host(s.url)) && seen.has(host(s.url)) && !urls.has(s.url) && urls.add(s.url))
    .slice(0, 5);
  if (!article.sources.length) throw new Rejected('No source from the web search backs it up.');
  return article;
}

const isStr = (v) => typeof v === 'string';
const isStrArr = (v) => Array.isArray(v) && v.every(isStr);
function validate(input, news = false) {
  const req = (news ? NEWS_TOOL : ARTICLE_TOOL).input_schema.required;
  if (!input || typeof input !== 'object') return 'no article returned';
  if (news && input.publishable === false) return null; // refused: checkNews() reports why
  for (const k of req) if (input[k] === undefined) return `missing ${k}`;
  for (const k of ['title', 'excerpt', 'body', 'author_name', 'location_name', 'location_address', 'neighbourhood', 'meta_title', 'meta_description', 'image_alt']) if (!isStr(input[k])) return `bad ${k}`;
  for (const k of ['celebrities', 'tags', 'categories']) if (!isStrArr(input[k])) return `bad ${k}`;
  if (!Array.isArray(input.faq) || !input.faq.every((f) => f && isStr(f.q) && isStr(f.a))) return 'bad faq';
  if (news && (!Array.isArray(input.sources) || !input.sources.every((s) => s && isStr(s.outlet) && isStr(s.url)))) return 'bad sources';
  if (input.body.trim().split(/\s+/).length < (news ? 120 : 300)) return 'article too short';
  return null;
}

// No em/en dashes anywhere (house style), and no stray HTML.
// Web search adds source citations like " ([site.com](https://…))": a first-person story shouldn't carry them.
export const stripCitations = (s) => String(s)
  .replace(/\s*\(\[[^\]]*\]\(https?:[^)]*\)\)/g, '')
  .replace(/\[([^\]]+)\]\(https?:[^)]*utm_source=[^)]*\)/g, '$1')
  .replace(/[ \t]+\n/g, '\n');
const clean = (s, max) => stripCitations(s).replace(/\s*[—–]\s*/g, ', ').replace(/<[^>]+>/g, '').replace(/ ,/g, ',').trim().slice(0, max);

function leadPrompt(lead) {
  const lines = ['Write a Rumors article from this lead.', ''];
  if (lead.kind === 'radar') {
    lines.push('Source: a news headline found online. Find the real reporting behind it, confirm it, and report it in your own words.');
    lines.push(`Headline: ${lead.title}`, `Outlet: ${lead.source || 'unknown'}`, `Link: ${lead.url}`);
    if (lead.published_at) lines.push(`Published: ${lead.published_at}`);
    if (lead.snippet) lines.push(`Snippet: ${lead.snippet}`);
    const recent = db.prepare('SELECT title FROM articles WHERE fiction = 0 ORDER BY id DESC LIMIT 200').all();
    if (recent.length) lines.push('', 'Already published (reject the same news):', ...recent.map((r) => `- ${r.title}`));
    if (lead.section) lines.push('', `This lead was found for the section "${lead.section}". Use that section if the story honestly fits it.`);
    else if (lead.needs?.length) lines.push('', `If two sections fit equally well, prefer one of: ${lead.needs.join(', ')}.`);
  } else {
    lines.push('Source: a tip a reader sent us. Keep their details (what they saw, when, where) and tell it in the first person, as if the reader wrote it. Keep their name as the author if they gave one.');
    if (lead.reporter) lines.push(`Reader name: ${lead.reporter}`);
    if (lead.seen_when) lines.push(`When: ${lead.seen_when}`);
    lines.push(`Their story: ${lead.story || '(sent as a voice note, no text; write a short, cautious account from the details below)'}`);
  }
  if (lead.celebrity) lines.push(`Celebrity: ${lead.celebrity}`);
  if (lead.place) lines.push(`Place: ${lead.place}`);
  if (lead.address) lines.push(`Address: ${lead.address}`);
  lines.push('', `Today is ${new Date().toDateString()}.${isNews(lead) ? '' : ' The narrator saw this in the last few days.'}`);
  return lines.join('\n');
}

async function callClaude(lead) {
  const news = isNews(lead);
  const searched = [];
  const messages = [{ role: 'user', content: leadPrompt(lead) }];
  for (let turn = 0; turn < 6; turn++) {
    const stream = getClient().beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: systemFor(lead),
      tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 6, user_location: { type: 'approximate', city: 'Toronto', region: 'Ontario', country: 'CA', timezone: 'America/Toronto' } }, toolFor(lead)],
      tool_choice: { type: 'auto' },
      messages,
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('Claude declined to write this one.');
    if (msg.stop_reason === 'max_tokens') throw new Error('The article ran too long. Try again.');
    for (const b of msg.content) if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) searched.push(...b.content.map((r) => r.url));
    const call = msg.content.find((b) => b.type === 'tool_use' && b.name === 'save_article');
    if (call) {
      const problem = validate(call.input, news);
      if (!problem) return news ? checkNews(call.input, searched) : call.input;
      messages.push({ role: 'assistant', content: msg.content });
      messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, is_error: true, content: `The article was not saved: ${problem}. Call save_article again with every field complete.` }] });
      continue;
    }
    messages.push({ role: 'assistant', content: msg.content });
    if (msg.stop_reason !== 'pause_turn') messages.push({ role: 'user', content: 'Please call save_article now with the finished article.' });
  }
  throw new Error('Claude did not return an article.');
}

// OpenAI: Responses API with web search and a strict JSON schema for the article.
async function callOpenAI(lead) {
  const model = envVar('OPENAI_MODEL') || 'gpt-5';
  const news = isNews(lead);
  const instructions = systemFor(lead).replace(/When you are done researching, call the save_article tool[^]*$/, 'When you are done researching, reply with the finished article as JSON matching the schema.');
  const format = { type: 'json_schema', name: 'article', strict: true, schema: toolFor(lead).input_schema };
  let input = leadPrompt(lead);
  // News is never written without web search: that would be writing from memory.
  const search = [{ type: 'web_search' }];
  for (const tools of news ? [search, search] : [search, [{ type: 'web_search_preview' }], []]) {
    let res;
    try {
      res = await getOpenAI().responses.create({ model, instructions, input, tools, text: { format }, ...(news ? { tool_choice: 'required', include: ['web_search_call.action.sources'] } : {}) });
    } catch (e) {
      // Some models/accounts don't support a search tool: try the next option.
      if (!news && e instanceof OpenAI.BadRequestError && tools.length && /tool|web_search/i.test(e.message)) continue;
      throw e;
    }
    let article;
    try { article = JSON.parse(res.output_text); } catch { throw new Error('OpenAI returned an article that could not be read. Try again.'); }
    const problem = validate(article, news);
    if (!problem && news) {
      const searched = (res.output || []).flatMap((o) => (o.type === 'web_search_call' ? [...(o.action?.sources || []).map((s) => s.url), o.action?.url]
        : o.type === 'message' ? o.content.flatMap((c) => (c.annotations || []).map((n) => n.url)) : [])).filter(Boolean);
      return checkNews(article, searched);
    }
    if (!problem) return article;
    if (problem === 'article too short') { input = `${leadPrompt(lead)}\n\nImportant: the body must be at least ${news ? 200 : 700} words.`; continue; }
    throw new Error(`OpenAI returned an incomplete article (${problem}). Try again.`);
  }
  throw new Error('OpenAI did not return an article.');
}

function insertDraft(a, lead, coverId) {
  const faq = a.faq.slice(0, 6).map((f) => `Q: ${clean(f.q, 200)}\nA: ${clean(f.a, 600)}`).join('\n\n');
  const celebs = a.celebrities.map((c) => clean(c, 80)).filter(Boolean).slice(0, 6);
  const news = isNews(lead);
  const cats = a.categories.filter((s) => STORED.some((c) => c.slug === s)).slice(0, news ? 1 : undefined); // news lives in one section, so sections don't repeat
  const body = stripCitations(a.body).replace(/\s*[—–]\s*/g, ', ').replace(/ ,/g, ',').trim();
  const info = db.prepare(`INSERT INTO articles (slug, title, excerpt, body, cover_image_id, location_name, location_address, neighbourhood,
      celebrities, tags, categories, faq, meta_title, meta_description, author_name, fiction, sources, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?, 'draft')`).run(
    uniqueSlug(celebs[0] || !news ? `${celebs[0] || 'celebrity'} ${a.location_name || 'toronto'}` : clean(a.title, 70)), clean(a.title, 160), clean(a.excerpt, 300), body.slice(0, 60000), coverId,
    clean(a.location_name, 120), clean(a.location_address, 200), clean(a.neighbourhood, 80), celebs.join(', '),
    a.tags.map((t) => clean(t, 40)).filter(Boolean).slice(0, 8).join(', '), cats.join(', '), faq,
    clean(a.meta_title, 70), clean(a.meta_description, 170), news ? 'Rumors Toronto' : clean(lead.reporter || a.author_name, 60) || 'Rumors Toronto', news ? JSON.stringify(a.sources) : '');
  return Number(info.lastInsertRowid);
}

/**
 * Start writing in the background. `onDone(articleId)` links the draft back to its lead.
 * `existingCoverId` (e.g. a reader's photo) skips the image search.
 */
export function startDraft(key, lead, { onDone, onError, existingCoverId = null } = {}) {
  if (jobs.get(key)?.state === 'writing') return;
  jobs.set(key, { state: 'writing', started: Date.now() });
  (async () => {
    const article = provider() === 'openai' ? await callOpenAI(lead) : await callClaude(lead);
    let coverId = existingCoverId;
    if (!coverId) {
      try {
        coverId = await coverFor({ celebrities: article.celebrities, place: article.location_name, neighbourhood: article.neighbourhood, section: article.categories[0], personAlt: clean(article.image_alt, 300) });
      } catch (e) { console.warn('Cover search failed, will retry later:', e.message); }
    }
    const id = insertDraft(article, lead, coverId);
    onDone?.(id);
    jobs.set(key, { state: 'done', articleId: id });
  })().catch((e) => {
    const msg = e instanceof Rejected ? `Not written, because it can't be confirmed or doesn't fit: ${e.message}`.slice(0, 300)
      : e instanceof OpenAI.AuthenticationError ? 'Your OpenAI API key was rejected. Check OPENAI_API_KEY in .env.'
      : e instanceof OpenAI.RateLimitError ? `OpenAI says: ${e.message}`.slice(0, 300)
      : e instanceof OpenAI.NotFoundError ? `OpenAI model not available to your account. Change OPENAI_MODEL in .env. (${e.message})`.slice(0, 300)
      : e instanceof OpenAI.APIError ? `OpenAI error ${e.status ?? ''}: ${e.message}`.slice(0, 300)
      : e instanceof Anthropic.AuthenticationError ? 'Your Claude API key was rejected. Check ANTHROPIC_API_KEY in .env.'
      : e instanceof Anthropic.RateLimitError ? 'Claude API rate limit reached. Try again in a minute.'
      : e instanceof Anthropic.APIError ? `Claude API error ${e.status ?? ''}: ${e.message}`.slice(0, 300)
      : String(e.message || e).slice(0, 300);
    if (e instanceof Rejected) console.log(`Lead skipped: ${e.message}`); else console.error('AI draft failed:', e);
    jobs.set(key, { state: 'error', error: msg });
    onError?.(msg, e instanceof Rejected);
  });
}

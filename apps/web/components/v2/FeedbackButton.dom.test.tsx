// @vitest-environment jsdom
/** The account shell's Feedback button and form (issue #499): a click always ends in a form. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountShell } from './AccountShell';
import { FEEDBACK_ENDPOINT, FeedbackButton, SURVEY_WAIT_MS } from './FeedbackButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  // jsdom draws no modal: these set the attribute a browser's own do.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const button = () => host.querySelector<HTMLButtonElement>('[data-cm-feedback]')!;
const openForm = () => host.querySelector<HTMLFormElement>('dialog[open] form');
const render = () => act(() => root.render(<FeedbackButton />));
const click = () => act(() => button().click());

/** As posthog-js 's widget does: marks the button, and stops the click it hears there. */
function surveyListens(onClick: () => void) {
  button().setAttribute('PHWidgetSurveyClickListener', 'true');
  button().addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
}

/** A survey on the page, drawn as posthog-js draws one. */
function drawSurvey(id: string) {
  const el = document.createElement('div');
  el.className = `PostHogSurvey-${id}`;
  const survey = document.createElement('div');
  survey.className = 'ph-survey';
  el.attachShadow({ mode: 'open' }).append(survey);
  document.body.append(el);
}

describe('the Feedback button', () => {
  it('is in the account rail, on the server and in the browser, with no PostHog on the page', () => {
    const shell = <AccountShell nav={[]}>page</AccountShell>;
    expect(renderToStaticMarkup(shell)).toContain('data-cm-feedback');
    act(() => root.render(shell));
    expect(button().textContent).toBe('Feedback');
    expect(button().closest('aside[aria-label="Account"]')).not.toBeNull();
    expect(openForm()).toBeNull();
  });

  // The route's answer to this post, and the page it goes to, are in app/api/feedback/route.test.ts.
  it('without script posts to the feedback route', () => {
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(<FeedbackButton />),
      'text/html',
    );
    const control = doc.querySelector<HTMLButtonElement>('[data-cm-feedback]')!;
    expect(control.type).toBe('submit');
    expect(control.form!.getAttribute('action')).toBe('/api/feedback');
    expect(control.form!.getAttribute('method')).toBe('post');
  });

  it.each([false, true])('with script a click never leaves the page (survey: %s)', (survey) => {
    render();
    if (survey) surveyListens(() => {});
    const submitted = vi.fn((e: Event) => e.preventDefault());
    host.addEventListener('submit', submitted);
    click();
    act(() => void vi.advanceTimersByTime(SURVEY_WAIT_MS));
    expect(submitted).not.toHaveBeenCalled();
    expect(openForm()).not.toBeNull();
  });

  it('opens the form at once when no survey listens', () => {
    render();
    click();
    const form = openForm()!;
    expect(form.querySelector('textarea[name="message"]')).not.toBeNull();
    expect([...form.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Not sure',
      'Bug',
      'Missing',
      'Confusing',
      'Idea',
    ]);
    expect(form.querySelector('button[type="submit"]')!.textContent).toBe('Send');
  });

  it('opens the form when a survey listens and does not open, another survey on the page or not', () => {
    render();
    drawSurvey('pmf');
    surveyListens(() => {});
    click();
    expect(openForm()).toBeNull();
    act(() => void vi.advanceTimersByTime(SURVEY_WAIT_MS));
    expect(openForm()).not.toBeNull();
  });

  it('leaves the visitor to the survey when the click opens it', () => {
    render();
    surveyListens(() => drawSurvey('feedback'));
    click();
    act(() => void vi.advanceTimersByTime(SURVEY_WAIT_MS * 2));
    expect(openForm()).toBeNull();
  });
});

describe('the Feedback form', () => {
  const submit = async (message: string, kind = '') => {
    const form = openForm()!;
    form.querySelector('textarea')!.value = message;
    form.querySelector('select')!.value = kind;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  };
  const alert = () => host.querySelector('[role="alert"]')?.textContent;

  beforeEach(() => {
    render();
    click();
  });

  it('sends the message and its kind, then says thank you; the next open is a new form', async () => {
    fetchMock.mockResolvedValue(Response.json({ ok: true }));
    await submit(' The map is blank. ', 'Bug');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(FEEDBACK_ENDPOINT);
    expect(JSON.parse(String(init!.body))).toEqual({ message: 'The map is blank.', kind: 'Bug' });
    expect(host.querySelector('dialog[open] [role="status"]')?.textContent).toContain(
      'Thank you. Your feedback was sent.',
    );
    expect(openForm()).toBeNull();
    click();
    expect(openForm()!.querySelector('textarea')!.value).toBe('');
  });

  it.each([
    ['a server error', () => Promise.resolve(new Response(null, { status: 500 })), 'did not send'],
    ['no connection', () => Promise.reject(new TypeError('blocked')), 'did not send'],
    ['the day’s limit', () => Promise.resolve(new Response(null, { status: 429 })), 'today'],
    ['no session', () => Promise.resolve(new Response(null, { status: 401 })), 'signed out'],
  ])('a send that fails (%s) says so and keeps the message', async (_n, answer, words) => {
    fetchMock.mockImplementation(answer);
    await submit('Please add CSV.');
    expect(alert()).toContain(words);
    expect(openForm()!.querySelector('textarea')!.value).toBe('Please add CSV.');
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it('asks for a message before it sends', async () => {
    await submit('   ');
    expect(alert()).toBe('Write a message first.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

'use client';

import { useEffect } from 'react';
import { followAddress, signedDownloadUrl } from './download-url';

/**
 * Every file link on every screen goes through a download link
 * (`platform/auth/download-link.ts`) — ONE listener, not a component per link.
 *
 * Opened from a Telegram «↗️ Ochish» button, the system runs in Telegram's
 * in-app browser, which hands a file's address to the phone's download
 * manager; the manager fetches it with no login cookie and the phone says
 * «Download unsuccessful» (the owner, 2026-10-27, «1d … 3 c»). So a press on
 * an `/api/…` link first asks the server for a short-lived signed address and
 * follows THAT — which works with or without the cookie, in Chrome, in a
 * webview, in the download manager.
 *
 * And the press DOWNLOADS, on every device, with no window of its own (the
 * owner, 2026-12-22: «filelarni alohida oynada ochadgan qilma, togridan togri
 * skachat qilib olinsa ham boladi» — it replaces the 2026-08 «opens by
 * itself» for a file link; photographs still open in the lightbox). Whatever a
 * link says about `target`, none is honoured here: no tab is opened, the screen
 * under the press stays where it is, and a half-filled form on it is not
 * navigated away from. A person who wants a tab still has Ctrl/⌘-click.
 *
 * Delegation, in the capture phase, for the reason the chat bubble's buttons
 * use it (round 95): the links live in server components by the hundred, and
 * a client wrapper per link would be a hydration root per file. Anything the
 * browser should handle itself is left alone — a modified click, another
 * origin, a link already pointing at a download link, or a press this
 * listener itself made (`data-dl-done`). When the server cannot mint a link
 * (no key, offline, signed out) the plain address is followed, which is what
 * every press did before this existed.
 */
export function DownloadLinks() {
  useEffect(() => {
    function fileAnchor(event: MouseEvent): HTMLAnchorElement | null {
      if (event.defaultPrevented || event.button !== 0) return null;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
      const anchor = (event.target as Element | null)?.closest?.('a');
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('data-dl-done')) return null;
      if (!anchor.getAttribute('href')) return null;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return null;
      if (!url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/dl')) return null;
      return anchor;
    }

    function onClick(event: MouseEvent) {
      const anchor = fileAnchor(event);
      if (!anchor) return;
      event.preventDefault();
      const url = new URL(anchor.href, window.location.href);
      void signedDownloadUrl(`${url.pathname}${url.search}`).then((target) => {
        followAddress(target, anchor.getAttribute('download') ?? '');
      });
    }

    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  return null;
}

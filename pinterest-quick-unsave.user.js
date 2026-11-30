// ==UserScript==
// @name         Pinterest Quick Unsave
// @namespace    https://github.com/mouad2008dev/pinterest-quick-unsave
// @version      1.0.0
// @description  Adds a one-click ✕ delete button to every saved Pin (Pencil -> Delete -> Confirm)
// @author       mouad2008dev
// @license      MIT
// @homepageURL  https://github.com/mouad2008dev/pinterest-quick-unsave
// @supportURL   https://github.com/mouad2008dev/pinterest-quick-unsave/issues
// @updateURL    https://raw.githubusercontent.com/mouad2008dev/pinterest-quick-unsave/main/pinterest-quick-unsave.user.js
// @downloadURL  https://raw.githubusercontent.com/mouad2008dev/pinterest-quick-unsave/main/pinterest-quick-unsave.user.js
// @match        *://*.pinterest.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // ----
    //  SELECTOR CONSTANTS
    // ----

    const PIN_WRAPPER_SELECTOR = [
        '[data-test-id="pin"]',
        '[data-test-id="pinWrapper"]',
        '[data-test-id="pin-visual-wrapper"]',
        '[data-grid-item]',
    ].join(', ');

    const EDIT_HINT_SELECTOR = [
        '[data-test-id*="edit" i]',
        '[data-test-id*="pencil" i]',
        '[aria-label*="Edit" i]',
        '[title*="Edit" i]',
        'a[href*="/edit"]',
    ].join(', ');

    const BUTTON_SELECTOR = 'button, [role="button"], [role="menuitem"], a';
    const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

    const LAYOUT_PROTECTED_SELECTOR = [
        '[data-grid-item]',
        '[data-test-id="pinWrapper"]',
        '[data-test-id="pin"]',
    ].join(', ');

    const BUTTON_CONTAINER_SELECTORS = [
        '[data-test-id="pin"]',
        '[data-test-id="pinWrapper"]',
    ];

    const PIN_MEDIA_SELECTOR = 'img, video';
    const PROCESSED_ATTR = 'data-quick-unsave';
    const HOST_ATTR = 'data-quick-unsave-host';

    // ----
    //  CONFIG
    // ----
    const LOG_PREFIX = '[Pinterest Quick Unsave]';
    const DEBOUNCE_MS = 250;
    const POLL_INTERVAL_MS = 80;
    const BTN_CLASS = 'pqs-btn';
    const TOGGLE_ID = 'pqs-clean-mode-toggle';
    const STATUS_ID = 'pqs-status-pill';
    const STYLE_ID = 'pqs-styles';
    const BODY_OFF_CLASS = 'clean-mode-off';

    // If the 3-step UI flow fails at Step 1 or Step 2, delete the Pin through
    // Pinterest's internal PinResource endpoint instead. Set to false for UI-only.
    const USE_API_FALLBACK = true;

    const DELETE_TEXTS = ['delete pin', 'delete'];
    const CANCEL_TEXTS = ['cancel'];
    const NON_EDIT_ICON_HINTS = ['save', 'share', 'send', 'visit', 'link', 'mute', 'volume', 'sound', 'play', 'pause', 'more', 'quick delete'];

    const EDIT_MODAL_TITLE_RE = /^\s*edit (this )?pin\s*$/i;
    const CONFIRM_TITLE_RE = /are you sure/i;
    const CONFIRM_BODY_RE = /can.t undo/i;

    // ----
    //  STATE
    // ----
    let cleanModeActive = true;
    let debounceTimer = null;
    let statusTimer = null;
    const hoverBoundHosts = new WeakSet();

    // ----
    //  UTILITIES
    // ----
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const log = (...args) => console.log(LOG_PREFIX, ...args);
    const warn = (...args) => console.warn(LOG_PREFIX, ...args);
    const error = (...args) => console.error(LOG_PREFIX, ...args);

    function showStatus(msg, isError = false) {
        let pill = document.getElementById(STATUS_ID);
        if (!pill) {
            pill = document.createElement('div');
            pill.id = STATUS_ID;
            pill.style.cssText = [
                'position:fixed', 'bottom:58px', 'left:20px', 'z-index:9999',
                'padding:6px 12px', 'border-radius:14px', 'font-size:12px',
                'font-weight:600', 'color:#fff', 'box-shadow:0 4px 12px rgba(0,0,0,0.4)',
                'pointer-events:none', 'transition:opacity 0.2s',
            ].join(';');
            document.body.appendChild(pill);
        }
        pill.style.background = isError ? 'rgba(220,38,38,0.95)' : 'rgba(22,163,74,0.95)';
        pill.textContent = msg;
        pill.style.opacity = '1';
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => {
            if (pill) pill.style.opacity = '0';
        }, 3500);
    }

    /** Rendered = in the DOM with a box. Opacity is ignored on purpose (hover overlays fade in). */
    function isRendered(el) {
        if (!el || !el.isConnected) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return false;
        const style = window.getComputedStyle(el);
        return style.visibility !== 'hidden' && style.display !== 'none';
    }

    function labelOf(el) {
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const aria = (el.getAttribute('aria-label') || '').trim().toLowerCase();
        const title = (el.getAttribute('title') || '').trim().toLowerCase();
        return { text, aria, title };
    }

    function clickableOf(el) {
        if (!el) return null;
        return el.closest('button, [role="button"], [role="menuitem"], a') || el;
    }

    function isOurs(el) {
        return !!(el && el.closest && (el.closest(`.${BTN_CLASS}`) || el.id === TOGGLE_ID || el.id === STATUS_ID));
    }

    function inDialog(el) {
        return !!(el && el.closest && el.closest(DIALOG_SELECTOR));
    }

    function isDisabled(el) {
        return !!(el && (el.disabled || el.getAttribute('aria-disabled') === 'true'));
    }

    function getCardRoot(pin) {
        const known =
            pin.closest('[data-grid-item]') ||
            pin.closest('[data-test-id="pin"]') ||
            pin.closest('[data-test-id="pinWrapper"]');
        if (known) return known;

        const pinRect = pin.getBoundingClientRect();
        let cur = pin;
        while (cur.parentElement && cur.parentElement !== document.body) {
            const pRect = cur.parentElement.getBoundingClientRect();
            if (Math.abs(pRect.width - pinRect.width) <= 24 && Math.abs(pRect.height - pinRect.height) <= 90) {
                cur = cur.parentElement;
            } else {
                break;
            }
        }
        return cur;
    }

    function findMainMedia(pin) {
        const media = Array.from(pin.querySelectorAll(PIN_MEDIA_SELECTOR));
        if (!media.length) return null;
        let best = media[0], bestArea = -1;
        for (const m of media) {
            const area = (m.offsetWidth || 0) * (m.offsetHeight || 0);
            if (area > bestArea) { best = m; bestArea = area; }
        }
        return best;
    }

    function mediaRectOf(cardRoot) {
        const media = findMainMedia(cardRoot);
        const rect = media ? media.getBoundingClientRect() : null;
        return rect && rect.width > 0 && rect.height > 0 ? rect : cardRoot.getBoundingClientRect();
    }

    async function waitFor(finder, timeout, initialDelay = 0) {
        if (initialDelay > 0) await sleep(initialDelay);
        const deadline = Date.now() + timeout;
        while (Date.now() < deadline) {
            const el = finder();
            if (el) return el;
            await sleep(POLL_INTERVAL_MS);
        }
        return finder() || null;
    }

    // ----
    //  REACT HELPERS (page context: @grant none)
    // ----
    function reactPropsOf(el) {
        if (!el) return null;
        try {
            const key = Object.keys(el).find((k) => k.startsWith('__reactProps$') || k.startsWith('__reactEventHandlers$'));
            return key ? el[key] : null;
        } catch (_) {
            return null;
        }
    }

    function fakeReactEvent(el, type, x, y) {
        const rect = el.getBoundingClientRect();
        const clientX = x != null ? x : rect.left + rect.width / 2;
        const clientY = y != null ? y : rect.top + rect.height / 2;
        let nativeEvent;
        try {
            nativeEvent = new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX, clientY });
        } catch (_) {
            nativeEvent = {};
        }
        return {
            type, target: el, currentTarget: el, relatedTarget: null, nativeEvent,
            clientX, clientY, pageX: clientX + window.scrollX, pageY: clientY + window.scrollY,
            button: 0, buttons: 0, detail: 1, pointerType: 'mouse', isTrusted: true,
            altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
            preventDefault() {}, stopPropagation() {}, persist() {},
            isDefaultPrevented: () => false, isPropagationStopped: () => false,
        };
    }

    /** Call React's own onClick on `el` (or up to 3 ancestors). Returns true if a handler was invoked. */
    function reactClick(el) {
        let cur = el;
        for (let i = 0; cur && i <= 3; i++, cur = cur.parentElement) {
            const props = reactPropsOf(cur);
            if (props && typeof props.onClick === 'function' && !props.disabled) {
                try {
                    props.onClick(fakeReactEvent(cur, 'click'));
                    return true;
                } catch (err) {
                    warn('React onClick threw:', err);
                }
            }
        }
        return false;
    }

    // ----
    //  CLICK / HOVER SIMULATION
    // ----
    function fireClick(el) {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;

        const baseOpts = {
            bubbles: true, cancelable: true, view: window,
            clientX, clientY, button: 0, buttons: 1, detail: 1,
        };

        try {
            if (typeof PointerEvent === 'function') {
                el.dispatchEvent(new PointerEvent('pointerdown', { ...baseOpts, pointerType: 'mouse', isPrimary: true }));
            }
            el.dispatchEvent(new MouseEvent('mousedown', baseOpts));
            if (typeof PointerEvent === 'function') {
                el.dispatchEvent(new PointerEvent('pointerup', { ...baseOpts, buttons: 0, pointerType: 'mouse', isPrimary: true }));
            }
            el.dispatchEvent(new MouseEvent('mouseup', { ...baseOpts, buttons: 0 }));

            if (typeof el.focus === 'function') {
                el.focus({ preventScroll: true });
            }
            if (typeof el.click === 'function') {
                el.click();
            } else {
                el.dispatchEvent(new MouseEvent('click', { ...baseOpts, buttons: 0 }));
            }
            return true;
        } catch (err) {
            error('fireClick failed:', err);
            return false;
        }
    }

    function dispatchHover(el, clientX, clientY) {
        try {
            const opts = { bubbles: true, cancelable: true, view: window, clientX, clientY, relatedTarget: null };
            if (typeof PointerEvent === 'function') {
                el.dispatchEvent(new PointerEvent('pointerover', { ...opts, pointerType: 'mouse', isPrimary: true }));
                el.dispatchEvent(new PointerEvent('pointerenter', { ...opts, bubbles: false, pointerType: 'mouse', isPrimary: true }));
                el.dispatchEvent(new PointerEvent('pointermove', { ...opts, pointerType: 'mouse', isPrimary: true }));
            }
            el.dispatchEvent(new MouseEvent('mouseover', opts));
            el.dispatchEvent(new MouseEvent('mouseenter', { ...opts, bubbles: false }));
            el.dispatchEvent(new MouseEvent('mousemove', opts));
        } catch (_) { /* non-fatal */ }
    }

    /**
     * Force Pinterest's hover state on a card, in case moving onto the ✕ button
     * unmounted the overlay. Uses native events on several targets AND direct
     * invocation of React's onMouseEnter/onPointerEnter/onMouseOver handlers.
     */
    function forceHover(cardRoot, attempt) {
        const media = findMainMedia(cardRoot);
        const rect = mediaRectOf(cardRoot);
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height * 0.6;

        const targets = new Set();
        if (media) targets.add(media);
        try {
            for (const el of document.elementsFromPoint(x, y)) {
                if (cardRoot.contains(el) && !isOurs(el)) { targets.add(el); break; }
            }
        } catch (_) { /* non-fatal */ }
        Array.from(cardRoot.querySelectorAll('a[href*="/pin/"]')).slice(0, 4).forEach((a) => targets.add(a));
        if (!targets.size) targets.add(cardRoot);

        targets.forEach((el) => dispatchHover(el, x, y));

        const seen = new Set();
        const handlerNames = ['onMouseEnter', 'onPointerEnter', 'onMouseOver', 'onPointerOver'];
        targets.forEach((el) => {
            for (let cur = el; cur && cur !== document.body; cur = cur.parentElement) {
                if (seen.has(cur)) break;
                seen.add(cur);
                const props = reactPropsOf(cur);
                if (props) {
                    for (const name of handlerNames) {
                        if (typeof props[name] === 'function') {
                            try {
                                props[name](fakeReactEvent(cur, name.slice(2).toLowerCase(), x, y));
                            } catch (_) { /* non-fatal */ }
                        }
                    }
                }
                if (cur === cardRoot) break;
            }
        });

        // Later attempts: keyboard focus can also reveal the overlay.
        if (attempt >= 2) {
            const link = cardRoot.querySelector('a[href*="/pin/"]');
            if (link) {
                try { link.focus({ preventScroll: true }); } catch (_) { /* non-fatal */ }
            }
        }
    }

    // ----
    //  STEP 1: PENCIL BUTTON
    // ----
    function hintLooksLikeEdit(h) {
        const tid = (h.getAttribute('data-test-id') || '').toLowerCase();
        if (/edit|pencil/.test(tid)) return true;
        const { aria, title } = labelOf(h);
        if (/\bedit/.test(aria) || /\bedit/.test(title)) return true;
        const href = h.getAttribute('href') || '';
        return href.includes('/edit');
    }

    function hasNonEditLabel(btn) {
        const { text, aria, title } = labelOf(btn);
        const tid = (btn.getAttribute('data-test-id') || '').toLowerCase();
        const combined = `${text} ${aria} ${title} ${tid}`;
        return NON_EDIT_ICON_HINTS.some((bad) => combined.includes(bad));
    }

    function belongsToCard(el, cardRoot, mRect) {
        if (cardRoot.contains(el)) return true;
        // Sibling / portal overlay: accept if it sits on top of this card's image.
        if (inDialog(el)) return false;
        const otherCard = el.closest('[data-grid-item]');
        if (otherCard && otherCard !== cardRoot) return false;
        const r = el.getBoundingClientRect();
        if (r.width > 90 || r.height > 90) return false;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        return cx >= mRect.left - 6 && cx <= mRect.right + 6 && cy >= mRect.top - 6 && cy <= mRect.bottom + 6;
    }

    function findPencilButton(cardRoot) {
        const mRect = mediaRectOf(cardRoot);

        // 1) Label / attribute match — inside the card first, then document-wide
        //    (overlay may live in a sibling or portal container).
        const scopes = [cardRoot, document];
        for (const scope of scopes) {
            for (const h of scope.querySelectorAll(EDIT_HINT_SELECTOR)) {
                if (isOurs(h) || !hintLooksLikeEdit(h)) continue;
                const btn = clickableOf(h);
                if (!btn || isOurs(btn) || !isRendered(btn)) continue;
                if (!belongsToCard(btn, cardRoot, mRect)) continue;
                return btn;
            }
        }

        // 2) Structural / coordinate fallback: small round control at the
        //    bottom-right of the Pin image that is not Save/Share/More.
        const pool = new Set(cardRoot.querySelectorAll('button, [role="button"], a'));
        try {
            for (let dx = 14; dx <= 74; dx += 12) {
                for (let dy = 14; dy <= 74; dy += 12) {
                    const px = mRect.right - dx;
                    const py = mRect.bottom - dy;
                    if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) continue;
                    for (const el of document.elementsFromPoint(px, py)) {
                        const btn = el.closest('button, [role="button"], a');
                        if (btn) pool.add(btn);
                    }
                }
            }
        } catch (_) { /* non-fatal */ }

        const candidates = Array.from(pool).filter((btn) => {
            if (isOurs(btn) || !isRendered(btn)) return false;
            if (!belongsToCard(btn, cardRoot, mRect)) return false;
            const r = btn.getBoundingClientRect();
            if (r.width < 18 || r.width > 72 || r.height < 18 || r.height > 72) return false;
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            if (cy < mRect.top + mRect.height * 0.45 || cy > mRect.bottom + 8) return false;
            if (cx < mRect.left + mRect.width * 0.5) return false;
            return !hasNonEditLabel(btn);
        });

        if (candidates.length) {
            candidates.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
            return candidates[0];
        }
        return null;
    }

    async function locatePencil(cardRoot) {
        // The real cursor may still be keeping the overlay mounted.
        let btn = findPencilButton(cardRoot);
        if (btn) return btn;

        for (let attempt = 0; attempt < 4; attempt++) {
            forceHover(cardRoot, attempt);
            btn = await waitFor(() => findPencilButton(cardRoot), 450, 40);
            if (btn) return btn;
        }
        return null;
    }

    // ----
    //  STEP 2 / 3: DIALOG BUTTONS
    // ----

    /** Last rendered element (outside the Pin grid) owning a text node that matches `regex`. */
    function findTextAnchor(regex) {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node, last = null;
        while ((node = walker.nextNode())) {
            if (!regex.test(node.nodeValue)) continue;
            const parent = node.parentElement;
            if (!parent || isOurs(parent) || parent.closest('[data-grid-item]')) continue;
            if (isRendered(parent)) last = parent;
        }
        return last;
    }

    function hasLabel(el, labels) {
        const l = labelOf(el);
        return labels.includes(l.text) || labels.includes(l.aria);
    }

    /**
     * Walk up from the element containing `regex` text to the smallest container
     * that holds a button labelled with one of `labels`; return that button.
     */
    function findButtonNearText(regex, labels, exclude = new Set()) {
        const anchor = findTextAnchor(regex);
        if (!anchor) return null;
        let container = anchor.parentElement;
        for (let depth = 0; container && container !== document.body && depth < 14; depth++, container = container.parentElement) {
            const btns = Array.from(container.querySelectorAll(BUTTON_SELECTOR)).filter((el) =>
                !exclude.has(el) && !isOurs(el) && isRendered(el) && !isDisabled(el) && hasLabel(el, labels));
            if (btns.length) return btns[btns.length - 1];
        }
        return null;
    }

    function dialogDeleteButtons(exclude) {
        return Array.from(document.querySelectorAll(BUTTON_SELECTOR)).filter((el) =>
            !exclude.has(el) && !isOurs(el) && inDialog(el) && isRendered(el) && !isDisabled(el) && hasLabel(el, DELETE_TEXTS));
    }

    /** Grey "Delete" in the "Edit this Pin" modal. */
    function findEditModalDeleteButton(exclude) {
        const near = findButtonNearText(EDIT_MODAL_TITLE_RE, DELETE_TEXTS, exclude);
        if (near) return near;
        const generic = dialogDeleteButtons(exclude);
        return generic.length ? generic[generic.length - 1] : null;
    }

    /** Red "Delete" in the "Are you sure?" dialog. */
    function findConfirmDeleteButton(exclude, modalDeleteBtn) {
        const near =
            findButtonNearText(CONFIRM_TITLE_RE, DELETE_TEXTS, exclude) ||
            findButtonNearText(CONFIRM_BODY_RE, DELETE_TEXTS, exclude);
        if (near) return near;
        // Generic fallback only while the grey button still exists, so a
        // re-rendered grey button is never mistaken for the confirm button.
        if (modalDeleteBtn && modalDeleteBtn.isConnected) {
            const generic = dialogDeleteButtons(exclude);
            if (generic.length) return generic[generic.length - 1];
        }
        return null;
    }

    /** Click `el`; if `finder` yields nothing, retry through React's onClick. */
    async function clickUntil(el, finder, firstWait = 1500, secondWait = 2500) {
        fireClick(el);
        let found = await waitFor(finder, firstWait, 120);
        if (!found && el.isConnected) {
            log('Native click had no effect, retrying via React onClick:', el);
            reactClick(el);
            found = await waitFor(finder, secondWait, 120);
        }
        return found;
    }

    function pressEscape() {
        const opts = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true };
        document.activeElement && document.activeElement.dispatchEvent(new KeyboardEvent('keydown', opts));
        document.dispatchEvent(new KeyboardEvent('keydown', opts));
    }

    async function closeDialogs() {
        for (let i = 0; i < 2; i++) {
            const cancel =
                findButtonNearText(CONFIRM_TITLE_RE, CANCEL_TEXTS) ||
                findButtonNearText(EDIT_MODAL_TITLE_RE, CANCEL_TEXTS);
            if (cancel) {
                fireClick(cancel);
            } else if (findTextAnchor(EDIT_MODAL_TITLE_RE) || findTextAnchor(CONFIRM_TITLE_RE)) {
                pressEscape();
            } else {
                break;
            }
            await sleep(300);
        }
    }

    // ----
    //  DELETE FLOW
    // ----
    async function runUiDeleteFlow(cardRoot) {
        // Step 1: Pencil
        let pencil = await locatePencil(cardRoot);
        if (!pencil) {
            warn('Step 1 failed — Pencil not found. Controls in card:',
                Array.from(cardRoot.querySelectorAll('button, [role="button"], a')).filter((el) => !isOurs(el)));
            return { ok: false, step: 1, reason: 'Step 1 failed: Pencil button not found' };
        }
        log('Step 1: clicking Pencil', pencil);
        const clicked = new Set([pencil]);

        // Step 2: "Edit this Pin" -> grey Delete
        let modalDelete = await clickUntil(pencil, () => findEditModalDeleteButton(clicked));
        if (!modalDelete && !pencil.isConnected) {
            // Overlay was unmounted before the click landed: re-hover and retry once.
            pencil = await locatePencil(cardRoot);
            if (pencil) {
                clicked.add(pencil);
                modalDelete = await clickUntil(pencil, () => findEditModalDeleteButton(clicked));
            }
        }
        if (!modalDelete) {
            return { ok: false, step: 2, reason: 'Step 2 failed: "Edit this Pin" modal / Delete not found', dialog: true };
        }
        log('Step 2: clicking modal Delete', modalDelete);
        clicked.add(modalDelete);

        // Step 3: "Are you sure?" -> red Delete
        const confirmBtn = await clickUntil(modalDelete, () => findConfirmDeleteButton(clicked, modalDelete));
        if (!confirmBtn) {
            return { ok: false, step: 3, reason: 'Step 3 failed: "Are you sure?" Delete not found', dialog: true };
        }
        log('Step 3: clicking red Confirm Delete', confirmBtn);
        clicked.add(confirmBtn);
        fireClick(confirmBtn);

        // Verify: the confirm dialog must go away.
        const gone = () => !confirmBtn.isConnected || !findTextAnchor(CONFIRM_TITLE_RE);
        let closed = await waitFor(gone, 2000, 150);
        if (!closed && confirmBtn.isConnected && !isDisabled(confirmBtn)) {
            log('Confirm click had no visible effect, retrying via React onClick');
            reactClick(confirmBtn);
            closed = await waitFor(gone, 4000, 150);
        }
        if (!closed) {
            return { ok: false, step: 'verify', reason: 'Confirm clicked, but dialog did not close', dialog: true };
        }
        return { ok: true };
    }

    // ----
    //  API FALLBACK (Pinterest's internal PinResource delete)
    // ----
    function getPinId(cardRoot) {
        const attrEl = cardRoot.matches('[data-test-pin-id]') ? cardRoot : cardRoot.querySelector('[data-test-pin-id]');
        const attrId = attrEl && attrEl.getAttribute('data-test-pin-id');
        if (attrId) return attrId;
        const link = cardRoot.querySelector('a[href*="/pin/"]');
        const m = link && (link.getAttribute('href') || '').match(/\/pin\/([^/?#]+)/);
        return m ? m[1] : null;
    }

    async function apiDeletePin(pinId) {
        const csrf = (document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/) || [])[1];
        if (!csrf) {
            warn('API fallback: csrftoken cookie not found');
            return false;
        }
        const body = new URLSearchParams({
            source_url: location.pathname,
            data: JSON.stringify({ options: { id: String(pinId) }, context: {} }),
        });
        try {
            const resp = await fetch('/resource/PinResource/delete/', {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Accept': 'application/json, text/javascript, */*, q=0.01',
                    'X-CSRFToken': decodeURIComponent(csrf),
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-Pinterest-AppState': 'active',
                },
                body: body.toString(),
            });
            if (!resp.ok) {
                warn('API fallback: HTTP', resp.status);
                return false;
            }
            return true;
        } catch (err) {
            warn('API fallback request failed:', err);
            return false;
        }
    }

    // ----
    //  CLICK HANDLER
    // ----
    function setPinBusyUI(cardRoot) {
        cardRoot.style.transition = 'opacity 0.15s';
        cardRoot.style.opacity = '0.35';
    }

    function finalizeRemovedPinUI(cardRoot) {
        cardRoot.style.opacity = '0.12';
        cardRoot.style.pointerEvents = 'none';
    }

    function restorePinUI(cardRoot) {
        cardRoot.style.opacity = '';
        cardRoot.style.pointerEvents = '';
        cardRoot.style.transition = '';
    }

    async function handleUnsaveClick(e, pin) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const cardRoot = getCardRoot(pin);
        if (cardRoot.getAttribute(PROCESSED_ATTR) === 'busy') return;
        const pinId = getPinId(cardRoot);
        cardRoot.setAttribute(PROCESSED_ATTR, 'busy');
        setPinBusyUI(cardRoot);

        try {
            const result = await runUiDeleteFlow(cardRoot);
            let ok = result.ok;
            let via = 'UI flow';

            if (!ok) {
                warn(result.reason);
                if (result.dialog) await closeDialogs();

                if (USE_API_FALLBACK && result.step !== 'verify' && pinId) {
                    log(`Falling back to API delete for Pin ${pinId}`);
                    ok = await apiDeletePin(pinId);
                    via = 'API fallback';
                }
            }

            if (!ok) {
                showStatus(`⚠️ ${result.reason}`, true);
                throw new Error(result.reason);
            }

            finalizeRemovedPinUI(cardRoot);
            cardRoot.setAttribute(PROCESSED_ATTR, 'removed');
            pin.setAttribute(PROCESSED_ATTR, 'removed');
            showStatus(via === 'UI flow' ? '✓ Pin deleted' : '✓ Pin deleted (API fallback)');
            log(`Pin deleted successfully via ${via}.`);
        } catch (err) {
            restorePinUI(cardRoot);
            cardRoot.setAttribute(PROCESSED_ATTR, 'injected');
            pin.setAttribute(PROCESSED_ATTR, 'injected');
            error('Delete failed:', err);
        }
    }

    // ----
    //  ✕ BUTTON INJECTION (unchanged from v1.6.0)
    // ----
    function findPinContainer(pin) {
        for (const sel of BUTTON_CONTAINER_SELECTORS) {
            if (pin.matches(sel)) return pin;
            const inner = pin.querySelector(sel);
            if (inner) return inner;
        }
        return null;
    }

    function findImageHost(pin) {
        const media = findMainMedia(pin);
        if (!media) return null;
        let fallback = null;
        for (let el = media.parentElement; el && el !== pin && pin.contains(el); el = el.parentElement) {
            if (el.matches(LAYOUT_PROTECTED_SELECTOR)) continue;
            if (!/^(DIV|A)$/.test(el.tagName)) continue;
            if (!fallback) fallback = el;
            const cs = window.getComputedStyle(el);
            if (cs.position !== 'static' || cs.overflow === 'hidden' || cs.overflowX === 'hidden') return el;
        }
        return fallback;
    }

    function keepButtonOnTop(host) {
        const btn = host && host.querySelector(`:scope > .${BTN_CLASS}`);
        if (btn && host.lastElementChild !== btn) host.appendChild(btn);
    }

    function injectButton(pin) {
        let host = findPinContainer(pin);

        if (!host) {
            host = findImageHost(pin);
            if (!host) return false;
            if (!host.matches(LAYOUT_PROTECTED_SELECTOR) && window.getComputedStyle(host).position === 'static') {
                host.style.position = 'relative';
            }
        }

        if (host.querySelector(`:scope > .${BTN_CLASS}`)) {
            keepButtonOnTop(host);
            pin.setAttribute(PROCESSED_ATTR, 'injected');
            return true;
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = BTN_CLASS;
        btn.textContent = '✕';
        btn.title = 'Quick Delete this Pin';
        btn.setAttribute('aria-label', 'Quick Delete this Pin');
        btn.style.cssText = [
            'position:absolute', 'top:10px', 'left:10px', 'right:auto',
            'z-index:2147483647 !important', 'pointer-events:auto !important',
            'width:28px', 'height:28px', 'border-radius:50%',
            'background:rgba(220,38,38,0.9)', 'color:#fff', 'border:none',
            'cursor:pointer', 'font-size:14px', 'font-weight:bold',
            'display:flex', 'align-items:center', 'justify-content:center',
            'box-shadow:0 2px 6px rgba(0,0,0,0.4)',
            'transition:transform 0.1s,background 0.1s',
            'padding:0', 'line-height:1',
        ].join(';');

        btn.addEventListener('mouseenter', () => {
            btn.style.transform = 'scale(1.15)';
            btn.style.background = 'rgba(239,68,68,1)';
        });
        btn.addEventListener('mouseleave', () => {
            btn.style.transform = 'scale(1)';
            btn.style.background = 'rgba(220,38,38,0.9)';
        });

        const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation(); };
        ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'auxclick', 'dblclick'].forEach((type) =>
            btn.addEventListener(type, swallow, true)
        );
        btn.addEventListener('click', (ev) => { handleUnsaveClick(ev, pin); }, true);

        host.appendChild(btn);
        host.setAttribute(HOST_ATTR, '');
        if (!hoverBoundHosts.has(host)) {
            hoverBoundHosts.add(host);
            host.addEventListener('pointerenter', () => {
                requestAnimationFrame(() => { try { keepButtonOnTop(host); } catch (_) { /* non-fatal */ } });
            });
        }
        pin.setAttribute(PROCESSED_ATTR, 'injected');
        return true;
    }

    function processPins() {
        let pins;
        try {
            pins = document.querySelectorAll(`${PIN_WRAPPER_SELECTOR.split(', ').map((s) => `${s}:not([${PROCESSED_ATTR}])`).join(', ')}`);
        } catch (err) {
            error('Invalid PIN_WRAPPER_SELECTOR:', err);
            return;
        }

        document.querySelectorAll(`[${PROCESSED_ATTR}="injected"]`).forEach((pin) => {
            try {
                if (!pin.querySelector(`.${BTN_CLASS}`)) {
                    injectButton(pin);
                } else {
                    const host = pin.matches(`[${HOST_ATTR}]`) ? pin : pin.querySelector(`[${HOST_ATTR}]`);
                    if (host) keepButtonOnTop(host);
                }
            } catch (err) { error('Re-inject failed:', err); }
        });

        pins.forEach((pin) => {
            try {
                if (pin.hasAttribute(PROCESSED_ATTR)) return;
                const ancestorDone = pin.parentElement && pin.parentElement.closest(`[${PROCESSED_ATTR}]`);
                const descendantDone = pin.querySelector(`[${PROCESSED_ATTR}]`);
                if (ancestorDone || descendantDone) {
                    pin.setAttribute(PROCESSED_ATTR, 'nested');
                    return;
                }
                if (!pin.querySelector('img, video, picture')) return;
                injectButton(pin);
            } catch (err) {
                error('Failed to process pin:', err);
            }
        });
    }

    // ----
    //  MUTATION OBSERVER & STYLES & TOGGLE (unchanged from v1.6.0)
    // ----
    function scheduleProcess() {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            try { processPins(); } catch (err) { error('processPins crashed:', err); }
        }, DEBOUNCE_MS);
    }

    function startObserver() {
        const observer = new MutationObserver(() => {
            try { scheduleProcess(); } catch (err) { error('Observer callback error:', err); }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        return observer;
    }

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .${BTN_CLASS} {
                position: absolute;
                top: 10px;
                left: 10px;
                right: auto;
                z-index: 2147483647 !important;
                pointer-events: auto !important;
                width: 28px;
                height: 28px;
                border-radius: 50%;
                background: rgba(220,38,38,0.9);
                color: #fff;
                border: none;
                cursor: pointer;
                font-size: 14px;
                font-weight: bold;
                display: flex;
                align-items: center;
                justify-content: center;
                box-shadow: 0 2px 6px rgba(0,0,0,0.4);
                transition: transform 0.1s, background 0.1s;
                padding: 0;
                line-height: 1;
            }
            .${BTN_CLASS}:hover {
                transform: scale(1.15);
                background: rgba(185,28,28,0.95) !important;
            }
            [${PROCESSED_ATTR}="removed"] .${BTN_CLASS} { display: none !important; }
            [${PROCESSED_ATTR}="busy"] .${BTN_CLASS} { display: none !important; }
            .${BODY_OFF_CLASS} .${BTN_CLASS} { display: none !important; }

            #${TOGGLE_ID} {
                position: fixed;
                bottom: 20px;
                left: 20px;
                z-index: 9999;
                padding: 8px 14px;
                border-radius: 20px;
                background: #1a1a1a;
                color: #fff;
                border: none;
                cursor: pointer;
                font-size: 13px;
                font-weight: 600;
                box-shadow: 0 4px 12px rgba(0,0,0,0.4);
                display: block !important;
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function updateToggleUI(toggle) {
        toggle.textContent = cleanModeActive ? '🧹 Clean Mode: ON' : '🧹 Clean Mode: OFF';
        toggle.setAttribute('aria-pressed', String(cleanModeActive));
        document.body.classList.toggle(BODY_OFF_CLASS, !cleanModeActive);
    }

    function createToggle() {
        if (document.getElementById(TOGGLE_ID)) return;
        const toggle = document.createElement('button');
        toggle.id = TOGGLE_ID;
        toggle.type = 'button';
        toggle.title = 'Show / hide Quick Unsave buttons';
        toggle.style.cssText = [
            'position:fixed', 'bottom:20px', 'left:20px', 'z-index:9999',
            'padding:8px 14px', 'border-radius:20px', 'background:#1a1a1a',
            'color:white', 'border:none', 'cursor:pointer', 'font-size:13px',
            'font-weight:600', 'box-shadow:0 4px 12px rgba(0,0,0,0.4)',
        ].join(';');

        toggle.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
                cleanModeActive = !cleanModeActive;
                updateToggleUI(toggle);
                log(`Clean Mode ${cleanModeActive ? 'ON' : 'OFF'}`);
            } catch (err) {
                error('Toggle error:', err);
            }
        });

        document.body.appendChild(toggle);
        updateToggleUI(toggle);
    }

    function ensureToggle() {
        if (!document.getElementById(TOGGLE_ID)) createToggle();
        if (!document.getElementById(STYLE_ID)) injectStyles();
        document.body.classList.toggle(BODY_OFF_CLASS, !cleanModeActive);
    }

    function init() {
        try {
            injectStyles();
            createToggle();
            processPins();
            startObserver();
            setInterval(() => { try { ensureToggle(); } catch (err) { error(err); } }, 2000);
            log('Initialised v1.7.0.');
        } catch (err) {
            error('Initialisation failed:', err);
        }
    }

    if (document.body) {
        init();
    } else {
        window.addEventListener('DOMContentLoaded', init, { once: true });
    }
})();

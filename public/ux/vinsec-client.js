(function () {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const API_URL = "/api/vinsec/collect";
    const CLIENT_KEY = "vinsec.device.id";
    const SESSION_KEY = "vinsec.session.id";
    const TRAIL_KEY = "vinsec.path.trail";
    const TRUST_KEY = "vinsec.trust.state";
    const COOKIE_NAME = "vinsec_device";
    const FLUSH_DELAY_MS = 9000;
    const MOVE_SAMPLE_MS = 50;

    const state = {
        clientId: "",
        sessionId: "",
        trustSeen: false,
        persistentCookiePresent: false,
        localStorageIdPresent: false,
        lastFlushAt: 0,
        lastPointer: null,
        lastPointerSampleAt: 0,
        lastClickAt: 0,
        lastKeyAt: 0,
        pathTrail: [],
        pendingPayload: {},
        typing: {
            keyCount: 0,
            intervals: [],
            backspaces: 0,
        },
        mouse: {
            moveCount: 0,
            speedSamples: [],
            directionChanges: 0,
            hesitationMs: 0,
            firstMoveAt: 0,
            lastAngle: null,
        },
        scroll: {
            maxDepth: 0,
            speedSamples: [],
            directionChanges: 0,
            pauseCount: 0,
            lastTop: window.scrollY || 0,
            lastAt: Date.now(),
            lastDirection: 0,
        },
        click: {
            count: 0,
            firstInteractionDelayMs: 0,
            intervals: [],
            hesitationMs: 0,
        },
        form: {
            focusOrder: [],
            submitCount: 0,
        },
        textStyle: null,
        asyncSignals: {
            canvasHash: null,
            webglHash: null,
            webglRendererHint: null,
            audioHash: null,
            fontHash: null,
            fontCount: null,
            webrtcHash: null,
            hostCandidate: undefined,
            srflxCandidate: undefined,
            relayCandidate: undefined,
            incognitoLikely: undefined,
            storagePersisted: undefined,
        },
    };

    const safeStorage = {
        get(key, storage) {
            try {
                return storage.getItem(key);
            } catch {
                return null;
            }
        },
        set(key, value, storage) {
            try {
                storage.setItem(key, value);
                return true;
            } catch {
                return false;
            }
        },
    };

    const makeId = () => {
        try {
            if (window.crypto && typeof window.crypto.randomUUID === "function") {
                return window.crypto.randomUUID();
            }
        } catch {
            /* no-op */
        }
        return (
            "vinsec-" +
            Math.random().toString(36).slice(2) +
            "-" +
            Date.now().toString(36)
        );
    };

    const setCookie = (name, value, days) => {
        try {
            const expires = new Date(Date.now() + days * 86400000).toUTCString();
            document.cookie =
                name +
                "=" +
                encodeURIComponent(value) +
                "; expires=" +
                expires +
                "; path=/; SameSite=Lax";
        } catch {
            /* no-op */
        }
    };

    const getCookie = (name) => {
        const prefix = name + "=";
        const parts = String(document.cookie || "").split(";").map((chunk) => chunk.trim());
        const found = parts.find((part) => part.indexOf(prefix) === 0);
        return found ? decodeURIComponent(found.slice(prefix.length)) : "";
    };

    const clampNumber = (value, min, max) => {
        const num = typeof value === "number" ? value : Number(value);
        if (!Number.isFinite(num)) return undefined;
        return Math.max(min, Math.min(max, num));
    };

    const average = (values) =>
        values.length
            ? values.reduce((sum, value) => sum + value, 0) / values.length
            : 0;

    const variance = (values) => {
        if (!values.length) return 0;
        const avg = average(values);
        return average(values.map((value) => Math.pow(value - avg, 2)));
    };

    const stableHashFallback = (value) => {
        const input = String(value || "");
        let hash = 5381;
        for (let i = 0; i < input.length; i += 1) {
            hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
        }
        return hash.toString(16);
    };

    const sha256 = async (value) => {
        const input = String(value || "");
        try {
            if (window.crypto && window.crypto.subtle && typeof TextEncoder !== "undefined") {
                const encoded = new TextEncoder().encode(input);
                const digest = await window.crypto.subtle.digest("SHA-256", encoded);
                return Array.from(new Uint8Array(digest))
                    .map((byte) => byte.toString(16).padStart(2, "0"))
                    .join("");
            }
        } catch {
            /* no-op */
        }
        return stableHashFallback(input);
    };

    const currentPath = () => {
        try {
            const url = new URL(window.location.href);
            return url.pathname + url.search;
        } catch {
            return window.location.pathname || "/";
        }
    };

    const currentReferrerPath = () => {
        try {
            if (!document.referrer) return null;
            const ref = new URL(document.referrer, window.location.origin);
            if (ref.origin !== window.location.origin) return null;
            return ref.pathname + ref.search;
        } catch {
            return null;
        }
    };

    const readNavigatorLanguage = () => {
        const languages = Array.isArray(navigator.languages) ? navigator.languages : [];
        return languages.map((value) => String(value || "").trim()).filter(Boolean).slice(0, 8);
    };

    const inferOsFamily = (ua, platform) => {
        const combined = (ua + " " + platform).toLowerCase();
        if (combined.includes("windows")) return "Windows";
        if (combined.includes("mac os") || combined.includes("macintosh")) return "macOS";
        if (combined.includes("iphone") || combined.includes("ipad") || combined.includes("ios")) return "iOS";
        if (combined.includes("android")) return "Android";
        if (combined.includes("linux")) return "Linux";
        return "Unknown";
    };

    const inferBrowserFamily = (ua) => {
        const normalized = String(ua || "").toLowerCase();
        if (normalized.includes("edg/")) return "Edge";
        if (normalized.includes("opr/") || normalized.includes("opera")) return "Opera";
        if (normalized.includes("firefox/")) return "Firefox";
        if (normalized.includes("chrome/")) return "Chrome";
        if (normalized.includes("safari/")) return "Safari";
        return "Unknown";
    };

    const detectFonts = async () => {
        const fontCandidates = [
            "Arial",
            "Calibri",
            "Cambria",
            "Consolas",
            "Courier New",
            "Garamond",
            "Georgia",
            "Helvetica",
            "Menlo",
            "Monaco",
            "Roboto",
            "Segoe UI",
            "Tahoma",
            "Times New Roman",
            "Trebuchet MS",
            "Verdana",
        ];
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        if (!context) return { fontHash: null, fontCount: null };
        const baselineFonts = ["monospace", "sans-serif", "serif"];
        const detected = [];
        const text = "VinSecFingerprint123";

        const measure = (fontFamily) => {
            context.font = "16px " + fontFamily;
            return context.measureText(text).width;
        };

        const baseline = baselineFonts.reduce((acc, family) => {
            acc[family] = measure(family);
            return acc;
        }, {});

        fontCandidates.forEach((font) => {
            const supported = baselineFonts.some((fallback) => {
                const width = measure('"' + font + '",' + fallback);
                return Math.abs(width - baseline[fallback]) > 0.1;
            });
            if (supported) detected.push(font);
        });

        return {
            fontHash: detected.length ? await sha256(detected.join("|")) : null,
            fontCount: detected.length,
        };
    };

    const buildCanvasHash = async () => {
        try {
            const canvas = document.createElement("canvas");
            canvas.width = 240;
            canvas.height = 64;
            const ctx = canvas.getContext("2d");
            if (!ctx) return null;
            ctx.textBaseline = "alphabetic";
            ctx.fillStyle = "#162038";
            ctx.fillRect(0, 0, 240, 64);
            ctx.fillStyle = "#ffd166";
            ctx.font = '18px "Segoe UI", Arial, sans-serif';
            ctx.fillText("VinSec::" + navigator.userAgent.slice(0, 18), 8, 26);
            ctx.strokeStyle = "#4ecdc4";
            ctx.beginPath();
            ctx.moveTo(0, 54);
            ctx.lineTo(240, 12);
            ctx.stroke();
            ctx.fillStyle = "rgba(255,255,255,0.45)";
            ctx.beginPath();
            ctx.arc(182, 28, 12, 0, Math.PI * 2);
            ctx.fill();
            return await sha256(canvas.toDataURL());
        } catch {
            return null;
        }
    };

    const buildWebglHash = async () => {
        try {
            const canvas = document.createElement("canvas");
            const gl =
                canvas.getContext("webgl") ||
                canvas.getContext("experimental-webgl");
            if (!gl) return { webglHash: null, webglRendererHint: null };
            const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
            const vendor = debugInfo
                ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL)
                : gl.getParameter(gl.VENDOR);
            const renderer = debugInfo
                ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
                : gl.getParameter(gl.RENDERER);
            const version = gl.getParameter(gl.VERSION);
            return {
                webglHash: await sha256([vendor, renderer, version].join("|")),
                webglRendererHint: String(renderer || "").slice(0, 120) || null,
            };
        } catch {
            return { webglHash: null, webglRendererHint: null };
        }
    };

    const buildAudioHash = async () => {
        try {
            const AudioContextCtor =
                window.OfflineAudioContext || window.webkitOfflineAudioContext;
            if (!AudioContextCtor) return null;
            const context = new AudioContextCtor(1, 44100, 44100);
            const oscillator = context.createOscillator();
            const compressor = context.createDynamicsCompressor();
            oscillator.type = "triangle";
            oscillator.frequency.value = 11111;
            compressor.threshold.value = -50;
            compressor.knee.value = 40;
            compressor.ratio.value = 12;
            compressor.attack.value = 0;
            compressor.release.value = 0.25;
            oscillator.connect(compressor);
            compressor.connect(context.destination);
            oscillator.start(0);
            const buffer = await context.startRendering();
            const channel = buffer.getChannelData(0).slice(0, 512);
            oscillator.disconnect();
            compressor.disconnect();
            return await sha256(Array.from(channel).join(","));
        } catch {
            return null;
        }
    };

    const buildWebRtcProfile = async () => {
        const RTCPeer =
            window.RTCPeerConnection ||
            window.webkitRTCPeerConnection ||
            window.mozRTCPeerConnection;
        if (!RTCPeer) {
            return {
                webrtcHash: null,
                hostCandidate: undefined,
                srflxCandidate: undefined,
                relayCandidate: undefined,
            };
        }

        return new Promise((resolve) => {
            let settled = false;
            const profile = {
                hostCandidate: false,
                srflxCandidate: false,
                relayCandidate: false,
            };
            try {
                const peer = new RTCPeer({ iceServers: [] });
                peer.createDataChannel("vinsec");
                peer.onicecandidate = async (event) => {
                    if (event && event.candidate && event.candidate.candidate) {
                        const line = String(event.candidate.candidate);
                        if (line.indexOf(" typ host ") >= 0) profile.hostCandidate = true;
                        if (line.indexOf(" typ srflx ") >= 0) profile.srflxCandidate = true;
                        if (line.indexOf(" typ relay ") >= 0) profile.relayCandidate = true;
                    } else if (!settled) {
                        settled = true;
                        const hash = await sha256(JSON.stringify(profile));
                        peer.close();
                        resolve({
                            webrtcHash: hash,
                            hostCandidate: profile.hostCandidate,
                            srflxCandidate: profile.srflxCandidate,
                            relayCandidate: profile.relayCandidate,
                        });
                    }
                };
                peer
                    .createOffer()
                    .then((offer) => peer.setLocalDescription(offer))
                    .catch(() => {
                        if (settled) return;
                        settled = true;
                        try {
                            peer.close();
                        } catch {
                            /* no-op */
                        }
                        resolve({
                            webrtcHash: null,
                            hostCandidate: undefined,
                            srflxCandidate: undefined,
                            relayCandidate: undefined,
                        });
                    });
                window.setTimeout(async () => {
                    if (settled) return;
                    settled = true;
                    try {
                        peer.close();
                    } catch {
                        /* no-op */
                    }
                    resolve({
                        webrtcHash: await sha256(JSON.stringify(profile)),
                        hostCandidate: profile.hostCandidate,
                        srflxCandidate: profile.srflxCandidate,
                        relayCandidate: profile.relayCandidate,
                    });
                }, 1200);
            } catch {
                resolve({
                    webrtcHash: null,
                    hostCandidate: undefined,
                    srflxCandidate: undefined,
                    relayCandidate: undefined,
                });
            }
        });
    };

    const detectStoragePersistence = async () => {
        try {
            if (navigator.storage && typeof navigator.storage.persisted === "function") {
                return await navigator.storage.persisted();
            }
        } catch {
            /* no-op */
        }
        return undefined;
    };

    const detectIncognitoLikely = async () => {
        try {
            if (navigator.storage && typeof navigator.storage.estimate === "function") {
                const estimate = await navigator.storage.estimate();
                const quota = Number(estimate.quota || 0);
                if (quota > 0 && quota < 140000000) {
                    return true;
                }
            }
        } catch {
            /* no-op */
        }
        return undefined;
    };

    const computeTextStyleSummary = (text) => {
        const normalized = String(text || "").trim();
        if (!normalized) return null;
        const words = normalized.split(/\s+/).filter(Boolean);
        const punctuation = normalized.match(/[!?.,;:]/g) || [];
        const uppercase = normalized.match(/[A-Z]/g) || [];
        const repeatedPunctuation = normalized.match(/([!?.,;:])\1{1,}/g) || [];
        return {
            sampleCount: words.length,
            averageWordLength: words.length
                ? Number(
                      (
                          words.reduce((sum, word) => sum + word.length, 0) /
                          words.length
                      ).toFixed(2)
                  )
                : 0,
            punctuationRatio: normalized.length
                ? Number((punctuation.length / normalized.length).toFixed(4))
                : 0,
            uppercaseRatio: normalized.length
                ? Number((uppercase.length / normalized.length).toFixed(4))
                : 0,
            repeatedPunctuationCount: repeatedPunctuation.length,
        };
    };

    const updateTrail = () => {
        const current = currentPath();
        const raw = safeStorage.get(TRAIL_KEY, window.sessionStorage);
        let trail = [];
        try {
            trail = raw ? JSON.parse(raw) : [];
        } catch {
            trail = [];
        }
        trail = Array.isArray(trail) ? trail : [];
        trail.push(current);
        state.pathTrail = trail.slice(-6);
        safeStorage.set(TRAIL_KEY, JSON.stringify(state.pathTrail), window.sessionStorage);
    };

    const serializeBehavior = () => {
        const typingIntervals = state.typing.intervals.slice(-24);
        const mouseSpeeds = state.mouse.speedSamples.slice(-48);
        const scrollSpeeds = state.scroll.speedSamples.slice(-24);
        const clickIntervals = state.click.intervals.slice(-12);
        return {
            typing: {
                keyCount: state.typing.keyCount,
                averageIntervalMs: Number(average(typingIntervals).toFixed(2)) || 0,
                varianceMs: Number(variance(typingIntervals).toFixed(2)) || 0,
                burstScore:
                    typingIntervals.length && average(typingIntervals) > 0
                        ? Number(
                              (
                                  state.typing.keyCount / Math.max(1, average(typingIntervals))
                              ).toFixed(4)
                          )
                        : 0,
                backspaceRate:
                    state.typing.keyCount > 0
                        ? Number(
                              (state.typing.backspaces / state.typing.keyCount).toFixed(4)
                          )
                        : 0,
            },
            mouse: {
                moveCount: state.mouse.moveCount,
                averageSpeed: Number(average(mouseSpeeds).toFixed(2)) || 0,
                maxSpeed: Number(Math.max(0, ...mouseSpeeds).toFixed(2)) || 0,
                hesitationMs: state.mouse.hesitationMs || 0,
                directionChanges: state.mouse.directionChanges,
            },
            scroll: {
                maxDepth: Number(state.scroll.maxDepth.toFixed(4)),
                averageSpeed: Number(average(scrollSpeeds).toFixed(2)) || 0,
                pauseCount: state.scroll.pauseCount,
                directionChanges: state.scroll.directionChanges,
            },
            click: {
                count: state.click.count,
                firstInteractionDelayMs: state.click.firstInteractionDelayMs || 0,
                averageIntervalMs: Number(average(clickIntervals).toFixed(2)) || 0,
                hesitationMs: state.click.hesitationMs || 0,
            },
            form: {
                focusOrderHash: null,
                focusCount: state.form.focusOrder.length,
                submitCount: state.form.submitCount,
            },
            textStyle: state.textStyle,
            navigation: {
                trail: state.pathTrail.slice(-6),
                trailHash: null,
                referrerPath: currentReferrerPath(),
            },
        };
    };

    const applyFocusField = (target) => {
        if (!(target instanceof HTMLElement)) return;
        if (
            !(target instanceof HTMLInputElement) &&
            !(target instanceof HTMLTextAreaElement) &&
            !(target instanceof HTMLSelectElement)
        ) {
            return;
        }
        const fieldName =
            target.name ||
            target.id ||
            target.getAttribute("data-field") ||
            target.getAttribute("placeholder") ||
            target.type ||
            target.tagName.toLowerCase();
        if (!fieldName) return;
        state.form.focusOrder.push(String(fieldName).slice(0, 40));
        state.form.focusOrder = state.form.focusOrder.slice(-24);
    };

    const updateTextStyleFromForm = async (form) => {
        if (!(form instanceof HTMLFormElement)) return;
        const textValues = Array.from(form.elements)
            .filter(
                (element) =>
                    element instanceof HTMLInputElement ||
                    element instanceof HTMLTextAreaElement
            )
            .map((element) => String(element.value || "").trim())
            .filter((value) => value.length >= 12)
            .slice(0, 8);
        if (!textValues.length) return;

        const joined = textValues.join(" ");
        const summary = computeTextStyleSummary(joined);
        if (!summary) return;
        summary.signatureHash = await sha256(joined.toLowerCase());
        state.textStyle = summary;
    };

    const buildPayload = async (reason) => {
        const ua = navigator.userAgent || "";
        const platform =
            (navigator.userAgentData && navigator.userAgentData.platform) ||
            navigator.platform ||
            null;
        const behavior = serializeBehavior();
        if (state.form.focusOrder.length) {
            behavior.form.focusOrderHash = await sha256(state.form.focusOrder.join(">"));
        }
        if (state.pathTrail.length) {
            behavior.navigation.trailHash = await sha256(state.pathTrail.join(">"));
        }

        const browserFingerprintHash = await sha256(
            [
                state.asyncSignals.canvasHash,
                state.asyncSignals.webglHash,
                state.asyncSignals.audioHash,
                state.asyncSignals.fontHash,
                platform,
                navigator.language || "",
                String(navigator.hardwareConcurrency || ""),
                String(navigator.deviceMemory || ""),
                navigator.maxTouchPoints || 0,
                screen.colorDepth || 0,
            ]
                .filter(Boolean)
                .join("|")
        );

        return {
            reason,
            clientTimestampMs: Date.now(),
            clientId: state.clientId,
            sessionId: state.sessionId,
            persistentCookiePresent: state.persistentCookiePresent,
            localStorageIdPresent: state.localStorageIdPresent,
            rememberedTrustState: state.trustSeen,
            path: currentPath(),
            referrerPath: currentReferrerPath(),
            viewport: {
                width: clampNumber(window.innerWidth, 0, 10000),
                height: clampNumber(window.innerHeight, 0, 10000),
            },
            screen: {
                width: clampNumber(window.screen && window.screen.width, 0, 10000),
                height: clampNumber(window.screen && window.screen.height, 0, 10000),
            },
            colorDepth: clampNumber(window.screen && window.screen.colorDepth, 0, 64),
            timezone:
                (Intl.DateTimeFormat().resolvedOptions().timeZone || "").slice(0, 80) ||
                null,
            locale: (navigator.language || "").slice(0, 80) || null,
            languages: readNavigatorLanguage(),
            platform: platform ? String(platform).slice(0, 80) : null,
            osFamily: inferOsFamily(ua, platform || ""),
            browserFamily: inferBrowserFamily(ua),
            hardwareConcurrency: clampNumber(navigator.hardwareConcurrency, 0, 128),
            deviceMemory: clampNumber(navigator.deviceMemory, 0, 128),
            touchPoints: clampNumber(navigator.maxTouchPoints || 0, 0, 64),
            canvasHash: state.asyncSignals.canvasHash,
            webglHash: state.asyncSignals.webglHash,
            webglRendererHint: state.asyncSignals.webglRendererHint,
            audioHash: state.asyncSignals.audioHash,
            fontHash: state.asyncSignals.fontHash,
            fontCount: state.asyncSignals.fontCount,
            browserFingerprintHash,
            storage: {
                cookies: navigator.cookieEnabled,
                localStorage: !!window.localStorage,
                sessionStorage: !!window.sessionStorage,
                indexedDb: typeof window.indexedDB !== "undefined",
                persisted: state.asyncSignals.storagePersisted,
            },
            featureSupport: {
                webgl: !!state.asyncSignals.webglHash,
                audioContext:
                    typeof window.AudioContext !== "undefined" ||
                    typeof window.OfflineAudioContext !== "undefined",
                indexedDb: typeof window.indexedDB !== "undefined",
                broadcastChannel: typeof window.BroadcastChannel !== "undefined",
                sharedWorker: typeof window.SharedWorker !== "undefined",
                serviceWorker:
                    !!navigator.serviceWorker &&
                    typeof navigator.serviceWorker.register === "function",
                webrtc:
                    typeof window.RTCPeerConnection !== "undefined" ||
                    typeof window.webkitRTCPeerConnection !== "undefined",
                wasm: typeof window.WebAssembly !== "undefined",
                touch: navigator.maxTouchPoints > 0,
            },
            privacy: {
                doNotTrack:
                    navigator.doNotTrack === "1" ||
                    window.doNotTrack === "1" ||
                    navigator.msDoNotTrack === "1",
                incognitoLikely: state.asyncSignals.incognitoLikely,
            },
            network: {
                webrtcHash: state.asyncSignals.webrtcHash,
                hostCandidate: state.asyncSignals.hostCandidate,
                srflxCandidate: state.asyncSignals.srflxCandidate,
                relayCandidate: state.asyncSignals.relayCandidate,
            },
            behavior,
        };
    };

    const sendPayload = async (payload) => {
        const body = JSON.stringify(payload);
        try {
            if (navigator.sendBeacon) {
                const blob = new Blob([body], { type: "application/json" });
                const ok = navigator.sendBeacon(API_URL, blob);
                if (ok) return;
            }
        } catch {
            /* no-op */
        }

        try {
            await fetch(API_URL, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body,
                credentials: "same-origin",
                keepalive: true,
            });
        } catch {
            /* no-op */
        }
    };

    const flush = async (reason) => {
        const now = Date.now();
        if (now - state.lastFlushAt < 2500) return;
        state.lastFlushAt = now;
        const payload = await buildPayload(reason);
        await sendPayload(payload);
    };

    const initializeIds = () => {
        const cookieValue = getCookie(COOKIE_NAME);
        state.persistentCookiePresent = Boolean(cookieValue);
        state.localStorageIdPresent = Boolean(
            safeStorage.get(CLIENT_KEY, window.localStorage)
        );
        state.trustSeen = Boolean(safeStorage.get(TRUST_KEY, window.localStorage));

        state.clientId =
            cookieValue ||
            safeStorage.get(CLIENT_KEY, window.localStorage) ||
            makeId();
        state.sessionId =
            safeStorage.get(SESSION_KEY, window.sessionStorage) || makeId();

        setCookie(COOKIE_NAME, state.clientId, 180);
        safeStorage.set(CLIENT_KEY, state.clientId, window.localStorage);
        safeStorage.set(SESSION_KEY, state.sessionId, window.sessionStorage);
        safeStorage.set(TRUST_KEY, "known", window.localStorage);
    };

    const attachListeners = () => {
        document.addEventListener(
            "keydown",
            (event) => {
                const target = event.target;
                if (
                    !(
                        target instanceof HTMLInputElement ||
                        target instanceof HTMLTextAreaElement
                    )
                ) {
                    return;
                }
                const now = Date.now();
                if (state.lastKeyAt > 0) {
                    state.typing.intervals.push(now - state.lastKeyAt);
                    state.typing.intervals = state.typing.intervals.slice(-36);
                }
                state.lastKeyAt = now;
                state.typing.keyCount += 1;
                if (event.key === "Backspace" || event.key === "Delete") {
                    state.typing.backspaces += 1;
                }
            },
            { passive: true }
        );

        document.addEventListener(
            "pointermove",
            (event) => {
                const now = Date.now();
                if (now - state.lastPointerSampleAt < MOVE_SAMPLE_MS) return;
                state.lastPointerSampleAt = now;
                if (!state.mouse.firstMoveAt) {
                    state.mouse.firstMoveAt = now;
                    state.mouse.hesitationMs =
                        now - performance.timeOrigin > 0
                            ? Math.round(now - performance.timeOrigin)
                            : 0;
                }
                if (state.lastPointer) {
                    const dx = event.clientX - state.lastPointer.x;
                    const dy = event.clientY - state.lastPointer.y;
                    const dt = Math.max(1, now - state.lastPointer.t);
                    const distance = Math.sqrt(dx * dx + dy * dy);
                    const speed = distance / dt;
                    state.mouse.speedSamples.push(speed);
                    state.mouse.speedSamples = state.mouse.speedSamples.slice(-72);
                    const angle = Math.atan2(dy, dx);
                    if (
                        state.mouse.lastAngle !== null &&
                        Math.abs(angle - state.mouse.lastAngle) > 0.8
                    ) {
                        state.mouse.directionChanges += 1;
                    }
                    state.mouse.lastAngle = angle;
                }
                state.lastPointer = { x: event.clientX, y: event.clientY, t: now };
                state.mouse.moveCount += 1;
            },
            { passive: true }
        );

        window.addEventListener(
            "scroll",
            () => {
                const now = Date.now();
                const top = window.scrollY || 0;
                const fullHeight = Math.max(
                    1,
                    document.documentElement.scrollHeight - window.innerHeight
                );
                state.scroll.maxDepth = Math.max(
                    state.scroll.maxDepth,
                    Math.min(1, top / fullHeight)
                );
                const dt = Math.max(1, now - state.scroll.lastAt);
                const delta = top - state.scroll.lastTop;
                const speed = Math.abs(delta / dt);
                state.scroll.speedSamples.push(speed);
                state.scroll.speedSamples = state.scroll.speedSamples.slice(-36);
                if (dt > 1200) {
                    state.scroll.pauseCount += 1;
                }
                const direction = delta === 0 ? 0 : delta > 0 ? 1 : -1;
                if (
                    direction &&
                    state.scroll.lastDirection &&
                    direction !== state.scroll.lastDirection
                ) {
                    state.scroll.directionChanges += 1;
                }
                if (direction) state.scroll.lastDirection = direction;
                state.scroll.lastAt = now;
                state.scroll.lastTop = top;
            },
            { passive: true }
        );

        document.addEventListener(
            "click",
            () => {
                const now = Date.now();
                if (!state.click.firstInteractionDelayMs) {
                    state.click.firstInteractionDelayMs = Math.round(now - performance.timeOrigin);
                    state.click.hesitationMs = state.click.firstInteractionDelayMs;
                }
                if (state.lastClickAt > 0) {
                    state.click.intervals.push(now - state.lastClickAt);
                    state.click.intervals = state.click.intervals.slice(-18);
                }
                state.lastClickAt = now;
                state.click.count += 1;
            },
            { passive: true }
        );

        document.addEventListener(
            "focusin",
            (event) => {
                applyFocusField(event.target);
            },
            { passive: true }
        );

        document.addEventListener("submit", (event) => {
            state.form.submitCount += 1;
            updateTextStyleFromForm(event.target).finally(() => flush("form-submit"));
        });

        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden") {
                flush("page-hidden");
            }
        });

        window.addEventListener("beforeunload", () => {
            flush("page-unload");
        });
    };

    const ASYNC_SIGNALS_CACHE_KEY = "vinsec.async.signals.v1";

    const readCachedAsyncSignals = () => {
        try {
            const raw = sessionStorage.getItem(ASYNC_SIGNALS_CACHE_KEY);
            if (!raw) return false;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object") return false;
            Object.assign(state.asyncSignals, parsed);
            return Boolean(state.asyncSignals.canvasHash || state.asyncSignals.webglHash);
        } catch {
            return false;
        }
    };

    const persistCachedAsyncSignals = () => {
        try {
            sessionStorage.setItem(
                ASYNC_SIGNALS_CACHE_KEY,
                JSON.stringify(state.asyncSignals)
            );
        } catch {
            // Ignore storage quota or private mode restrictions
        }
    };

    const startAsyncDetectors = () => {
        if (readCachedAsyncSignals()) {
            return;
        }
        Promise.allSettled([
            buildCanvasHash().then((value) => {
                state.asyncSignals.canvasHash = value;
            }),
            buildWebglHash().then((value) => {
                state.asyncSignals.webglHash = value.webglHash;
                state.asyncSignals.webglRendererHint = value.webglRendererHint;
            }),
            buildAudioHash().then((value) => {
                state.asyncSignals.audioHash = value;
            }),
            detectFonts().then((value) => {
                state.asyncSignals.fontHash = value.fontHash;
                state.asyncSignals.fontCount = value.fontCount;
            }),
            buildWebRtcProfile().then((value) => {
                state.asyncSignals.webrtcHash = value.webrtcHash;
                state.asyncSignals.hostCandidate = value.hostCandidate;
                state.asyncSignals.srflxCandidate = value.srflxCandidate;
                state.asyncSignals.relayCandidate = value.relayCandidate;
            }),
            detectStoragePersistence().then((value) => {
                state.asyncSignals.storagePersisted = value;
            }),
            detectIncognitoLikely().then((value) => {
                state.asyncSignals.incognitoLikely = value;
            }),
        ]).then(() => {
            persistCachedAsyncSignals();
        });
    };

    const scheduleIdleDetectors = () => {
        if (readCachedAsyncSignals()) return;
        const runWhenIdle = () => {
            if (typeof window.requestIdleCallback === "function") {
                window.requestIdleCallback(() => startAsyncDetectors(), {
                    timeout: 3000,
                });
            } else {
                window.setTimeout(startAsyncDetectors, 1200);
            }
        };
        if (document.readyState === "complete") {
            runWhenIdle();
        } else {
            window.addEventListener("load", runWhenIdle, { once: true });
        }
    };

    initializeIds();
    updateTrail();
    attachListeners();
    scheduleIdleDetectors();
    window.setTimeout(() => {
        flush("initial");
    }, FLUSH_DELAY_MS);
})();


import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderHero,
    renderPage,
    renderSection,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadAdmissionsDetail } from "@/views/staff/admissions/[applicationId]";

const formatDate = (value: Date | null | undefined) =>
    value ? value.toLocaleDateString() : "Unknown";

const inferExtension = (source: string) => {
    const cleaned = source.split("?")[0]?.split("#")[0] ?? source;
    const segments = cleaned.split(".");
    if (segments.length < 2) return "";
    return segments.pop()?.toLowerCase() ?? "";
};

const IMAGE_EXTENSIONS = new Set([
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "bmp",
    "svg",
]);

const isImageUrl = (value: string) => {
    const ext = inferExtension(value);
    return ext.length ? IMAGE_EXTENSIONS.has(ext) : false;
};

const buildLinkList = (
    examples: Array<{ url: string; notes?: string | null }>
) => {
    if (!examples.length) return "<p class=\"subtle\">No examples provided.</p>";
    return `
        <ul style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:8px;">
            ${examples
                .map(
                    (example, index) => `
                <li>
                    <a href="${escapeHtml(example.url)}" target="_blank" rel="noopener">
                        Sample ${index + 1}
                    </a>
                    ${
                        isImageUrl(example.url)
                            ? `<div class="admissions-image-preview"><img src="${escapeHtml(
                                  example.url
                              )}" alt="Sample ${index + 1}" loading="lazy" /></div>`
                            : ""
                    }
                    ${
                        example.notes
                            ? `<div class="subtle" style="margin-top:4px;">${escapeHtml(
                                  example.notes
                              )}</div>`
                            : ""
                    }
                </li>
            `
                )
                .join("")}
        </ul>
    `;
};

export async function GET(req: Request, res: Response) {
    const result = await loadAdmissionsDetail(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.location);
    const { shell, data } = result.envelope;

    if (data.state === "sign_in") {
        return res.status(401).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Admissions",
                    title: "Staff access required",
                    description:
                        "Sign in with a staffed Discord account to review admissions.",
                    actions: [
                        renderButton({
                            label: "Sign in",
                            href: "/login/start",
                            tone: "primary",
                        }),
                    ],
                }),
            })
        );
    }

    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Admissions",
                    title: "Admissions access required",
                    description:
                        "You need an Admissions Evaluators assignment to view applications.",
                }),
            })
        );
    }

    if (data.state === "not_found") {
        return res.status(404).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Admissions",
                    title: "Application not found",
                    description:
                        "The application may have been removed or already reviewed.",
                    actions: [
                        renderButton({
                            label: "Back to admissions queue",
                            href: "/staff/admissions",
                            tone: "ghost",
                        }),
                    ],
                }),
            })
        );
    }

    const { application, guildName, skillLabel, category, payload, examples, questionnaireDefinition, questionnaireAnswers } = data;

    const summarySection = renderSection({
        title: "Application summary",
        subtitle: `Status: ${application.status}`,
        tone: "surface",
        body: `
            <div class="status-pill" data-status="${application.status}" data-admissions-status>${application.status}</div>
            <div class="panel-grid">
                <div class="panel">
                    <strong>Skill</strong>
                    <p>${escapeHtml(skillLabel)}</p>
                </div>
                <div class="panel">
                    <strong>Category</strong>
                    <p>${escapeHtml(category)}</p>
                </div>
                <div class="panel">
                    <strong>Applicant</strong>
                    <p><code>${escapeHtml(application.applicantId)}</code></p>
                </div>
                <div class="panel">
                    <strong>Guild</strong>
                    <p>${escapeHtml(guildName)}</p>
                </div>
                <div class="panel">
                    <strong>Submitted</strong>
                    <p>${formatDate(application.createdAt)}</p>
                </div>
            </div>
            ${
                Object.keys(questionnaireAnswers).length
                    ? ""
                    : `<div class="builder-card" style="margin-top:16px;">
                        <header class="builder-card-header">
                            <h3>Legacy experience summary</h3>
                        </header>
                        <p>${escapeHtml(application.motivation ?? "No summary provided.")}</p>
                    </div>`
            }
        `,
    });

    const questionnaireSection = renderSection({
        title: `${questionnaireDefinition.roleLabel} assessment`,
        subtitle: "Role-specific answers and practical test evidence.",
        tone: "surface",
        body: `
            <div class="panel-grid">
                ${questionnaireDefinition.questions
                    .map((question) => {
                        const answer = questionnaireAnswers[question.id];
                        const value =
                            typeof answer === "number"
                                ? question.type === "rating"
                                    ? `${answer} / 10`
                                    : String(answer)
                                : typeof answer === "string" && answer.trim().length
                                  ? answer
                                  : "No answer provided.";
                        return `
                            <div class="panel" style="${question.type === "textarea" ? "grid-column:1/-1;" : ""}">
                                <strong>${escapeHtml(question.label)}</strong>
                                <p class="subtle" style="margin-bottom:8px;">${escapeHtml(question.prompt)}</p>
                                <p style="white-space:pre-wrap;">${escapeHtml(value)}</p>
                            </div>
                        `;
                    })
                    .join("")}
            </div>
            <div class="builder-card" style="margin-top:16px;">
                <header class="builder-card-header">
                    <h3>Practical brief</h3>
                    <p>${escapeHtml(questionnaireDefinition.practicalPrompt)}</p>
                </header>
                ${
                    typeof payload.practicalDrawing === "string" &&
                    payload.practicalDrawing.startsWith("data:image/")
                        ? `<div class="admissions-image-preview" style="margin-top:12px;"><img src="${escapeHtml(
                              payload.practicalDrawing
                          )}" alt="${escapeHtml(
                              questionnaireDefinition.roleLabel
                          )} practical drawing" loading="lazy" /></div>`
                        : `<p class="subtle">This role used a written practical response.</p>`
                }
            </div>
        `,
    });

    const codingSection =
        category === "coding"
            ? renderSection({
                  title: "Code evidence",
                  subtitle: "Review the examples, output demo, and references.",
                  tone: "surface",
                  body: `
                    <div class="builder-card">
                        <header class="builder-card-header">
                            <h3>Code examples</h3>
                        </header>
                        ${buildLinkList(examples)}
                    </div>
                    <div class="builder-card" style="margin-top:16px;">
                        <header class="builder-card-header">
                            <h3>Output demo video</h3>
                        </header>
                        ${
                            payload.outputVideoUrl
                                ? `<a href="${escapeHtml(
                                      payload.outputVideoUrl
                                  )}" target="_blank" rel="noopener">${escapeHtml(
                                      payload.outputVideoUrl
                                  )}</a>`
                                : "<p class=\"subtle\">No video provided.</p>"
                        }
                        ${
                            payload.outputNotes
                                ? `<p style="margin-top:10px;">${escapeHtml(
                                      payload.outputNotes
                                  )}</p>`
                                : ""
                        }
                    </div>
                    <div class="builder-card" style="margin-top:16px;">
                        <header class="builder-card-header">
                            <h3>Ensurers</h3>
                        </header>
                        <p>${escapeHtml(payload.ensurers || "None provided.")}</p>
                    </div>
                `,
              })
            : "";

    const modelingSection =
        category === "modeling"
            ? renderSection({
                  title: "Model evidence",
                  subtitle: "Use the enhanced preview controls to inspect models.",
                  tone: "surface",
                  body: `
                    <div class="media-list">
                        ${examples
                            .map((example, index) => {
                                const { modelSource } = example;
                                const ext = inferExtension(example.url);
                                return `
                                    <figure class="media-card media-card-model">
                                        <div
                                            class="model-three-frame admissions-model-frame"
                                            data-model-src="${escapeHtml(modelSource)}"
                                            data-model-ext="${escapeHtml(ext)}"
                                            data-model-name="${escapeHtml(
                                                `Model example ${index + 1}`
                                            )}"
                                            data-model-mode="admissions"
                                        ></div>
                                        <figcaption>
                                            ${escapeHtml(
                                                example.notes ||
                                                    "No notes provided."
                                            )}
                                        </figcaption>
                                        <div class="model-control-row">
                                            <button class="ghost-button" data-model-open="${escapeHtml(
                                                `admissions-model-${index}`
                                            )}" data-model-src="${escapeHtml(
                                                modelSource
                                            )}" data-model-ext="${escapeHtml(
                                                ext
                                            )}" data-model-alt="${escapeHtml(
                                                `Model example ${index + 1}`
                                            )}">Open Fullscreen</button>
                                        </div>
                                    </figure>
                                `;
                            })
                            .join("")}
                    </div>
                    <div class="builder-card" style="margin-top:16px;">
                        <header class="builder-card-header">
                            <h3>Model notes</h3>
                        </header>
                        <p>${escapeHtml(payload.modelNotes || "None provided.")}</p>
                    </div>
                `,
              })
            : "";

    const generalSection =
        category === "general"
            ? renderSection({
                  title: "Work samples",
                  subtitle: "Evaluate the samples and role-specific notes.",
                  tone: "surface",
                  body: `
                    <div class="builder-card">
                        <header class="builder-card-header">
                            <h3>Work samples</h3>
                        </header>
                        ${buildLinkList(examples)}
                    </div>
                    <div class="builder-card" style="margin-top:16px;">
                        <header class="builder-card-header">
                            <h3>Role notes</h3>
                        </header>
                        <p>${escapeHtml(payload.generalNotes || "None provided.")}</p>
                    </div>
                `,
              })
            : "";

    const portfolioSection =
        payload.attachedPortfolio && payload.attachedPortfolio.slug
            ? renderSection({
                  title: "Attached portfolio",
                  subtitle: "Auto-attached from the applicant’s profile.",
                  tone: "surface",
                  body: `
                    <div class="builder-card">
                        <header class="builder-card-header">
                            <h3>${escapeHtml(payload.attachedPortfolio.title || "Portfolio")}</h3>
                            <p>${escapeHtml(payload.attachedPortfolio.tagline || "Auto-attached showcase.")}</p>
                        </header>
                        <div class="preview-chip-row">
                            ${(payload.attachedPortfolio.focusAreas || [])
                                .map((focus: string) => `<span class="preview-chip">Verified ${escapeHtml(focus)}</span>`)
                                .join("")}
                        </div>
                        <p style="margin:8px 0;">${payload.attachedPortfolio.rateCard ? escapeHtml(payload.attachedPortfolio.rateCard) : "No rate card provided."}</p>
                        <a class="apply-button" href="/portfolios/${escapeHtml(
                            payload.attachedPortfolio.slug
                        )}" target="_blank" rel="noopener">Open portfolio</a>
                    </div>
                `,
              })
            : "";

    const reviewSection = renderSection({
        title: "Decision",
        subtitle: "Approve or deny the application and send feedback.",
        tone: "surface",
        body: `
            <form id="admissions-review-form" class="builder-form" style="max-width:680px;">
                <label>
                    <span>Reviewer message</span>
                    <textarea name="message" rows="4" placeholder="Send guidance or feedback to the applicant."></textarea>
                </label>
                <div class="form-actions">
                    <button type="button" class="apply-button" data-review-action="approve">Approve</button>
                    <button type="button" class="ghost-button danger" data-review-action="deny">Deny</button>
                    ${renderButton({
                        label: "Back to queue",
                        href: "/staff/admissions",
                        tone: "ghost",
                    })}
                </div>
                <p id="admissions-review-status" class="form-status" style="display:none;"></p>
            </form>
        `,
    });

    const modal = `
        <div id="admissions-model-modal" class="modal model-viewer-overlay" data-model-modal>
            <div class="modal-backdrop"></div>
            <div class="modal-content model-viewer-modal">
                <button class="modal-close" type="button">&times;</button>
                <div
                    id="admissions-model-modal-viewer"
                    class="model-three-frame modal-model-frame"
                    data-model-src=""
                    data-model-ext=""
                    data-model-name="3D model preview"
                    data-model-mode="admissions"
                ></div>
                <p class="model-modal-caption" id="admissions-model-modal-caption"></p>
            </div>
        </div>
    `;

    const hero = renderHero({
        eyebrow: "Admissions",
        title: `Review ${skillLabel}`,
        description: `Application ${escapeHtml(application.id)} from ${escapeHtml(
            application.applicantId
        )}.`,
        actions: [
            renderButton({
                label: "Back to admissions queue",
                href: "/staff/admissions",
                tone: "ghost",
            }),
        ],
    });

    const script = `
        <script>
            document.addEventListener("DOMContentLoaded", () => {
                const status = document.getElementById("admissions-review-status");
                const form = document.getElementById("admissions-review-form");
                if (form) {
                    form.addEventListener("click", async (event) => {
                        const target = event.target;
                        if (!target || !target.matches("[data-review-action]")) return;
                        const action = target.getAttribute("data-review-action");
                        if (!action || !status) return;
                        target.disabled = true;
                        status.style.display = "block";
                        status.textContent = "Submitting decision...";
                        status.style.color = "#c9d6ff";

                        const message = form.querySelector("textarea[name='message']")?.value || "";
                        try {
                            const response = await fetch("/api/skills/${escapeHtml(
                                application.id
                            )}/review", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ action, message }),
                            });
                            const data = await response.json().catch(() => null);
                            if (!response.ok) {
                                throw new Error(data?.error || "Failed to record decision.");
                            }
                            status.textContent = "Decision recorded.";
                            status.style.color = "#16f59b";
                            const statusPill = document.querySelector("[data-admissions-status]");
                            if (statusPill) {
                                const label = action === "approve" ? "Approved" : "Denied";
                                statusPill.textContent = label;
                                statusPill.dataset.status = label;
                            }
                            form.querySelectorAll("[data-review-action]").forEach((button) => {
                                button.disabled = true;
                            });
                        } catch (error) {
                            status.textContent = error?.message || "Failed to record decision.";
                            status.style.color = "#ff5c5c";
                        } finally {
                            target.disabled = false;
                        }
                    });
                }

                const hasWebGL = () => {
                    try {
                        const canvas = document.createElement("canvas");
                        return !!(
                            window.WebGLRenderingContext &&
                            (canvas.getContext("webgl") || canvas.getContext("experimental-webgl"))
                        );
                    } catch {
                        return false;
                    }
                };

                const loadThreeCore = (() => {
                    let promise;
                    return () => {
                        if (!promise) {
                            promise = (async () => {
                                const THREE = await import("https://esm.sh/three@0.165.0");
                                const { OrbitControls } = await import("https://esm.sh/three@0.165.0/examples/jsm/controls/OrbitControls");
                                return { THREE, OrbitControls };
                            })();
                        }
                        return promise;
                    };
                })();

                const loaderFactories = {
                    glb: async () => {
                        const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
                            import("https://esm.sh/three@0.165.0/examples/jsm/loaders/GLTFLoader"),
                            import("https://esm.sh/three@0.165.0/examples/jsm/loaders/DRACOLoader"),
                        ]);
                        const loader = new GLTFLoader();
                        const draco = new DRACOLoader();
                        draco.setDecoderPath("https://cdn.jsdelivr.net/npm/three@0.165.0/examples/jsm/libs/draco/");
                        loader.setDRACOLoader(draco);
                        return loader;
                    },
                    gltf: async () => loaderFactories.glb(),
                    fbx: async () => {
                        const { FBXLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/FBXLoader");
                        return new FBXLoader();
                    },
                    obj: async () => {
                        const { OBJLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/OBJLoader");
                        return new OBJLoader();
                    },
                    stl: async () => {
                        const { STLLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/STLLoader");
                        return new STLLoader();
                    },
                    ply: async () => {
                        const { PLYLoader } = await import("https://esm.sh/three@0.165.0/examples/jsm/loaders/PLYLoader");
                        return new PLYLoader();
                    },
                };

                const supportedExtensions = ["glb", "gltf", "fbx", "obj", "stl", "ply"];
                const inferExtension = (source) => {
                    if (!source) return "";
                    const cleaned = source.split("?")[0]?.split("#")[0] ?? source;
                    const segments = cleaned.split(".");
                    if (segments.length < 2) return "";
                    return segments.pop().toLowerCase();
                };

                const activeViewers = new WeakMap();

                const createViewer = async (frame) => {
                    const fallback = document.createElement("div");
                    fallback.className = "model-three-fallback";
                    fallback.innerHTML =
                        '<div class="model-three-fallback-media" aria-hidden="true"></div>' +
                        '<div class="model-three-fallback-body">' +
                        "<strong>2D preview</strong>" +
                        '<p data-model-fallback-message>3D preview unavailable.</p>' +
                        "</div>";
                    fallback.style.display = "none";
                    frame.appendChild(fallback);

                    const fallbackMessage = fallback.querySelector("[data-model-fallback-message]");
                    const fallbackMedia = fallback.querySelector(".model-three-fallback-media");

                    const showFallback = (message) => {
                        frame.classList.add("has-fallback");
                        if (fallbackMessage) {
                            fallbackMessage.textContent = message || "3D preview unavailable.";
                        }
                        fallback.style.display = "flex";
                    };
                    const hideFallback = () => {
                        frame.classList.remove("has-fallback");
                        fallback.style.display = "none";
                    };

                    if (!hasWebGL()) {
                        showFallback("3D preview is unavailable in this browser.");
                        return null;
                    }
                    const { THREE, OrbitControls } = await loadThreeCore();
                    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
                    renderer.setPixelRatio(window.devicePixelRatio || 1);
                    renderer.outputEncoding = THREE.sRGBEncoding;
                    renderer.shadowMap.enabled = true;
                    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
                    renderer.setClearColor(0x0b0d16, 1);
                    renderer.domElement.tabIndex = 0;
                    renderer.domElement.setAttribute("role", "application");
                    renderer.domElement.style.outline = "none";
                    frame.appendChild(renderer.domElement);

                    const scene = new THREE.Scene();
                    scene.background = new THREE.Color(0x0b0d16);

                    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
                    camera.position.set(0, 14, 4);

                    const controls = new OrbitControls(camera, renderer.domElement);
                    controls.enableDamping = true;
                    controls.dampingFactor = 0.08;
                    controls.enablePan = true;
                    controls.minDistance = 0.45;
                    controls.maxDistance = 22;
                    controls.minPolarAngle = 0.01;
                    controls.maxPolarAngle = Math.PI - 0.01;
                    controls.target.set(0, 0, 0);
                    controls.autoRotate = true;
                    controls.autoRotateSpeed = 0.65;
                    controls.enableZoom = true;
                    controls.zoomSpeed = 1.1;
                    controls.panSpeed = 0.85;
                    controls.screenSpacePanning = true;

                    const hemi = new THREE.HemisphereLight(0xffffff, 0x141726, 1.05);
                    scene.add(hemi);

                    const key = new THREE.DirectionalLight(0xffffff, 1.2);
                    key.position.set(6, 12, 6);
                    key.castShadow = true;
                    key.shadow.bias = -0.0004;
                    key.shadow.mapSize.set(1024, 1024);
                    scene.add(key);

                    const fill = new THREE.DirectionalLight(0x7fb8ff, 0.6);
                    fill.position.set(-5, 5, -6);
                    scene.add(fill);

                    const rim = new THREE.DirectionalLight(0xff7fe0, 0.45);
                    rim.position.set(-2, 3, 6);
                    scene.add(rim);

                    const groundMaterial = new THREE.MeshStandardMaterial({
                        color: 0x0f111b,
                        roughness: 0.9,
                        metalness: 0.05,
                    });
                    const ground = new THREE.Mesh(
                        new THREE.CircleGeometry(14, 64),
                        groundMaterial
                    );
                    ground.rotation.x = -Math.PI / 2;
                    ground.position.y = -0.02;
                    ground.receiveShadow = true;
                    scene.add(ground);

                    const gridHelper = new THREE.GridHelper(12, 24, 0x1f2436, 0x141726);
                    gridHelper.visible = false;
                    scene.add(gridHelper);

                    const axesHelper = new THREE.AxesHelper(6);
                    axesHelper.visible = false;
                    scene.add(axesHelper);

                    const status = document.createElement("div");
                    status.className = "model-three-status";
                    frame.appendChild(status);

                    const toolbar = document.createElement("div");
                    toolbar.className = "model-three-toolbar";
                    toolbar.innerHTML = \`
                        <div class="model-three-buttons">
                            <button type="button" class="model-three-button" data-model-action="reset-view">Reset View</button>
                            <button type="button" class="model-three-button" data-model-action="zoom-in">Zoom In</button>
                            <button type="button" class="model-three-button" data-model-action="zoom-out">Zoom Out</button>
                            <button type="button" class="model-three-button" data-model-action="auto-rotate" aria-pressed="true">Pause Spin</button>
                            <button type="button" class="model-three-button" data-model-action="toggle-backdrop">Light Backdrop</button>
                            <button type="button" class="model-three-button" data-model-action="toggle-wireframe" aria-pressed="false">Wireframe</button>
                            <button type="button" class="model-three-button" data-model-action="toggle-grid" aria-pressed="false">Grid</button>
                            <button type="button" class="model-three-button" data-model-action="toggle-axes" aria-pressed="false">Axes</button>
                        </div>
                        <span class="model-three-hint">Use the toolbar to inspect wireframe, grid, and axes. Drag to orbit, scroll or pinch to zoom.</span>
                    \`;
                    frame.appendChild(toolbar);

                    const resetButton = toolbar.querySelector("[data-model-action='reset-view']");
                    const zoomInButton = toolbar.querySelector("[data-model-action='zoom-in']");
                    const zoomOutButton = toolbar.querySelector("[data-model-action='zoom-out']");
                    const autoRotateButton = toolbar.querySelector("[data-model-action='auto-rotate']");
                    const backdropButton = toolbar.querySelector("[data-model-action='toggle-backdrop']");
                    const wireframeButton = toolbar.querySelector("[data-model-action='toggle-wireframe']");
                    const gridButton = toolbar.querySelector("[data-model-action='toggle-grid']");
                    const axesButton = toolbar.querySelector("[data-model-action='toggle-axes']");

                    const clock = new THREE.Clock();
                    let animationId = 0;
                    let mixers = [];
                    let currentRoot = null;
                    let lastFitRadius = 1;
                    const lastFitCenter = new THREE.Vector3();
                    let autoRotateEnabled = true;
                    let autoRotateUserPaused = false;
                    let autoRotateResumeTimeout = 0;
                    let isDarkBackground = true;
                    let wireframeEnabled = false;

                    const resize = () => {
                        const rect = frame.getBoundingClientRect();
                        const width = Math.max(320, rect.width || frame.clientWidth || 640);
                        const height = rect.height || width * 0.65;
                        renderer.setSize(width, height, false);
                        camera.aspect = width / height;
                        camera.updateProjectionMatrix();
                    };

                    const resizeObserver = new ResizeObserver(resize);
                    resizeObserver.observe(frame);
                    resize();

                    const setStatus = (message, tone = "info") => {
                        status.textContent = message ?? "";
                        status.setAttribute("data-tone", tone);
                        status.style.display = message ? "flex" : "none";
                    };

                    const setAutoRotate = (enabled, options = {}) => {
                        const { userToggle = false } = options;
                        if (enabled && autoRotateUserPaused && !userToggle) {
                            return;
                        }
                        autoRotateEnabled = enabled;
                        controls.autoRotate = enabled;
                        controls.update();
                        if (autoRotateButton) {
                            autoRotateButton.textContent = enabled ? "Pause Spin" : "Resume Spin";
                            autoRotateButton.setAttribute("aria-pressed", enabled ? "true" : "false");
                        }
                        if (userToggle) {
                            autoRotateUserPaused = !enabled;
                        }
                    };

                    const scheduleAutoRotateResume = () => {
                        clearTimeout(autoRotateResumeTimeout);
                        if (autoRotateUserPaused) return;
                        autoRotateResumeTimeout = window.setTimeout(() => {
                            if (!autoRotateUserPaused) {
                                setAutoRotate(true);
                            }
                        }, 3600);
                    };

                    const setBackdrop = (useDark) => {
                        isDarkBackground = useDark;
                        const backgroundColor = useDark ? 0x0b0d16 : 0xf2f4f8;
                        scene.background = new THREE.Color(backgroundColor);
                        renderer.setClearColor(backgroundColor, 1);
                        groundMaterial.color.setHex(useDark ? 0x0f111b : 0xd7dbe6);
                        frame.classList.toggle("is-light", !useDark);
                        if (backdropButton) {
                            backdropButton.textContent = useDark ? "Light Backdrop" : "Dark Backdrop";
                        }
                    };

                    const zoomBy = (direction) => {
                        const scale = 1.15;
                        if (direction === "in") {
                            if (typeof controls.dollyIn === "function") {
                                controls.dollyIn(scale);
                            } else {
                                const toTarget = camera.position.clone().sub(controls.target);
                                camera.position.copy(controls.target.clone().add(toTarget.multiplyScalar(1 / scale)));
                            }
                        } else {
                            if (typeof controls.dollyOut === "function") {
                                controls.dollyOut(scale);
                            } else {
                                const toTarget = camera.position.clone().sub(controls.target);
                                camera.position.copy(controls.target.clone().add(toTarget.multiplyScalar(scale)));
                            }
                        }
                        controls.update();
                        setAutoRotate(false);
                        scheduleAutoRotateResume();
                    };

                    const applyWireframe = (root, enabled) => {
                        if (!root) return;
                        root.traverse?.((child) => {
                            if (child.isMesh && child.material) {
                                const material = child.material;
                                if (Array.isArray(material)) {
                                    material.forEach((mat) => {
                                        if (mat && "wireframe" in mat) {
                                            mat.wireframe = enabled;
                                            mat.needsUpdate = true;
                                        }
                                    });
                                } else if ("wireframe" in material) {
                                    material.wireframe = enabled;
                                    material.needsUpdate = true;
                                }
                            }
                        });
                    };

                    const animate = () => {
                        const delta = clock.getDelta();
                        mixers.forEach((mixer) => mixer.update(delta));
                        controls.update();
                        renderer.render(scene, camera);
                        animationId = requestAnimationFrame(animate);
                    };

                    const start = () => {
                        if (!animationId) {
                            clock.getDelta();
                            animationId = requestAnimationFrame(animate);
                        }
                    };

                    const stop = () => {
                        if (animationId) {
                            cancelAnimationFrame(animationId);
                            animationId = 0;
                        }
                    };

                    const clearScene = () => {
                        if (currentRoot) {
                            scene.remove(currentRoot);
                            currentRoot.traverse?.((child) => {
                                if (child.isMesh || child.isPoints || child.isLine) {
                                    child.geometry?.dispose?.();
                                    const material = child.material;
                                    if (Array.isArray(material)) {
                                        material.forEach((mat) => mat?.dispose?.());
                                    } else {
                                        material?.dispose?.();
                                    }
                                }
                            });
                            currentRoot = null;
                        }
                        mixers = [];
                    };

                    const fitCameraToObject = (object) => {
                        const box = new THREE.Box3().setFromObject(object);
                        const size = box.getSize(new THREE.Vector3());
                        const center = box.getCenter(new THREE.Vector3());
                        const maxDim = Math.max(size.x, size.y, size.z);
                        if (!isFinite(maxDim) || maxDim === 0) {
                            return;
                        }
                        const sphere = box.getBoundingSphere(new THREE.Sphere());
                        const radius = Math.max(sphere.radius, maxDim * 0.5);
                        lastFitRadius = radius;
                        lastFitCenter.copy(center);

                        const fov = (camera.fov * Math.PI) / 180;
                        const fitHeightDistance = maxDim / (2 * Math.tan(fov / 2));
                        const fitWidthDistance = fitHeightDistance / camera.aspect;
                        const distance = Math.max(fitHeightDistance, fitWidthDistance, radius * 1.35);
                        const viewDirection = new THREE.Vector3(0.35, 0.6, 1).normalize();
                        const safeDistance = Math.max(distance * 1.35, radius * 2.2, controls.minDistance * 3);
                        const nextPos = center.clone().addScaledVector(viewDirection, safeDistance);
                        camera.position.copy(nextPos);
                        camera.near = Math.max(0.05, radius / 100);
                        camera.far = Math.max(200, radius * 12);
                        camera.updateProjectionMatrix();
                        controls.target.copy(center);
                        controls.minDistance = Math.max(0.35, radius * 0.25);
                        controls.maxDistance = Math.max(safeDistance * 3, radius * 6);
                        controls.update();
                        controls.saveState?.();
                    };

                    const captureSnapshot = () => {
                        if (!fallbackMedia) return;
                        try {
                            const dataUrl = renderer.domElement.toDataURL("image/png");
                            if (dataUrl && dataUrl.startsWith("data:image")) {
                                fallbackMedia.style.backgroundImage = 'url("' + dataUrl + '")';
                                fallbackMedia.setAttribute("data-has-snapshot", "true");
                            }
                        } catch (error) {
                            // ignore tainted canvas errors
                        }
                    };

                    let loadToken = 0;

                    const load = async (source, extHint, label) => {
                        loadToken += 1;
                        const token = loadToken;
                        clearScene();
                        const src = source;
                        const extension = (extHint || inferExtension(src)).toLowerCase();
                        if (!src) {
                            setStatus("Missing model source.", "error");
                            showFallback("Missing model source.");
                            return;
                        }
                        if (!supportedExtensions.includes(extension)) {
                            setStatus("Unsupported model type. Use GLB/GLTF, FBX, OBJ, STL, or PLY.", "error");
                            showFallback("Unsupported model type.");
                            return;
                        }
                        setStatus("Loading " + (label || "model") + "...", "info");
                        hideFallback();
                        try {
                            const loaderFactory = loaderFactories[extension];
                            const loader = await loaderFactory();
                            if (loader && typeof loader.setCrossOrigin === "function") {
                                loader.setCrossOrigin("anonymous");
                            } else if ("crossOrigin" in loader) {
                                loader.crossOrigin = "anonymous";
                            }
                            loader.load(
                                src,
                                (asset) => {
                                    if (token !== loadToken) return;
                                    let root = null;
                                    let animations = [];

                                    if (asset?.scene) {
                                        root = asset.scene;
                                        animations = asset.animations ?? [];
                                    } else if (asset?.isBufferGeometry) {
                                        const geometry = asset;
                                        geometry.computeVertexNormals?.();
                                        geometry.center?.();
                                        const material = new THREE.MeshStandardMaterial({
                                            color: 0xafb9ff,
                                            roughness: 0.42,
                                            metalness: 0.18,
                                        });
                                        root = new THREE.Mesh(geometry, material);
                                    } else if (asset?.isObject3D) {
                                        root = asset;
                                        animations = asset?.animations ?? [];
                                    }

                                    if (!root) {
                                        setStatus("No renderable content found.", "error");
                                        showFallback("No renderable content found.");
                                        return;
                                    }

                                    root.traverse?.((child) => {
                                        if (child.isMesh) {
                                            child.castShadow = true;
                                            child.receiveShadow = true;
                                        }
                                    });

                                    scene.add(root);
                                    currentRoot = root;
                                    mixers = animations.length
                                        ? animations.map((clip) => {
                                              const mixer = new THREE.AnimationMixer(root);
                                              const action = mixer.clipAction(clip);
                                              action.play();
                                              return mixer;
                                          })
                                        : [];
                                    fitCameraToObject(root);
                                    applyWireframe(root, wireframeEnabled);
                                    setAutoRotate(true);
                                    setStatus("", "info");
                                    hideFallback();
                                    requestAnimationFrame(() => captureSnapshot());
                                },
                                (progress) => {
                                    if (token !== loadToken) return;
                                    if (progress?.total) {
                                        const percent = Math.min(100, (progress.loaded / progress.total) * 100);
                                        setStatus("Loading " + (label || "model") + "..." + percent.toFixed(0) + "%", "info");
                                    }
                                },
                                (error) => {
                                    if (token !== loadToken) return;
                                    console.error("Model load failed:", error);
                                    setStatus("Unable to render this asset.", "error");
                                    showFallback("Unable to render this asset.");
                                }
                            );
                        } catch (error) {
                            console.error("Model loader error:", error);
                            setStatus("Unable to render this asset.", "error");
                            showFallback("Unable to render this asset.");
                        }
                    };

                    if (resetButton) {
                        resetButton.addEventListener("click", () => {
                            controls.reset();
                            controls.update();
                            autoRotateUserPaused = false;
                            setAutoRotate(true, { userToggle: true });
                        });
                    }

                    if (zoomInButton) {
                        zoomInButton.addEventListener("click", () => zoomBy("in"));
                    }

                    if (zoomOutButton) {
                        zoomOutButton.addEventListener("click", () => zoomBy("out"));
                    }

                    if (autoRotateButton) {
                        autoRotateButton.addEventListener("click", () => {
                            const next = !autoRotateEnabled;
                            setAutoRotate(next, { userToggle: true });
                        });
                    }

                    if (backdropButton) {
                        backdropButton.addEventListener("click", () => {
                            setBackdrop(!isDarkBackground);
                        });
                    }

                    if (wireframeButton) {
                        wireframeButton.addEventListener("click", () => {
                            wireframeEnabled = !wireframeEnabled;
                            wireframeButton.setAttribute("aria-pressed", wireframeEnabled ? "true" : "false");
                            applyWireframe(currentRoot, wireframeEnabled);
                        });
                    }

                    if (gridButton) {
                        gridButton.addEventListener("click", () => {
                            gridHelper.visible = !gridHelper.visible;
                            gridButton.setAttribute("aria-pressed", gridHelper.visible ? "true" : "false");
                        });
                    }

                    if (axesButton) {
                        axesButton.addEventListener("click", () => {
                            axesHelper.visible = !axesHelper.visible;
                            axesButton.setAttribute("aria-pressed", axesHelper.visible ? "true" : "false");
                        });
                    }

                    setBackdrop(true);
                    setAutoRotate(true);

                    const viewer = {
                        frame,
                        load,
                        setActive: (active) => {
                            if (active) start();
                            else stop();
                        },
                        setStatus,
                        dispose: () => {
                            stop();
                            resizeObserver.disconnect();
                            clearScene();
                            clearTimeout(autoRotateResumeTimeout);
                            controls.dispose();
                            renderer.dispose();
                            frame.removeChild(renderer.domElement);
                            frame.removeChild(status);
                            if (toolbar.parentElement === frame) {
                                frame.removeChild(toolbar);
                            }
                            if (fallback.parentElement === frame) {
                                frame.removeChild(fallback);
                            }
                            frame.classList.remove("has-fallback");
                        },
                    };

                    activeViewers.set(frame, viewer);
                    start();
                    return viewer;
                };

                const ensureViewer = async (frame) => {
                    if (!frame) return null;
                    if (activeViewers.has(frame)) {
                        return activeViewers.get(frame);
                    }
                    return await createViewer(frame);
                };

                const frameElements = Array.from(document.querySelectorAll(".model-three-frame[data-model-src]"));
                frameElements.forEach(async (frame) => {
                    const viewer = await ensureViewer(frame);
                    if (viewer) {
                        viewer.load(
                            frame.getAttribute("data-model-src"),
                            frame.getAttribute("data-model-ext"),
                            frame.getAttribute("data-model-name")
                        );
                    }
                });

                const modalElement = document.getElementById("admissions-model-modal");
                const modalFrame = document.getElementById("admissions-model-modal-viewer");
                const modalCaption = document.getElementById("admissions-model-modal-caption");

                const openModelModal = async (src, ext, label) => {
                    if (!modalElement || !modalFrame) return;
                    modalElement.classList.add("active");
                    if (modalCaption) {
                        modalCaption.textContent = label || "3D model preview";
                    }
                    const viewer = await ensureViewer(modalFrame);
                    if (viewer) {
                        viewer.load(src, ext, label);
                        viewer.setActive(true);
                    }
                };

                const closeModelModal = () => {
                    if (!modalElement || !modalFrame) return;
                    modalElement.classList.remove("active");
                    const viewer = activeViewers.get(modalFrame);
                    viewer?.setActive(false);
                };

                if (modalElement) {
                    modalElement.querySelector(".modal-backdrop")?.addEventListener("click", closeModelModal);
                    modalElement.querySelector(".modal-close")?.addEventListener("click", closeModelModal);
                    document.addEventListener("keydown", (event) => {
                        if (event.key === "Escape" && modalElement.classList.contains("active")) {
                            closeModelModal();
                        }
                    });
                }

                document.querySelectorAll("[data-model-open]").forEach((button) => {
                    button.addEventListener("click", () => {
                        const src = button.getAttribute("data-model-src");
                        const ext = button.getAttribute("data-model-ext");
                        const label = button.getAttribute("data-model-alt");
                        if (!src) return;
                        openModelModal(src, ext, label);
                    });
                });
            });
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body: `${hero}${summarySection}${questionnaireSection}${portfolioSection}${codingSection}${modelingSection}${generalSection}${reviewSection}${modal}${script}`,
        })
    );
}

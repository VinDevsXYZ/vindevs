import type { Request, Response } from "express";
import {
    renderInputField,
    renderPage,
    renderSelectField,
    renderTextareaField,
} from "@utils/render";
import { buildSessionUser, resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { fetchUserProfile } from "@/services/secondProfileService";
import {
    DECORATION_CATALOG,
    PORTFOLIO_ASSET_LIBRARY,
} from "@/services/ExperienceService";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import { resolveSubmissionMute } from "@/services/SubmissionMuteService";
import { resolvePremiumState } from "@/services/PremiumService";
import { renderProfileNavigation } from "@/utils/profileShell";
import { PORTFOLIO_CUSTOM_RENDERER_SOURCE } from "@utils/portfolioCustomLayout";
import {
    FREE_PORTFOLIO_LIMITS,
    PREMIUM_PORTFOLIO_LIMITS,
} from "@/services/PremiumCatalogService";

const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const getAuthenticatedMarkup =(options: { premiumActive?: boolean } = {}) => {
    const portfolioLimits = options.premiumActive
        ? PREMIUM_PORTFOLIO_LIMITS
        : FREE_PORTFOLIO_LIMITS;
    const premiumLimitNote = options.premiumActive
        ? `Premium limits active: ${portfolioLimits.media} media items, ${portfolioLimits.links} links, and ${portfolioLimits.customNodes} custom blocks.`
        : `Free limit: ${portfolioLimits.media} media items, ${portfolioLimits.links} links, and ${portfolioLimits.customNodes} custom blocks. Premium doubles these limits.`;
    const premiumPortfolioPrompt = options.premiumActive
        ? ""
        : `<div class="portfolio-editor-premium">
              <p><strong>What Premium adds:</strong> 24 media items, 20 links, 80 custom blocks, and video hosted on VinDevs.</p>
              <a href="/premium">Compare Premium</a>
          </div>`;

    return `
    <div class="section-group portfolio-editor-content">
        <header class="portfolio-editor-heading">
            <div class="portfolio-editor-intro">
                <h1>Build your portfolio</h1>
                <p>
                    Make a page that shows what you build and how people can hire you.
                </p>
            </div>
            <div class="portfolio-editor-status">
                <div class="portfolio-editor-status-bar">
                    <div class="status-pill" id="portfolio-status-badge" data-status="Draft">Draft</div>
                    <button type="button" class="ghost-button" id="portfolio-updates-open">Update log</button>
                </div>
                <p class="status-caption" id="portfolio-status-description">
                    Your draft is private. Staff review it before it goes public.
                </p>
                <div class="share-group" id="portfolio-share-group" style="display:none;">
                    <div class="share-buttons">
                        <button type="button" class="ghost-button" id="portfolio-share-copy" data-link="">Copy public link</button>
                        <button type="button" class="ghost-button" id="portfolio-preview-copy" data-link="">Copy private preview</button>
                        <button type="button" class="ghost-button" id="portfolio-share-native" data-link="">Share link</button>
                    </div>
                </div>
            </div>
        </header>
        ${premiumPortfolioPrompt}
        <section class="portfolio-builder-choice" id="portfolio-builder-choice" aria-labelledby="portfolio-builder-choice-title">
            <div class="portfolio-builder-choice__copy">
                <h2 id="portfolio-builder-choice-title">Choose how to start</h2>
                <p>Start with the guided questions if this is your first portfolio. You can change your draft and preview it before you send it for review.</p>
            </div>
            <div class="portfolio-builder-choice__options">
                <button type="button" class="portfolio-builder-choice-card" data-builder-mode="custom" data-builder-template="blank-custom">
                    <span class="choice-logo choice-logo--framer" aria-hidden="true"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M5 3h14v6h-7l7 6h-7v6l-7-6V3Zm7 6H5l7 6V9Z"/></svg></span>
                    <strong>Start with a blank page</strong>
                    <span>Build your own layout with text, pictures, and extra pages.</span>
                </button>
                <button type="button" class="portfolio-builder-choice-card" data-builder-mode="custom" data-builder-template="service-custom">
                    <span class="choice-logo choice-logo--framer" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 6h16v12H4zM7 10h8M7 14h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>
                    <strong>Show what you offer</strong>
                    <span>Start with space for your services, work samples, and contact details.</span>
                </button>
                <button type="button" class="portfolio-builder-choice-card" data-builder-mode="custom" data-builder-template="case-study-custom">
                    <span class="choice-logo choice-logo--framer" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 4h12v16H6zM9 8h6M9 12h6M9 16h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>
                    <strong>Show how you built a project</strong>
                    <span>Tell people what you made, how you made it, and how it turned out.</span>
                </button>
                <button type="button" class="portfolio-builder-choice-card" data-builder-mode="classic" data-builder-template="interview">
                    <span class="choice-logo choice-logo--question" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9.7 9.4c.2-1.3 1.2-2.2 2.5-2.2 1.4 0 2.4 1 2.4 2.2 0 1.9-2.4 1.9-2.4 3.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16.4" r="1" fill="currentColor"/></svg></span>
                    <strong>Answer guided questions</strong>
                    <span>Tell us about your skills and past work. We’ll turn your answers into a draft.</span>
                </button>
                <button type="button" class="portfolio-builder-choice-card" data-builder-mode="classic" data-builder-template="manual-classic">
                    <span class="choice-logo choice-logo--question" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="5.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><rect x="4" y="13.5" width="16" height="5.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 7.75h6M7 16.25h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>
                    <strong>Fill in a form</strong>
                    <span>Add your name, skills, work samples, and links in one form.</span>
                </button>
                <button type="button" class="portfolio-builder-choice-card portfolio-builder-choice-card--import" data-builder-import>
                    <span class="choice-logo choice-logo--import" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 12h9.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="m10 8 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.5 5H18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span>
                    <strong>Use a portfolio you already have</strong>
                    <span>Paste the link to your site, then check the details we bring over.</span>
                </button>
            </div>
        </section>
        <section class="portfolio-builder-switcher" id="portfolio-builder-switcher" hidden>
            <div>
                <span class="subtle">Creation method</span>
                <h2>Change how you are building</h2>
            </div>
            <div class="portfolio-builder-tabs" role="tablist" aria-label="Portfolio creation method">
                <button type="button" data-builder-start>Start options</button>
                <button type="button" data-builder-mode="classic">Interview</button>
                <button type="button" data-builder-mode="custom">Custom canvas</button>
                <button type="button" data-builder-import>Import</button>
            </div>
        </section>
        <section class="portfolio-builder-mode" id="portfolio-classic-builder" data-builder-mode-panel="classic" hidden>
        <div class="builder-grid">
            <form id="portfolio-form" class="builder-form" autocomplete="off">
            <section class="builder-card portfolio-questionnaire-card">
                <header class="builder-card-header">
                    <span class="portfolio-interview-kicker">Guided setup</span>
                    <h2>Portfolio interview</h2>
                    <p>Answer these like a short client intro. VinDevs fills the classic portfolio below, and every generated field stays editable before review.</p>
                </header>
                <div class="sell-wizard portfolio-interview-wizard" id="portfolio-interview-wizard">
                    <div class="sell-wizard-topbar">
                        <span class="wiz-eyebrow">Interview</span>
                        <div class="sell-wizard-progress" aria-hidden="true">
                            <span class="sell-wizard-progress__fill" id="interviewProgress"></span>
                        </div>
                        <span class="sell-wizard-count" id="interviewCount">1 / 8</span>
                    </div>
                    <div class="sell-wizard-stage" id="interviewStage">
                        <section class="wiz-step is-active" data-step="0" data-question-step="0" data-question-label="Start with your name.">
                            <p class="wiz-question" role="heading" aria-level="3">What is your name?</p>
                            <p class="wiz-help">Your studio name, or your own. Clients see this before anything else.</p>
                            <input class="wiz-field" id="portfolio-interview-name" name="interviewName" maxlength="120" autocomplete="off" placeholder="Vexon Studio, Mira Builds, NovaWorks" />
                        </section>
                        <section class="wiz-step" data-step="1" data-question-step="1" data-question-label="List the skills buyers should search for." hidden>
                            <p class="wiz-question" role="heading" aria-level="3">What are your skills?</p>
                            <p class="wiz-help">Separate them with commas. They become your skill tags and how clients find you in search.</p>
                            <input class="wiz-field" id="portfolio-interview-skills" name="interviewSkills" maxlength="180" autocomplete="off" placeholder="UI design, scripting, lighting, Blender" />
                        </section>
                        <section class="wiz-step" data-step="2" data-question-step="2" data-question-label="Say how you usually charge." hidden>
                            <p class="wiz-question" role="heading" aria-level="3">How much do you charge?</p>
                            <p class="wiz-help">However you actually price work: hourly, fixed quotes, or rev-share.</p>
                            <input class="wiz-field" id="portfolio-budget-style" name="budgetStyle" maxlength="140" autocomplete="off" placeholder="Fixed quote after scope, $35/hr, 15% rev share" />
                        </section>
                        <section class="wiz-step" data-step="3" data-question-step="3" data-question-label="Add your experience timeline." hidden>
                            <p class="wiz-question" role="heading" aria-level="3">How long have you worked in these skills?</p>
                            <p class="wiz-help">Time in the craft, not time on VinDevs.</p>
                            <input class="wiz-field" id="portfolio-experience-length" name="experienceLength" maxlength="80" autocomplete="off" placeholder="2 years, 8 months, since 2023" />
                        </section>
                        <section class="wiz-step" data-step="4" data-question-step="4" data-question-label="Describe the work you want more of." hidden>
                            <p class="wiz-question" role="heading" aria-level="3">What do you mostly build?</p>
                            <p class="wiz-help">The work you want more of.</p>
                            <input class="wiz-field" id="portfolio-main-work" name="mainWork" maxlength="140" autocomplete="off" placeholder="Roblox UI systems and gamepasses" />
                        </section>
                        <section class="wiz-step" data-step="5" data-question-step="5" data-question-label="Put the strongest proof first." hidden>
                            <p class="wiz-question" role="heading" aria-level="3">What proof should clients notice first?</p>
                            <p class="wiz-help">Whatever is most concrete: shipped games, player counts, named clients.</p>
                            <input class="wiz-field" id="portfolio-best-proof" name="bestProof" maxlength="180" autocomplete="off" placeholder="14 released commissions, 4.8 moon rating" />
                        </section>
                        <section class="wiz-step" data-step="6" data-question-step="6" data-question-label="Name your best-fit clients." hidden>
                            <p class="wiz-question" role="heading" aria-level="3">Who do you usually help?</p>
                            <p class="wiz-help">The clients you fit best.</p>
                            <input class="wiz-field" id="portfolio-client-type" name="clientType" maxlength="140" autocomplete="off" placeholder="Simulator teams, small studios, solo founders" />
                        </section>
                        <section class="wiz-step" data-step="7" data-question-step="7" data-question-label="Tell buyers what you want them to remember." hidden>
                            <p class="wiz-question" role="heading" aria-level="3">Tell us about yourself</p>
                            <p class="wiz-help">Share your style, what clients can expect, and why your work is worth trusting.</p>
                            <textarea class="wiz-field wiz-field--area" id="portfolio-interview-about" name="interviewAbout" rows="5" maxlength="700" placeholder="A few lines on your style and what makes your work worth trusting."></textarea>
                        </section>
                    </div>
                    <footer class="sell-wizard-nav">
                        <button type="button" class="wiz-nav-btn wiz-nav-btn--ghost" id="interviewBack" hidden>Back</button>
                        <div class="sell-wizard-dots" id="interviewDots" aria-hidden="true"></div>
                        <button type="button" class="wiz-nav-btn wiz-nav-btn--primary" id="interviewNext">Continue</button>
                        <button type="button" class="wiz-nav-btn wiz-nav-btn--primary" id="interviewDone" hidden>Review portfolio</button>
                    </footer>
                </div>
                <p class="subtle">The interview writes the first draft only. Add gallery proof, links, and contact details before sending it to review.</p>
            </section>
            <section class="builder-card importer-panel importer-panel-priority" id="portfolio-importer-top">
                <header class="builder-card-header">
                    <h2><span class="section-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M4 12h15M13.5 6.5 19 12l-5.5 5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span> Portfolio importer <span class="badge">Beta</span></h2>
                    <p>Import your existing site, review what was mapped, and publish after staff approval.</p>
                </header>
                <div class="importer-priority-grid">
                    <div class="form-field">
                        <label for="portfolio-import-url">Website URL</label>
                        <div class="host-input-row">
                            <input type="url" id="portfolio-import-url" placeholder="https://yourname.carrd.co" />
                            <button type="button" class="apply-button" id="portfolio-import-button">Import</button>
                        </div>
                        <small>
                            No payment is required to import. After approval, imported portfolios publish after the $2.99/month importer activation.
                        </small>
                    </div>
                    <div class="importer-priority-notes">
                        <strong>What gets mapped automatically</strong>
                        <ul>
                            <li>Hero headline, tagline, and about copy.</li>
                            <li>Detected media blocks and external links.</li>
                            <li>Source reference link for moderation traceability.</li>
                        </ul>
                    </div>
                </div>
                <p class="media-upload-status" id="portfolio-import-status" style="display:none;"></p>
                <div class="importer-preview" id="portfolio-import-preview" style="display:none;"></div>
            </section>
            <section class="builder-card">
                <header class="builder-card-header">
                    <h2><span class="section-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span> Identity</h2>
                    <p>Name your portfolio and write a short "about you."</p>
                </header>
                ${renderInputField({
                    id: "portfolio-title",
                    name: "title",
                    label: "Portfolio name",
                    placeholder: "Studio name or your name",
                    maxLength: 120,
                    required: true,
                })}
                ${renderInputField({
                    id: "portfolio-tagline",
                    name: "tagline",
                    label: "Tagline",
                    placeholder: "Example: Roblox builds and lighting",
                    maxLength: 140,
                })}
                ${renderTextareaField({
                    id: "portfolio-bio",
                    name: "bio",
                    label: "About you",
                    rows: 6,
                    maxLength: 2000,
                    placeholder: "Say what you do, who you help, and what you are proud of.",
                    hint: "Keep it short. A few clear lines are enough. Formatting: **bold**, *italic*, headings, lists, and `inline code`.",
                })}
                <div class="template-toolbar" id="portfolio-bio-toolbar">
                    <span class="subtle">Templates:</span>
                    <button type="button" class="ghost-button" data-template="overview">Creator overview</button>
                    <button type="button" class="ghost-button" data-template="highlights">Project highlights</button>
                </div>
            </section>
            <section class="builder-card">
                <header class="builder-card-header">
                    <h2>Skills and tools</h2>
                    <p>Tell people what you build and the tools you use.</p>
                </header>
                <div class="form-field">
                    <label>Focus areas</label>
                    <div class="tag-editor">
                        <div class="tag-chip-container u-row-8" id="focus-list" aria-live="polite"></div>
                        <input type="text" id="focus-input" placeholder="Add a focus area and press Enter (max 6)" />
                    </div>
                    <small>Examples: UI, combat, building, scripting.</small>
                </div>
                <div class="form-field">
                    <label>Primary Tools</label>
                    <div class="tag-editor">
                        <div class="tag-chip-container u-row-8" id="tool-list" aria-live="polite"></div>
                        <input type="text" id="tool-input" placeholder="Add tools (max 8)" />
                    </div>
                    <small>Examples: Roblox Studio, Blender, Photoshop.</small>
                </div>
                ${renderSelectField({
                    id: "portfolio-availability",
                    name: "availability",
                    label: "Availability",
                    dataSelectPanel: true,
                    options: [
                        { value: "", label: "Select availability" },
                        { value: "Open to new projects", label: "Open to new projects" },
                        { value: "Limited slots", label: "Limited slots" },
                        { value: "Booking for next month", label: "Booking for next month" },
                        { value: "Currently booked", label: "Currently booked" },
                    ],
                })}
                ${renderInputField({
                    id: "portfolio-rate",
                    name: "rateCard",
                    label: "Rate (optional)",
                    placeholder: "Example: $35/hr or 15% rev share",
                    maxLength: 160,
                })}
            </section>
            <section class="builder-card">
                <header class="builder-card-header">
                    <h2><span class="section-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><rect x="4" y="5" width="16" height="14" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M7 16l4-4 3 3 2-2 3 3M8 9h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span> Gallery</h2>
                    <p>Add your best images, videos, audio, 3D models, or docs. Everything should be understandable at a glance.</p>
                </header>
                <div class="media-builder">
                <div class="media-inputs">
                    <input type="url" id="media-url" placeholder="https://cdn..." />
                    <select id="media-type" data-select-panel>
                        <option value="IMAGE">Image</option>
                        <option value="VIDEO">Video</option>
                        <option value="AUDIO">Audio (MP3)</option>
                        <option value="MODEL">3D Model</option>
                        <option value="DOCUMENT">Document</option>
                    </select>
                        <input type="text" id="media-caption" placeholder="Caption (optional)" maxlength="200" />
                        <button type="button" class="ghost-button" id="media-add">Add to gallery</button>
                    </div>
                    <div class="media-upload" id="media-upload" style="display:none;">
                        <input type="file" id="media-model-file" accept=".glb,.gltf,.fbx,.obj,.mtl,.bin,.stl,.ply" hidden />
                        <div class="media-upload-row u-stack-10">
                            <button type="button" class="ghost-button" id="media-upload-trigger">Import local model</button>
                            <small>Host models on VinDevs to bypass Discord CORS limits. Supported: .glb, .gltf, .fbx, .obj, .stl, .ply, .bin, .mtl.</small>
                        </div>
                        <p class="media-upload-status" id="media-upload-status" style="display:none;"></p>
                    </div>
                    <div class="media-upload" id="document-upload" style="display:none;">
                        <input type="file" id="media-document-file" accept=".pdf,.doc,.docx,.ppt,.pptx,.txt,.rtf,.zip" hidden />
                        <div class="media-upload-row u-stack-10">
                            <button type="button" class="ghost-button" id="document-upload-trigger">Upload document</button>
                            <small>Supported: PDF, DOC/DOCX, PPT/PPTX, TXT, RTF, ZIP. Files are stored privately and surfaced on review.</small>
                        </div>
                        <p class="media-upload-status" id="document-upload-status" style="display:none;"></p>
                    </div>
                    <div class="media-upload" id="audio-upload" style="display:none;">
                        <input type="file" id="media-audio-file" accept=".mp3,.wav,.ogg,.m4a,.aac,.flac,audio/*" hidden />
                        <div class="media-upload-row u-stack-10">
                            <button type="button" class="ghost-button" id="audio-upload-trigger">Upload audio</button>
                            <small>Supported: MP3, WAV, OGG, M4A, AAC, FLAC. Audio previews can be played directly in portfolio view.</small>
                        </div>
                        <p class="media-upload-status" id="audio-upload-status" style="display:none;"></p>
                    </div>
                    <div class="media-list" id="media-list"></div>
                    <small>You can add up to ${portfolioLimits.media} items. ${premiumLimitNote} Drag to reorder, pin a featured item, and keep captions outcome-focused.</small>
                </div>
            </section>
            <section class="builder-card">
                <header class="builder-card-header">
                    <h2>External links</h2>
                    <p>Link to extra proof like case studies or boards.</p>
                </header>
                <div class="link-builder">
                    <div class="link-inputs">
                        <input type="text" id="link-label" placeholder="Label (e.g., Behance)" maxlength="60" />
                        <input type="url" id="link-url" placeholder="https://..." />
                        <button type="button" class="ghost-button" id="link-add">Attach link</button>
                    </div>
                    <div class="link-list" id="link-list"></div>
                </div>
            </section>
            <section class="builder-card">
                <header class="builder-card-header">
                    <h2><span class="section-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none"><rect x="4" y="6" width="16" height="12" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="m5 8 7 5 7-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span> Contact</h2>
                    <p>Tell people how to reach you. Add a highlight if you have one.</p>
                </header>
                ${renderInputField({
                    id: "portfolio-contact",
                    name: "contactEmail",
                    label: "Contact email",
                    type: "email",
                    placeholder: "team@vindevs.gg",
                    maxLength: 180,
                })}
                ${renderInputField({
                    id: "portfolio-highlight",
                    name: "highlightVideoUrl",
                    label: "Highlight video (optional)",
                    type: "url",
                    placeholder: "https://youtu.be/...",
                })}
                <details class="builder-details">
                    <summary>Advanced options (optional)</summary>
                    ${renderInputField({
                        id: "portfolio-domain",
                        name: "customDomainIntent",
                        label: "Custom domain wish list",
                        placeholder: "Example: studio.vindevs.gg",
                        maxLength: 120,
                        hint: "Premium creators can connect a domain later. Add your idea now.",
                    })}
                    <label class="toggle-field">
                        <input type="checkbox" id="portfolio-auto-attach" name="autoAttach" />
                        <span>Auto-attach this portfolio to skill applications and hiring requests.</span>
                    </label>
                    <div class="form-field">
                        <label for="portfolio-decoration">Style overlay</label>
                        <select id="portfolio-decoration" name="decorationId" data-select-panel>
                            <option value="">Standard</option>
                        </select>
                        <small id="portfolio-decoration-hint">Unlocked style overlays from your VinTokens shop appear here.</small>
                    </div>
                </details>
            </section>
            <section class="builder-card">
                <header class="builder-card-header">
                    <h2>Send for review</h2>
                    <p>Send it for staff review. We check for safety and clarity.</p>
                </header>
                <label class="toggle-field">
                    <input type="checkbox" id="portfolio-tos" name="tosAccepted" required />
                    <span>
                        I confirm this portfolio is original work and agree to the
                        <a href="/portfolios/terms" target="_blank" rel="noopener">Portfolio Terms</a>.
                    </span>
                </label>
                <p class="subtle">First-time submissions earn Vinyls.</p>
                <div class="form-actions">
                    <button type="submit" class="apply-button">Save & submit for review</button>
                    <button type="button" class="ghost-button" id="portfolio-save-draft">Save draft on this device</button>
                </div>
                <p id="portfolio-submit-status" class="form-status" style="display:none;"></p>
            </section>
        </form>
        <aside class="builder-preview" id="portfolio-preview">
            <header class="preview-header">
                <h2>Portfolio preview</h2>
                <div class="preview-mode-tabs" role="tablist" aria-label="Preview mode">
                    <button type="button" class="preview-mode-tab is-active" role="tab" aria-selected="true" data-preview-mode="draft">Draft mock</button>
                    <button type="button" class="preview-mode-tab" role="tab" aria-selected="false" data-preview-mode="live" disabled>Live page</button>
                    <button type="button" class="ghost-button preview-refresh" id="portfolio-preview-refresh" data-preview-refresh disabled data-vd-tip="Refresh live preview">Refresh</button>
                </div>
            </header>
            <div class="preview-live-frame-wrap" data-preview-frame-wrap hidden>
                <iframe class="preview-live-frame" id="portfolio-preview-frame" title="Live portfolio preview" loading="lazy" referrerpolicy="no-referrer"></iframe>
                <p class="preview-live-frame-hint" data-preview-frame-hint>Save your draft to render this exactly as visitors will see it.</p>
            </div>
            <div class="preview-draft-stack" data-preview-draft>
            <section class="preview-hero">
                <div class="preview-hero-kicker">
                    <span class="preview-hero-chip">Creator story</span>
                    <span class="preview-hero-chip muted">Draft preview</span>
                </div>
                <h2 id="preview-title">Untitled Portfolio</h2>
                <p id="preview-tagline">Set a tagline that sums up your craft in one confident sentence.</p>
                <div class="preview-meta">
                    <span id="preview-availability">Availability: -</span>
                    <span id="preview-rate">Rates: -</span>
                </div>
                <div class="preview-story-strip">
                    <article class="preview-story-card">
                        <span>Showcase</span>
                        <strong id="preview-story-media-count">0 pieces</strong>
                    </article>
                    <article class="preview-story-card">
                        <span>Focus</span>
                        <strong id="preview-story-focus-count">0 signals</strong>
                    </article>
                    <article class="preview-story-card">
                        <span>Proof</span>
                        <strong id="preview-story-proof-count">0 links</strong>
                    </article>
                </div>
                <div class="preview-showcase-shell" id="preview-showcase-shell" style="display:none;">
                    <button
                        type="button"
                        class="preview-carousel-control"
                        id="preview-gallery-prev"
                        aria-label="Show previous portfolio media"
                    >
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                    <div class="preview-hero-media" id="preview-featured-media" style="display:none;"></div>
                    <button
                        type="button"
                        class="preview-carousel-control"
                        id="preview-gallery-next"
                        aria-label="Show next portfolio media"
                    >
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                </div>
            </section>
            <div class="preview-body">
                <section class="preview-section">
                    <h3>About</h3>
                    <div id="preview-bio" class="markdown-body preview-markdown">
                        <p>Start writing your hero story, highlight flagship projects, and include measurable wins.</p>
                    </div>
                </section>
                <section class="preview-section" id="preview-focus-section" style="display:none;">
                    <h3>Focus areas</h3>
                    <div class="preview-chip-row" id="preview-focus-list"></div>
                </section>
                <section class="preview-section" id="preview-tools-section" style="display:none;">
                    <h3>Toolchain</h3>
                    <div class="preview-chip-row" id="preview-tool-list"></div>
                </section>
                <section class="preview-section" id="preview-gallery-section" style="display:none;">
                    <div class="preview-section-head">
                        <h3>Media gallery</h3>
                        <span id="preview-gallery-progress">0 / 0</span>
                    </div>
                    <div class="preview-gallery" id="preview-gallery"></div>
                </section>
                <section class="preview-section" id="preview-links-section" style="display:none;">
                    <h3>External links</h3>
                    <ul class="preview-links" id="preview-links"></ul>
                </section>
                <section class="preview-section" id="preview-contact-section" style="display:none;">
                    <h3>Contact</h3>
                    <p id="preview-contact">Set your preferred contact email so clients know how to reach you.</p>
                </section>
                <section class="preview-section" id="preview-highlight-section" style="display:none;">
                    <h3>Highlight video</h3>
                    <a id="preview-highlight-link" href="#" target="_blank" rel="noopener" class="preview-highlight-card">
                        Open your portfolio video
                    </a>
                </section>
            </div>
            </div>
        </aside>
    </div>
    </section>
    <section class="portfolio-builder-mode portfolio-custom-builder" id="portfolio-custom-builder" data-builder-mode-panel="custom" hidden>
        <div class="custom-builder-shell">
            <aside class="custom-builder-sidebar custom-builder-sidebar--left" aria-label="Custom portfolio panels">
                <div class="custom-dock-tabs" role="tablist">
                    <button type="button" role="tab" data-custom-dock-tab="design" class="is-active">Design</button>
                    <button type="button" role="tab" data-custom-dock-tab="assets">Assets</button>
                    <button type="button" role="tab" data-custom-dock-tab="layers">Layers</button>
                    <button type="button" class="custom-dock-hide" data-custom-collapse="left" aria-label="Hide panel" data-vd-tip="Hide panel"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
                </div>
                <div class="custom-dock-panel" data-custom-dock-panel="design">
                    <div class="custom-dock-head">
                        <span>Design Packs</span>
                        <small>Pick a full themed look, fonts, colors, layout, and a matching asset kit.</small>
                    </div>
                    <div class="custom-pack-gallery" id="custom-pack-gallery"></div>
                </div>
                <div class="custom-dock-panel" data-custom-dock-panel="assets" hidden>
                    <div class="custom-dock-head">
                        <span>Asset Kit</span>
                        <small id="custom-asset-kit-name">Pick a Design Pack to unlock its assets.</small>
                    </div>
                    <div class="custom-asset-palette" id="custom-asset-palette"></div>
                    <p class="custom-asset-empty" id="custom-asset-empty">No active pack yet. Open the Design tab and apply a pack.</p>
                </div>
                <div class="custom-dock-panel" data-custom-dock-panel="layers" hidden>
                    <div class="custom-dock-head">
                        <span>Layers</span>
                        <div class="custom-panel-actions">
                            <button type="button" class="ghost-button" data-builder-start>Start</button>
                            <button type="button" class="ghost-button" id="custom-clear-canvas">Clear</button>
                        </div>
                    </div>
                    <div class="custom-layer-list" id="custom-layer-list"></div>
                    <div class="custom-builder-help">
                        <strong>Drop files anywhere on the canvas.</strong>
                        <p>Images become visual blocks. Hold Space and drag to pan. Right-click to open the selection panel.</p>
                    </div>
                </div>
            </aside>
            <div class="custom-builder-stage">
                <div class="custom-builder-toolbar" aria-label="Custom portfolio tools">
                    <button type="button" data-builder-start class="custom-toolbar-start"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM8 9h8M8 13h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Start</span></button>
                    <button type="button" data-custom-app-menu><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Menu</span></button>
                    <button type="button" data-custom-collapse="left"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Layers</span></button>
                    <button type="button" data-custom-collapse="right"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Props</span></button>
                    <button type="button" data-custom-tool="select" class="is-active" data-vd-tip="Mouse tool (V)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4l10 16 1.5-7.5L21 9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Mouse</span></button>
                    <div class="custom-zoom-control" aria-label="Canvas zoom">
                        <button type="button" data-custom-zoom="out" aria-label="Zoom canvas out"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
                        <span id="custom-zoom-label" data-vd-tip="Click to reset zoom to 100%">72%</span>
                        <button type="button" data-custom-zoom="in" aria-label="Zoom canvas in"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
                    </div>
                    <button type="button" class="custom-toolbar-theme" data-custom-theme-toggle aria-label="Toggle builder light or dark mode" data-vd-tip="Toggle light / dark workspace">
                        <svg class="custom-theme-icon-dark" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
                        <svg class="custom-theme-icon-light" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
                        <span>Theme</span>
                    </button>
                    <button type="button" data-custom-add="hero"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v12H4zM7 10h6M7 14h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Hero</span></button>
                    <button type="button" data-custom-add="text"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14M8 6v12M16 6v12M7 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Text</span></button>
                    <button type="button" data-custom-add="image"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 16l4-4 3 3 2-2 3 3M8 9h.01" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Image</span></button>
                    <button type="button" data-custom-add="model"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Model</span></button>
                    <button type="button" data-custom-add="card"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="6" width="16" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7 10h7M7 14h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Card</span></button>
                    <button type="button" data-custom-add="stats"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18V9M12 18V5M18 18v-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Stats</span></button>
                    <button type="button" data-custom-add="quote"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7H5v5h4v5M19 7h-4v5h4v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Quote</span></button>
                    <button type="button" data-custom-add="gallery"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h6v6H5zM13 5h6v6h-6zM5 13h6v6H5zM13 13h6v6h-6z" fill="none" stroke="currentColor" stroke-width="1.8"/></svg><span>Gallery</span></button>
                    <button type="button" data-custom-add="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="8" width="16" height="8" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 12h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Button</span></button>
                    <button type="button" data-custom-add="divider"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Divider</span></button>
                    <button type="button" data-custom-add="page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h9l3 3v13H6zM15 4v4h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Page</span></button>
                    <button type="button" data-custom-add="menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Menu</span></button>
                    <button type="button" data-custom-add="color"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4c4 0 7 2.8 7 6.2 0 2.2-1.4 3.5-3.2 3.5h-1.1c-.9 0-1.5.7-1.5 1.5 0 .5.2.9.4 1.2.5.8-.1 1.6-1.1 1.6H12c-4 0-7-3.1-7-7S8 4 12 4z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 10h.01M11 8h.01M14 8.5h.01M16 11h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>Color</span></button>
                    <button type="button" data-custom-add="slider"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 17h16M8 4v6M16 14v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Slider</span></button>
                    <button type="button" data-custom-add="assets"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16v11H4zM8 8V5h8v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Assets</span></button>
                    <button type="button" data-custom-add="marketplace"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9h12l-1 10H7zM8 9a4 4 0 0 1 8 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Market</span></button>
                    <button type="button" data-custom-add="contact"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14v12H5zM5 7l7 6 7-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Contact</span></button>
                    <button type="button" data-custom-add="tags"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7v6l7 7 8-8-7-7H6a2 2 0 0 0-2 2zM8 8h.01" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Tags</span></button>
                    <button type="button" data-custom-play><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><span>Play Test</span></button>
                    <button type="button" data-custom-sync><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3v4h-4M7 21v-4h4M17 7a6 6 0 0 0-10 2M7 17a6 6 0 0 0 10-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Sync</span></button>
                    <button type="button" data-custom-submit class="custom-toolbar-primary"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 9l5-5 5 5M5 19h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Publish</span></button>
                </div>
                <div class="custom-canvas-frame">
                    <div class="custom-canvas" id="custom-canvas" tabindex="0" aria-label="Custom portfolio canvas">
                        <div class="custom-canvas-grid" aria-hidden="true"></div>
                        <div class="custom-drop-hint" id="custom-drop-hint">
                            <strong>Drop images or models here</strong>
                            <span>Drag blocks, right-click them, and build a freeform portfolio layout.</span>
                        </div>
                    </div>
                </div>
                <input type="file" id="custom-model-file" accept=".glb,.gltf,.fbx,.obj,.mtl,.bin,.stl,.ply" hidden />
                <p class="media-upload-status" id="custom-builder-status" style="display:none;"></p>
            </div>
            <aside class="custom-builder-sidebar custom-builder-sidebar--right" aria-label="Custom portfolio properties">
                <div class="custom-builder-panel-head">
                    <span>Properties</span>
                    <button type="button" class="ghost-button" data-custom-collapse="right">Hide</button>
                </div>
                <div class="custom-thumbnail-panel">
                    <label for="portfolio-thumbnail-url">
                        <span>Portfolio Thumbnail</span>
                        <input type="url" id="portfolio-thumbnail-url" placeholder="https://..." />
                    </label>
                    <div class="custom-thumbnail-preview" id="portfolio-thumbnail-preview">
                        <span>No thumbnail set</span>
                    </div>
                    <div class="custom-prop-actions u-row-8">
                        <button type="button" class="ghost-button" id="portfolio-thumbnail-use-selected">Use Selected Media</button>
                        <button type="button" class="ghost-button" id="portfolio-thumbnail-clear">Clear</button>
                    </div>
                    <small>This appears on portfolio cards and shares. It is not placed inside the canvas.</small>
                </div>
                <div class="custom-property-empty" id="custom-property-empty">
                    Select a component to edit its copy, media URL, size, and layer.
                </div>
                <div class="custom-property-panel" id="custom-property-panel" hidden>
                    <label>
                        <span>Label</span>
                        <input type="text" id="custom-prop-label" maxlength="80" />
                    </label>
                    <label>
                        <span>Content</span>
                        <textarea id="custom-prop-content" rows="5" maxlength="800"></textarea>
                    </label>
                    <label>
                        <span>Media URL</span>
                        <input type="url" id="custom-prop-url" placeholder="https://..." />
                    </label>
                    <div class="custom-prop-grid custom-prop-grid-wide">
                        <label>
                            <span>Font</span>
                            <select id="custom-prop-font">
                                <option value="">Default</option>
                                <option value="display">Display</option>
                                <option value="sans">Sans</option>
                                <option value="serif">Serif</option>
                                <option value="mono">Mono</option>
                                <option value="rounded">Rounded</option>
                            </select>
                        </label>
                        <label>
                            <span>Border</span>
                            <select id="custom-prop-radius">
                                <option value="14">Narrow</option>
                                <option value="4">Sharp</option>
                                <option value="28">Rounded</option>
                                <option value="999">Pill</option>
                            </select>
                        </label>
                    </div>
                    <label>
                        <span>Color</span>
                        <input type="color" id="custom-prop-color" value="#5fe3c5" />
                    </label>
                    <div class="custom-menu-page-panel" id="custom-menu-page-panel" hidden>
                        <span>Menu Pages</span>
                        <div id="custom-menu-pages"></div>
                        <small>Drag page layers onto a menu block, or use Add Page to link the next unlinked page.</small>
                        <button type="button" class="ghost-button" id="custom-menu-add-selected">Add Page</button>
                    </div>
                    <div class="custom-prop-grid">
                        <label><span>X</span><input type="number" id="custom-prop-x" /></label>
                        <label><span>Y</span><input type="number" id="custom-prop-y" /></label>
                        <label><span>W</span><input type="number" id="custom-prop-w" /></label>
                        <label><span>H</span><input type="number" id="custom-prop-h" /></label>
                    </div>
                    <div class="custom-prop-actions u-row-8">
                        <button type="button" class="ghost-button" id="custom-duplicate">Duplicate</button>
                        <button type="button" class="ghost-button" id="custom-detach" hidden>Detach</button>
                        <button type="button" class="ghost-button" id="custom-delete">Delete</button>
                    </div>
                </div>
            </aside>
        </div>
        <div class="custom-publish-confirm" id="custom-publish-confirm" hidden>
            <strong>Publish this portfolio?</strong>
            <p>Your canvas publishes exactly as shown and goes to staff review.</p>
            <label>
                <input type="checkbox" id="custom-publish-tos" />
                <span>I accept the <a href="/portfolios/terms" target="_blank" rel="noopener">Portfolio Terms</a></span>
            </label>
            <p class="custom-publish-status" id="custom-publish-status" role="status"></p>
            <div class="custom-publish-actions">
                <button type="button" class="ghost-button" data-custom-publish-cancel>Cancel</button>
                <button type="button" class="apply-button" data-custom-publish-go>Publish</button>
            </div>
        </div>
        <div class="custom-context-menu" id="custom-context-menu" hidden>
            <strong>Selection Panel</strong>
            <button type="button" data-custom-context="properties">Open properties</button>
            <button type="button" data-custom-context="detach">Detach from container</button>
            <button type="button" data-custom-context="duplicate">Duplicate</button>
            <button type="button" data-custom-context="front">Bring to front</button>
            <button type="button" data-custom-context="back">Send to back</button>
            <button type="button" data-custom-context="delete">Delete</button>
        </div>
    </section>
    <div id="portfolio-updates-modal" class="modal figma-modal" aria-hidden="true">
        <div class="modal-backdrop"></div>
        <div class="modal-content figma-modal-card">
            <button class="modal-close" type="button" aria-label="Close update log">&times;</button>
            <div class="figma-modal-header u-stack-8">
                <span class="figma-modal-kicker">Portfolio builder</span>
                <h3>Update log</h3>
                <p>Latest improvements for creators, reviewers, and clients.</p>
            </div>
            <div class="update-log-list">
                <article class="update-log-entry">
                    <div class="update-log-meta">
                        <strong>Importer-first Builder</strong>
                        <span>March 2026</span>
                    </div>
                    <p>Importer now sits at the top with clearer mapping details and faster review handoff.</p>
                </article>
                <article class="update-log-entry">
                    <div class="update-log-meta">
                        <strong>Client-side Showcase Refresh</strong>
                        <span>March 2026</span>
                    </div>
                    <p>Portfolio layouts, modal interactions, and trust signals were upgraded for cleaner presentation.</p>
                </article>
                <article class="update-log-entry">
                    <div class="update-log-meta">
                        <strong>Moon Rating Signals</strong>
                        <span>March 2026</span>
                    </div>
                    <p>Portfolio pages now surface moon-based reputation pulled from completed protected deals.</p>
                </article>
            </div>
            <div class="figma-modal-actions">
                <button type="button" class="ghost-button" id="portfolio-updates-close">Close</button>
            </div>
        </div>
    </div>
    <script type="application/json" id="portfolio-decoration-catalog">${JSON.stringify(
        DECORATION_CATALOG
    ).replace(/</g, "\\u003c")}</script>
    <script type="application/json" id="portfolio-asset-library">${JSON.stringify(
        PORTFOLIO_ASSET_LIBRARY
    ).replace(/</g, "\\u003c")}</script>
    <script>
        document.addEventListener("DOMContentLoaded", () => {
            if (window.VinDevsSelectPanel && typeof window.VinDevsSelectPanel.refresh === "function") {
                window.VinDevsSelectPanel.refresh();
            }
            const STORAGE_KEY = "vindevs-portfolio-draft";
            // Shared stroke glyphs for list reorder controls; matches the
            // page's 24px-viewBox 1.8-stroke icon family.
            const CONTROL_ICONS = {
                up: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
                down: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true"><path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
            };
            const MAX_FOCUS = 6;
            const MAX_TOOLS = 8;
            const MAX_MEDIA = ${portfolioLimits.media};
            const MAX_LINKS = ${portfolioLimits.links};
            const MAX_CUSTOM_NODES = ${portfolioLimits.customNodes};
            const MAX_MODEL_BYTES = 25 * 1024 * 1024;
            const ALLOWED_MODEL_EXTENSIONS = [".glb", ".gltf", ".fbx", ".obj", ".mtl", ".bin", ".stl", ".ply"];
            const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
            const ALLOWED_DOCUMENT_EXTENSIONS = [".pdf", ".doc", ".docx", ".ppt", ".pptx", ".txt", ".rtf", ".zip"];
            const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
            const ALLOWED_AUDIO_EXTENSIONS = [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"];
            const BRAND_CUSTOM_ACCENT = "#5fe3c5";
            // Structural ceiling (premium tier); loading never truncates below
            // it, so a lapsed plan can't silently destroy stored blocks.
            const HARD_MAX_CUSTOM_NODES = 80;
            // The exact renderer the published portfolio page uses, embedded at
            // build time so the canvas is WYSIWYG by construction.
            const VinCustomRenderer = ${PORTFOLIO_CUSTOM_RENDERER_SOURCE};

            const form = document.getElementById("portfolio-form");
            if (!form) return;

            const state = {
                focusAreas: [],
                // Focus areas derived from the interview answers. Tracked so a
                // re-run replaces them instead of stacking keystroke prefixes
                // ("ro", "rob", "robl"...) next to manual entries.
                questionnaireFocus: [],
                primaryTools: [],
                media: [],
                links: [],
                featuredMediaId: null,
                status: "Draft",
                isPublic: false,
                slug: null,
                shareUrl: null,
                previewUrl: null,
                reviewFeedback: null,
                reviewedAt: null,
                publishedAt: null,
                decorationId: null,
                thumbnailUrl: null,
                customLayout: {
                    mode: "classic",
                    nodes: [],
                    selectedId: null,
                    activePageId: null,
                    zoom: 0.72,
                    panels: {
                        left: true,
                        right: true,
                    },
                },
            };

            const builderModeButtons = Array.from(document.querySelectorAll("[data-builder-mode]"));
            const builderImportButtons = Array.from(document.querySelectorAll("[data-builder-import]"));
            const builderStartButtons = Array.from(document.querySelectorAll("[data-builder-start]"));
            const builderModePanels = Array.from(document.querySelectorAll("[data-builder-mode-panel]"));
            const builderChoice = document.getElementById("portfolio-builder-choice");
            const builderSwitcher = document.getElementById("portfolio-builder-switcher");
            const customBuilderShell = document.querySelector(".custom-builder-shell");
            const customCanvas = document.getElementById("custom-canvas");
            const customCanvasFrame = document.querySelector(".custom-canvas-frame");
            const customZoomLabel = document.getElementById("custom-zoom-label");
            const customAppMenuButton = document.querySelector("[data-custom-app-menu]");
            const customDropHint = document.getElementById("custom-drop-hint");
            const customLayerList = document.getElementById("custom-layer-list");
            const customStatus = document.getElementById("custom-builder-status");
            const customContextMenu = document.getElementById("custom-context-menu");
            const customModelFile = document.getElementById("custom-model-file");
            const customPlayButton = document.querySelector("[data-custom-play]");
            const thumbnailUrlInput = document.getElementById("portfolio-thumbnail-url");
            const thumbnailPreview = document.getElementById("portfolio-thumbnail-preview");
            const thumbnailUseSelected = document.getElementById("portfolio-thumbnail-use-selected");
            const thumbnailClear = document.getElementById("portfolio-thumbnail-clear");
            const customPropertyEmpty = document.getElementById("custom-property-empty");
            const customPropertyPanel = document.getElementById("custom-property-panel");
            const customProps = {
                label: document.getElementById("custom-prop-label"),
                content: document.getElementById("custom-prop-content"),
                url: document.getElementById("custom-prop-url"),
                font: document.getElementById("custom-prop-font"),
                radius: document.getElementById("custom-prop-radius"),
                color: document.getElementById("custom-prop-color"),
                menuPagePanel: document.getElementById("custom-menu-page-panel"),
                menuPages: document.getElementById("custom-menu-pages"),
                menuAddSelected: document.getElementById("custom-menu-add-selected"),
                x: document.getElementById("custom-prop-x"),
                y: document.getElementById("custom-prop-y"),
                w: document.getElementById("custom-prop-w"),
                h: document.getElementById("custom-prop-h"),
                duplicate: document.getElementById("custom-duplicate"),
                detach: document.getElementById("custom-detach"),
                delete: document.getElementById("custom-delete"),
                clear: document.getElementById("custom-clear-canvas"),
            };

            const elements = {
                title: document.getElementById("portfolio-title"),
                tagline: document.getElementById("portfolio-tagline"),
                bio: document.getElementById("portfolio-bio"),
                availability: document.getElementById("portfolio-availability"),
                rate: document.getElementById("portfolio-rate"),
                contact: document.getElementById("portfolio-contact"),
                highlight: document.getElementById("portfolio-highlight"),
                domain: document.getElementById("portfolio-domain"),
                autoAttach: document.getElementById("portfolio-auto-attach"),
                tos: document.getElementById("portfolio-tos"),
            };
            const questionnaire = {
                name: document.getElementById("portfolio-interview-name"),
                skills: document.getElementById("portfolio-interview-skills"),
                about: document.getElementById("portfolio-interview-about"),
                experience: document.getElementById("portfolio-experience-length"),
                mainWork: document.getElementById("portfolio-main-work"),
                bestProof: document.getElementById("portfolio-best-proof"),
                clientType: document.getElementById("portfolio-client-type"),
                budgetStyle: document.getElementById("portfolio-budget-style"),
            };
            const questionnaireSteps = Array.from(document.querySelectorAll("[data-question-step]"));
            const questionnaireProgressLabel = document.getElementById("questionnaire-progress-label");
            const questionnaireActivePrompt = document.getElementById("questionnaire-active-prompt");
            const questionnaireProgressBar = document.getElementById("questionnaire-progress-bar");
            const decorationSelect = document.getElementById("portfolio-decoration");
            const decorationHint = document.getElementById("portfolio-decoration-hint");
            const decorationCatalogEl = document.getElementById("portfolio-decoration-catalog");
            const decorationCatalog = decorationCatalogEl?.textContent ? JSON.parse(decorationCatalogEl.textContent) : [];
            const assetLibraryEl = document.getElementById("portfolio-asset-library");
            const assetLibrary = assetLibraryEl?.textContent ? JSON.parse(assetLibraryEl.textContent) : [];
            const assetById = new Map(assetLibrary.map((item) => [item.id, item]));
            const resolveAssetItem = (id) => (id ? assetById.get(id) || null : null);
            const assetSvgMarkup = (id) => {
                const item = resolveAssetItem(id);
                if (!item) return "";
                return '<svg class="custom-asset-svg" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + item.svg + "</svg>";
            };
            const packGalleryEl = document.getElementById("custom-pack-gallery");
            const assetPaletteEl = document.getElementById("custom-asset-palette");
            const assetEmptyEl = document.getElementById("custom-asset-empty");
            const assetKitNameEl = document.getElementById("custom-asset-kit-name");
            const dockTabButtons = Array.from(document.querySelectorAll("[data-custom-dock-tab]"));
            const dockPanels = Array.from(document.querySelectorAll("[data-custom-dock-panel]"));
            const themeToggleButton = document.querySelector("[data-custom-theme-toggle]");
            const BUILDER_THEME_KEY = "vindevs-builder-theme";

            const focusInput = document.getElementById("focus-input");
            const focusList = document.getElementById("focus-list");
            const toolInput = document.getElementById("tool-input");
            const toolList = document.getElementById("tool-list");
            const mediaList = document.getElementById("media-list");
            const mediaUrl = document.getElementById("media-url");
            const mediaType = document.getElementById("media-type");
            const mediaCaption = document.getElementById("media-caption");
            const mediaAdd = document.getElementById("media-add");
            const mediaUploadBlock = document.getElementById("media-upload");
            const mediaUploadTrigger = document.getElementById("media-upload-trigger");
            const mediaUploadFile = document.getElementById("media-model-file");
            const mediaUploadStatus = document.getElementById("media-upload-status");
            const documentUploadBlock = document.getElementById("document-upload");
            const documentUploadTrigger = document.getElementById("document-upload-trigger");
            const documentUploadFile = document.getElementById("media-document-file");
            const documentUploadStatus = document.getElementById("document-upload-status");
            const audioUploadBlock = document.getElementById("audio-upload");
            const audioUploadTrigger = document.getElementById("audio-upload-trigger");
            const audioUploadFile = document.getElementById("media-audio-file");
            const audioUploadStatus = document.getElementById("audio-upload-status");
            const importUrlInput = document.getElementById("portfolio-import-url");
            const importButton = document.getElementById("portfolio-import-button");
            const importStatus = document.getElementById("portfolio-import-status");
            const importPreview = document.getElementById("portfolio-import-preview");
            const linkLabel = document.getElementById("link-label");
            const linkUrl = document.getElementById("link-url");
            const linkAdd = document.getElementById("link-add");
            const linkList = document.getElementById("link-list");
            const shareCopyButton = document.getElementById("portfolio-share-copy");
            const previewCopyButton = document.getElementById("portfolio-preview-copy");
            const livePreviewFrame = document.getElementById("portfolio-preview-frame");
            const livePreviewFrameWrap = document.querySelector("[data-preview-frame-wrap]");
            const livePreviewHint = document.querySelector("[data-preview-frame-hint]");
            const livePreviewRefresh = document.querySelector("[data-preview-refresh]");
            const previewModeTabs = document.querySelectorAll("[data-preview-mode]");
            const previewDraftStack = document.querySelector("[data-preview-draft]");
            let livePreviewMode = "draft";
            const setLivePreviewMode = (mode) => {
                livePreviewMode = mode === "live" ? "live" : "draft";
                if (previewModeTabs && previewModeTabs.length) {
                    previewModeTabs.forEach((tab) => {
                        const tabMode = tab.getAttribute("data-preview-mode");
                        if (!tabMode) return;
                        const isActive = tabMode === livePreviewMode;
                        tab.classList.toggle("is-active", isActive);
                        tab.setAttribute("aria-selected", isActive ? "true" : "false");
                    });
                }
                if (previewDraftStack) {
                    previewDraftStack.hidden = livePreviewMode === "live";
                }
                if (livePreviewFrameWrap) {
                    livePreviewFrameWrap.hidden = livePreviewMode !== "live";
                }
            };
            const refreshLivePreview = () => {
                if (!livePreviewFrame || !state.previewUrl) return;
                const url = new URL(state.previewUrl, window.location.origin);
                url.searchParams.set("t", String(Date.now()));
                livePreviewFrame.src = url.toString();
            };
            const updateLivePreviewAvailability = () => {
                const hasPreview = Boolean(state.previewUrl);
                const liveTab = document.querySelector('[data-preview-mode="live"]');
                if (liveTab) liveTab.disabled = !hasPreview;
                if (livePreviewRefresh) livePreviewRefresh.disabled = !hasPreview;
                if (livePreviewHint) {
                    livePreviewHint.hidden = hasPreview;
                }
                if (hasPreview && livePreviewFrame && !livePreviewFrame.src) {
                    refreshLivePreview();
                }
                if (!hasPreview && livePreviewMode === "live") {
                    setLivePreviewMode("draft");
                }
            };
            if (previewModeTabs && previewModeTabs.length) {
                previewModeTabs.forEach((tab) => {
                    tab.addEventListener("click", () => {
                        const mode = tab.getAttribute("data-preview-mode");
                        if (!mode || tab.disabled) return;
                        setLivePreviewMode(mode);
                        if (mode === "live") refreshLivePreview();
                    });
                });
            }
            if (livePreviewRefresh) {
                livePreviewRefresh.addEventListener("click", () => {
                    refreshLivePreview();
                });
            }
            const shareNativeButton = document.getElementById("portfolio-share-native");
            const shareGroup = document.getElementById("portfolio-share-group");
            const statusBadge = document.getElementById("portfolio-status-badge");
            const statusDescription = document.getElementById("portfolio-status-description");
            const submitStatus = document.getElementById("portfolio-submit-status");
            const draftButton = document.getElementById("portfolio-save-draft");
            const bioTemplateToolbar = document.getElementById("portfolio-bio-toolbar");
            const updatesOpenButton = document.getElementById("portfolio-updates-open");
            const updatesModal = document.getElementById("portfolio-updates-modal");
            const updatesCloseButton = document.getElementById("portfolio-updates-close");

            const previewNodes = {
                title: document.getElementById("preview-title"),
                tagline: document.getElementById("preview-tagline"),
                bio: document.getElementById("preview-bio"),
                availability: document.getElementById("preview-availability"),
                rate: document.getElementById("preview-rate"),
                showcaseShell: document.getElementById("preview-showcase-shell"),
                focusSection: document.getElementById("preview-focus-section"),
                focusList: document.getElementById("preview-focus-list"),
                toolsSection: document.getElementById("preview-tools-section"),
                toolsList: document.getElementById("preview-tool-list"),
                featuredMedia: document.getElementById("preview-featured-media"),
                galleryPrev: document.getElementById("preview-gallery-prev"),
                galleryNext: document.getElementById("preview-gallery-next"),
                gallerySection: document.getElementById("preview-gallery-section"),
                galleryList: document.getElementById("preview-gallery"),
                galleryProgress: document.getElementById("preview-gallery-progress"),
                linksSection: document.getElementById("preview-links-section"),
                linksList: document.getElementById("preview-links"),
                contactSection: document.getElementById("preview-contact-section"),
                contact: document.getElementById("preview-contact"),
                highlightSection: document.getElementById("preview-highlight-section"),
                highlightLink: document.getElementById("preview-highlight-link"),
                storyMediaCount: document.getElementById("preview-story-media-count"),
                storyFocusCount: document.getElementById("preview-story-focus-count"),
                storyProofCount: document.getElementById("preview-story-proof-count"),
            };

            let messageTimeout = null;
            let draftTimeout = null;
            let dragIndex = null;
            let previewMediaIndex = 0;
            let customModelTargetId = null;
            let customPointerMoved = false;
            const activateMouseTool = () => {
                document.querySelectorAll("[data-custom-tool]").forEach((button) => {
                    button.classList.toggle(
                        "is-active",
                        button.getAttribute("data-custom-tool") === "select"
                    );
                });
                selectCustomNode(null);
            };

            const openUpdatesModal = () => {
                if (!updatesModal) return;
                updatesModal.classList.add("active");
                updatesModal.setAttribute("aria-hidden", "false");
                document.body.classList.add("modal-open");
            };

            const closeUpdatesModal = () => {
                if (!updatesModal) return;
                updatesModal.classList.remove("active");
                updatesModal.setAttribute("aria-hidden", "true");
                document.body.classList.remove("modal-open");
            };

            const normalize = (value) => (typeof value === "string" ? value.trim() : "");
            const isAudioUrl = (value) => /\\.(mp3|wav|ogg|m4a|aac|flac)(\\?|#|$)/i.test(value || "");
            const isVideoUrl = (value) => /\\.(mp4|webm|ogg|mov|m4v)(\\?|#|$)/i.test(value || "");
            const escapeHtml = (value) =>
                String(value ?? "")
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")
                    .replace(/"/g, "&quot;")
                    .replace(/'/g, "&#039;");
            const renderMarkdown = (value) => {
                if (!value || !value.trim()) return "";
                const escaped = escapeHtml(value);
                const codeBlocks = [];
                let working = escaped.replace(/\`\`\`([\\s\\S]*?)\`\`\`/g, (_match, code) => {
                    const token = "@@CODEBLOCK" + codeBlocks.length + "@@";
                    codeBlocks.push(code);
                    return token;
                });
                const inlineCodes = [];
                working = working.replace(/\`([^\`\\n]+)\`/g, (_match, code) => {
                    const token = "@@INLINECODE" + inlineCodes.length + "@@";
                    inlineCodes.push(code);
                    return token;
                });

                const linkify = (text) =>
                    text.replace(/https?:\\/\\/[^\\s<]+/g, (match) => {
                        const trimmed = match.replace(/[),.?!]+$/, "");
                        const suffix = match.slice(trimmed.length);
                        return '<a href="' + trimmed + '" target="_blank" rel="noopener">' + trimmed + "</a>" + suffix;
                    });
                const applyInline = (text) =>
                    linkify(
                        text
                            .replace(/\\*\\*(.+?)\\*\\*/g, "<strong>$1</strong>")
                            .replace(/__(.+?)__/g, "<strong>$1</strong>")
                            .replace(/\\*(.+?)\\*/g, "<em>$1</em>")
                            .replace(/_(.+?)_/g, "<em>$1</em>")
                    );

                const lines = working.split(/\\r?\\n/);
                const html = [];
                let listType = null;
                const closeList = () => {
                    if (!listType) return;
                    html.push("</" + listType + ">");
                    listType = null;
                };
                for (const rawLine of lines) {
                    const line = rawLine.trim();
                    if (!line) {
                        closeList();
                        continue;
                    }
                    const codeTokenMatch = line.match(/^@@CODEBLOCK(\\d+)@@$/);
                    if (codeTokenMatch) {
                        closeList();
                        const idx = parseInt(codeTokenMatch[1] || "", 10);
                        html.push("<pre><code>" + (codeBlocks[idx] || "") + "</code></pre>");
                        continue;
                    }

                    const safeLine = applyInline(line);
                    // Heading demotion (#→h3, ##→h4, ###→h5) mirrors the
                    // published page renderer in [slug]/index.ts, keep both in
                    // parity so the preview matches what visitors see.
                    if (line.startsWith("### ")) {
                        closeList();
                        html.push("<h5>" + applyInline(line.slice(4).trim()) + "</h5>");
                    } else if (line.startsWith("## ")) {
                        closeList();
                        html.push("<h4>" + applyInline(line.slice(3).trim()) + "</h4>");
                    } else if (line.startsWith("# ")) {
                        closeList();
                        html.push("<h3>" + applyInline(line.slice(2).trim()) + "</h3>");
                    } else if (line.startsWith("-#")) {
                        closeList();
                        html.push('<p class="subtext">' + applyInline(line.slice(2).trim()) + "</p>");
                    } else if (line.startsWith("> ")) {
                        closeList();
                        html.push("<blockquote>" + applyInline(line.slice(2).trim()) + "</blockquote>");
                    } else if (/^[-*+]\\s+/.test(line)) {
                        if (listType !== "ul") {
                            closeList();
                            html.push("<ul>");
                            listType = "ul";
                        }
                        html.push("<li>" + applyInline(line.replace(/^[-*+]\\s+/, "")) + "</li>");
                    } else if (/^\\d+\\.\\s+/.test(line)) {
                        if (listType !== "ol") {
                            closeList();
                            html.push("<ol>");
                            listType = "ol";
                        }
                        html.push("<li>" + applyInline(line.replace(/^\\d+\\.\\s+/, "")) + "</li>");
                    } else {
                        closeList();
                        html.push("<p>" + safeLine + "</p>");
                    }
                }
                closeList();

                let output = html.join("");
                inlineCodes.forEach((code, idx) => {
                    const token = "@@INLINECODE" + idx + "@@";
                    output = output.split(token).join("<code>" + code + "</code>");
                });
                return output;
            };

            const splitInterviewTags = (value) =>
                normalize(value)
                    .split(/[,;\\n]+/)
                    .map((item) => item.trim())
                    .filter(Boolean)
                    .slice(0, MAX_FOCUS);

            const updateQuestionnaireProgress = (activeField = null) => {
                if (!questionnaireSteps.length) return;
                const fields = [
                    questionnaire.name,
                    questionnaire.skills,
                    questionnaire.budgetStyle,
                    questionnaire.experience,
                    questionnaire.mainWork,
                    questionnaire.bestProof,
                    questionnaire.clientType,
                    questionnaire.about,
                ].filter(Boolean);
                const answered = fields.filter((field) => normalize(field.value).length > 0).length;
                const total = fields.length || questionnaireSteps.length;
                let activeStep = -1;
                if (activeField) {
                    const activeCard = activeField.closest("[data-question-step]");
                    activeStep = Number(activeCard?.getAttribute("data-question-step") ?? -1);
                }
                if (activeStep < 0) {
                    activeStep = fields.findIndex((field) => !normalize(field.value));
                    if (activeStep < 0) activeStep = Math.max(0, total - 1);
                }
                questionnaireSteps.forEach((step) => {
                    const index = Number(step.getAttribute("data-question-step") || 0);
                    const input = step.querySelector("input, textarea, select");
                    const complete = Boolean(input && normalize(input.value).length > 0);
                    step.classList.toggle("is-active", index === activeStep);
                    step.classList.toggle("is-complete", complete);
                });
                if (questionnaireProgressLabel) {
                    questionnaireProgressLabel.textContent = answered + " of " + total + " answered";
                }
                if (questionnaireActivePrompt) {
                    const promptStep = questionnaireSteps.find(
                        (step) => Number(step.getAttribute("data-question-step") || 0) === activeStep
                    );
                    questionnaireActivePrompt.textContent =
                        promptStep?.getAttribute("data-question-label") || "Keep answering the interview.";
                }
                if (questionnaireProgressBar) {
                    questionnaireProgressBar.style.width = Math.round((answered / Math.max(1, total)) * 100) + "%";
                }
            };

            const applyQuestionnaireDraft = () => {
                const interviewName = questionnaire.name ? normalize(questionnaire.name.value) : "";
                const skillsRaw = questionnaire.skills ? normalize(questionnaire.skills.value) : "";
                const about = questionnaire.about ? normalize(questionnaire.about.value) : "";
                const experience = questionnaire.experience ? normalize(questionnaire.experience.value) : "";
                const mainWork = questionnaire.mainWork ? normalize(questionnaire.mainWork.value) : "";
                const bestProof = questionnaire.bestProof ? normalize(questionnaire.bestProof.value) : "";
                const clientType = questionnaire.clientType ? normalize(questionnaire.clientType.value) : "";
                const budgetStyle = questionnaire.budgetStyle ? normalize(questionnaire.budgetStyle.value) : "";
                const skillTags = splitInterviewTags(skillsRaw);
                const craftSummary = mainWork || skillTags.join(", ");
                updateQuestionnaireProgress();
                if (!interviewName && !skillsRaw && !about && !experience && !mainWork && !bestProof && !clientType && !budgetStyle) return;

                if ((interviewName || craftSummary) && elements.title && (!normalize(elements.title.value) || elements.title.dataset.questionnaireGenerated === "true")) {
                    const titleSource = interviewName || craftSummary;
                    elements.title.value = titleSource.length > 72 ? titleSource.slice(0, 69).trim() + "..." : titleSource;
                    elements.title.dataset.questionnaireGenerated = "true";
                }
                if (craftSummary && elements.tagline && (!normalize(elements.tagline.value) || elements.tagline.dataset.questionnaireGenerated === "true")) {
                    const clientCopy = clientType ? " for " + clientType : "";
                    elements.tagline.value = (craftSummary + clientCopy).slice(0, 140);
                    elements.tagline.dataset.questionnaireGenerated = "true";
                }
                if (budgetStyle && elements.rate && (!normalize(elements.rate.value) || elements.rate.dataset.questionnaireGenerated === "true")) {
                    elements.rate.value = budgetStyle.slice(0, 160);
                    elements.rate.dataset.questionnaireGenerated = "true";
                }
                const nextFocus = [...skillTags, mainWork]
                    .map((item) => normalize(item))
                    .filter(Boolean);
                if (nextFocus.length || state.questionnaireFocus.length) {
                    const manualFocus = state.focusAreas.filter(
                        (item) => !state.questionnaireFocus.includes(item)
                    );
                    state.focusAreas = [
                        ...nextFocus,
                        ...manualFocus.filter((item) => !nextFocus.includes(item)),
                    ].slice(0, MAX_FOCUS);
                    state.questionnaireFocus = [...nextFocus];
                    renderFocusList();
                }
                if (elements.bio && (!normalize(elements.bio.value) || elements.bio.dataset.questionnaireGenerated === "true")) {
                    const lines = [];
                    if (about) lines.push(about);
                    if (interviewName && craftSummary) lines.push(interviewName + " builds " + craftSummary + ".");
                    if (experience) lines.push("Experience: " + experience + ".");
                    if (craftSummary && !interviewName) lines.push("Core skills: " + craftSummary + ".");
                    if (clientType) lines.push("I usually help " + clientType + ".");
                    if (bestProof) lines.push("The proof I want clients to notice first: " + bestProof + ".");
                    if (budgetStyle) lines.push("Rates: " + budgetStyle + ".");
                    elements.bio.value = lines.join("\\n\\n");
                    elements.bio.dataset.questionnaireGenerated = "true";
                }
                updatePreview();
                scheduleDraftSave();
            };

            const createMediaId = () =>
                "media_" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36);

            const normalizeMediaItem = (item) => ({
                id: item.id || createMediaId(),
                type: (item.type || item.mediaType || "IMAGE").toString().toUpperCase(),
                url: normalize(item.url || ""),
                caption: normalize(item.caption || ""),
                previewUrl: item.previewUrl ? normalize(item.previewUrl) : undefined,
            });

            const syncFeaturedFromOrder = () => {
                state.featuredMediaId =
                    state.media.length && state.media[0].id ? state.media[0].id : null;
            };

            const getFeaturedMedia = () => {
                if (!state.media.length) return null;
                if (state.featuredMediaId) {
                    const match = state.media.find((item) => item.id === state.featuredMediaId);
                    if (match) return match;
                }
                return state.media[0];
            };

            const syncPreviewMediaIndex = () => {
                if (!state.media.length) {
                    previewMediaIndex = 0;
                    return;
                }
                const activeId = state.media[previewMediaIndex]?.id;
                if (activeId && state.media.some((item) => item.id === activeId)) {
                    return;
                }
                const featured = getFeaturedMedia();
                if (featured?.id) {
                    const nextIndex = state.media.findIndex((item) => item.id === featured.id);
                    previewMediaIndex = nextIndex >= 0 ? nextIndex : 0;
                    return;
                }
                previewMediaIndex = 0;
            };

            const setPreviewMediaIndex = (nextIndex) => {
                if (!state.media.length) {
                    previewMediaIndex = 0;
                    updatePreview();
                    return;
                }
                const bounded = Math.max(0, Math.min(nextIndex, state.media.length - 1));
                previewMediaIndex = bounded;
                updatePreview();
            };

            const renderPreviewMediaCard = (item, options = {}) => {
                const { featured = false } = options;
                const card = document.createElement("div");
                card.className = featured
                    ? "preview-media-card preview-media-card-featured"
                    : "preview-media-card";

                if (featured) {
                    const tag = document.createElement("span");
                    tag.className = "preview-featured-tag";
                    tag.textContent =
                        item.id && item.id === state.featuredMediaId ? "Pinned cover" : "Showcase";
                    card.appendChild(tag);
                }

                const displayUrl =
                    typeof item.previewUrl === "string" && item.previewUrl.length
                        ? item.previewUrl
                        : item.url;

                if (item.type === "IMAGE" && displayUrl) {
                    const img = document.createElement("img");
                    img.src = displayUrl;
                    img.alt = item.caption || "Portfolio media";
                    img.loading = "lazy";
                    card.appendChild(img);
                } else if (item.type === "VIDEO" && displayUrl && isVideoUrl(displayUrl)) {
                    const frame = document.createElement("div");
                    frame.className = "preview-media-frame";
                    const video = document.createElement("video");
                    video.src = displayUrl;
                    video.controls = featured;
                    video.muted = !featured;
                    video.preload = "metadata";
                    video.playsInline = true;
                    if (!featured) {
                        video.tabIndex = -1;
                    }
                    frame.appendChild(video);
                    card.appendChild(frame);
                } else if (item.type === "AUDIO" && displayUrl) {
                    if (featured) {
                        const frame = document.createElement("div");
                        frame.className = "preview-media-frame audio";
                        const audio = document.createElement("audio");
                        audio.src = displayUrl;
                        audio.controls = true;
                        audio.preload = "metadata";
                        frame.appendChild(audio);
                        card.appendChild(frame);
                    } else {
                        const badge = document.createElement("span");
                        badge.className = "preview-gallery-badge";
                        badge.textContent = "AUDIO";
                        card.appendChild(badge);
                    }
                } else {
                    const badge = document.createElement("span");
                    badge.className = featured
                        ? "preview-featured-badge"
                        : "preview-gallery-badge";
                    badge.textContent = item.type || "MEDIA";
                    card.appendChild(badge);
                    const label = document.createElement("p");
                    label.textContent =
                        item.caption || "This media will render on publish.";
                    card.appendChild(label);
                }

                const copy = document.createElement("div");
                copy.className = "preview-gallery-copy";

                const title = document.createElement("strong");
                title.textContent =
                    item.caption ||
                    (item.type === "IMAGE"
                        ? "Visual showcase"
                        : item.type === "VIDEO"
                        ? "Motion showcase"
                        : item.type === "AUDIO"
                        ? "Audio sample"
                        : item.type === "MODEL"
                        ? "3D model"
                        : "Project proof");
                copy.appendChild(title);

                const meta = document.createElement("span");
                meta.textContent = item.type || "MEDIA";
                copy.appendChild(meta);
                card.appendChild(copy);

                return card;
            };

            if (previewNodes.galleryPrev instanceof HTMLButtonElement) {
                previewNodes.galleryPrev.addEventListener("click", () => {
                    setPreviewMediaIndex(previewMediaIndex - 1);
                });
            }

            if (previewNodes.galleryNext instanceof HTMLButtonElement) {
                previewNodes.galleryNext.addEventListener("click", () => {
                    setPreviewMediaIndex(previewMediaIndex + 1);
                });
            }

            /* ----------------------------------------------------------------
             *  Design Packs, full themed looks (fonts + palette + assets +
             *  starter layout). The picker lives in the left dock "Design" tab.
             * ---------------------------------------------------------------- */
            let decorationInventory = [];

            const packIsUnlocked = (pack) =>
                Boolean(pack) &&
                (decorationInventory.includes(pack.id) ||
                    (Number(pack.price) === 0 && !pack.requiresPremium));

            const setDockTab = (tab) => {
                dockTabButtons.forEach((button) =>
                    button.classList.toggle("is-active", button.dataset.customDockTab === tab)
                );
                dockPanels.forEach((panel) => {
                    panel.hidden = panel.dataset.customDockPanel !== tab;
                });
            };

            const applyCanvasTheme = (pack) => {
                if (!customCanvas) return;
                const design = pack && pack.design ? pack.design : null;
                const palette = design?.palette || {};
                const vars = {
                    "--pack-bg": palette.bg || "",
                    "--pack-surface": palette.surface || "",
                    "--pack-surface-alt": palette.surfaceAlt || "",
                    "--pack-text": palette.text || "",
                    "--pack-muted": palette.muted || "",
                    "--pack-accent": palette.accent || (pack ? pack.accent : "") || "",
                    "--pack-accent-2": palette.accent2 || "",
                    "--pack-border": palette.border || "",
                    "--pack-heading-font": design?.fonts?.heading || "",
                    "--pack-body-font": design?.fonts?.body || "",
                    "--pack-scene": pack ? pack.background || "" : "",
                    "--decoration-accent": palette.accent || (pack ? pack.accent : "") || "",
                };
                Object.keys(vars).forEach((key) => {
                    if (vars[key]) customCanvas.style.setProperty(key, vars[key]);
                    else customCanvas.style.removeProperty(key);
                });
            };

            const renderPackGallery = () => {
                if (!packGalleryEl) return;
                packGalleryEl.innerHTML = decorationCatalog
                    .filter((pack) => Array.isArray(pack.scopes) && pack.scopes.includes("portfolio"))
                    .map((pack) => {
                        const unlocked = packIsUnlocked(pack);
                        const active = pack.id === state.decorationId;
                        const rarity = pack.rarity || "common";
                        const headline = pack.design?.headline || pack.description || "";
                        const actions = unlocked
                            ? '<div class="custom-pack-actions">' +
                              '<button type="button" data-custom-pack-apply="' + escapeHtml(pack.id) + '">' + (active ? "Applied" : "Apply") + "</button>" +
                              '<button type="button" class="ghost-button" data-custom-pack-layout="' + escapeHtml(pack.id) + '">+ Layout</button>' +
                              "</div>"
                            : '<div class="custom-pack-actions">' +
                              '<a class="custom-pack-shop" href="/currency">Unlock</a>' +
                              '<button type="button" class="ghost-button" data-custom-pack-preview="' + escapeHtml(pack.id) + '">Preview</button>' +
                              "</div>";
                        return (
                            '<article class="custom-pack-card' + (active ? " is-active" : "") + (unlocked ? "" : " is-locked") + '" data-rarity="' + escapeHtml(rarity) + '">' +
                            '<div class="custom-pack-swatch" style="background:' + escapeHtml(pack.background || "") + '">' +
                            (unlocked ? "" : '<span class="custom-pack-lock" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></span>') +
                            (active ? '<span class="custom-pack-active-dot" aria-hidden="true"></span>' : "") +
                            "</div>" +
                            '<div class="custom-pack-meta">' +
                            '<div class="custom-pack-title"><strong>' + escapeHtml(pack.label) + '</strong><span class="custom-pack-rarity custom-pack-rarity--' + escapeHtml(rarity) + '">' + escapeHtml(rarity) + "</span></div>" +
                            '<p>' + escapeHtml(headline) + "</p>" +
                            actions +
                            "</div></article>"
                        );
                    })
                    .join("");
            };

            const renderAssetPalette = () => {
                if (!assetPaletteEl) return;
                const pack = decorationCatalog.find((item) => item.id === state.decorationId) || null;
                const ids =
                    pack?.design?.assetIds && pack.design.assetIds.length
                        ? pack.design.assetIds
                        : assetLibrary.map((item) => item.id);
                const seen = new Set();
                const items = ids
                    .map((id) => resolveAssetItem(id))
                    .filter((item) => item && !seen.has(item.id) && (seen.add(item.id), true));
                assetPaletteEl.innerHTML = items
                    .map(
                        (item) =>
                            '<button type="button" class="custom-asset-chip" data-custom-asset="' + escapeHtml(item.id) + '" data-vd-tip="' + escapeHtml(item.label) + '">' +
                            '<span class="custom-asset-chip-art">' + assetSvgMarkup(item.id) + "</span>" +
                            "<small>" + escapeHtml(item.label) + "</small></button>"
                    )
                    .join("");
                if (assetEmptyEl) assetEmptyEl.hidden = items.length > 0;
                if (assetKitNameEl) {
                    assetKitNameEl.textContent = pack?.design
                        ? pack.label + " kit, click any asset to drop it on the canvas."
                        : "Base kit shown. Apply a Design Pack for a tailored set.";
                }
            };

            const addAssetNode = (assetId) => {
                const item = resolveAssetItem(assetId);
                if (!item) return;
                addCustomNode("asset", {
                    label: item.label,
                    asset: item.id,
                    content: "",
                    w: item.w,
                    h: item.h,
                    parentId: "",
                });
                setUploadStatus(customStatus, item.label + " added to the canvas.", "success");
            };

            const applyDesignPack = (packId, commit) => {
                const pack = decorationCatalog.find((item) => item.id === packId) || null;
                if (commit) {
                    state.decorationId = packId || null;
                    if (decorationSelect) {
                        const hasOption = Array.from(decorationSelect.options).some(
                            (option) => option.value === packId
                        );
                        if (hasOption) decorationSelect.value = packId || "";
                    }
                }
                applyCanvasTheme(pack);
                renderAssetPalette();
                renderPackGallery();
                renderCustomBuilder();
                if (commit) {
                    scheduleDraftSave();
                    setUploadStatus(customStatus, (pack ? pack.label : "Pack") + " theme applied.", "success");
                } else if (pack) {
                    setUploadStatus(customStatus, "Previewing " + pack.label + ". Unlock it to publish this look.", "info");
                }
            };

            const insertPackScaffold = (packId) => {
                const pack = decorationCatalog.find((item) => item.id === packId) || null;
                const scaffold = pack?.design?.scaffold;
                if (!Array.isArray(scaffold) || !scaffold.length) {
                    setUploadStatus(customStatus, "This pack has no starter layout.", "error");
                    return;
                }
                if (packIsUnlocked(pack)) {
                    applyDesignPack(packId, true);
                } else {
                    applyDesignPack(packId, false);
                }
                const offset = state.customLayout.nodes.length ? 220 : 0;
                let added = 0;
                scaffold.forEach((entry) => {
                    const node = addCustomNode(entry.type, {
                        label: entry.label || "",
                        content: entry.content || "",
                        asset: entry.asset || "",
                        font: entry.font || "",
                        x: Number(entry.x || 0) + offset,
                        y: Number(entry.y || 0) + offset,
                        w: entry.w,
                        h: entry.h,
                        parentId: "",
                    });
                    if (node) added += 1;
                });
                setBuilderMode("custom");
                state.customLayout.selectedId = null;
                renderCustomBuilder();
                scheduleDraftSave();
                setUploadStatus(
                    customStatus,
                    "Inserted " + added + " starter blocks from " + (pack ? pack.label : "the pack") + ".",
                    "success"
                );
            };

            const setBuilderTheme = (theme, persist = true) => {
                const value = theme === "light" ? "light" : "dark";
                if (customBuilderShell) customBuilderShell.classList.toggle("is-light", value === "light");
                if (themeToggleButton) themeToggleButton.setAttribute("aria-pressed", value === "light" ? "true" : "false");
                if (persist) {
                    try {
                        window.localStorage.setItem(BUILDER_THEME_KEY, value);
                    } catch (error) {
                        /* ignore storage errors */
                    }
                }
            };

            if (packGalleryEl) {
                packGalleryEl.addEventListener("click", (event) => {
                    const apply = event.target.closest("[data-custom-pack-apply]");
                    if (apply) {
                        applyDesignPack(apply.getAttribute("data-custom-pack-apply"), true);
                        return;
                    }
                    const layout = event.target.closest("[data-custom-pack-layout]");
                    if (layout) {
                        insertPackScaffold(layout.getAttribute("data-custom-pack-layout"));
                        return;
                    }
                    const preview = event.target.closest("[data-custom-pack-preview]");
                    if (preview) {
                        applyDesignPack(preview.getAttribute("data-custom-pack-preview"), false);
                    }
                });
            }
            if (assetPaletteEl) {
                assetPaletteEl.addEventListener("click", (event) => {
                    const chip = event.target.closest("[data-custom-asset]");
                    if (chip) addAssetNode(chip.getAttribute("data-custom-asset"));
                });
            }
            dockTabButtons.forEach((button) => {
                button.addEventListener("click", () => setDockTab(button.dataset.customDockTab));
            });
            if (themeToggleButton) {
                themeToggleButton.addEventListener("click", () => {
                    const isLight = customBuilderShell?.classList.contains("is-light");
                    setBuilderTheme(isLight ? "dark" : "light");
                });
            }
            try {
                const storedTheme = window.localStorage.getItem(BUILDER_THEME_KEY);
                if (storedTheme === "light") setBuilderTheme("light", false);
            } catch (error) {
                /* ignore storage errors */
            }
            setDockTab("design");
            renderPackGallery();
            renderAssetPalette();

            const applyDecorationOptions = (exp) => {
                if (!decorationSelect) return;
                const inv = exp?.decorations?.inventory || [];
                decorationInventory = Array.isArray(inv) ? inv.slice() : [];
                decorationSelect.innerHTML = '<option value="">Standard</option>';
                inv.forEach((id) => {
                    const pack = decorationCatalog.find((item) => item.id === id);
                    if (!pack) return;
                    const option = document.createElement("option");
                    option.value = pack.id;
                    option.textContent = pack.label;
                    decorationSelect.appendChild(option);
                });
                const active = exp?.decorations?.activePortfolio || state.decorationId;
                if (active && inv.includes(active)) {
                    decorationSelect.value = active;
                    state.decorationId = active;
                }
                decorationSelect.disabled = !inv.length;
                if (decorationHint) {
                    decorationHint.textContent = inv.length
                        ? "Applied if you own the overlay."
                        : "Buy style overlays in your profile to unlock them.";
                }
                if (window.VinDevsSelectPanel?.refresh) {
                    window.VinDevsSelectPanel.refresh();
                }
                const activePack = decorationCatalog.find((item) => item.id === state.decorationId) || null;
                if (activePack) applyCanvasTheme(activePack);
                renderPackGallery();
                renderAssetPalette();
                renderCustomBuilder();
            };

            document.addEventListener("vindevs:experience", (event) => {
                if (event?.detail) {
                    applyDecorationOptions(event.detail);
                }
            });

            if (window.VinDevsExperience) {
                applyDecorationOptions(window.VinDevsExperience);
            } else {
                fetch("/api/experience")
                    .then((res) => res.json())
                    .then((payload) => applyDecorationOptions(payload?.experience || null))
                    .catch(() => {});
            }

            const flashMessage = (message, type) => {
                if (document.body.classList.contains("portfolio-custom-mode")) {
                    setUploadStatus(
                        customStatus,
                        message,
                        type === "error" ? "error" : type === "success" ? "success" : "info"
                    );
                }
                if (!submitStatus) return;
                const colour = type === "error" ? "#ff5c5c" : type === "info" ? "#c5c7ce" : "#f2f2f2";
                submitStatus.style.display = "block";
                submitStatus.style.color = colour;
                submitStatus.textContent = message;
                window.clearTimeout(messageTimeout);
                messageTimeout = window.setTimeout(() => {
                    submitStatus.style.display = "none";
                }, 5000);
            };

            const setUploadStatus = (node, message, tone = "info") => {
                if (!node) return;
                if (!message) {
                    node.style.display = "none";
                    return;
                }
                const palette =
                    tone === "error"
                        ? "#ff5c5c"
                        : tone === "success"
                        ? "#f2f2f2"
                        : "#c5c7ce";
                node.style.display = "block";
                node.style.color = palette;
                node.textContent = message;
            };

            const CUSTOM_NODE_DEFAULTS = {
                hero: {
                    label: "Hero",
                    content: "Your strongest creator headline",
                    x: 96,
                    y: 80,
                    w: 680,
                    h: 190,
                },
                text: {
                    label: "Text",
                    content: "Describe the result, workflow, or proof this section shows.",
                    x: 140,
                    y: 315,
                    w: 460,
                    h: 150,
                },
                image: {
                    label: "Image",
                    content: "Image showcase",
                    x: 720,
                    y: 300,
                    w: 420,
                    h: 280,
                },
                model: {
                    label: "Model",
                    content: "3D model preview",
                    x: 180,
                    y: 560,
                    w: 360,
                    h: 210,
                },
                card: {
                    label: "Case Card",
                    content: "Project outcome, client type, budget, or delivery highlight.",
                    x: 670,
                    y: 660,
                    w: 410,
                    h: 180,
                },
                stats: {
                    label: "Stats",
                    content: "24 projects\\n98% satisfied\\n3 day turnaround",
                    x: 1020,
                    y: 110,
                    w: 420,
                    h: 180,
                },
                quote: {
                    label: "Client Quote",
                    content: "Fast delivery, clean communication, and production-ready assets.",
                    x: 140,
                    y: 820,
                    w: 520,
                    h: 190,
                },
                gallery: {
                    label: "Gallery",
                    content: "Featured media collection",
                    x: 720,
                    y: 900,
                    w: 640,
                    h: 300,
                },
                button: {
                    label: "Call to Action",
                    content: "Hire Me",
                    x: 140,
                    y: 500,
                    w: 260,
                    h: 82,
                },
                divider: {
                    label: "Divider",
                    content: "",
                    x: 120,
                    y: 760,
                    w: 1220,
                    h: 36,
                },
                page: {
                    label: "New Page",
                    content: "Page section for a tab, service, case study, or gallery.",
                    x: 120,
                    y: 1080,
                    w: 1160,
                    h: 520,
                },
                menu: {
                    label: "Selection Menu",
                    content: "Home\\nWork\\nContact",
                    x: 120,
                    y: 30,
                    w: 780,
                    h: 74,
                },
                color: {
                    label: "Color Block",
                    content: "#5fe3c5",
                    x: 1320,
                    y: 400,
                    w: 280,
                    h: 220,
                },
                slider: {
                    label: "Image Slider",
                    content: "Image slide one\\nImage slide two\\nImage slide three",
                    x: 760,
                    y: 1260,
                    w: 720,
                    h: 360,
                },
                assets: {
                    label: "Assets",
                    content: "Featured marketplace assets",
                    x: 1480,
                    y: 780,
                    w: 520,
                    h: 280,
                },
                marketplace: {
                    label: "Marketplace Posts",
                    content: "Live offers and verified services",
                    x: 1480,
                    y: 1100,
                    w: 520,
                    h: 280,
                },
                contact: {
                    label: "Contact",
                    content: "Add email, Discord, availability, and preferred request route.",
                    x: 120,
                    y: 1640,
                    w: 760,
                    h: 240,
                },
                tags: {
                    label: "Tags",
                    content: "UI\\nScripting\\nBlender\\nRoblox Studio",
                    x: 930,
                    y: 1640,
                    w: 520,
                    h: 220,
                },
                asset: {
                    label: "Asset",
                    content: "",
                    x: 1300,
                    y: 200,
                    w: 220,
                    h: 220,
                },
            };
            const CUSTOM_CANVAS_LIMITS = {
                x: 2680,
                y: 1880,
                w: 1800,
                h: 1200,
            };
            const CUSTOM_CANVAS_BOUNDS = {
                w: 2800,
                h: 2000,
            };
            const CUSTOM_NODE_TYPES = ["hero", "text", "image", "model", "card", "stats", "quote", "gallery", "button", "divider", "page", "menu", "color", "slider", "assets", "marketplace", "contact", "tags", "asset"];
            const clampNumber = (value, fallbackOrMin, minOrMax, maybeMax) => {
                const hasFallback = typeof maybeMax === "number";
                const fallback = fallbackOrMin;
                const min = hasFallback ? minOrMax : fallbackOrMin;
                const max = hasFallback ? maybeMax : minOrMax;
                const parsed = Number(value);
                const candidate = Number.isFinite(parsed) ? parsed : fallback;
                return Math.max(min, Math.min(max, candidate));
            };
            const customCanvasZoom = () => clampNumber(state.customLayout.zoom, 0.72, 0.4, 1.2);
            const setCustomZoom = (value, shouldSave = true) => {
                state.customLayout.zoom = clampNumber(value, 0.72, 0.4, 1.2);
                if (customCanvas) {
                    customCanvas.style.zoom = String(state.customLayout.zoom);
                }
                if (customZoomLabel) {
                    customZoomLabel.textContent = Math.round(state.customLayout.zoom * 100) + "%";
                }
                if (shouldSave) scheduleDraftSave();
            };
            const applyCustomZoom = (value) => {
                const zoom = clampNumber(value, 0.72, 0.4, 1.2);
                if (customCanvas) customCanvas.style.zoom = String(zoom);
                if (customZoomLabel) customZoomLabel.textContent = Math.round(zoom * 100) + "%";
            };
            const selectedCustomNode = () =>
                state.customLayout.nodes.find(
                    (node) => node.id === state.customLayout.selectedId
                ) || null;
            const parentCustomNode = (node) =>
                node?.parentId
                    ? state.customLayout.nodes.find((entry) => entry.id === node.parentId) || null
                    : null;
            const childCustomNodes = (id) =>
                state.customLayout.nodes
                    .filter((node) => node.parentId === id)
                    .sort((a, b) => Number(a.z || 1) - Number(b.z || 1));
            const customNodeGlobalRect = (node) => {
                let x = Number(node?.x || 0);
                let y = Number(node?.y || 0);
                let parent = parentCustomNode(node);
                const visited = new Set([node?.id]);
                while (parent && !visited.has(parent.id)) {
                    visited.add(parent.id);
                    x += Number(parent.x || 0);
                    y += Number(parent.y || 0);
                    parent = parentCustomNode(parent);
                }
                return {
                    x,
                    y,
                    w: Number(node?.w || 120),
                    h: Number(node?.h || 72),
                };
            };
            const customNodeBounds = (node) => {
                const parent = parentCustomNode(node);
                return parent
                    ? {
                          w: Math.max(120, Number(parent.w || 120)),
                          h: Math.max(72, Number(parent.h || 72)),
                      }
                    : CUSTOM_CANVAS_BOUNDS;
            };
            const isCustomDescendant = (candidate, parentId) => {
                let parent = parentCustomNode(candidate);
                const visited = new Set([candidate?.id]);
                while (parent && !visited.has(parent.id)) {
                    if (parent.id === parentId) return true;
                    visited.add(parent.id);
                    parent = parentCustomNode(parent);
                }
                return false;
            };
            const applyCustomPanelState = () => {
                if (!customBuilderShell) return;
                const panels = state.customLayout.panels || { left: true, right: true };
                customBuilderShell.classList.toggle("is-left-collapsed", panels.left === false);
                customBuilderShell.classList.toggle("is-right-collapsed", panels.right === false);
            };
            const setCustomPanel = (side, visible) => {
                state.customLayout.panels = {
                    left: state.customLayout.panels?.left !== false,
                    right: state.customLayout.panels?.right !== false,
                    [side]: Boolean(visible),
                };
                applyCustomPanelState();
                scheduleDraftSave();
            };
            const setBuilderMode = (mode, options = {}) => {
                state.customLayout.mode = mode === "custom" ? "custom" : "classic";
                if (builderChoice) {
                    builderChoice.hidden = true;
                }
                if (builderSwitcher) {
                    builderSwitcher.hidden = false;
                }
                document.body.classList.toggle("portfolio-custom-mode", state.customLayout.mode === "custom");
                if (state.customLayout.mode !== "custom") {
                    customBuilderShell?.classList.remove("is-playing");
                    document.body.classList.remove("custom-builder-play-active");
                    if (customPlayButton) {
                        customPlayButton.classList.remove("is-active");
                        const label = customPlayButton.querySelector("span");
                        if (label) label.textContent = "Play Test";
                    }
                }
                builderModeButtons.forEach((button) => {
                    const active = button.getAttribute("data-builder-mode") === state.customLayout.mode;
                    button.classList.toggle("is-active", active);
                    button.setAttribute("aria-selected", active ? "true" : "false");
                });
                builderModePanels.forEach((panel) => {
                    const active = panel.getAttribute("data-builder-mode-panel") === state.customLayout.mode;
                    panel.classList.toggle("is-active", active);
                    panel.hidden = !active;
                });
                if (options.scroll !== false) {
                    document.getElementById(
                        state.customLayout.mode === "custom"
                            ? "portfolio-custom-builder"
                            : "portfolio-classic-builder"
                    )?.scrollIntoView({ block: "start", behavior: "smooth" });
                }
                scheduleDraftSave();
            };
            const openBuilderStart = () => {
                customBuilderShell?.classList.remove("is-playing");
                document.body.classList.remove("portfolio-custom-mode", "custom-builder-play-active");
                if (builderChoice) builderChoice.hidden = false;
                if (builderSwitcher) builderSwitcher.hidden = true;
                builderModePanels.forEach((panel) => {
                    panel.classList.remove("is-active");
                    panel.hidden = true;
                });
                builderModeButtons.forEach((button) => {
                    button.classList.remove("is-active");
                    button.setAttribute("aria-selected", "false");
                });
                if (customPlayButton) {
                    customPlayButton.classList.remove("is-active");
                    const label = customPlayButton.querySelector("span");
                    if (label) label.textContent = "Play Test";
                }
                builderChoice?.scrollIntoView({ block: "start", behavior: "smooth" });
            };
            const setCustomPlayMode = (enabled) => {
                if (!customBuilderShell) return;
                const active = Boolean(enabled);
                customBuilderShell.classList.toggle("is-playing", active);
                document.body.classList.toggle("custom-builder-play-active", active);
                customCanvas?.setAttribute("aria-label", active ? "Portfolio website preview" : "Custom portfolio canvas");
                if (customPlayButton) {
                    customPlayButton.classList.toggle("is-active", active);
                    const label = customPlayButton.querySelector("span");
                    if (label) label.textContent = active ? "Exit" : "Play Test";
                }
                if (active) {
                    state.customLayout.selectedId = null;
                    if (customContextMenu) customContextMenu.hidden = true;
                    if (!state.previewUrl) {
                        setUploadStatus(
                            customStatus,
                            "Play mode renders your canvas exactly as the published page will look.",
                            "info"
                        );
                    }
                    if (!state.customLayout.activePageId) {
                        state.customLayout.activePageId =
                            state.customLayout.nodes.find((node) => node.type === "page")?.id || null;
                    }
                    if (customCanvasFrame) {
                        customCanvasFrame.scrollTop = 0;
                        customCanvasFrame.scrollLeft = 0;
                    }
                }
                applyCustomZoom(active ? 1 : state.customLayout.zoom);
                renderCustomBuilder();
            };
            const renderThumbnailPreview = () => {
                if (thumbnailUrlInput && thumbnailUrlInput.value !== (state.thumbnailUrl || "")) {
                    thumbnailUrlInput.value = state.thumbnailUrl || "";
                }
                if (!thumbnailPreview) return;
                const url = normalize(state.thumbnailUrl || "");
                thumbnailPreview.innerHTML = "";
                if (!url) {
                    const empty = document.createElement("span");
                    empty.textContent = "No thumbnail set";
                    thumbnailPreview.appendChild(empty);
                    return;
                }
                const img = document.createElement("img");
                img.src = url;
                img.alt = "Portfolio thumbnail preview";
                img.loading = "lazy";
                thumbnailPreview.appendChild(img);
            };
            const makeCustomNodeId = () =>
                "node-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
            const makeCustomNode = (type, overrides = {}) => {
                const defaults = CUSTOM_NODE_DEFAULTS[type] || CUSTOM_NODE_DEFAULTS.card;
                const maxZ =
                    state.customLayout.nodes.reduce(
                        (highest, node) => Math.max(highest, Number(node.z || 1)),
                        1
                    ) + 1;
                return {
                    id: makeCustomNodeId(),
                    type,
                    label: defaults.label,
                    content: defaults.content,
                    url: "",
                    font: "",
                    radius: type === "button" || type === "menu" ? 999 : 14,
                    color: type === "color" && canUseCustomPortfolioColors() ? BRAND_CUSTOM_ACCENT : "",
                    asset: "",
                    items: [],
                    parentId: "",
                    x: defaults.x,
                    y: defaults.y,
                    w: defaults.w,
                    h: defaults.h,
                    z: maxZ,
                    ...overrides,
                };
            };
            const nodeLines = (node) =>
                String(node.content || "")
                    .split("\\n")
                    .map((line) => line.trim())
                    .filter(Boolean);
            const customMenuItems = (node) => {
                if (Array.isArray(node.items) && node.items.length) {
                    return node.items
                        .map((item) => ({
                            id: normalize(item?.id || ""),
                            label: normalize(item?.label || ""),
                        }))
                        .filter((item) => item.id && item.label);
                }
                return nodeLines(node).map((label, index) => ({
                    id: "inline-" + index,
                    label,
                }));
            };
            // Rendering context for the shared published-page renderer. The
            // builder shows exactly what /portfolios/<slug> will emit.
            const builderRenderContext = (options = {}) => ({
                colorEnabled: canUseCustomPortfolioColors(),
                resolveUrl: (node) => {
                    const preview = normalize(node.previewUrl || "");
                    if (preview) return preview;
                    const url = normalize(node.url || "");
                    return VinCustomRenderer.isValidNodeUrl(url) ? url : "";
                },
                resolveAsset: (assetId) => resolveAssetItem(assetId),
                galleryImages: (() => {
                    const importedSite = /^https?:\/\//i.test(normalize(importUrlInput?.value || ""));
                    return state.media
                        .filter((item) => item.type === "IMAGE" && (item.previewUrl || item.url))
                        .filter(
                            (item) =>
                                !importedSite ||
                                !VinCustomRenderer.isImportedSitePreviewCaption(item.caption)
                        )
                        .map((item) => ({
                            url: item.previewUrl || item.url,
                            alt: item.caption || "Portfolio media",
                        }));
                })(),
                childrenOf: options.recursive ? (id) => childCustomNodes(id) : () => [],
            });
            const customNodeElementById = (id) =>
                id && customCanvas
                    ? customCanvas.querySelector('[data-custom-node-id="' + CSS.escape(id) + '"]')
                    : null;
            const syncCustomNodeElement = (node) => {
                const element = customNodeElementById(node?.id);
                if (!element) return;
                element.style.left = Number(node.x || 0) + "px";
                element.style.top = Number(node.y || 0) + "px";
                element.style.width = Number(node.w || 120) + "px";
                element.style.height = Number(node.h || 36) + "px";
            };
            const customHistory = { past: [], future: [] };
            let customHistoryKey = null;
            const snapshotCustomNodes = () => JSON.stringify(state.customLayout.nodes);
            const pushCustomHistory = (key = null) => {
                if (key && key === customHistoryKey) return;
                customHistoryKey = key;
                customHistory.past.push(snapshotCustomNodes());
                if (customHistory.past.length > 50) customHistory.past.shift();
                customHistory.future = [];
            };
            const restoreCustomHistory = (direction) => {
                const source = direction === "undo" ? customHistory.past : customHistory.future;
                if (!source.length) {
                    setUploadStatus(customStatus, direction === "undo" ? "Nothing to undo." : "Nothing to redo.", "info");
                    return;
                }
                const other = direction === "undo" ? customHistory.future : customHistory.past;
                other.push(snapshotCustomNodes());
                customHistoryKey = null;
                try {
                    state.customLayout.nodes = JSON.parse(source.pop());
                } catch (error) {
                    return;
                }
                if (!state.customLayout.nodes.some((node) => node.id === state.customLayout.selectedId)) {
                    state.customLayout.selectedId = null;
                }
                renderCustomBuilder();
                scheduleDraftSave();
            };
            const renderCustomPlaySurface = () => {
                if (!customCanvas) return;
                const surface = document.createElement("div");
                surface.className = "custom-play-surface";
                if (state.previewUrl) {
                    const url = new URL(state.previewUrl, window.location.origin);
                    url.searchParams.set("play", "1");
                    url.searchParams.set("t", String(Date.now()));
                    surface.innerHTML =
                        '<iframe class="custom-play-actual-frame" src="' +
                        escapeHtml(url.toString()) +
                        '" title="Actual portfolio preview" loading="eager" referrerpolicy="no-referrer"></iframe><div class="custom-play-actual-hint">Showing the saved portfolio route. Submit again after edits to refresh play mode.</div>';
                    customCanvas.appendChild(surface);
                    return;
                }
                const size = VinCustomRenderer.canvasSize(state.customLayout.nodes);
                surface.innerHTML =
                    '<div class="custom-play-exact"><div class="custom-published-frame"><div class="custom-published-canvas" style="width:' +
                    size.width +
                    "px;height:" +
                    size.height +
                    'px;">' +
                    VinCustomRenderer.renderCanvas(
                        state.customLayout.nodes,
                        builderRenderContext({ recursive: true })
                    ) +
                    '</div></div></div><div class="custom-play-actual-hint">Exact preview of your published canvas. Links are disabled while testing; submit to get a shareable page.</div>';
                customCanvas.appendChild(surface);
            };
            const renderCustomBuilder = () => {
                if (!customCanvas) return;
                applyCustomPanelState();
                applyCustomZoom(customBuilderShell?.classList.contains("is-playing") ? 1 : state.customLayout.zoom);
                customCanvas.querySelectorAll(".custom-published-node").forEach((node) => node.remove());
                customCanvas.querySelectorAll(".custom-play-surface").forEach((node) => node.remove());
                const sorted = [...state.customLayout.nodes].sort(
                    (a, b) => Number(a.z || 1) - Number(b.z || 1)
                );
                if (customBuilderShell?.classList.contains("is-playing")) {
                    renderCustomPlaySurface();
                    if (customDropHint) {
                        customDropHint.style.display = "none";
                    }
                    return;
                }
                const builderCtx = builderRenderContext();
                const nodeTemplate = document.createElement("template");
                const renderNodeElement = (node, host) => {
                    nodeTemplate.innerHTML = VinCustomRenderer.renderNode(node, builderCtx);
                    const element = nodeTemplate.content.firstElementChild;
                    if (!element) return;
                    const children = childCustomNodes(node.id);
                    element.dataset.customNodeId = node.id;
                    element.classList.toggle("is-selected", node.id === state.customLayout.selectedId);
                    element.insertAdjacentHTML(
                        "beforeend",
                        (children.length
                            ? '<span class="custom-node-dock-count">' + children.length + " nested</span>"
                            : "") +
                            '<span class="custom-node-resize" data-custom-resize aria-hidden="true"></span>'
                    );
                    host.appendChild(element);
                    children.forEach((child) => renderNodeElement(child, element));
                };
                sorted.filter((node) => !parentCustomNode(node)).forEach((node) => {
                    renderNodeElement(node, customCanvas);
                });
                if (customDropHint) {
                    customDropHint.style.display = state.customLayout.nodes.length ? "none" : "flex";
                }
                if (customLayerList) {
                    customLayerList.innerHTML = sorted
                        .slice()
                        .reverse()
                        .map(
                            (node) =>
                                '<div class="custom-layer-row ' +
                                (node.id === state.customLayout.selectedId ? "is-active" : "") +
                                '" draggable="true" data-custom-layer-row="' +
                                escapeHtml(node.id) +
                                '"><button type="button" data-custom-layer="' +
                                escapeHtml(node.id) +
                                '"><span>' +
                                escapeHtml(node.label || node.type) +
                                '</span><small>' +
                                escapeHtml(node.type) +
                                '</small>' +
                                (node.parentId ? '<em>nested</em>' : "") +
                                '</button><div class="custom-layer-format"><button type="button" aria-label="Move layer up" data-vd-tip="Move layer up" data-custom-layer-step="up" data-custom-layer-id="' +
                                escapeHtml(node.id) +
                                '"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button type="button" aria-label="Move layer down" data-vd-tip="Move layer down" data-custom-layer-step="down" data-custom-layer-id="' +
                                escapeHtml(node.id) +
                                '"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true"><path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div></div>'
                        )
                        .join("");
                }
                const selected = selectedCustomNode();
                if (customPropertyPanel && customPropertyEmpty) {
                    customPropertyPanel.hidden = !selected;
                    customPropertyEmpty.hidden = Boolean(selected);
                }
                if (selected) {
                    const syncField = (input, value) => {
                        if (input && document.activeElement !== input) input.value = value;
                    };
                    syncField(customProps.label, selected.label || "");
                    syncField(customProps.content, selected.content || "");
                    syncField(customProps.url, selected.url || "");
                    syncField(customProps.font, selected.font || "");
                    syncField(customProps.radius, String(Number(selected.radius || 14)));
                    if (customProps.color) {
                        if (document.activeElement !== customProps.color) {
                            customProps.color.value = selected.color || BRAND_CUSTOM_ACCENT;
                        }
                        customProps.color.disabled = !canUseCustomPortfolioColors();
                        customProps.color.setAttribute(
                            "data-vd-tip",
                            canUseCustomPortfolioColors()
                                ? "This color is applied through your active portfolio style overlay."
                                : "Activate a portfolio style overlay before changing custom colors."
                        );
                    }
                    syncField(customProps.x, String(Math.round(selected.x || 0)));
                    syncField(customProps.y, String(Math.round(selected.y || 0)));
                    syncField(customProps.w, String(Math.round(selected.w || 0)));
                    syncField(customProps.h, String(Math.round(selected.h || 0)));
                    if (customProps.detach) customProps.detach.hidden = !selected.parentId;
                    if (customProps.menuPagePanel && customProps.menuPages) {
                        const isMenu = selected.type === "menu";
                        customProps.menuPagePanel.hidden = !isMenu;
                        customProps.menuPages.innerHTML = isMenu
                            ? customMenuItems(selected)
                                  .map((item) => '<span class="custom-menu-page-chip">' + escapeHtml(item.label) + "</span>")
                                  .join("") || '<small>No pages assigned yet.</small>'
                            : "";
                    }
                } else if (customProps.menuPagePanel) {
                    customProps.menuPagePanel.hidden = true;
                }
            };
            const selectCustomNode = (id) => {
                if ((id || null) !== state.customLayout.selectedId) customHistoryKey = null;
                state.customLayout.selectedId = id || null;
                renderCustomBuilder();
            };
            // Toolbar adds only auto-nest into an explicitly selected page;
            // nesting into anything else is done by dragging onto it.
            const CUSTOM_NEST_PARENT_TYPES = ["page"];
            const viewportDropPoint = (w, h) => {
                if (!customCanvasFrame) return null;
                const zoom = customCanvasZoom();
                const width = Number(w || 0);
                const height = Number(h || 0);
                const x = (customCanvasFrame.scrollLeft + customCanvasFrame.clientWidth / 2) / zoom - width / 2;
                const y = (customCanvasFrame.scrollTop + customCanvasFrame.clientHeight / 2) / zoom - height / 2;
                return {
                    x: clampNumber(Math.round(x / 20) * 20, 0, Math.max(0, CUSTOM_CANVAS_BOUNDS.w - width)),
                    y: clampNumber(Math.round(y / 20) * 20, 0, Math.max(0, CUSTOM_CANVAS_BOUNDS.h - height)),
                };
            };
            const addCustomNode = (type, overrides = {}) => {
                const selected = selectedCustomNode();
                const parent = overrides.parentId
                    ? state.customLayout.nodes.find((node) => node.id === overrides.parentId) || null
                    : selected && CUSTOM_NEST_PARENT_TYPES.includes(selected.type)
                      ? selected
                      : null;
                const childIndex = parent ? childCustomNodes(parent.id).length : 0;
                const nestedWidth = Math.min(
                    CUSTOM_NODE_DEFAULTS[type]?.w || 320,
                    Math.max(120, Number(parent?.w || 0) - 48)
                );
                const nestedHeight = Math.min(
                    CUSTOM_NODE_DEFAULTS[type]?.h || 160,
                    Math.max(72, Number(parent?.h || 0) - 96)
                );
                const nestedOverrides =
                    parent && !overrides.parentId
                        ? {
                              parentId: parent.id,
                              x: 24 + (childIndex % 3) * 28,
                              y: 72 + childIndex * 44,
                              w: nestedWidth,
                              h: nestedHeight,
                          }
                        : {};
                if (state.customLayout.nodes.length >= MAX_CUSTOM_NODES) {
                    flashMessage("You can add up to " + MAX_CUSTOM_NODES + " custom blocks.", "error");
                    return null;
                }
                pushCustomHistory();
                const node = makeCustomNode(type, overrides);
                Object.assign(node, nestedOverrides, overrides);
                if (!node.parentId && overrides.x === undefined && overrides.y === undefined) {
                    const point = viewportDropPoint(node.w, node.h);
                    if (point) {
                        node.x = point.x;
                        node.y = point.y;
                    }
                }
                state.customLayout.nodes.push(node);
                selectCustomNode(node.id);
                scheduleDraftSave();
                return node;
            };
            const updateSelectedCustomNode = (patch, historyKey = null) => {
                const selected = selectedCustomNode();
                if (!selected) return;
                pushCustomHistory(historyKey ? selected.id + ":" + historyKey : null);
                Object.assign(selected, patch);
                renderCustomBuilder();
                scheduleDraftSave();
            };
            const collectCustomDescendants = (id, accumulator = new Set()) => {
                state.customLayout.nodes.forEach((node) => {
                    if (node.parentId === id && node.id !== id && !accumulator.has(node.id)) {
                        accumulator.add(node.id);
                        collectCustomDescendants(node.id, accumulator);
                    }
                });
                return accumulator;
            };
            const deleteSelectedCustomNode = () => {
                const id = state.customLayout.selectedId;
                if (!id) return;
                pushCustomHistory();
                const removal = collectCustomDescendants(id);
                removal.add(id);
                state.customLayout.nodes = state.customLayout.nodes.filter(
                    (node) => !removal.has(node.id)
                );
                state.customLayout.selectedId = null;
                renderCustomBuilder();
                scheduleDraftSave();
            };
            const duplicateSelectedCustomNode = () => {
                const selected = selectedCustomNode();
                if (!selected) return;
                const subtreeSize = collectCustomDescendants(selected.id).size + 1;
                if (state.customLayout.nodes.length + subtreeSize > MAX_CUSTOM_NODES) {
                    flashMessage("You can add up to " + MAX_CUSTOM_NODES + " custom blocks.", "error");
                    return;
                }
                pushCustomHistory();
                const zTop = state.customLayout.nodes.reduce(
                    (highest, node) => Math.max(highest, Number(node.z || 1)),
                    1
                );
                const idMap = new Map();
                const clones = [];
                const seen = new Set([selected.id]);
                const queue = [selected];
                while (queue.length) {
                    const original = queue.shift();
                    const copy = {
                        ...original,
                        id: makeCustomNodeId(),
                        items: Array.isArray(original.items)
                            ? original.items.map((item) => ({ ...item }))
                            : [],
                    };
                    idMap.set(original.id, copy.id);
                    if (original === selected) {
                        copy.x = Number(selected.x || 0) + 28;
                        copy.y = Number(selected.y || 0) + 28;
                        copy.z = zTop + 1;
                        copy.label = (selected.label || selected.type) + " copy";
                    } else {
                        copy.parentId = idMap.get(original.parentId) || "";
                    }
                    clones.push(copy);
                    childCustomNodes(original.id).forEach((child) => {
                        if (!seen.has(child.id)) {
                            seen.add(child.id);
                            queue.push(child);
                        }
                    });
                }
                state.customLayout.nodes.push(...clones);
                selectCustomNode(idMap.get(selected.id));
                scheduleDraftSave();
            };
            const layerSelectedCustomNode = (direction) => {
                const selected = selectedCustomNode();
                if (!selected) return;
                pushCustomHistory();
                const zValues = state.customLayout.nodes.map((node) => Number(node.z || 1));
                selected.z =
                    direction === "front"
                        ? Math.max(...zValues, 1) + 1
                        : Math.min(...zValues, 1) - 1;
                renderCustomBuilder();
                scheduleDraftSave();
            };
            const stepLayerNode = (id, direction) => {
                const node = state.customLayout.nodes.find((entry) => entry.id === id);
                if (!node) return;
                pushCustomHistory();
                const ordered = [...state.customLayout.nodes].sort(
                    (a, b) => Number(a.z || 1) - Number(b.z || 1)
                );
                ordered.forEach((entry, index) => {
                    entry.z = index + 1;
                });
                const index = ordered.indexOf(node);
                const neighbour = direction === "up" ? ordered[index + 1] : ordered[index - 1];
                if (neighbour) {
                    const swapZ = node.z;
                    node.z = neighbour.z;
                    neighbour.z = swapZ;
                }
                selectCustomNode(node.id);
                scheduleDraftSave();
            };
            const addPageToMenu = (menu, page) => {
                if (!menu || menu.type !== "menu" || !page || page.type !== "page") return false;
                const items = Array.isArray(menu.items) ? menu.items : [];
                if (items.some((item) => item?.id === page.id)) return false;
                pushCustomHistory();
                menu.items = items.concat([{ id: page.id, label: page.label || "Page" }]);
                menu.content = menu.items.map((item) => item.label || "Page").join("\\n");
                renderCustomBuilder();
                scheduleDraftSave();
                return true;
            };
            const findDockTarget = (node) => {
                if (!node) return null;
                const nodeRect = customNodeGlobalRect(node);
                const centerX = nodeRect.x + nodeRect.w / 2;
                const centerY = nodeRect.y + nodeRect.h / 2;
                return (
                    state.customLayout.nodes
                        .filter((entry) => entry.id !== node.id && !isCustomDescendant(entry, node.id))
                        .sort((a, b) => Number(b.z || 1) - Number(a.z || 1))
                        .find((entry) => {
                            const rect = customNodeGlobalRect(entry);
                            const left = rect.x;
                            const top = rect.y;
                            const right = left + rect.w;
                            const bottom = top + rect.h;
                            return centerX >= left && centerX <= right && centerY >= top && centerY <= bottom;
                        }) || null
                );
            };
            const dockNodeIfOverTarget = (node) => {
                if (!node || !customCanvas) return false;
                const target = findDockTarget(node);
                if (!target || target.id === node.parentId) return false;
                const nodeRect = customNodeGlobalRect(node);
                const targetRect = customNodeGlobalRect(target);
                node.parentId = target.id;
                node.x = clampNumber(nodeRect.x - targetRect.x, 0, Math.max(0, Number(target.w || 120) - Number(node.w || 120)));
                node.y = clampNumber(nodeRect.y - targetRect.y, 0, Math.max(0, Number(target.h || 72) - Number(node.h || 72)));
                if (target.type === "menu" && node.type === "page") {
                    addPageToMenu(target, node);
                }
                renderCustomBuilder();
                const targetEl = customCanvas.querySelector('[data-custom-node-id="' + CSS.escape(target.id) + '"]');
                targetEl?.classList.add("is-dock-hit");
                window.setTimeout(() => targetEl?.classList.remove("is-dock-hit"), 420);
                setUploadStatus(customStatus, (node.label || "Component") + " docked inside " + (target.label || target.type) + ".", "success");
                return true;
            };
            const detachSelectedCustomNode = () => {
                const selected = selectedCustomNode();
                if (!selected || !selected.parentId) return;
                pushCustomHistory();
                const rect = customNodeGlobalRect(selected);
                selected.parentId = "";
                selected.x = clampNumber(rect.x, 0, Math.max(0, CUSTOM_CANVAS_BOUNDS.w - rect.w));
                selected.y = clampNumber(rect.y, 0, Math.max(0, CUSTOM_CANVAS_BOUNDS.h - rect.h));
                renderCustomBuilder();
                scheduleDraftSave();
                setUploadStatus(customStatus, (selected.label || "Component") + " detached from its container.", "success");
            };
            const addSelectedPageToSelectedMenu = () => {
                const menu = selectedCustomNode();
                if (!menu || menu.type !== "menu") {
                    setUploadStatus(customStatus, "Select a menu block first.", "error");
                    return;
                }
                const page = state.customLayout.nodes.find(
                    (node) => node.type === "page" && !customMenuItems(menu).some((item) => item.id === node.id)
                );
                if (!page) {
                    setUploadStatus(customStatus, "Add a page block first.", "error");
                    return;
                }
                if (addPageToMenu(menu, page)) {
                    setUploadStatus(customStatus, "Page added to the selected menu.", "success");
                }
            };
            const syncCustomToClassic = async () => {
                const nodes = state.customLayout.nodes;
                const hero = nodes.find((node) => node.type === "hero");
                const textNodes = nodes.filter((node) => ["text", "card"].includes(node.type));
                const mediaNodes = nodes.filter((node) => ["image", "model"].includes(node.type) && node.url);
                if (hero && elements.title && !normalize(elements.title.value)) {
                    elements.title.value = hero.content || hero.label || "";
                }
                const bioHasContent = elements.bio && normalize(elements.bio.value).length > 0;
                if (
                    textNodes.length &&
                    elements.bio &&
                    (!bioHasContent ||
                        (await window.VinDialog.confirm({
                            title: "Replace classic bio?",
                            body: "Replace the classic bio with content generated from your canvas text blocks?",
                            confirmLabel: "Replace",
                        })))
                ) {
                    elements.bio.value = textNodes
                        .map((node) => "## " + (node.label || "Section") + "\\n" + (node.content || ""))
                        .join("\\n\\n")
                        .slice(0, 2000);
                }
                mediaNodes.forEach((node) => {
                    if (state.media.length >= MAX_MEDIA) return;
                    if (state.media.some((item) => item.url === node.url)) return;
                    state.media.push(
                        normalizeMediaItem({
                            type: node.type === "model" ? "MODEL" : "IMAGE",
                            url: node.url,
                            caption: node.label || node.content || "Custom canvas media",
                        })
                    );
                });
                renderMediaList();
                updatePreview();
                saveDraft(false);
                setUploadStatus(customStatus, "Custom canvas synced into the classic portfolio fields.", "success");
            };
            const addCustomStarter = (template) => {
                if (template !== "service-custom" && template !== "case-study-custom") return;
                const offset = state.customLayout.nodes.length ? 180 : 0;
                if (template === "service-custom") {
                    addCustomNode("hero", {
                        label: "Hero",
                        content: "Your name, your strongest skill, and the kind of client you help.",
                        x: 180 + offset,
                        y: 140 + offset,
                        w: 760,
                        h: 230,
                    });
                    addCustomNode("stats", {
                        label: "Proof stats",
                        content: "24 projects\\n98% satisfied\\n3 day turnaround",
                        x: 180 + offset,
                        y: 410 + offset,
                        w: 420,
                        h: 180,
                    });
                    addCustomNode("gallery", {
                        label: "Featured work",
                        content: "Your best visual proof appears here.",
                        x: 640 + offset,
                        y: 410 + offset,
                        w: 480,
                        h: 240,
                    });
                    addCustomNode("contact", {
                        label: "Work with me",
                        content: "Tell buyers how to reach you and what to send first.",
                        x: 180 + offset,
                        y: 690 + offset,
                        w: 520,
                        h: 170,
                    });
                    setUploadStatus(customStatus, "Service page starter added to the canvas.", "success");
                }
                if (template === "case-study-custom") {
                    const page = addCustomNode("page", {
                        label: "Case Study",
                        content: "Project overview, goal, process, result.",
                        x: 160 + offset,
                        y: 120 + offset,
                        w: 900,
                        h: 560,
                    });
                    addCustomNode("hero", {
                        parentId: page?.id || "",
                        label: "Project headline",
                        content: "What you made and why it mattered.",
                        x: 34,
                        y: 70,
                        w: 520,
                        h: 160,
                    });
                    addCustomNode("card", {
                        parentId: page?.id || "",
                        label: "Outcome",
                        content: "Add measurable results, delivery time, and client impact.",
                        x: 34,
                        y: 260,
                        w: 360,
                        h: 160,
                    });
                    addCustomNode("gallery", {
                        parentId: page?.id || "",
                        label: "Project gallery",
                        content: "Add before, after, and final shots.",
                        x: 430,
                        y: 250,
                        w: 390,
                        h: 220,
                    });
                    setUploadStatus(customStatus, "Case-study starter added to the canvas.", "success");
                }
                setBuilderMode("custom");
                renderCustomBuilder();
                scheduleDraftSave();
            };

            const toggleMediaUpload = () => {
                const type = mediaType ? mediaType.value : "";
                const isModel = type === "MODEL";
                const isDocument = type === "DOCUMENT";
                const isAudio = type === "AUDIO";

                if (mediaUploadBlock) {
                    mediaUploadBlock.style.display = isModel ? "flex" : "none";
                    if (!isModel) {
                        setUploadStatus(mediaUploadStatus, "");
                    }
    }

                if (documentUploadBlock) {
                    documentUploadBlock.style.display = isDocument ? "flex" : "none";
                    if (!isDocument) {
                        setUploadStatus(documentUploadStatus, "");
                    }
                }

                if (audioUploadBlock) {
                    audioUploadBlock.style.display = isAudio ? "flex" : "none";
                    if (!isAudio) {
                        setUploadStatus(audioUploadStatus, "");
                    }
                }

                if (mediaUrl) {
                    mediaUrl.disabled = isModel || isDocument || isAudio;
                    mediaUrl.placeholder = isModel
                        ? "Use Import Local Model"
                        : isDocument
                        ? "Use Upload Document"
                        : isAudio
                        ? "Use Upload Audio"
                        : "https://cdn...";
                    if (!isModel && !isDocument && !isAudio && !mediaUrl.value) {
                        mediaUrl.placeholder = "https://cdn...";
                    }
                }

                if (mediaAdd) {
                    mediaAdd.disabled = isModel || isDocument || isAudio;
                    mediaAdd.setAttribute(
                        "data-vd-tip",
                        isModel || isDocument || isAudio
                            ? "Use the upload controls for this media type"
                            : "Add to gallery"
                    );
                }
            };

            const scheduleDraftSave = () => {
                window.clearTimeout(draftTimeout);
                draftTimeout = window.setTimeout(() => {
                    saveDraft(false);
                }, 800);
            };
            const canUseCustomPortfolioColors = () =>
                Boolean(
                    state.decorationId &&
                        decorationCatalog.some((item) => item.id === state.decorationId)
                );

            if (decorationSelect) {
                decorationSelect.addEventListener("change", () => {
                    state.decorationId = decorationSelect.value || null;
                    const pack = decorationCatalog.find((item) => item.id === state.decorationId) || null;
                    applyCanvasTheme(pack);
                    renderAssetPalette();
                    renderPackGallery();
                    renderCustomBuilder();
                    scheduleDraftSave();
                });
            }

            const pushMediaItem = (item, announceMessage) => {
                if (state.media.length >= MAX_MEDIA) {
                    flashMessage("You can feature up to " + MAX_MEDIA + " gallery items.", "error");
                    return false;
                }
                const normalized = normalizeMediaItem(item);
                state.media.push(normalized);
                if (!state.featuredMediaId) {
                    state.featuredMediaId = normalized.id;
                }
                renderMediaList();
                updatePreview();
                scheduleDraftSave();
                if (announceMessage) {
                    flashMessage(announceMessage, "success");
                }
                return normalized;
            };

            const uploadModelFile = async (file) => {
                if (!file) return;
                const extension = file.name
                    ? "." + ((file.name.split(".").pop() || "").toLowerCase())
                    : "";
                if (!ALLOWED_MODEL_EXTENSIONS.includes(extension)) {
                    setUploadStatus(mediaUploadStatus, "Unsupported model format.", "error");
                    flashMessage("Unsupported model format. Use glb/gltf/fbx/obj/stl/ply.", "error");
                    return;
                }
                if (file.size > MAX_MODEL_BYTES) {
                    setUploadStatus(mediaUploadStatus, "Model exceeds 25 MB limit.", "error");
                    flashMessage("Model exceeds the 25 MB limit. Optimise and try again.", "error");
                    return;
                }

                try {
                    setUploadStatus(mediaUploadStatus, "Uploading " + file.name + "...", "info");
                    if (mediaUploadTrigger) {
                        mediaUploadTrigger.disabled = true;
                        mediaUploadTrigger.textContent = "Uploading...";
                    }

                    const response = await fetch("/api/models/import?filename=" + encodeURIComponent(file.name), {
                        method: "POST",
                        headers: {
                            "X-Model-Original-Name": file.name,
                        },
                        body: file,
                    });

                    const payload = await response.json().catch(() => ({}));
                    if (!response.ok || !payload?.success || !payload?.file?.url) {
                        const message = payload?.error || "Failed to upload model.";
                        throw new Error(message);
                    }

                    const caption = mediaCaption ? normalize(mediaCaption.value) : "";
                    const uploadedItem = pushMediaItem(
                        {
                            type: "MODEL",
                            url: payload.file.url,
                            caption: caption || payload.file.originalName || "3D asset",
                        },
                        "Model uploaded and added to your gallery."
                    );

                    if (mediaUrl) {
                        mediaUrl.value = "";
                    }
                    if (mediaCaption) {
                        mediaCaption.value = "";
                        mediaCaption.placeholder = "Explain what this model highlights.";
                    }

                    setUploadStatus(mediaUploadStatus, "Ready: " + payload.file.originalName, "success");
                    return uploadedItem || null;
                } catch (error) {
                    const message = error && error.message ? error.message : "Model upload failed.";
                    setUploadStatus(mediaUploadStatus, message, "error");
                    flashMessage(message, "error");
                    return null;
                } finally {
                    if (mediaUploadTrigger) {
                        mediaUploadTrigger.disabled = false;
                        mediaUploadTrigger.textContent = "Import Local Model";
                    }
                }
            };

            const uploadImageFile = async (file) => {
                if (!file) return null;
                const extension = file.name
                    ? "." + ((file.name.split(".").pop() || "").toLowerCase())
                    : "";
                const allowed = [".png", ".jpg", ".jpeg", ".webp", ".gif"];
                if (!allowed.includes(extension) || !file.type.startsWith("image/")) {
                    setUploadStatus(customStatus, "Unsupported image format.", "error");
                    return null;
                }
                if (file.size > 12 * 1024 * 1024) {
                    setUploadStatus(customStatus, "Image exceeds the 12 MB limit.", "error");
                    return null;
                }

                try {
                    const response = await fetch(
                        "/api/images/import?filename=" + encodeURIComponent(file.name),
                        {
                            method: "POST",
                            headers: {
                                "X-Image-Original-Name": file.name,
                                "Content-Type": file.type || "application/octet-stream",
                            },
                            body: file,
                        }
                    );
                    const payload = await response.json().catch(() => ({}));
                    if (!response.ok || !payload?.success || !payload?.file?.path) {
                        throw new Error(payload?.error || "Failed to upload image.");
                    }
                    return payload.file;
                } catch (error) {
                    setUploadStatus(
                        customStatus,
                        error && error.message ? error.message : "Image upload failed.",
                        "error"
                    );
                    return null;
                }
            };

            const uploadDocumentFile = async (file) => {
                if (!file) return;
                const extension = file.name
                    ? "." + ((file.name.split(".").pop() || "").toLowerCase())
                    : "";
                if (!ALLOWED_DOCUMENT_EXTENSIONS.includes(extension)) {
                    setUploadStatus(documentUploadStatus, "Unsupported document type.", "error");
                    flashMessage("Unsupported document format.", "error");
                    return;
                }
                if (file.size > MAX_DOCUMENT_BYTES) {
                    setUploadStatus(documentUploadStatus, "Document exceeds size limit.", "error");
                    flashMessage("Document exceeds the 20 MB limit.", "error");
                    return;
                }

                try {
                    setUploadStatus(documentUploadStatus, "Uploading " + file.name + "...", "info");
                    if (documentUploadTrigger) {
                        documentUploadTrigger.disabled = true;
                        documentUploadTrigger.textContent = "Uploading...";
                    }

                    const response = await fetch("/api/documents/import?filename=" + encodeURIComponent(file.name), {
                        method: "POST",
                        headers: {
                            "X-Document-Original-Name": file.name,
                        },
                        body: file,
                    });

                    const payload = await response.json().catch(() => ({}));
                    if (!response.ok || !payload?.success || !payload?.file?.url) {
                        const message = payload?.error || "Failed to upload document.";
                        throw new Error(message);
                    }

                    const caption = mediaCaption ? normalize(mediaCaption.value) : "";
                    pushMediaItem(
                        {
                            type: "DOCUMENT",
                            url: payload.file.path || payload.file.url,
                            previewUrl: payload.file.url,
                            caption: caption || payload.file.originalName || "Document",
                        },
                        "Document uploaded and added to your gallery."
                    );

                    if (mediaUrl) {
                        mediaUrl.value = "";
                    }
                    if (mediaCaption) {
                        mediaCaption.value = "";
                        mediaCaption.placeholder = "Caption (optional)";
                    }

                    setUploadStatus(documentUploadStatus, "Ready: " + payload.file.originalName, "success");
                } catch (error) {
                    const message = error && error.message ? error.message : "Document upload failed.";
                    setUploadStatus(documentUploadStatus, message, "error");
                    flashMessage(message, "error");
                } finally {
                    if (documentUploadTrigger) {
                        documentUploadTrigger.disabled = false;
                        documentUploadTrigger.textContent = "Upload Document";
                    }
                    if (documentUploadFile) {
                        documentUploadFile.value = "";
                    }
                }
            };

            const uploadAudioFile = async (file) => {
                if (!file) return;
                const extension = file.name
                    ? "." + ((file.name.split(".").pop() || "").toLowerCase())
                    : "";
                if (!ALLOWED_AUDIO_EXTENSIONS.includes(extension)) {
                    setUploadStatus(audioUploadStatus, "Unsupported audio format.", "error");
                    flashMessage("Unsupported audio format. Use MP3/WAV/OGG/M4A/AAC/FLAC.", "error");
                    return;
                }
                if (file.size > MAX_AUDIO_BYTES) {
                    setUploadStatus(audioUploadStatus, "Audio exceeds size limit.", "error");
                    flashMessage("Audio exceeds the 25 MB limit.", "error");
                    return;
                }

                try {
                    setUploadStatus(audioUploadStatus, "Uploading " + file.name + "...", "info");
                    if (audioUploadTrigger) {
                        audioUploadTrigger.disabled = true;
                        audioUploadTrigger.textContent = "Uploading...";
                    }

                    const response = await fetch("/api/audio/import?filename=" + encodeURIComponent(file.name), {
                        method: "POST",
                        headers: {
                            "X-Audio-Original-Name": file.name,
                        },
                        body: file,
                    });

                    const payload = await response.json().catch(() => ({}));
                    if (!response.ok || !payload?.success || !payload?.file?.url) {
                        const message = payload?.error || "Failed to upload audio.";
                        throw new Error(message);
                    }

                    const caption = mediaCaption ? normalize(mediaCaption.value) : "";
                    pushMediaItem(
                        {
                            type: "AUDIO",
                            url: payload.file.path || payload.file.url,
                            previewUrl: payload.file.url,
                            caption: caption || payload.file.originalName || "Audio sample",
                        },
                        "Audio uploaded and added to your gallery."
                    );

                    if (mediaUrl) {
                        mediaUrl.value = "";
                    }
                    if (mediaCaption) {
                        mediaCaption.value = "";
                        mediaCaption.placeholder = "What does this audio demonstrate?";
                    }

                    setUploadStatus(audioUploadStatus, "Ready: " + payload.file.originalName, "success");
                } catch (error) {
                    const message = error && error.message ? error.message : "Audio upload failed.";
                    setUploadStatus(audioUploadStatus, message, "error");
                    flashMessage(message, "error");
                } finally {
                    if (audioUploadTrigger) {
                        audioUploadTrigger.disabled = false;
                        audioUploadTrigger.textContent = "Upload Audio";
                    }
                    if (audioUploadFile) {
                        audioUploadFile.value = "";
                    }
                }
            };

            const collectDraftPayload = () => ({
                title: elements.title ? elements.title.value : "",
                tagline: elements.tagline ? elements.tagline.value : "",
                bio: elements.bio ? elements.bio.value : "",
                availability: elements.availability ? elements.availability.value : "",
                rateCard: elements.rate ? elements.rate.value : "",
                contactEmail: elements.contact ? elements.contact.value : "",
                highlightVideoUrl: elements.highlight ? elements.highlight.value : "",
                customDomainIntent: elements.domain ? elements.domain.value : "",
                importSourceUrl: importUrlInput ? importUrlInput.value : "",
                autoAttach: elements.autoAttach ? elements.autoAttach.checked : false,
                questionnaire: {
                    name: questionnaire.name ? questionnaire.name.value : "",
                    skills: questionnaire.skills ? questionnaire.skills.value : "",
                    about: questionnaire.about ? questionnaire.about.value : "",
                    experience: questionnaire.experience ? questionnaire.experience.value : "",
                    mainWork: questionnaire.mainWork ? questionnaire.mainWork.value : "",
                    bestProof: questionnaire.bestProof ? questionnaire.bestProof.value : "",
                    clientType: questionnaire.clientType ? questionnaire.clientType.value : "",
                    budgetStyle: questionnaire.budgetStyle ? questionnaire.budgetStyle.value : "",
                },
                focusAreas: state.focusAreas,
                primaryTools: state.primaryTools,
                media: state.media,
                links: state.links,
                featuredMediaId: state.featuredMediaId,
                decorationId: state.decorationId,
                thumbnailUrl: state.thumbnailUrl,
                customLayout: state.customLayout,
            });

            const saveDraft = (showToast) => {
                try {
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(collectDraftPayload()));
                    if (showToast) {
                        flashMessage("Draft saved locally.", "success");
                    }
                } catch (error) {
                    if (showToast) {
                        flashMessage("Unable to save the draft locally.", "error");
                    }
                }
            };

            // Bare toLocaleString() prints "6/28/2026, 4:05:17 AM", an
            // ambiguous date plus seconds nobody needs on a publish receipt.
            const formatDateTime = (input) => {
                if (!input) return null;
                try {
                    const date = new Date(input);
                    if (Number.isNaN(date.getTime())) return null;
                    return date.toLocaleString(undefined, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                    });
                } catch (error) {
                    return null;
                }
            };

            const updateStatusUi = () => {
                if (!statusBadge || !statusDescription) return;
                const status = state.status || "Draft";
                const hasImportedSourceLink = state.links.some((item) => {
                    const label = normalize(item?.label || "");
                    const url = normalize(item?.url || "");
                    return (
                        /imported source site/i.test(label) &&
                        /^https?:\/\//i.test(url)
                    );
                });
                const palette = {
                    // Same seven states the published page describes in
                    // describePortfolioStatus(). These labels had drifted into
                    // their own Title Case wording ("Needs Updates", "Update and
                    // Resubmit") and promised timings the review queue does not
                    // commit to ("shortly", "soon"). Keep the two in step.
                    Draft: { label: "Draft", colour: "#8892ff", description: "Only you and VinDevs staff can see this. Submit it for review when it is ready." },
                    PendingReview: { label: "In review", colour: "#f5d216", description: "Staff are reviewing the version you submitted." },
                    Approved: {
                        label: state.isPublic
                            ? "Published"
                            : hasImportedSourceLink
                            ? "Approved, payment required"
                            : "Approved",
                        colour: "#16f59b",
                        description: state.isPublic
                            ? "Anyone with the link can open this portfolio."
                            : hasImportedSourceLink
                            ? "Staff approved it. Complete the importer checkout from your DM to make it public."
                            : "Staff approved it. It stays private until staff publish it.",
                    },
                    RevisionsRequired: {
                        label: "Changes requested",
                        colour: "#ff9f43",
                        description: state.reviewFeedback ? state.reviewFeedback : "Staff asked for changes. Update the portfolio, then send it for review again.",
                    },
                    Rejected: {
                        label: "Not approved",
                        colour: "#ff5c5c",
                        description: state.reviewFeedback ? state.reviewFeedback : "Staff did not approve this version. Update it and send it for review again.",
                    },
                    Suspended: {
                        label: "Hidden by staff",
                        colour: "#ff5c5c",
                        description: state.reviewFeedback ? state.reviewFeedback : "This portfolio is hidden from the public. Contact VinDevs staff for the reason.",
                    },
                };
                const meta = palette[status] || palette.Draft;
                statusBadge.textContent = meta.label;
                statusBadge.dataset.status = status;
                statusBadge.style.setProperty("--status-colour", meta.colour);
                const reviewTime = formatDateTime(state.reviewedAt);
                const publishedTime = formatDateTime(state.publishedAt);
                if (status === "Approved" && publishedTime) {
                    statusDescription.textContent = meta.description + " Published " + publishedTime + ".";
                } else if (status === "PendingReview" && reviewTime) {
                    statusDescription.textContent = "Submitted " + reviewTime + ". " + meta.description;
                } else {
                    statusDescription.textContent = meta.description;
                }

                if (shareGroup) {
                    if (state.slug) {
                        shareGroup.style.display = "block";
                    } else {
                        shareGroup.style.display = "none";
                    }
                }

                if (shareCopyButton) {
                    if (state.isPublic && state.shareUrl) {
                        shareCopyButton.disabled = false;
                        shareCopyButton.setAttribute("data-link", state.shareUrl);
                        shareCopyButton.textContent = "Copy public link";
                        shareCopyButton.setAttribute("data-vd-tip", "Copy your public VinDevs portfolio link.");
                    } else {
                        shareCopyButton.disabled = true;
                        shareCopyButton.setAttribute("data-link", "");
                        if (status === "Approved" && hasImportedSourceLink) {
                            shareCopyButton.textContent = "Public link locked until payment";
                            shareCopyButton.setAttribute(
                                "data-vd-tip",
                                "This imported portfolio is approved, but publishing unlocks after importer checkout."
                            );
                        } else {
                            shareCopyButton.textContent = "Public link locked until approval";
                            shareCopyButton.setAttribute(
                                "data-vd-tip",
                                "Staff must approve this portfolio before a public link works."
                            );
                        }
                    }
                }

                if (previewCopyButton) {
                    if (state.previewUrl) {
                        previewCopyButton.disabled = false;
                        previewCopyButton.setAttribute("data-link", state.previewUrl);
                        previewCopyButton.textContent = "Copy private preview";
                    } else {
                        previewCopyButton.disabled = true;
                        previewCopyButton.setAttribute("data-link", "");
                        previewCopyButton.textContent = "Private preview unavailable";
                    }
                }

                updateLivePreviewAvailability();
                if (livePreviewMode === "live" && state.previewUrl) {
                    refreshLivePreview();
                }

                if (shareNativeButton) {
                    const link = state.isPublic && state.shareUrl ? state.shareUrl : state.previewUrl || "";
                    shareNativeButton.disabled = !link;
                    shareNativeButton.setAttribute("data-link", link);
                    shareNativeButton.textContent = link ? "Share link" : "Share unavailable";
                }
            };

            const updatePreview = () => {
                if (previewNodes.title && elements.title) {
                    const value = normalize(elements.title.value) || "Untitled Portfolio";
                    previewNodes.title.textContent = value;
                }
                if (previewNodes.tagline && elements.tagline) {
                    const value = normalize(elements.tagline.value) || "Set a tagline that sells your craft in one confident sentence.";
                    previewNodes.tagline.textContent = value;
                }
                if (previewNodes.bio && elements.bio) {
                    const raw = typeof elements.bio.value === "string" ? elements.bio.value : "";
                    const value = raw.trim().length
                        ? raw
                        : "Start writing your hero story, highlight flagship projects, and include measurable wins.";
                    previewNodes.bio.innerHTML = renderMarkdown(value);
                }
                if (previewNodes.availability && elements.availability) {
                    const value = normalize(elements.availability.value);
                    previewNodes.availability.textContent = value ? "Availability: " + value : "Availability: -";
                }
                if (previewNodes.rate && elements.rate) {
                    const value = normalize(elements.rate.value);
                    previewNodes.rate.textContent = value ? "Rates: " + value : "Rates: -";
                }

                if (previewNodes.storyMediaCount) {
                    previewNodes.storyMediaCount.textContent =
                        state.media.length === 1
                            ? "1 piece"
                            : state.media.length + " pieces";
                }
                if (previewNodes.storyFocusCount) {
                    const focusSignalCount =
                        state.focusAreas.length + state.primaryTools.length;
                    previewNodes.storyFocusCount.textContent =
                        focusSignalCount === 1
                            ? "1 signal"
                            : focusSignalCount + " signals";
                }
                if (previewNodes.storyProofCount) {
                    const proofCount =
                        state.links.length +
                        (normalize(elements.contact?.value || "").length ? 1 : 0) +
                        (normalize(elements.highlight?.value || "").length ? 1 : 0);
                    previewNodes.storyProofCount.textContent =
                        proofCount === 1 ? "1 proof" : proofCount + " proofs";
                }

                if (previewNodes.featuredMedia) {
                    previewNodes.featuredMedia.innerHTML = "";
                    syncPreviewMediaIndex();
                    const featured =
                        state.media[previewMediaIndex] || getFeaturedMedia();
                    if (featured && featured.url) {
                        if (previewNodes.showcaseShell) {
                            previewNodes.showcaseShell.style.display = "grid";
                        }
                        previewNodes.featuredMedia.style.display = "flex";
                        const card = renderPreviewMediaCard(featured, {
                            featured: true,
                        });
                        previewNodes.featuredMedia.appendChild(card);
                    } else {
                        if (previewNodes.showcaseShell) {
                            previewNodes.showcaseShell.style.display = "none";
                        }
                        previewNodes.featuredMedia.style.display = "none";
                    }
                }

                if (previewNodes.focusSection && previewNodes.focusList) {
                    previewNodes.focusList.innerHTML = "";
                    if (state.focusAreas.length) {
                        previewNodes.focusSection.style.display = "block";
                        state.focusAreas.slice(0, MAX_FOCUS).forEach((value) => {
                            const chip = document.createElement("span");
                            chip.className = "preview-chip";
                            chip.textContent = value;
                            previewNodes.focusList.appendChild(chip);
                        });
                    } else {
                        previewNodes.focusSection.style.display = "none";
                    }
                }

                if (previewNodes.toolsSection && previewNodes.toolsList) {
                    previewNodes.toolsList.innerHTML = "";
                    if (state.primaryTools.length) {
                        previewNodes.toolsSection.style.display = "block";
                        state.primaryTools.slice(0, MAX_TOOLS).forEach((value) => {
                            const chip = document.createElement("span");
                            chip.className = "preview-chip muted";
                            chip.textContent = value;
                            previewNodes.toolsList.appendChild(chip);
                        });
                    } else {
                        previewNodes.toolsSection.style.display = "none";
                    }
                }

                if (previewNodes.gallerySection && previewNodes.galleryList) {
                    previewNodes.galleryList.innerHTML = "";
                    if (state.media.length) {
                        previewNodes.gallerySection.style.display = "block";
                        if (previewNodes.galleryProgress) {
                            previewNodes.galleryProgress.textContent =
                                previewMediaIndex + 1 + " / " + state.media.length;
                        }
                        state.media.forEach((item, index) => {
                            const button = document.createElement("button");
                            button.type = "button";
                            button.className = "preview-gallery-card";
                            if (index === previewMediaIndex) {
                                button.classList.add("is-active");
                            }
                            if (item.id && item.id === state.featuredMediaId) {
                                button.classList.add("is-featured");
                            }
                            button.setAttribute(
                                "aria-label",
                                "Preview showcase item " + (index + 1)
                            );
                            button.addEventListener("click", () =>
                                setPreviewMediaIndex(index)
                            );
                            button.appendChild(renderPreviewMediaCard(item));
                            previewNodes.galleryList.appendChild(button);
                        });
                    } else {
                        previewNodes.gallerySection.style.display = "none";
                        if (previewNodes.galleryProgress) {
                            previewNodes.galleryProgress.textContent = "0 / 0";
                        }
                    }
                }

                if (previewNodes.galleryPrev instanceof HTMLButtonElement) {
                    previewNodes.galleryPrev.disabled = previewMediaIndex <= 0;
                }
                if (previewNodes.galleryNext instanceof HTMLButtonElement) {
                    previewNodes.galleryNext.disabled =
                        !state.media.length || previewMediaIndex >= state.media.length - 1;
                }

                if (previewNodes.linksSection && previewNodes.linksList) {
                    previewNodes.linksList.innerHTML = "";
                    if (state.links.length) {
                        previewNodes.linksSection.style.display = "block";
                        state.links.slice(0, MAX_LINKS).forEach((item) => {
                            const row = document.createElement("li");
                            const anchor = document.createElement("a");
                            anchor.href = item.url;
                            anchor.target = "_blank";
                            anchor.rel = "noopener";
                            anchor.textContent = item.label;
                            row.appendChild(anchor);
                            previewNodes.linksList.appendChild(row);
                        });
                    } else {
                        previewNodes.linksSection.style.display = "none";
                    }
                }

                if (previewNodes.contactSection && previewNodes.contact && elements.contact) {
                    const value = normalize(elements.contact.value);
                    if (value) {
                        previewNodes.contactSection.style.display = "block";
                        previewNodes.contact.textContent = "Reach me at " + value + " or leave a marketplace request.";
                    } else {
                        previewNodes.contactSection.style.display = "none";
                    }
                }

                if (previewNodes.highlightSection && previewNodes.highlightLink && elements.highlight) {
                    const value = normalize(elements.highlight.value);
                    if (value) {
                        previewNodes.highlightSection.style.display = "block";
                        previewNodes.highlightLink.href = value;
                        previewNodes.highlightLink.textContent = "Open showcase video";
                    } else {
                        previewNodes.highlightSection.style.display = "none";
                        previewNodes.highlightLink.href = "#";
                    }
                }
            };

            const renderFocusList = () => {
                if (!focusList) return;
                focusList.innerHTML = "";
                if (!state.focusAreas.length) {
                    const placeholder = document.createElement("span");
                    placeholder.className = "empty-chip";
                    placeholder.textContent = "Add up to six focus areas.";
                    focusList.appendChild(placeholder);
                    return;
                }
                state.focusAreas.forEach((value, index) => {
                    const chip = document.createElement("span");
                    chip.className = "tag-chip";
                    chip.textContent = value;
                    const remove = document.createElement("button");
                    remove.type = "button";
                    remove.className = "tag-chip-remove";
                    remove.setAttribute("data-action", "remove-focus");
                    remove.setAttribute("data-index", String(index));
                    remove.setAttribute("aria-label", "Remove");
                    remove.setAttribute("data-vd-tip", "Remove");
                    remove.textContent = "x";
                    chip.appendChild(remove);
                    focusList.appendChild(chip);
                });
            };

            const renderToolList = () => {
                if (!toolList) return;
                toolList.innerHTML = "";
                if (!state.primaryTools.length) {
                    const placeholder = document.createElement("span");
                    placeholder.className = "empty-chip";
                    placeholder.textContent = "List the tools you rely on.";
                    toolList.appendChild(placeholder);
                    return;
                }
                state.primaryTools.forEach((value, index) => {
                    const chip = document.createElement("span");
                    chip.className = "tag-chip";
                    chip.textContent = value;
                    const remove = document.createElement("button");
                    remove.type = "button";
                    remove.className = "tag-chip-remove";
                    remove.setAttribute("data-action", "remove-tool");
                    remove.setAttribute("data-index", String(index));
                    remove.setAttribute("aria-label", "Remove");
                    remove.setAttribute("data-vd-tip", "Remove");
                    remove.textContent = "x";
                    chip.appendChild(remove);
                    toolList.appendChild(chip);
                });
            };

            const renderMediaList = () => {
                if (!mediaList) return;
                mediaList.innerHTML = "";
                if (!state.media.length) {
                    const placeholder = document.createElement("p");
                    placeholder.className = "builder-empty";
                    placeholder.textContent = "No gallery items yet. Add up to " + MAX_MEDIA + " pieces of work.";
                    mediaList.appendChild(placeholder);
                    return;
                }
                state.media.forEach((item, index) => {
                    const card = document.createElement("div");
                    card.className = "media-card";
                    if (item.id && item.id === state.featuredMediaId) {
                        card.classList.add("is-featured");
                    }
                    card.setAttribute("draggable", "true");
                    card.setAttribute("data-index", String(index));
                    if (item.id) {
                        card.setAttribute("data-media-id", item.id);
                    }

                    const thumbnail = document.createElement("div");
                    thumbnail.className = "media-thumb";
                    const rawUrl = typeof item.url === "string" ? item.url : "";
                    const displayUrl =
                        typeof item.previewUrl === "string" && item.previewUrl.length
                            ? item.previewUrl
                            : rawUrl;
                    if (item.type === "IMAGE" && displayUrl) {
                        const img = document.createElement("img");
                        img.src = displayUrl;
                        img.alt = item.caption || "Portfolio media";
                        img.loading = "lazy";
                        thumbnail.appendChild(img);
                    } else if (item.type === "VIDEO" && displayUrl && isVideoUrl(displayUrl)) {
                        const video = document.createElement("video");
                        video.src = displayUrl;
                        video.controls = true;
                        video.preload = "metadata";
                        video.muted = true;
                        video.playsInline = true;
                        thumbnail.appendChild(video);
                    } else if (item.type === "AUDIO" && displayUrl) {
                        const audio = document.createElement("audio");
                        audio.src = displayUrl;
                        audio.controls = true;
                        audio.preload = "metadata";
                        thumbnail.appendChild(audio);
                    } else {
                        const badge = document.createElement("span");
                        badge.className = "media-type";
                        badge.textContent = item.type;
                        thumbnail.appendChild(badge);
                    }
                    if (item.id && item.id === state.featuredMediaId) {
                        const featuredBadge = document.createElement("span");
                        featuredBadge.className = "media-featured-pill";
                        featuredBadge.textContent = "Featured";
                        thumbnail.appendChild(featuredBadge);
                    }

                    card.appendChild(thumbnail);

                    const body = document.createElement("div");
                    body.className = "media-body";

                    const heading = document.createElement("strong");
                    heading.textContent = item.caption || "Untitled showcase";
                    body.appendChild(heading);

                    const meta = document.createElement("p");
                    meta.className = "media-meta";
                    const isLocalModel =
                        item.type === "MODEL" &&
                        rawUrl &&
                        (rawUrl.startsWith("/media/models/") ||
                            rawUrl.startsWith("/api/media/models/"));
                    const isLocalDocument =
                        item.type === "DOCUMENT" &&
                        rawUrl &&
                        (rawUrl.startsWith("/media/documents/") ||
                            rawUrl.startsWith("/api/media/documents/"));
                    const isLocalAudio =
                        item.type === "AUDIO" &&
                        rawUrl &&
                        (rawUrl.startsWith("/media/audio/") ||
                            rawUrl.startsWith("/api/media/audio/"));
                    if (isLocalModel) {
                        const badge = document.createElement("span");
                        badge.className = "media-meta-badge";
                        badge.textContent = "Hosted";
                        meta.appendChild(badge);
                        const urlSpan = document.createElement("span");
                        urlSpan.textContent = " " + (item.caption || item.url);
                        meta.appendChild(urlSpan);
                    } else if (isLocalDocument) {
                        const badge = document.createElement("span");
                        badge.className = "media-meta-badge";
                        badge.textContent = "Document";
                        meta.appendChild(badge);
                        const textSpan = document.createElement("span");
                        textSpan.textContent = " " + (item.caption || item.url);
                        meta.appendChild(textSpan);
                    } else if (isLocalAudio) {
                        const badge = document.createElement("span");
                        badge.className = "media-meta-badge";
                        badge.textContent = "Audio";
                        meta.appendChild(badge);
                        const textSpan = document.createElement("span");
                        textSpan.textContent = " " + (item.caption || item.url);
                        meta.appendChild(textSpan);
                    } else {
                        meta.textContent = item.caption || item.url;
                    }
                    body.appendChild(meta);

                    card.appendChild(body);

                    const controls = document.createElement("div");
                    controls.className = "media-controls";

                    const drag = document.createElement("button");
                    drag.type = "button";
                    drag.className = "circle-button handle";
                    drag.textContent = "Drag";
                    drag.setAttribute("data-vd-tip", "Drag to reorder");
                    drag.setAttribute("data-drag-handle", "true");
                    controls.appendChild(drag);

                    const pin = document.createElement("button");
                    pin.type = "button";
                    pin.className = "circle-button pin";
                    if (item.id && item.id === state.featuredMediaId) {
                        pin.classList.add("is-active");
                    }
                    pin.textContent = "Pin";
                    pin.setAttribute(
                        "data-vd-tip",
                        item.id && item.id === state.featuredMediaId
                            ? "Featured item"
                            : "Set as featured"
                    );
                    pin.setAttribute("data-action", "pin-media");
                    pin.setAttribute("data-index", String(index));
                    controls.appendChild(pin);

                    const up = document.createElement("button");
                    up.type = "button";
                    up.className = "circle-button";
                    up.innerHTML = CONTROL_ICONS.up;
                    up.setAttribute("aria-label", "Move up");
                    up.setAttribute("data-vd-tip", "Move up");
                    up.setAttribute("data-action", "move-media-up");
                    up.setAttribute("data-index", String(index));
                    controls.appendChild(up);

                    const down = document.createElement("button");
                    down.type = "button";
                    down.className = "circle-button";
                    down.innerHTML = CONTROL_ICONS.down;
                    down.setAttribute("aria-label", "Move down");
                    down.setAttribute("data-vd-tip", "Move down");
                    down.setAttribute("data-action", "move-media-down");
                    down.setAttribute("data-index", String(index));
                    controls.appendChild(down);

                    const remove = document.createElement("button");
                    remove.type = "button";
                    remove.className = "circle-button danger";
                    remove.textContent = "x";
                    remove.setAttribute("aria-label", "Remove");
                    remove.setAttribute("data-vd-tip", "Remove");
                    remove.setAttribute("data-action", "remove-media");
                    remove.setAttribute("data-index", String(index));
                    controls.appendChild(remove);

                    card.appendChild(controls);
                    mediaList.appendChild(card);
                });
            };

            const renderLinkList = () => {
                if (!linkList) return;
                linkList.innerHTML = "";
                if (!state.links.length) {
                    const placeholder = document.createElement("p");
                    placeholder.className = "builder-empty";
                    placeholder.textContent = "Add up to " + MAX_LINKS + " external resources.";
                    linkList.appendChild(placeholder);
                    return;
                }
                state.links.forEach((item, index) => {
                    const row = document.createElement("div");
                    row.className = "link-card";

                    const info = document.createElement("div");
                    info.className = "link-info";

                    const label = document.createElement("strong");
                    label.textContent = item.label;
                    info.appendChild(label);

                    const anchor = document.createElement("a");
                    anchor.href = item.url;
                    anchor.target = "_blank";
                    anchor.rel = "noopener";
                    anchor.textContent = item.url;
                    info.appendChild(anchor);

                    row.appendChild(info);

                    const controls = document.createElement("div");
                    controls.className = "link-controls";

                    const up = document.createElement("button");
                    up.type = "button";
                    up.className = "circle-button";
                    up.innerHTML = CONTROL_ICONS.up;
                    up.setAttribute("aria-label", "Move up");
                    up.setAttribute("data-vd-tip", "Move up");
                    up.setAttribute("data-action", "move-link-up");
                    up.setAttribute("data-index", String(index));
                    controls.appendChild(up);

                    const down = document.createElement("button");
                    down.type = "button";
                    down.className = "circle-button";
                    down.innerHTML = CONTROL_ICONS.down;
                    down.setAttribute("aria-label", "Move down");
                    down.setAttribute("data-vd-tip", "Move down");
                    down.setAttribute("data-action", "move-link-down");
                    down.setAttribute("data-index", String(index));
                    controls.appendChild(down);

                    const remove = document.createElement("button");
                    remove.type = "button";
                    remove.className = "circle-button danger";
                    remove.textContent = "x";
                    remove.setAttribute("aria-label", "Remove");
                    remove.setAttribute("data-vd-tip", "Remove");
                    remove.setAttribute("data-action", "remove-link");
                    remove.setAttribute("data-index", String(index));
                    controls.appendChild(remove);

                    row.appendChild(controls);
                    linkList.appendChild(row);
                });
            };

            const setImportStatus = (message, tone = "info") => {
                if (!importStatus) return;
                if (!message) {
                    importStatus.style.display = "none";
                    importStatus.textContent = "";
                    return;
                }
                importStatus.style.display = "block";
                importStatus.style.color =
                    tone === "error"
                        ? "#ff5c5c"
                        : tone === "success"
                        ? "#16f59b"
                        : "#c5c7ce";
                importStatus.textContent = message;
            };

            const renderImportPreview = (imported) => {
                if (!importPreview) return;
                if (!imported) {
                    importPreview.style.display = "none";
                    importPreview.innerHTML = "";
                    return;
                }
                const mediaCount = Array.isArray(imported.media) ? imported.media.length : 0;
                const linkCount = Array.isArray(imported.links) ? imported.links.length : 0;
                importPreview.style.display = "block";
                importPreview.innerHTML = [
                    '<div class="importer-preview-head">',
                    '<strong>Imported from ' + escapeHtml(imported.provider || "Website") + '</strong>',
                    '<span class="host-badge" data-tone="ok">' + escapeHtml(imported.host || "") + "</span>",
                    "</div>",
                    '<p class="subtle" style="margin:0;">Title: ' + escapeHtml(imported.title || "Untitled") + "</p>",
                    imported.tagline
                        ? '<p class="subtle" style="margin:0;">Tagline: ' + escapeHtml(imported.tagline) + "</p>"
                        : "",
                    '<p class="subtle" style="margin:0;">Detected: ' + mediaCount + " media, " + linkCount + " links</p>",
                    imported.sourceUrl
                        ? '<a href="' + escapeHtml(imported.sourceUrl) + '" target="_blank" rel="noopener">Open source website</a>'
                        : "",
                ]
                    .filter(Boolean)
                    .join("");
            };

            const mergeImportedPayload = (imported) => {
                if (!imported || typeof imported !== "object") return;
                const isImporterPreviewMedia = (caption) =>
                    /site preview/i.test(normalize(caption || ""));
                if (elements.title && !normalize(elements.title.value) && imported.title) {
                    elements.title.value = imported.title;
                }
                if (elements.tagline && imported.tagline) {
                    elements.tagline.value = imported.tagline;
                }
                if (elements.bio && imported.bio) {
                    const current = normalize(elements.bio.value);
                    elements.bio.value = current
                        ? current + "\\n\\n" + imported.bio
                        : imported.bio;
                }
                if (elements.domain && imported.customDomainIntent) {
                    elements.domain.value = imported.customDomainIntent;
                }

                if (imported.sourceUrl) {
                    const sourceUrl = normalize(imported.sourceUrl);
                    const hasSource = state.links.some((link) => link.url === sourceUrl);
                    if (sourceUrl && !hasSource && state.links.length < MAX_LINKS) {
                        state.links.push({
                            label: "Imported source site",
                            url: sourceUrl,
                        });
                    }
                }

                if (Array.isArray(imported.links) && imported.links.length) {
                    imported.links.slice(0, MAX_LINKS).forEach((item) => {
                        const url = normalize(item?.url || "");
                        if (!url) return;
                        const alreadyExists = state.links.some((link) => link.url === url);
                        if (alreadyExists || state.links.length >= MAX_LINKS) return;
                        state.links.push({
                            label: normalize(item?.label || "Imported link") || "Imported link",
                            url,
                        });
                    });
                }

                if (Array.isArray(imported.media) && imported.media.length) {
                    imported.media.slice(0, MAX_MEDIA).forEach((item) => {
                        const url = normalize(item?.url || "");
                        if (!url) return;
                        const caption = normalize(item?.caption || "");
                        if (isImporterPreviewMedia(caption)) return;
                        const alreadyExists = state.media.some((entry) => entry.url === url);
                        if (alreadyExists || state.media.length >= MAX_MEDIA) return;
                        state.media.push(
                            normalizeMediaItem({
                                type: normalize(item?.type || "IMAGE").toUpperCase(),
                                url,
                                caption,
                            })
                        );
                    });
                    if (!state.featuredMediaId) {
                        syncFeaturedFromOrder();
                    }
                }

                renderFocusList();
                renderToolList();
                renderMediaList();
                renderLinkList();
                updatePreview();
                scheduleDraftSave();
            };

            const applyShowcaseContent = (payload) => {
                if (elements.title) elements.title.value = normalize(payload.title || "");
                if (elements.tagline) elements.tagline.value = normalize(payload.tagline || "");
                if (elements.bio) elements.bio.value = normalize(payload.bio || "");
                if (elements.availability) elements.availability.value = normalize(payload.availability || "");
                if (elements.rate) elements.rate.value = normalize(payload.rateCard || "");
                if (elements.contact) elements.contact.value = normalize(payload.contactEmail || "");
                if (elements.highlight) elements.highlight.value = normalize(payload.highlightVideoUrl || "");
                if (elements.domain) elements.domain.value = normalize(payload.customDomainIntent || "");
                if (importUrlInput) importUrlInput.value = normalize(payload.importSourceUrl || "");
                if (elements.autoAttach) elements.autoAttach.checked = Boolean(payload.autoAttach);
                if (payload.questionnaire && typeof payload.questionnaire === "object") {
                    if (questionnaire.name) questionnaire.name.value = normalize(payload.questionnaire.name || "");
                    if (questionnaire.skills) questionnaire.skills.value = normalize(payload.questionnaire.skills || "");
                    if (questionnaire.about) questionnaire.about.value = normalize(payload.questionnaire.about || "");
                    if (questionnaire.experience) questionnaire.experience.value = normalize(payload.questionnaire.experience || "");
                    if (questionnaire.mainWork) questionnaire.mainWork.value = normalize(payload.questionnaire.mainWork || "");
                    if (questionnaire.bestProof) questionnaire.bestProof.value = normalize(payload.questionnaire.bestProof || "");
                    if (questionnaire.clientType) questionnaire.clientType.value = normalize(payload.questionnaire.clientType || "");
                    if (questionnaire.budgetStyle) questionnaire.budgetStyle.value = normalize(payload.questionnaire.budgetStyle || "");
                }
                updateQuestionnaireProgress();
                state.thumbnailUrl = normalize(payload.thumbnailUrl || "") || null;
                renderThumbnailPreview();
                state.decorationId =
                    typeof payload.decorationId === "string" && payload.decorationId.length
                        ? payload.decorationId
                        : null;
                if (decorationSelect) {
                    decorationSelect.value = state.decorationId || "";
                }
                if (payload.customLayout && typeof payload.customLayout === "object") {
                    state.customLayout.mode =
                        payload.customLayout.mode === "custom" ? "custom" : "classic";
                    state.customLayout.activePageId = normalize(payload.customLayout.activePageId || "") || null;
                    state.customLayout.zoom = clampNumber(payload.customLayout.zoom, 0.72, 0.4, 1.2);
                    state.customLayout.panels = {
                        left: payload.customLayout.panels?.left !== false,
                        right: payload.customLayout.panels?.right !== false,
                    };
                    state.customLayout.nodes = Array.isArray(payload.customLayout.nodes)
                        ? payload.customLayout.nodes
                              .slice(0, HARD_MAX_CUSTOM_NODES)
                              .map((node) => ({
                                  id: normalize(node.id) || makeCustomNode(node.type || "card").id,
                                  type: CUSTOM_NODE_TYPES.includes(node.type)
                                      ? node.type
                                      : "card",
                                  label: normalize(node.label || "Component").slice(0, 80),
                                  content: normalize(node.content || "").slice(0, 800),
                                  url: normalize(node.url || ""),
                                  previewUrl: normalize(node.previewUrl || ""),
                                  asset: normalize(node.asset || ""),
                                  font: ["display", "sans", "serif", "mono", "rounded"].includes(node.font) ? node.font : "",
                                  radius: clampNumber(node.radius, 14, 0, 999),
                                  color: /^#[0-9a-f]{6}$/i.test(node.color || "") ? node.color : "",
                                  parentId: normalize(node.parentId || "").slice(0, 80),
                                  items: Array.isArray(node.items)
                                      ? node.items
                                            .slice(0, 12)
                                            .map((item) => ({
                                                id: normalize(item?.id || "").slice(0, 80),
                                                label: normalize(item?.label || "Page").slice(0, 80),
                                            }))
                                            .filter((item) => item.id && item.label)
                                      : [],
                                  x: clampNumber(node.x, 0, CUSTOM_CANVAS_LIMITS.x),
                                  y: clampNumber(node.y, 0, CUSTOM_CANVAS_LIMITS.y),
                                  w: clampNumber(node.w, 120, CUSTOM_CANVAS_LIMITS.w),
                                  h: clampNumber(node.h, 36, CUSTOM_CANVAS_LIMITS.h),
                                  z: Number.isFinite(Number(node.z)) ? Number(node.z) : 1,
                              }))
                        : [];
                    state.customLayout.selectedId = null;
                    if (state.customLayout.nodes.length > MAX_CUSTOM_NODES) {
                        setUploadStatus(
                            customStatus,
                            "This canvas has " + state.customLayout.nodes.length + " blocks but your current plan allows " + MAX_CUSTOM_NODES + ". Nothing was removed, but publishing will only keep the first " + MAX_CUSTOM_NODES + " until you remove blocks or renew premium.",
                            "error"
                        );
                    }
                    setBuilderMode(state.customLayout.mode, { scroll: false });
                    renderCustomBuilder();
                } else if (
                    normalize(payload.title || "") ||
                    normalize(payload.bio || "") ||
                    Array.isArray(payload.focusAreas)
                ) {
                    setBuilderMode("classic", { scroll: false });
                }

                state.focusAreas = Array.isArray(payload.focusAreas) ? payload.focusAreas.slice(0, MAX_FOCUS).map((value) => value.trim()).filter(Boolean) : [];
                state.primaryTools = Array.isArray(payload.primaryTools) ? payload.primaryTools.slice(0, MAX_TOOLS).map((value) => value.trim()).filter(Boolean) : [];

                if (Array.isArray(payload.media)) {
                    state.media = payload.media
                        .slice(0, MAX_MEDIA)
                        .map((item) => normalizeMediaItem(item))
                        .filter((item) => item.url.length > 0);
                } else {
                    state.media = [];
                }

                const featuredId =
                    typeof payload.featuredMediaId === "string"
                        ? payload.featuredMediaId
                        : null;
                const featuredUrl =
                    typeof payload.featuredMediaUrl === "string"
                        ? payload.featuredMediaUrl
                        : null;
                if (featuredId) {
                    const featuredIndex = state.media.findIndex(
                        (item) => item.id === featuredId
                    );
                    if (featuredIndex > 0) {
                        moveItem(state.media, featuredIndex, 0);
                    }
                } else if (featuredUrl) {
                    const featuredIndex = state.media.findIndex(
                        (item) => item.url === featuredUrl
                    );
                    if (featuredIndex > 0) {
                        moveItem(state.media, featuredIndex, 0);
                    }
                }
                syncFeaturedFromOrder();

                if (Array.isArray(payload.links)) {
                    state.links = payload.links
                        .slice(0, MAX_LINKS)
                        .map((item) => ({
                            label: normalize(item.label || "Link") || "Link",
                            url: normalize(item.url || ""),
                        }))
                        .filter((item) => item.url.length > 0);
                } else {
                    state.links = [];
                }

                if (importUrlInput && !normalize(importUrlInput.value) && state.links.length) {
                    const sourceLink = state.links.find((entry) =>
                        /source|import/i.test(entry.label)
                    );
                    if (sourceLink?.url) {
                        importUrlInput.value = sourceLink.url;
                    }
                }

                renderFocusList();
                renderToolList();
                renderMediaList();
                renderLinkList();
                updatePreview();
            };

            const loadDraft = () => {
                try {
                    const raw = localStorage.getItem(STORAGE_KEY);
                    if (!raw) return null;
                    const draft = JSON.parse(raw);
                    applyShowcaseContent(draft);
                    updateStatusUi();
                    return draft;
                } catch (error) {
                    return null;
                }
            };

            const loadPortfolio = async () => {
                try {
                    const response = await fetch("/api/portfolios/me");
                    if (!response.ok) {
                        throw new Error("Failed to fetch portfolio.");
                    }
                    const payload = await response.json();
                    if (payload && payload.portfolio) {
                        const portfolio = payload.portfolio;
                        state.status = portfolio.status || "PendingReview";
                        state.isPublic = Boolean(portfolio.isPublic);
                        state.slug = portfolio.slug || null;
                        state.shareUrl = portfolio.shareUrl || null;
                        state.previewUrl = portfolio.privatePreviewUrl || null;
                        state.reviewFeedback = portfolio.reviewFeedback || null;
                        state.reviewedAt = portfolio.reviewedAt || null;
                        state.publishedAt = portfolio.publishedAt || null;
                        applyShowcaseContent(portfolio);
                        updateStatusUi();
                        if (elements.tos) {
                            elements.tos.checked = true;
                        }
                    } else {
                        state.status = "Draft";
                        updateStatusUi();
                        const draft = loadDraft();
                        if (!draft) {
                            updatePreview();
                        }
                    }
                } catch (error) {
                    state.status = "Draft";
                    const draft = loadDraft();
                    if (!draft) {
                        updatePreview();
                    }
                    updateStatusUi();
                }
            };

            const moveItem = (collection, fromIndex, toIndex) => {
                if (toIndex < 0 || toIndex >= collection.length) return false;
                const item = collection.splice(fromIndex, 1)[0];
                collection.splice(toIndex, 0, item);
                return true;
            };

            const addFocus = (value) => {
                const trimmed = normalize(value);
                if (!trimmed) return;
                if (state.focusAreas.includes(trimmed)) {
                    flashMessage("Focus area already added.", "info");
                    return;
                }
                if (state.focusAreas.length >= MAX_FOCUS) {
                    flashMessage("You can highlight up to six focus areas.", "error");
                    return;
                }
                state.focusAreas.push(trimmed);
                renderFocusList();
                updatePreview();
                scheduleDraftSave();
            };

            const addTool = (value) => {
                const trimmed = normalize(value);
                if (!trimmed) return;
                if (state.primaryTools.includes(trimmed)) {
                    flashMessage("Tool already added.", "info");
                    return;
                }
                if (state.primaryTools.length >= MAX_TOOLS) {
                    flashMessage("You can list up to eight tools.", "error");
                    return;
                }
                state.primaryTools.push(trimmed);
                renderToolList();
                updatePreview();
                scheduleDraftSave();
            };

            const addMedia = () => {
                if (!mediaUrl || !mediaType) return;
                const url = normalize(mediaUrl.value);
                const type = (mediaType.value || "IMAGE").toUpperCase();
                const caption = mediaCaption ? normalize(mediaCaption.value) : "";
                if ((type === "MODEL" || type === "DOCUMENT" || type === "AUDIO") && !url) {
                    flashMessage("Use the upload button to add this media type.", "error");
                    return;
                }
                if (!url) {
                    flashMessage("Please provide a media URL.", "error");
                    return;
                }
                if (state.media.length >= MAX_MEDIA) {
                    flashMessage("You can feature up to " + MAX_MEDIA + " gallery items.", "error");
                    return;
                }
                pushMediaItem({
                    type: type,
                    url: url,
                    caption: caption,
                }, "Media added to your gallery.");
                mediaUrl.value = "";
                if (mediaCaption) {
                    mediaCaption.value = "";
                }
            };

            if (mediaType) {
                mediaType.addEventListener("change", () => {
                    toggleMediaUpload();
                });
                toggleMediaUpload();
            } else {
                toggleMediaUpload();
            }

            if (mediaUploadTrigger && mediaUploadFile) {
                mediaUploadTrigger.addEventListener("click", () => {
                    if (mediaUploadTrigger.disabled) return;
                    if (mediaType && mediaType.value !== "MODEL") {
                        mediaType.value = "MODEL";
                        toggleMediaUpload();
                    }
                    mediaUploadFile.click();
                });

                mediaUploadFile.addEventListener("change", () => {
                    const file = mediaUploadFile.files && mediaUploadFile.files[0];
                    if (file) {
                        uploadModelFile(file);
                    }
                    mediaUploadFile.value = "";
                });
            }

            if (documentUploadTrigger && documentUploadFile) {
                documentUploadTrigger.addEventListener("click", () => {
                    if (documentUploadTrigger.disabled) return;
                    if (mediaType && mediaType.value !== "DOCUMENT") {
                        mediaType.value = "DOCUMENT";
                        toggleMediaUpload();
                    }
                    documentUploadFile.click();
                });

                documentUploadFile.addEventListener("change", () => {
                    const file = documentUploadFile.files && documentUploadFile.files[0];
                    if (file) {
                        uploadDocumentFile(file);
                    }
                    documentUploadFile.value = "";
                });
            }

            if (audioUploadTrigger && audioUploadFile) {
                audioUploadTrigger.addEventListener("click", () => {
                    if (audioUploadTrigger.disabled) return;
                    if (mediaType && mediaType.value !== "AUDIO") {
                        mediaType.value = "AUDIO";
                        toggleMediaUpload();
                    }
                    audioUploadFile.click();
                });

                audioUploadFile.addEventListener("change", () => {
                    const file = audioUploadFile.files && audioUploadFile.files[0];
                    if (file) {
                        uploadAudioFile(file);
                    }
                    audioUploadFile.value = "";
                });
            }

            const addLink = () => {
                if (!linkLabel || !linkUrl) return;
                const label = normalize(linkLabel.value) || "Link";
                const url = normalize(linkUrl.value);
                if (!url) {
                    flashMessage("Please provide a link URL.", "error");
                    return;
                }
                if (state.links.length >= MAX_LINKS) {
                    flashMessage("You can attach up to " + MAX_LINKS + " links.", "error");
                    return;
                }
                state.links.push({ label, url });
                renderLinkList();
                updatePreview();
                scheduleDraftSave();
                linkLabel.value = "";
                linkUrl.value = "";
            };

            if (focusInput) {
                focusInput.addEventListener("keydown", (event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        addFocus(focusInput.value);
                        focusInput.value = "";
                    }
                });
            }

            if (toolInput) {
                toolInput.addEventListener("keydown", (event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        addTool(toolInput.value);
                        toolInput.value = "";
                    }
                });
            }

            if (focusList) {
                focusList.addEventListener("click", (event) => {
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    if (target.getAttribute("data-action") === "remove-focus") {
                        const index = parseInt(target.getAttribute("data-index") || "-1", 10);
                        if (!Number.isNaN(index) && index >= 0) {
                            state.focusAreas.splice(index, 1);
                            renderFocusList();
                            updatePreview();
                            scheduleDraftSave();
                        }
                    }
                });
            }

            if (toolList) {
                toolList.addEventListener("click", (event) => {
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    if (target.getAttribute("data-action") === "remove-tool") {
                        const index = parseInt(target.getAttribute("data-index") || "-1", 10);
                        if (!Number.isNaN(index) && index >= 0) {
                            state.primaryTools.splice(index, 1);
                            renderToolList();
                            updatePreview();
                            scheduleDraftSave();
                        }
                    }
                });
            }

            if (mediaAdd) {
                mediaAdd.addEventListener("click", () => addMedia());
            }

            if (linkAdd) {
                linkAdd.addEventListener("click", () => addLink());
            }

            const runImport = async () => {
                if (!importUrlInput || !importButton) return;
                const url = normalize(importUrlInput.value);
                if (!url) {
                    setImportStatus("Enter a website URL first.", "error");
                    return;
                }
                setImportStatus("Importing website content...", "info");
                importButton.disabled = true;
                const originalText = importButton.textContent;
                importButton.textContent = "Importing...";
                try {
                    const response = await fetch("/api/portfolios/import", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ url }),
                    });
                    const payload = await response.json().catch(() => ({}));
                    if (!response.ok || !payload?.success || !payload?.imported) {
                        throw new Error(payload?.error || "Import failed.");
                    }
                    renderImportPreview(payload.imported);
                    mergeImportedPayload(payload.imported);
                    setImportStatus(
                        "Import complete. Review content and submit for approval. Payment is only required after approval.",
                        "success"
                    );
                    flashMessage("Website import complete.", "success");
                } catch (error) {
                    const message =
                        error && error.message
                            ? error.message
                            : "Failed to import website.";
                    renderImportPreview(null);
                    setImportStatus(message, "error");
                    flashMessage(message, "error");
                } finally {
                    importButton.disabled = false;
                    importButton.textContent = originalText || "Import";
                }
            };

            if (importButton) {
                importButton.addEventListener("click", () => {
                    runImport();
                });
            }

            if (importUrlInput) {
                importUrlInput.addEventListener("input", () => {
                    scheduleDraftSave();
                });
                importUrlInput.addEventListener("keydown", (event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    runImport();
                });
            }

            if (updatesOpenButton) {
                updatesOpenButton.addEventListener("click", () => {
                    openUpdatesModal();
                });
            }

            if (updatesModal) {
                updatesModal
                    .querySelector(".modal-close")
                    ?.addEventListener("click", closeUpdatesModal);
                updatesModal
                    .querySelector(".modal-backdrop")
                    ?.addEventListener("click", closeUpdatesModal);
            }

            if (updatesCloseButton) {
                updatesCloseButton.addEventListener("click", closeUpdatesModal);
            }

            document.addEventListener("keydown", (event) => {
                if (event.key === "Escape" && updatesModal?.classList.contains("active")) {
                    closeUpdatesModal();
                }
            });

            if (mediaList) {
                mediaList.addEventListener("click", (event) => {
                    // closest() so clicks landing on the SVG glyphs inside the
                    // control buttons still resolve to the action button.
                    const origin = event.target;
                    if (!(origin instanceof Element)) return;
                    const target = origin.closest("[data-action]");
                    if (!(target instanceof HTMLElement)) return;
                    const action = target.getAttribute("data-action");
                    const index = parseInt(target.getAttribute("data-index") || "-1", 10);
                    if (Number.isNaN(index) || index < 0) return;
                    if (action === "remove-media") {
                        state.media.splice(index, 1);
                        syncFeaturedFromOrder();
                        renderMediaList();
                        updatePreview();
                        scheduleDraftSave();
                    } else if (action === "move-media-up") {
                        if (moveItem(state.media, index, index - 1)) {
                            syncFeaturedFromOrder();
                            renderMediaList();
                            updatePreview();
                            scheduleDraftSave();
                        }
                    } else if (action === "move-media-down") {
                        if (moveItem(state.media, index, index + 1)) {
                            syncFeaturedFromOrder();
                            renderMediaList();
                            updatePreview();
                            scheduleDraftSave();
                        }
                    } else if (action === "pin-media") {
                        if (moveItem(state.media, index, 0)) {
                            syncFeaturedFromOrder();
                            renderMediaList();
                            updatePreview();
                            scheduleDraftSave();
                        }
                    }
                });

                const clearDragClasses = () => {
                    mediaList.querySelectorAll(".media-card").forEach((card) => {
                        card.classList.remove("is-drop-target", "is-dragging");
                    });
                };

                mediaList.addEventListener("dragstart", (event) => {
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    const handle = target.closest("[data-drag-handle]");
                    if (!handle) {
                        event.preventDefault();
                        return;
                    }
                    const card = target.closest(".media-card");
                    if (!card) return;
                    const index = Number(card.getAttribute("data-index"));
                    if (!Number.isFinite(index)) return;
                    dragIndex = index;
                    card.classList.add("is-dragging");
                    if (event.dataTransfer) {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", String(index));
                    }
                });

                mediaList.addEventListener("dragover", (event) => {
                    event.preventDefault();
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    const card = target.closest(".media-card");
                    if (!card || card.classList.contains("is-dragging")) return;
                    card.classList.add("is-drop-target");
                });

                mediaList.addEventListener("dragleave", (event) => {
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    const card = target.closest(".media-card");
                    if (!card) return;
                    card.classList.remove("is-drop-target");
                });

                mediaList.addEventListener("drop", (event) => {
                    event.preventDefault();
                    const target = event.target;
                    if (!(target instanceof HTMLElement)) return;
                    const card = target.closest(".media-card");
                    if (!card) return;
                    const toIndex = Number(card.getAttribute("data-index"));
                    const fromIndex = Number.isFinite(dragIndex)
                        ? dragIndex
                        : Number(event.dataTransfer?.getData("text/plain"));
                    if (!Number.isFinite(fromIndex) || !Number.isFinite(toIndex)) return;
                    if (fromIndex === toIndex) {
                        clearDragClasses();
                        return;
                    }
                    if (moveItem(state.media, fromIndex, toIndex)) {
                        syncFeaturedFromOrder();
                        renderMediaList();
                        updatePreview();
                        scheduleDraftSave();
                    }
                    clearDragClasses();
                });

                mediaList.addEventListener("dragend", () => {
                    dragIndex = null;
                    clearDragClasses();
                });
            }

            if (linkList) {
                linkList.addEventListener("click", (event) => {
                    // closest() so clicks landing on the SVG glyphs inside the
                    // control buttons still resolve to the action button.
                    const origin = event.target;
                    if (!(origin instanceof Element)) return;
                    const target = origin.closest("[data-action]");
                    if (!(target instanceof HTMLElement)) return;
                    const action = target.getAttribute("data-action");
                    const index = parseInt(target.getAttribute("data-index") || "-1", 10);
                    if (Number.isNaN(index) || index < 0) return;
                    if (action === "remove-link") {
                        state.links.splice(index, 1);
                        renderLinkList();
                        updatePreview();
                        scheduleDraftSave();
                    } else if (action === "move-link-up") {
                        if (moveItem(state.links, index, index - 1)) {
                            renderLinkList();
                            updatePreview();
                            scheduleDraftSave();
                        }
                    } else if (action === "move-link-down") {
                        if (moveItem(state.links, index, index + 1)) {
                            renderLinkList();
                            updatePreview();
                            scheduleDraftSave();
                        }
                    }
                });
            }

            ["title", "tagline", "bio", "availability", "rate", "contact", "highlight", "domain"].forEach((key) => {
                const node = elements[key];
                if (node) {
                    node.addEventListener("input", () => {
                        updatePreview();
                        scheduleDraftSave();
                    });
                }
            });

            if (bioTemplateToolbar && elements.bio) {
                bioTemplateToolbar.addEventListener("click", (event) => {
                    const button = event.target?.closest("[data-template]");
                    if (!button || !(button instanceof HTMLElement)) return;
                    const type = button.getAttribute("data-template") || "";
                    const templates = {
                        overview:
                            "## About\\n- Role + years of experience\\n- Primary specialties\\n- Tools you use\\n\\n## Highlights\\n- Project 1 (impact)\\n- Project 2 (scope)\\n\\n## Availability\\n- Hours per week\\n- Timezone",
                        highlights:
                            "## Flagship projects\\n- Project name, what you built\\n- Project name, outcome\\n\\n## Strengths\\n- Strength 1\\n- Strength 2",
                    };
                    const snippet = templates[type];
                    if (!snippet) return;
                    const current = elements.bio.value || "";
                    elements.bio.value = current.trim()
                        ? current.trim() + "\\n\\n" + snippet
                        : snippet;
                    updatePreview();
                    scheduleDraftSave();
                });
            }

            if (elements.autoAttach) {
                elements.autoAttach.addEventListener("change", () => {
                    scheduleDraftSave();
                });
            }

            if (draftButton) {
                draftButton.addEventListener("click", (event) => {
                    event.preventDefault();
                    saveDraft(true);
                });
            }
            document.addEventListener("keydown", (event) => {
                if (!event || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
                const target = event.target;
                if (target instanceof Element && form && !form.contains(target)) return;
                event.preventDefault();
                saveDraft(true);
            });

            const copyToClipboard = (link, label) => {
                const value = link || "";
                if (!value) {
                    flashMessage(label + " is not available yet.", "error");
                    return;
                }
                const fallback = () => {
                    const temp = document.createElement("textarea");
                    temp.value = value;
                    temp.setAttribute("readonly", "");
                    temp.style.position = "absolute";
                    temp.style.left = "-9999px";
                    document.body.appendChild(temp);
                    temp.select();
                    document.execCommand("copy");
                    document.body.removeChild(temp);
                };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(value).then(
                        () => flashMessage(label + " copied to clipboard.", "success"),
                        () => {
                            fallback();
                            flashMessage(label + " copied to clipboard.", "success");
                        }
                    );
                } else {
                    fallback();
                    flashMessage(label + " copied to clipboard.", "success");
                }
            };

            if (shareCopyButton) {
                shareCopyButton.addEventListener("click", () => {
                    if (shareCopyButton.disabled) return;
                    copyToClipboard(shareCopyButton.getAttribute("data-link"), "Public link");
                });
            }

            if (previewCopyButton) {
                previewCopyButton.addEventListener("click", () => {
                    if (previewCopyButton.disabled) return;
                    copyToClipboard(previewCopyButton.getAttribute("data-link"), "Private preview link");
                });
            }

            if (shareNativeButton) {
                shareNativeButton.addEventListener("click", async () => {
                    if (shareNativeButton.disabled) return;
                    const link = shareNativeButton.getAttribute("data-link") || "";
                    if (!link) {
                        flashMessage("Share link is not available yet.", "error");
                        return;
                    }
                    if (navigator.share) {
                        try {
                            await navigator.share({ title: "VinDevs Portfolio", url: link });
                            flashMessage("Share sheet opened.", "success");
                            return;
                        } catch (error) {
                            flashMessage("Unable to open share sheet.", "error");
                        }
                    }
                    copyToClipboard(link, "Share link");
                });
            }

            const clearPaymentSearchParams = () => {
                const params = new URLSearchParams(window.location.search);
                if (!params.has("session_id") && !params.has("payment")) return;
                params.delete("session_id");
                params.delete("payment");
                const next = window.location.pathname + (params.toString() ? "?" + params.toString() : "");
                window.history.replaceState({}, "", next);
            };

            const confirmImporterPaymentFromUrl = async () => {
                const params = new URLSearchParams(window.location.search);
                const sessionId = params.get("session_id");
                const paymentState = normalize(params.get("payment") || "");

                if (!sessionId) {
                    if (paymentState === "cancel") {
                        setImportStatus(
                            "Importer checkout was canceled. Your portfolio remains private until payment.",
                            "info"
                        );
                        clearPaymentSearchParams();
                    }
                    return;
                }

                setImportStatus("Finalizing importer payment...", "info");
                try {
                    const response = await fetch("/api/payments/stripe/confirm", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ sessionId }),
                    });
                    const payload = await response.json().catch(() => ({}));
                    if (!response.ok || !payload?.success) {
                        throw new Error(
                            payload?.error ||
                                "Payment confirmation is still processing. Refresh to check again."
                        );
                    }

                    await loadPortfolio();
                    setImportStatus(
                        "Payment confirmed. Your imported portfolio can now be published.",
                        "success"
                    );
                    flashMessage("Importer payment confirmed.", "success");
                } catch (error) {
                    const message =
                        error && error.message
                            ? error.message
                            : "Unable to confirm payment right now.";
                    setImportStatus(message, "error");
                } finally {
                    clearPaymentSearchParams();
                }
            };

            const handleBuilderImportSelect = () => {
                setBuilderMode("classic");
                const importer = document.getElementById("portfolio-importer-top");
                importer?.classList.add("is-attention");
                importer?.scrollIntoView({ block: "start", behavior: "smooth" });
                window.setTimeout(() => importer?.classList.remove("is-attention"), 1200);
                importUrlInput?.focus();
            };
            const handleBuilderModeSelect = (button) => {
                const mode = button.getAttribute("data-builder-mode") || "classic";
                const template = button.getAttribute("data-builder-template") || "";
                setBuilderMode(mode);
                if (mode === "custom") {
                    addCustomStarter(template);
                }
                if (template === "manual-classic") {
                    document.getElementById("portfolio-title")?.scrollIntoView({ block: "center", behavior: "smooth" });
                }
                if (template === "interview") {
                    document.getElementById("portfolio-interview-wizard")?.scrollIntoView({ block: "start", behavior: "smooth" });
                }
            };
            document.addEventListener("click", (event) => {
                const target = event.target;
                const startButton = target?.closest?.("[data-builder-start]");
                if (startButton) {
                    event.preventDefault();
                    openBuilderStart();
                    return;
                }
                const importButtonTarget = target?.closest?.("[data-builder-import]");
                if (importButtonTarget) {
                    event.preventDefault();
                    handleBuilderImportSelect();
                    return;
                }
                const modeButton = target?.closest?.("[data-builder-mode]");
                if (modeButton) {
                    event.preventDefault();
                    handleBuilderModeSelect(modeButton);
                }
            });
            window.__portfolioBuilderReady = true;
            Object.values(questionnaire).forEach((field) => {
                field?.addEventListener("focus", () => updateQuestionnaireProgress(field));
                field?.addEventListener("input", () => {
                    applyQuestionnaireDraft();
                    updateQuestionnaireProgress(field);
                });
            });
            updateQuestionnaireProgress();
            (() => {
                const wiz = document.getElementById("portfolio-interview-wizard");
                const stage = document.getElementById("interviewStage");
                if (!wiz || !stage) return;
                const steps = Array.from(stage.querySelectorAll(".wiz-step"));
                if (!steps.length) return;
                const progress = document.getElementById("interviewProgress");
                const countEl = document.getElementById("interviewCount");
                const dotsEl = document.getElementById("interviewDots");
                const backBtn = document.getElementById("interviewBack");
                const nextBtn = document.getElementById("interviewNext");
                const doneBtn = document.getElementById("interviewDone");
                const TOTAL = steps.length;
                let current = 0;
                const renderDots = () => {
                    if (!dotsEl) return;
                    let html = "";
                    for (let i = 0; i < TOTAL; i++) {
                        html += '<span class="sell-wizard-dot' + (i === current ? " is-on" : (i < current ? " is-done" : "")) + '"></span>';
                    }
                    dotsEl.innerHTML = html;
                };
                const show = (n) => {
                    current = Math.max(0, Math.min(TOTAL - 1, n));
                    steps.forEach((panel, index) => {
                        const active = index === current;
                        panel.hidden = !active;
                        panel.classList.toggle("is-active", active);
                    });
                    const pct = Math.round(((current + 1) / TOTAL) * 100);
                    if (progress) progress.style.width = pct + "%";
                    if (countEl) countEl.textContent = (current + 1) + " / " + TOTAL;
                    if (backBtn) backBtn.hidden = current === 0;
                    const last = current === TOTAL - 1;
                    if (nextBtn) nextBtn.hidden = last;
                    if (doneBtn) doneBtn.hidden = !last;
                    renderDots();
                    const field = steps[current].querySelector(".wiz-field");
                    if (field) setTimeout(() => field.focus(), 60);
                };
                const finish = () => {
                    applyQuestionnaireDraft();
                    const target =
                        document.getElementById("portfolio-title") ||
                        document.getElementById("portfolio-importer-top");
                    target?.scrollIntoView({ block: "center", behavior: "smooth" });
                };
                nextBtn?.addEventListener("click", () => show(current + 1));
                backBtn?.addEventListener("click", () => show(current - 1));
                doneBtn?.addEventListener("click", finish);
                stage.addEventListener("keydown", (event) => {
                    if (event.key !== "Enter") return;
                    const target = event.target;
                    if (target && target.tagName === "TEXTAREA") return;
                    event.preventDefault();
                    if (current < TOTAL - 1) show(current + 1);
                    else finish();
                });
                show(0);
            })();
            document.querySelectorAll("[data-custom-tool]").forEach((button) => {
                button.addEventListener("click", () => {
                    if (button.getAttribute("data-custom-tool") === "select") {
                        activateMouseTool();
                    }
                });
            });
            document.querySelectorAll("[data-custom-add]").forEach((button) => {
                button.addEventListener("click", () => {
                    addCustomNode(button.getAttribute("data-custom-add") || "card");
                    setBuilderMode("custom");
                });
            });
            document.querySelector("[data-custom-sync]")?.addEventListener("click", syncCustomToClassic);
            const customPublishConfirm = document.getElementById("custom-publish-confirm");
            const customPublishTos = document.getElementById("custom-publish-tos");
            const customPublishStatus = document.getElementById("custom-publish-status");
            // requestSubmit() runs native validation, and the required ToS
            // checkbox lives in the hidden classic panel, Chrome refuses to
            // validate a non-focusable control, so publishing from custom mode
            // silently did nothing. Dispatch the submit event directly and let
            // the handler do the validating.
            const submitPortfolioForm = () => {
                form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
            };
            const closePublishConfirm = () => {
                if (customPublishConfirm) customPublishConfirm.hidden = true;
                if (customPublishStatus) customPublishStatus.textContent = "";
            };
            document.querySelector("[data-custom-submit]")?.addEventListener("click", () => {
                setBuilderMode("custom");
                if (elements.tos?.checked || !customPublishConfirm) {
                    submitPortfolioForm();
                    return;
                }
                if (customPublishTos) customPublishTos.checked = false;
                if (customPublishStatus) customPublishStatus.textContent = "";
                customPublishConfirm.hidden = false;
            });
            document.querySelector("[data-custom-publish-cancel]")?.addEventListener("click", closePublishConfirm);
            document.querySelector("[data-custom-publish-go]")?.addEventListener("click", () => {
                if (!customPublishTos?.checked) {
                    if (customPublishStatus) {
                        customPublishStatus.textContent = "Accept the portfolio terms to publish.";
                    }
                    return;
                }
                if (elements.tos) elements.tos.checked = true;
                closePublishConfirm();
                submitPortfolioForm();
            });
            document.querySelectorAll("[data-custom-collapse]").forEach((button) => {
                button.addEventListener("click", () => {
                    const side = button.getAttribute("data-custom-collapse");
                    if (side !== "left" && side !== "right") return;
                    const current = state.customLayout.panels?.[side] !== false;
                    setCustomPanel(side, !current);
                });
            });
            customAppMenuButton?.addEventListener("click", () => {
                const header = document.querySelector("header[data-nav-mode]");
                const hidden = header?.getAttribute("data-nav-hidden") === "true";
                if (hidden) {
                    header.removeAttribute("data-nav-hidden");
                    document.body.classList.remove("portfolio-builder-nav-hidden");
                } else {
                    header?.setAttribute("data-nav-hidden", "true");
                    document.body.classList.add("portfolio-builder-nav-hidden");
                }
            });
            customPlayButton?.addEventListener("click", () => {
                setBuilderMode("custom");
                setCustomPlayMode(!customBuilderShell?.classList.contains("is-playing"));
            });
            thumbnailUrlInput?.addEventListener("input", () => {
                state.thumbnailUrl = normalize(thumbnailUrlInput.value) || null;
                renderThumbnailPreview();
                scheduleDraftSave();
            });
            thumbnailUseSelected?.addEventListener("click", () => {
                const selected = selectedCustomNode();
                const selectedUrl = normalize(selected?.url || "");
                const fallback = getFeaturedMedia();
                const fallbackUrl = normalize(fallback?.previewUrl || fallback?.url || "");
                const nextUrl = selectedUrl || fallbackUrl;
                if (!nextUrl) {
                    setUploadStatus(customStatus, "Select a media block or add gallery media first.", "error");
                    return;
                }
                state.thumbnailUrl = nextUrl;
                renderThumbnailPreview();
                scheduleDraftSave();
                setUploadStatus(customStatus, "Portfolio thumbnail updated.", "success");
            });
            thumbnailClear?.addEventListener("click", () => {
                state.thumbnailUrl = null;
                renderThumbnailPreview();
                scheduleDraftSave();
            });
            customProps.clear?.addEventListener("click", async () => {
                if (!state.customLayout.nodes.length) return;
                const confirmed = await window.VinDialog.confirm({
                    title: "Clear canvas",
                    body: "Remove all blocks from the canvas? You can undo with Ctrl+Z.",
                    confirmLabel: "Clear canvas",
                    danger: true,
                });
                if (!confirmed) return;
                pushCustomHistory();
                state.customLayout.nodes = [];
                state.customLayout.selectedId = null;
                renderCustomBuilder();
                scheduleDraftSave();
            });
            customProps.duplicate?.addEventListener("click", duplicateSelectedCustomNode);
            customProps.delete?.addEventListener("click", deleteSelectedCustomNode);
            customProps.detach?.addEventListener("click", detachSelectedCustomNode);
            ["label", "content", "url"].forEach((key) => {
                const input = customProps[key];
                input?.addEventListener("input", () =>
                    updateSelectedCustomNode({ [key]: input.value }, key)
                );
            });
            ["font", "radius", "color"].forEach((key) => {
                const input = customProps[key];
                input?.addEventListener("input", () => {
                    if (key === "color" && !canUseCustomPortfolioColors()) {
                        setUploadStatus(customStatus, "Activate a portfolio style overlay before changing custom colors.", "error");
                        renderCustomBuilder();
                        return;
                    }
                    const value = key === "radius" ? Number(input.value || 14) : input.value;
                    updateSelectedCustomNode({ [key]: value }, key);
                });
                input?.addEventListener("change", () => {
                    if (key === "color" && !canUseCustomPortfolioColors()) {
                        setUploadStatus(customStatus, "Activate a portfolio style overlay before changing custom colors.", "error");
                        renderCustomBuilder();
                        return;
                    }
                    const value = key === "radius" ? Number(input.value || 14) : input.value;
                    updateSelectedCustomNode({ [key]: value }, key);
                });
            });
            ["x", "y", "w", "h"].forEach((key) => {
                const input = customProps[key];
                input?.addEventListener("input", () => {
                    const selected = selectedCustomNode();
                    if (!selected) return;
                    const parsed = Number(input.value);
                    if (input.value === "" || !Number.isFinite(parsed)) return;
                    pushCustomHistory(selected.id + ":geometry");
                    selected[key] = parsed;
                    syncCustomNodeElement(selected);
                    scheduleDraftSave();
                });
                input?.addEventListener("change", () => {
                    const selected = selectedCustomNode();
                    if (!selected) return;
                    const bounds = customNodeBounds(selected);
                    const parsed = Number(input.value);
                    if (key === "x") {
                        selected.x = clampNumber(parsed, 0, Math.max(0, bounds.w - Number(selected.w || 120)));
                    } else if (key === "y") {
                        selected.y = clampNumber(parsed, 0, Math.max(0, bounds.h - Number(selected.h || 72)));
                    } else if (key === "w") {
                        selected.w = clampNumber(parsed, 120, Math.min(CUSTOM_CANVAS_LIMITS.w, bounds.w));
                    } else {
                        selected.h = clampNumber(parsed, 36, Math.min(CUSTOM_CANVAS_LIMITS.h, bounds.h));
                    }
                    renderCustomBuilder();
                    scheduleDraftSave();
                });
            });
            customProps.menuAddSelected?.addEventListener("click", addSelectedPageToSelectedMenu);
            customLayerList?.addEventListener("click", (event) => {
                const layerStep = event.target.closest("[data-custom-layer-step]");
                if (layerStep) {
                    stepLayerNode(
                        layerStep.getAttribute("data-custom-layer-id"),
                        layerStep.getAttribute("data-custom-layer-step")
                    );
                    return;
                }
                const button = event.target.closest("[data-custom-layer]");
                if (button) selectCustomNode(button.getAttribute("data-custom-layer"));
            });
            customLayerList?.addEventListener("dragstart", (event) => {
                const row = event.target.closest("[data-custom-layer-row]");
                const id = row?.getAttribute("data-custom-layer-row") || "";
                const node = state.customLayout.nodes.find((entry) => entry.id === id);
                if (!node || node.type !== "page") {
                    event.preventDefault();
                    return;
                }
                event.dataTransfer?.setData("application/x-vindevs-page-node", id);
                event.dataTransfer?.setData("text/plain", id);
            });
            customZoomLabel?.addEventListener("click", () => setCustomZoom(1));
            document.querySelectorAll("[data-custom-zoom]").forEach((button) => {
                button.addEventListener("click", () => {
                    const direction = button.getAttribute("data-custom-zoom");
                    setCustomZoom(customCanvasZoom() + (direction === "in" ? 0.08 : -0.08));
                });
            });
            customCanvasFrame?.addEventListener(
                "wheel",
                (event) => {
                    if (!event.ctrlKey && !event.metaKey) return;
                    event.preventDefault();
                    const direction = event.deltaY > 0 ? -1 : 1;
                    setCustomZoom(customCanvasZoom() + direction * 0.06);
                },
                { passive: false }
            );
            customCanvas?.addEventListener("pointerdown", (event) => {
                if (customBuilderShell?.classList.contains("is-playing")) return;
                if (event.pointerType === "mouse" && event.button !== 0) return;
                if (customBuilderShell?.classList.contains("is-space-panning") && customCanvasFrame) {
                    event.preventDefault();
                    const startX = event.clientX;
                    const startY = event.clientY;
                    const startLeft = customCanvasFrame.scrollLeft;
                    const startTop = customCanvasFrame.scrollTop;
                    customBuilderShell.classList.add("is-panning-frame");
                    const move = (moveEvent) => {
                        customCanvasFrame.scrollLeft = startLeft - (moveEvent.clientX - startX);
                        customCanvasFrame.scrollTop = startTop - (moveEvent.clientY - startY);
                    };
                    const up = () => {
                        document.removeEventListener("pointermove", move);
                        document.removeEventListener("pointerup", up);
                        document.removeEventListener("pointercancel", up);
                        customBuilderShell.classList.remove("is-panning-frame");
                    };
                    document.addEventListener("pointermove", move);
                    document.addEventListener("pointerup", up);
                    document.addEventListener("pointercancel", up);
                    return;
                }
                const nodeEl = event.target.closest("[data-custom-node-id]");
                if (!nodeEl) {
                    selectCustomNode(null);
                    return;
                }
                const id = nodeEl.getAttribute("data-custom-node-id");
                const node = state.customLayout.nodes.find((entry) => entry.id === id);
                if (!node) return;
                const isResize = Boolean(event.target.closest("[data-custom-resize]"));
                selectCustomNode(id);
                event.preventDefault();
                const startX = event.clientX;
                const startY = event.clientY;
                const start = { x: node.x, y: node.y, w: node.w, h: node.h };
                const nodeBounds = customNodeBounds(node);
                customPointerMoved = false;
                let historyPushed = false;
                let dockTargetEl = null;
                const clearDockHighlight = () => {
                    dockTargetEl?.classList.remove("is-dock-target");
                    dockTargetEl = null;
                };
                const move = (moveEvent) => {
                    const zoom = customCanvasZoom();
                    const dx = (moveEvent.clientX - startX) / zoom;
                    const dy = (moveEvent.clientY - startY) / zoom;
                    if (Math.abs(dx) + Math.abs(dy) > 4) {
                        customPointerMoved = true;
                    }
                    if (!customPointerMoved) return;
                    if (!historyPushed) {
                        pushCustomHistory();
                        historyPushed = true;
                    }
                    if (isResize) {
                        node.w = clampNumber(
                            start.w + dx,
                            120,
                            Math.max(120, Math.min(CUSTOM_CANVAS_LIMITS.w, nodeBounds.w - Number(node.x || 0)))
                        );
                        node.h = clampNumber(
                            start.h + dy,
                            36,
                            Math.max(36, Math.min(CUSTOM_CANVAS_LIMITS.h, nodeBounds.h - Number(node.y || 0)))
                        );
                    } else {
                        node.x = clampNumber(
                            start.x + dx,
                            0,
                            Math.max(0, nodeBounds.w - Number(node.w || 120))
                        );
                        node.y = clampNumber(
                            start.y + dy,
                            0,
                            Math.max(0, nodeBounds.h - Number(node.h || 72))
                        );
                    }
                    // Live style update only: full re-renders per move flickered
                    // and destroyed drag targets at 40-80 nodes.
                    syncCustomNodeElement(node);
                    if (!isResize) {
                        const target = findDockTarget(node);
                        const nextEl =
                            target && target.id !== node.parentId
                                ? customNodeElementById(target.id)
                                : null;
                        if (nextEl !== dockTargetEl) {
                            clearDockHighlight();
                            if (nextEl) {
                                dockTargetEl = nextEl;
                                nextEl.classList.add("is-dock-target");
                            }
                        }
                    }
                };
                const up = () => {
                    document.removeEventListener("pointermove", move);
                    document.removeEventListener("pointerup", up);
                    document.removeEventListener("pointercancel", up);
                    clearDockHighlight();
                    if (customPointerMoved) {
                        const docked = !isResize && dockNodeIfOverTarget(node);
                        if (!docked) renderCustomBuilder();
                        scheduleDraftSave();
                    }
                };
                document.addEventListener("pointermove", move);
                document.addEventListener("pointerup", up);
                document.addEventListener("pointercancel", up);
            });
            customCanvas?.addEventListener("click", (event) => {
                if (event.target.closest("a")) {
                    // Nodes render published markup with real links; keep them
                    // inert inside the builder and the local play preview.
                    event.preventDefault();
                }
                if (customBuilderShell?.classList.contains("is-playing")) return;
                const nodeEl = event.target.closest("[data-custom-node-id]");
                if (!nodeEl || event.target.closest("[data-custom-resize]")) return;
                if (customPointerMoved) return;
                const id = nodeEl.getAttribute("data-custom-node-id");
                const node = state.customLayout.nodes.find((entry) => entry.id === id);
                if (!node || node.type !== "model" || !customModelFile) return;
                customModelTargetId = id;
                customModelFile.value = "";
                customModelFile.click();
            });
            customModelFile?.addEventListener("change", async () => {
                const file = customModelFile.files?.[0];
                if (!file || !customModelTargetId) return;
                const targetId = customModelTargetId;
                customModelTargetId = null;
                setUploadStatus(customStatus, "Importing model into selected preview...", "info");
                const uploaded = await uploadModelFile(file);
                if (!uploaded?.url) return;
                const target = state.customLayout.nodes.find((node) => node.id === targetId);
                if (target) {
                    target.url = uploaded.url;
                    target.label = file.name || target.label || "Model";
                    target.content = uploaded.caption || file.name || "3D model";
                    selectCustomNode(target.id);
                    scheduleDraftSave();
                    setUploadStatus(customStatus, "Model imported into the selected preview.", "success");
                }
            });
            customCanvas?.addEventListener("contextmenu", (event) => {
                if (customBuilderShell?.classList.contains("is-playing")) return;
                const nodeEl = event.target.closest("[data-custom-node-id]");
                if (!customContextMenu) return;
                event.preventDefault();
                if (nodeEl) {
                    selectCustomNode(nodeEl.getAttribute("data-custom-node-id"));
                    setCustomPanel("right", true);
                } else {
                    selectCustomNode(null);
                }
                customContextMenu.hidden = false;
                customContextMenu.style.visibility = "hidden";
                const pointerGap = 8;
                const menuRect = customContextMenu.getBoundingClientRect();
                const menuWidth = menuRect.width || 210;
                const menuHeight = menuRect.height || 210;
                const left = Math.min(event.clientX + pointerGap, window.innerWidth - menuWidth - pointerGap);
                const top = Math.min(event.clientY + pointerGap, window.innerHeight - menuHeight - pointerGap);
                customContextMenu.style.left = Math.max(pointerGap, left) + "px";
                customContextMenu.style.top = Math.max(pointerGap, top) + "px";
                customContextMenu.style.visibility = "";
            });
            customContextMenu?.addEventListener("click", (event) => {
                const action = event.target.closest("[data-custom-context]")?.getAttribute("data-custom-context");
                if (action === "properties") setCustomPanel("right", true);
                if (action === "detach") detachSelectedCustomNode();
                if (action === "duplicate") duplicateSelectedCustomNode();
                if (action === "front") layerSelectedCustomNode("front");
                if (action === "back") layerSelectedCustomNode("back");
                if (action === "delete") deleteSelectedCustomNode();
                customContextMenu.hidden = true;
            });
            document.addEventListener("click", (event) => {
                if (!customContextMenu || customContextMenu.hidden) return;
                if (event.target.closest("#custom-context-menu")) return;
                customContextMenu.hidden = true;
            });
            customCanvas?.addEventListener("dragover", (event) => {
                event.preventDefault();
                customCanvas.classList.add("is-dragging");
            });
            customCanvas?.addEventListener("dragleave", () => {
                customCanvas.classList.remove("is-dragging");
            });
            customCanvas?.addEventListener("drop", async (event) => {
                event.preventDefault();
                customCanvas.classList.remove("is-dragging");
                const rect = customCanvas.getBoundingClientRect();
                const zoom = customCanvasZoom();
                const x = (event.clientX - rect.left) / zoom + customCanvas.scrollLeft;
                const y = (event.clientY - rect.top) / zoom + customCanvas.scrollTop;
                const dropTargetEl = event.target.closest("[data-custom-node-id]");
                const dropTargetId = dropTargetEl?.getAttribute("data-custom-node-id") || "";
                const dropTarget = state.customLayout.nodes.find((node) => node.id === dropTargetId) || null;
                const dropTargetRect = dropTarget ? customNodeGlobalRect(dropTarget) : null;
                const dropOverrides = dropTarget
                    ? {
                          parentId: dropTarget.id,
                          x: clampNumber(x - dropTargetRect.x, 0, Math.max(0, Number(dropTarget.w || 120) - 120)),
                          y: clampNumber(y - dropTargetRect.y, 0, Math.max(0, Number(dropTarget.h || 72) - 72)),
                      }
                    : { x, y };
                const files = Array.from(event.dataTransfer?.files || []);
                const draggedPageId =
                    event.dataTransfer?.getData("application/x-vindevs-page-node") ||
                    "";
                if (draggedPageId) {
                    const targetEl = event.target.closest("[data-custom-node-id].custom-published-node--menu");
                    const menuId = targetEl?.getAttribute("data-custom-node-id") || "";
                    const menu = state.customLayout.nodes.find((node) => node.id === menuId);
                    const page = state.customLayout.nodes.find((node) => node.id === draggedPageId);
                    if (addPageToMenu(menu, page)) {
                        selectCustomNode(menu.id);
                        setUploadStatus(customStatus, "Page assigned to selection menu.", "success");
                    } else {
                        setUploadStatus(customStatus, "Drop page layers onto a menu block.", "error");
                    }
                    return;
                }
                for (const file of files.slice(0, 4)) {
                    const extension = file.name
                        ? "." + ((file.name.split(".").pop() || "").toLowerCase())
                        : "";
                    if (file.type.startsWith("image/")) {
                        setUploadStatus(customStatus, "Uploading image from canvas drop...", "info");
                        const uploaded = await uploadImageFile(file);
                        if (!uploaded?.path) continue;
                        addCustomNode("image", {
                            label: file.name || "Dropped image",
                            content: "Dropped image",
                            url: uploaded.path,
                            previewUrl: uploaded.url,
                            ...dropOverrides,
                            w: 320,
                            h: 220,
                        });
                        setUploadStatus(customStatus, "Image uploaded and added to the canvas.", "success");
                    } else if (ALLOWED_MODEL_EXTENSIONS.includes(extension)) {
                        setUploadStatus(customStatus, "Uploading model from canvas drop...", "info");
                        const uploaded = await uploadModelFile(file);
                        addCustomNode("model", {
                            label: file.name || "Model",
                            content: file.name || "3D model",
                            url: uploaded?.url || "",
                            ...dropOverrides,
                        });
                        setUploadStatus(customStatus, "Model dropped, uploaded, and added to the canvas.", "success");
                    } else {
                        setUploadStatus(customStatus, "Unsupported dropped file: " + file.name, "error");
                    }
                }
            });
            document.addEventListener("keydown", (event) => {
                if (state.customLayout.mode !== "custom") return;
                const target = event.target;
                const isTyping =
                    target instanceof HTMLInputElement ||
                    target instanceof HTMLTextAreaElement ||
                    target instanceof HTMLSelectElement ||
                    target?.isContentEditable;
                if (isTyping) return;
                const key = event.key.toLowerCase();
                if ((event.ctrlKey || event.metaKey) && key === "z") {
                    event.preventDefault();
                    restoreCustomHistory(event.shiftKey ? "redo" : "undo");
                    return;
                }
                // Letter/space/zoom shortcuts only fire on the canvas or page
                // body; with a button or tab focused they used to spawn blocks
                // and hijack space activation.
                const interactiveTarget =
                    target instanceof Element &&
                    target.closest("button, a, select, [role='tab'], [role='menuitem']");
                const addByShortcut = {
                    b: "button",
                    c: "card",
                    h: "hero",
                    i: "image",
                    m: "menu",
                    p: "page",
                    q: "quote",
                    s: "stats",
                    t: "text",
                    g: "gallery",
                };
                if (key === "v" && !interactiveTarget) {
                    event.preventDefault();
                    activateMouseTool();
                    return;
                }
                if ((key === " " || key === "spacebar") && !interactiveTarget) {
                    event.preventDefault();
                    customBuilderShell?.classList.add("is-space-panning");
                    return;
                }
                if ((key === "+" || key === "=") && !interactiveTarget) {
                    event.preventDefault();
                    setCustomZoom(customCanvasZoom() + 0.08);
                    return;
                }
                if ((key === "-" || key === "_") && !interactiveTarget) {
                    event.preventDefault();
                    setCustomZoom(customCanvasZoom() - 0.08);
                    return;
                }
                if (key === "escape") {
                    event.preventDefault();
                    if (customBuilderShell?.classList.contains("is-playing")) {
                        setCustomPlayMode(false);
                    } else {
                        selectCustomNode(null);
                    }
                    return;
                }
                if (key === "backspace" || key === "delete") {
                    if (state.customLayout.selectedId) {
                        event.preventDefault();
                        deleteSelectedCustomNode();
                    }
                    return;
                }
                const type = addByShortcut[key];
                if (type && !interactiveTarget && !event.ctrlKey && !event.metaKey && !event.altKey) {
                    event.preventDefault();
                    addCustomNode(type);
                    setBuilderMode("custom");
                }
            });
            document.addEventListener("keyup", (event) => {
                if (event.key === " " || event.key.toLowerCase() === "spacebar") {
                    customBuilderShell?.classList.remove("is-space-panning");
                }
            });
            renderCustomBuilder();
            renderThumbnailPreview();

            form.addEventListener("submit", async (event) => {
                event.preventDefault();
                if (!elements.tos || !elements.tos.checked) {
                    flashMessage("Please accept the portfolio terms before submitting.", "error");
                    return;
                }

                const submitButton = form.querySelector("button[type='submit']");
                if (submitButton) {
                    submitButton.disabled = true;
                }
                flashMessage("Submitting portfolio...", "info");

                const heroTitleFallback = () => {
                    if (state.customLayout.mode !== "custom") return "";
                    const hero = state.customLayout.nodes.find((node) => node.type === "hero");
                    return normalize(hero?.content || hero?.label || "").slice(0, 120);
                };
                const payload = {
                    title:
                        (elements.title ? normalize(elements.title.value) : "") ||
                        heroTitleFallback(),
                    bio: elements.bio ? elements.bio.value : "",
                    tagline: elements.tagline ? elements.tagline.value : "",
                    availability: elements.availability ? elements.availability.value : "",
                    rateCard: elements.rate ? elements.rate.value : "",
                    focusAreas: state.focusAreas,
                    primaryTools: state.primaryTools,
                    media: state.media.map((item, index) => ({
                        type: item.type,
                        url: item.url,
                        caption: item.caption,
                        order: index,
                    })),
                    links: state.links.map((item, index) => ({
                        label: item.label,
                        url: item.url,
                        order: index,
                    })),
                    highlightVideoUrl: elements.highlight ? elements.highlight.value : "",
                    contactEmail: elements.contact ? elements.contact.value : "",
                    customDomainIntent: elements.domain ? elements.domain.value : "",
                    autoAttach: elements.autoAttach ? elements.autoAttach.checked : false,
                    tosAccepted: true,
                    decorationId: state.decorationId,
                    thumbnailUrl: state.thumbnailUrl,
                    customLayout: state.customLayout,
                };

            try {
                    const response = await fetch("/api/portfolios/create", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                    });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok) {
                        throw new Error(data.error || "Failed to save portfolio.");
                    }
                    state.status = data.status || state.status;
                    state.isPublic = Boolean(data.isPublic);
                    state.slug = data.slug || state.slug;
                    state.shareUrl = data.shareUrl || state.shareUrl;
                    state.previewUrl = data.previewUrl || state.previewUrl;
                    const reward = Number(data.vinylsRewarded || 0);
                    const baseMessage =
                        "Portfolio sent for review. Staff have been notified.";
                    const rewardMessage =
                        reward > 0
                            ? "Portfolio submitted. You earned " + reward + " Vinyls!"
                            : baseMessage;
                    flashMessage(rewardMessage, "success");
                    if (reward > 0 && window.VinDevsBalancePulse) {
                        window.VinDevsBalancePulse("vinyls");
                    }
                    if (window.refreshVinDevsExperience) {
                        window.refreshVinDevsExperience();
                    }
                    await loadPortfolio();
                    saveDraft(false);
                } catch (error) {
                    flashMessage(error && error.message ? error.message : "Failed to submit portfolio.", "error");
                } finally {
                    if (submitButton) {
                        submitButton.disabled = false;
                    }
                }
            });

            const initializeBuilder = async () => {
                await loadPortfolio();
                await confirmImporterPaymentFromUrl();
            };

            initializeBuilder();
        });
    </script>
</div>
`;
};

const getUnauthenticatedMarkup = () => `
    <div class="section-group">
        <header class="portfolio-editor-heading">
            <div class="portfolio-editor-heading__main">
                <span class="subtle">Portfolios</span>
                <h1>Sign in to continue</h1>
                <p>Sign in with Discord to reserve your VinDevs portfolio slug, track staff reviews, and unlock future custom domains.</p>
                <div style="margin-top:14px;">
                    <a class="apply-button" href="/login/start">Sign in with Discord</a>
                </div>
            </div>
        </header>
    </div>
`;

const PORTFOLIO_EDITOR_STYLESHEET =
    '<link rel="stylesheet" href="/ux/portfolio-editor.css?v=20261110-spotlight" />';

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    const sessionUser = buildSessionUser(session);
    const showStaffNav = Boolean(sessionUser?.staffGuilds?.length);
    let premiumActive = false;

    if (session) {
        const profile = await fetchUserProfile(session.user.id);
        premiumActive = resolvePremiumState(profile).active;
        if (
            (!profile || !profile.robloxId) &&
            !shouldBypassRobloxVerification(session)
        ) {
            const body = `
                ${renderProfileNavigation("portfolio")}
                <header class="portfolio-editor-heading">
                    <div class="portfolio-editor-heading__main">
                        <span class="subtle">Portfolios</span>
                        <h1>Verify before building your portfolio</h1>
                        <p>
                            Link your Roblox account to VinDevs before creating a portfolio.
                            Verification protects the directory and enables staff to review your submissions.
                        </p>
                        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
                            <a class="apply-button" href="/verify">Open verification</a>
                            <a class="ghost-button" href="/verify" target="_blank" rel="noopener">Learn about verification</a>
                        </div>
                    </div>
                </header>
            `;

            return res.send(
                renderPage({
                    title: "Create Portfolio",
                    body,
                    navActive: "/portfolios",
                    sessionUser,
                    showStaffNav,
                    bodyClassName: "portfolio-editor-page",
                    headExtra: PORTFOLIO_EDITOR_STYLESHEET,
                })
            );
        }

        const muteStatus = resolveSubmissionMute(profile as any, "portfolio");
        if (muteStatus.active) {
            const body = `
                ${renderProfileNavigation("portfolio")}
                <header class="portfolio-editor-heading">
                    <div class="portfolio-editor-heading__main">
                        <span class="subtle">Portfolios</span>
                        <h1>Portfolio submissions muted</h1>
                        <p>
                            Your portfolio submissions are paused until ${escapeHtml(
                                muteStatus.until?.toLocaleString() ?? "further notice"
                            )}.
                            ${muteStatus.reason ? `Reason: ${escapeHtml(muteStatus.reason)}` : ""}
                        </p>
                        <div style="margin-top:14px;">
                            <a class="ghost-button" href="/portfolios">Return to portfolios</a>
                        </div>
                    </div>
                </header>
            `;

            return res.send(
                renderPage({
                    title: "Create Portfolio",
                    body,
                    navActive: "/portfolios",
                    sessionUser,
                    showStaffNav,
                    bodyClassName: "portfolio-editor-page",
                    headExtra: PORTFOLIO_EDITOR_STYLESHEET,
                })
            );
        }
    }

    const body = session
        ? `${renderProfileNavigation("portfolio")}${getAuthenticatedMarkup({
              premiumActive,
          })}`
        : getUnauthenticatedMarkup();

    return res.send(
        renderPage({
            title: "Create Portfolio",
            body,
            navActive: "/portfolios",
            sessionUser,
            showStaffNav,
            bodyClassName: "portfolio-editor-page",
            headExtra: PORTFOLIO_EDITOR_STYLESHEET,
        })
    );
}

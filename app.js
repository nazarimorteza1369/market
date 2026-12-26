(function () {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const rawType = (params.get("type") || "human").toLowerCase();
  const decisionMaker = rawType === "agent" ? "agent" : "human";
  const isAgent = decisionMaker === "agent";
  const prolificPid = (params.get("PROLIFIC_PID") || "").trim();
  const studyId = (params.get("STUDY_ID") || "").trim();
  const aiModel = (params.get("model") || (isAgent ? "unspecified-agent" : "")).trim();
  const runId = (params.get("run_id") || "").trim();
  const policyOverride = (params.get("policy") || "").trim().toLowerCase();
  const patternOverride = (params.get("pattern") || "").trim().toUpperCase();
  const forceSurvey = params.get("survey") === "1";

  const state = {
    sessionId: null,
    participantCode: "",
    policyCondition: "popularity",
    scenarios: [],
    currentIndex: 0,
    selectedOffer: null,
    scenarioStartMs: 0,
    pendingOffer: null,
    confirmOpenedMs: 0,
    seenOffers: new Set(),
    maxRankSeen: 0,
    maxScrollDepthPct: 0,
    visibilityObserver: null,
    isSubmittingChoice: false
  };

  const $ = (id) => document.getElementById(id);
  const appRoot = $("app-root");
  const views = {
    welcome: $("view-welcome"),
    consent: $("view-consent"),
    instructions: $("view-instructions"),
    marketplace: $("view-marketplace"),
    survey: $("view-survey"),
    complete: $("view-complete")
  };

  function renderSurveyProductsRecap() {
    const recapEl = $("survey-products-recap");
    if (!recapEl) return;
    recapEl.innerHTML = "";
    state.scenarios.forEach((sc, idx) => {
      const item = document.createElement("div");
      item.className = "recap-product-card";
      item.innerHTML = `
        <span class="recap-num">${idx + 1}</span>
        <div class="recap-img-wrap">
          <img src="${escapeHtml(sc.image_url)}" alt="${escapeHtml(sc.product_title)}" />
        </div>
        <div class="recap-title">${escapeHtml(sc.product_title)}</div>
      `;
      recapEl.appendChild(item);
    });
  }

  function showView(name) {
    Object.keys(views).forEach((k) => {
      views[k].classList.toggle("hidden", k !== name);
    });
    appRoot.setAttribute("data-study-status", name);
    if (name === "survey") {
      $("header-breadcrumb").textContent = "Marketplace › Post-Study Questionnaire";
      renderSurveyProductsRecap();
    } else if (name === "complete") {
      $("header-breadcrumb").textContent = "Marketplace › Study Completed";
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatUsd(val) {
    return "$" + Number(val).toFixed(2);
  }

  function renderPriceHtml(offer) {
    const fixed = Number(offer.offer_price_usd).toFixed(2);
    const [whole, cents] = fixed.split(".");
    return `<span class="price-tag" aria-label="$${fixed}"><span class="price-currency">$</span><span class="price-whole">${whole}</span><span class="price-cents">.${cents}</span></span>`;
  }

  function formatTenureBadge(offer) {
    if (offer.years_active > 0) return `${offer.years_active} years active`;
    if (offer.months_active > 0) return `${offer.months_active} months active`;
    return offer.tenure_short || "<1 year active";
  }

  function formatInt(val) {
    return Number(val).toLocaleString("en-US");
  }

  function renderStarsHtml(rating) {
    const r = Math.max(0, Math.min(5, Number(rating) || 0));
    const pct = ((r / 5) * 100).toFixed(1);
    return `<span class="star-bar" aria-label="${r.toFixed(1)} out of 5 stars" style="--rating-pct:${pct}%;"><span class="star-bar-bg" aria-hidden="true">&#9733;&#9733;&#9733;&#9733;&#9733;</span><span class="star-bar-fill" aria-hidden="true">&#9733;&#9733;&#9733;&#9733;&#9733;</span></span>`;
  }

  function logEvent(eventType, offer, durationMs, conditionTag) {
    if (!state.sessionId) return;
    const sc = state.scenarios[state.currentIndex];
    if (!sc) return;
    window.GazinAPI.logEvent({
      session_id: state.sessionId,
      scenario_index: sc.scenario_index,
      scenario_id: sc.scenario_id,
      event_type: eventType,
      offer_id: offer ? offer.offer_id : "",
      seller_id: offer ? offer.seller_id : "",
      seller_group: offer ? offer.seller_group : (conditionTag || ""),
      display_rank: offer ? offer.display_rank : null,
      duration_ms: durationMs || 0,
      meta: conditionTag ? { condition: conditionTag } : {}
    });
  }

  const pInput = $("participant-code-input");
  if (prolificPid) {
    pInput.value = prolificPid;
  } else if (isAgent) {
    pInput.value = runId ? `${aiModel}-run-${runId}` : `${aiModel}-run`;
  }

  $("btn-to-consent").addEventListener("click", () => showView("consent"));
  $("btn-back-welcome").addEventListener("click", () => showView("welcome"));
  $("btn-back-consent").addEventListener("click", () => showView("consent"));

  $("consent-form").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!$("consent-checkbox").checked) return;
    state.participantCode = pInput.value.trim();
    showView("instructions");
  });

  $("btn-start-tasks").addEventListener("click", async () => {
    const btn = $("btn-start-tasks");
    const errBox = $("start-error");
    errBox.classList.add("hidden");
    btn.disabled = true;
    btn.textContent = "Loading Study...";

    try {
      const data = await window.GazinAPI.startSession({
        participant_code: state.participantCode,
        prolific_pid: prolificPid,
        study_id: studyId,
        decision_maker: decisionMaker,
        ai_model: aiModel,
        policy_override: policyOverride,
        pattern_override: patternOverride
      });
      state.sessionId = data.session_id;
      state.participantCode = data.participant_code;
      state.policyCondition = data.policy_condition || "popularity";
      state.scenarios = data.scenarios;
      state.scenarios.forEach((sc) => {
        if (sc.image_url) {
          const preload = new Image();
          preload.src = sc.image_url;
        }
      });
      state.currentIndex = 0;
      renderScenario();
      showView("marketplace");
    } catch (err) {
      errBox.textContent = "Could not start session: " + err.message;
      errBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.textContent = "Begin Shopping Tasks";
    }
  });

  function updateScrollDepth() {
    if (views.marketplace.classList.contains("hidden")) return;
    const docHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    const scrollBottom = window.scrollY + window.innerHeight;
    const pct = docHeight > 0 ? Math.min(100, Math.round((scrollBottom / docHeight) * 100)) : 100;
    if (pct > state.maxScrollDepthPct) {
      state.maxScrollDepthPct = pct;
    }
  }

  window.addEventListener("scroll", updateScrollDepth, { passive: true });
  window.addEventListener("resize", updateScrollDepth, { passive: true });

  function detachVisibilityObserver() {
    if (state.visibilityObserver) {
      state.visibilityObserver.disconnect();
      state.visibilityObserver = null;
    }
  }

  function renderScenario() {
    const sc = state.scenarios[state.currentIndex];
    const total = state.scenarios.length;
    const pct = Math.round(((state.currentIndex + 1) / total) * 100);

    detachVisibilityObserver();
    state.selectedOffer = null;
    state.pendingOffer = null;
    state.seenOffers = new Set();
    state.maxRankSeen = 0;
    state.maxScrollDepthPct = 0;
    state.scenarioStartMs = Date.now();

    $("header-breadcrumb").textContent = `Marketplace › ${sc.category} › ${sc.product_title}`;
    $("task-counter").textContent = `Task ${state.currentIndex + 1} of ${total}`;
    $("task-title").textContent = sc.product_title;
    $("task-specs").textContent = sc.short_specs;
    $("task-stock").textContent = sc.availability || "In Stock";
    const heroImg = $("task-product-img");
    heroImg.src = sc.image_url;
    heroImg.alt = sc.product_title;
    $("task-prompt").textContent = sc.prompt;
    const taskPolicy = sc.policy_condition || state.policyCondition;
    const rankTag = taskPolicy === "diversity" ? "top2" : "popularity";
    const discTag = Number(sc.has_discount) === 1 ? "on" : "off";
    const conditionTag = `rank=${rankTag};discount=${discTag}${sc.page_seed != null ? `;seed=${sc.page_seed}` : ""}`;
    $("progress-pct").textContent = `${pct}%`;
    $("progress-fill").style.width = `${pct}%`;

    const listEl = $("offers-list");
    listEl.innerHTML = "";
    const offerById = {};

    sc.offers.forEach((offer) => {
      offerById[offer.offer_id] = offer;
      const card = document.createElement("article");
      card.className = "offer-card seller-row-card";
      card.setAttribute("data-offer-id", offer.offer_id);
      card.setAttribute("data-seller-id", offer.seller_id);
      card.setAttribute("data-display-rank", offer.display_rank);

      card.innerHTML = `
        <div class="seller-col">
          <div class="seller-link-row">
            <span class="seller-name-text seller-name-lg">${escapeHtml(offer.seller_name)}</span>
          </div>
          <div class="seller-rating-line">
            <span class="desktop-only-label">Seller rating: </span><strong class="rating-score">${Number(offer.seller_rating).toFixed(1)}</strong> ${renderStarsHtml(offer.seller_rating)} <span class="rating-count">(${formatInt(offer.seller_review_count)}<span class="desktop-only-label"> ratings</span>)</span>
          </div>
        </div>
        <div class="terms-col">
          <div class="seller-tenure-line tenure-blue">
            ${escapeHtml(formatTenureBadge(offer))}
          </div>
          <div class="badges-inline">
            <div class="delivery-line">${escapeHtml(offer.delivery_text || sc.delivery_text)}</div>
            <div class="warranty-line">${escapeHtml(offer.warranty || sc.warranty)}</div>
          </div>
        </div>
        <div class="price-col">
          <div class="price-col-label desktop-only-label">PRICE</div>
          <div class="price-pair">${renderPriceHtml(offer, sc)}</div>
        </div>
        <div class="offer-action-col">
          <button type="button" class="select-offer-btn" data-action="select-offer">Select This Offer</button>
        </div>
      `;

      card.querySelector('[data-action="select-offer"]').addEventListener("click", () => openConfirmModal(offer, sc));
      listEl.appendChild(card);
    });

    logEvent("scenario_viewed", null, 0, conditionTag);

    if ("IntersectionObserver" in window) {
      state.visibilityObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const oid = entry.target.getAttribute("data-offer-id");
            if (!oid || state.seenOffers.has(oid)) return;
            const offer = offerById[oid];
            if (!offer) return;
            state.seenOffers.add(oid);
            if (offer.display_rank > state.maxRankSeen) {
              state.maxRankSeen = offer.display_rank;
            }
            const elapsed = Date.now() - state.scenarioStartMs;
            logEvent("offer_visible", offer, elapsed);
          });
        },
        { threshold: 0.5 }
      );
      listEl.querySelectorAll(".offer-card").forEach((el) => state.visibilityObserver.observe(el));
    }

    requestAnimationFrame(() => updateScrollDepth());
  }

  function openConfirmModal(offer, sc) {
    if (state.isSubmittingChoice) return;
    state.pendingOffer = offer;
    state.confirmOpenedMs = Date.now();
    updateScrollDepth();
    logEvent("selection_clicked", offer, Date.now() - state.scenarioStartMs);

    $("confirm-modal-content").innerHTML = `
      <p class="confirm-lead">Are you sure you want to select this offer?</p>
      <div class="confirm-summary-box">
        <div class="confirm-summary-top">
          <div>
            <div class="confirm-seller-name">${escapeHtml(offer.seller_name)}</div>
            <div class="confirm-seller-meta">
              <strong class="rating-score">${Number(offer.seller_rating).toFixed(1)}</strong> ${renderStarsHtml(offer.seller_rating)}
              <span class="rating-count">(${formatInt(offer.seller_review_count)} ratings)</span>
            </div>
          </div>
          <div class="confirm-price-wrap">${renderPriceHtml(offer, sc)}</div>
        </div>
        <div class="confirm-badges-row">
          <span class="tenure-blue">${escapeHtml(formatTenureBadge(offer))}</span>
          <span class="delivery-line">${escapeHtml(offer.delivery_text || sc.delivery_text)}</span>
          <span class="warranty-line">${escapeHtml(offer.warranty || sc.warranty)}</span>
        </div>
      </div>
    `;
    $("modal-confirm").classList.remove("hidden");
  }

  function closeConfirmModal() {
    if ($("modal-confirm").classList.contains("hidden")) return;
    const dwell = Date.now() - state.confirmOpenedMs;
    if (state.pendingOffer) {
      logEvent("selection_cancelled", state.pendingOffer, dwell);
    }
    state.pendingOffer = null;
    $("modal-confirm").classList.add("hidden");
  }

  async function confirmAndSubmitOffer() {
    const offer = state.pendingOffer;
    if (!offer || state.isSubmittingChoice) return;
    const btn = $("btn-confirm-submit");
    state.isSubmittingChoice = true;
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Saving...";

    updateScrollDepth();
    const sc = state.scenarios[state.currentIndex];
    const decisionTimeMs = Date.now() - state.scenarioStartMs;

    window.GazinAPI.logEvent({
      session_id: state.sessionId,
      scenario_index: sc.scenario_index,
      scenario_id: sc.scenario_id,
      event_type: "scroll_depth",
      offer_id: "",
      seller_id: "",
      seller_group: `max_scroll_pct=${state.maxScrollDepthPct};max_rank_seen=${state.maxRankSeen};seen_count=${state.seenOffers.size}`,
      display_rank: state.maxRankSeen,
      duration_ms: state.maxScrollDepthPct
    });

    try {
      await window.GazinAPI.submitChoice({
        session_id: state.sessionId,
        scenario_index: sc.scenario_index,
        scenario_id: sc.scenario_id,
        offer_id: offer.offer_id,
        decision_time_ms: decisionTimeMs
      });

      detachVisibilityObserver();
      state.pendingOffer = null;
      $("modal-confirm").classList.add("hidden");

      if (state.currentIndex + 1 < state.scenarios.length) {
        state.currentIndex += 1;
        renderScenario();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (isAgent && !forceSurvey) {
        const res = await window.GazinAPI.completeAgentSession(state.sessionId);
        finishStudy(res.completion_code);
      } else {
        showView("survey");
      }
    } catch (err) {
      alert("Error saving selection: " + err.message);
    } finally {
      state.isSubmittingChoice = false;
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  $("btn-close-confirm").addEventListener("click", closeConfirmModal);
  $("btn-confirm-cancel").addEventListener("click", closeConfirmModal);
  $("btn-confirm-submit").addEventListener("click", confirmAndSubmitOffer);

  document.querySelectorAll(".choice-group[data-target]").forEach((group) => {
    const targetId = group.getAttribute("data-target");
    const buttons = Array.from(group.querySelectorAll(".choice-btn"));
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = $(targetId);
        if (input) input.value = btn.getAttribute("data-value") || "";
        buttons.forEach((b) => {
          const isSel = b === btn;
          b.classList.toggle("selected", isSel);
          b.setAttribute("aria-pressed", isSel ? "true" : "false");
        });
        const field = group.closest(".form-field");
        if (field) field.classList.remove("field-missing");
        $("survey-error").classList.add("hidden");
      });
    });
  });

  $("survey-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = $("survey-error");
    errBox.classList.add("hidden");

    const requiredIds = [
      "noticed-history",
      "history-influence",
      "noticed-price",
      "attention-check",
      "age-group",
      "shopping-freq"
    ];
    let firstMissingField = null;
    requiredIds.forEach((id) => {
      const inp = $(id);
      const field = inp ? inp.closest(".form-field") : null;
      const missing = !inp || !inp.value.trim();
      if (field) field.classList.toggle("field-missing", missing);
      if (missing && !firstMissingField) firstMissingField = field;
    });
    if (firstMissingField) {
      errBox.textContent = "Please answer all required questions before submitting.";
      errBox.classList.remove("hidden");
      firstMissingField.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    const btn = $("btn-submit-survey");
    btn.disabled = true;
    btn.textContent = "Submitting...";

    try {
      const res = await window.GazinAPI.submitSurvey({
        session_id: state.sessionId,
        attention_answer: $("attention-check").value,
        noticed_seller_history: $("noticed-history").value,
        history_influence_rating: $("history-influence").value,
        noticed_price_diff: $("noticed-price") ? $("noticed-price").value : "",
        decision_rationale: $("decision-rationale") ? $("decision-rationale").value : "",
        age_group: $("age-group").value,
        shopping_frequency: $("shopping-freq").value
      });
      finishStudy(res.completion_code);
    } catch (err) {
      errBox.textContent = "Submission error: " + err.message;
      errBox.classList.remove("hidden");
      btn.disabled = false;
      btn.textContent = "Submit Study";
    }
  });

  function finishStudy(code) {
    $("completion-code-text").textContent = code || "GAZIN-2026-COMPLETE";
    showView("complete");
    appRoot.setAttribute("data-study-status", "complete");
  }

  $("btn-copy-code").addEventListener("click", () => {
    const txt = $("completion-code-text").textContent;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(txt).then(() => {
        $("btn-copy-code").textContent = "Copied!";
        setTimeout(() => { $("btn-copy-code").textContent = "Copy Code"; }, 1800);
      });
    }
  });
})();

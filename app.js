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
    activeModalOffer: null,
    activeModalType: null,
    modalOpenedMs: 0,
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

  function showView(name) {
    Object.keys(views).forEach((k) => {
      views[k].classList.toggle("hidden", k !== name);
    });
    appRoot.setAttribute("data-study-status", name);
    if (name === "survey") {
      $("header-breadcrumb").textContent = "Marketplace › Post-Study Questionnaire";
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

  function renderScenario() {
    const sc = state.scenarios[state.currentIndex];
    const total = state.scenarios.length;
    const pct = Math.round(((state.currentIndex + 1) / total) * 100);

    state.selectedOffer = null;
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
    const conditionTag = `rank=${rankTag};discount=${discTag}`;
    $("progress-pct").textContent = `${pct}%`;
    $("progress-fill").style.width = `${pct}%`;

    const listEl = $("offers-list");
    listEl.innerHTML = "";

    sc.offers.forEach((offer) => {
      const card = document.createElement("article");
      card.className = "offer-card seller-row-card";
      card.setAttribute("data-offer-id", offer.offer_id);
      card.setAttribute("data-seller-id", offer.seller_id);

      card.innerHTML = `
        <div class="seller-col">
          <div class="seller-link-row">
            <button type="button" class="seller-name-btn seller-name-lg" data-action="open-seller">${escapeHtml(offer.seller_name)}</button>
          </div>
          <div class="seller-rating-line">
            <span class="desktop-only-label">Seller rating: </span><strong>${Number(offer.seller_rating).toFixed(1)}</strong> ${renderStarsHtml(offer.seller_rating)} <span class="muted">(${formatInt(offer.seller_review_count)}<span class="desktop-only-label"> ratings</span>)</span>
          </div>
        </div>
        <div class="terms-col">
          <div class="seller-tenure-line tenure-blue">
            ${offer.years_active > 0 ? `${offer.years_active} years active` : "&lt;1 year active"}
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
          <button type="button" class="select-offer-btn" data-action="open-offer"><span class="desktop-only-label">View Offer Details</span><span class="mobile-only-label">View Details</span></button>
        </div>
      `;

      card.querySelector('[data-action="open-seller"]').addEventListener("click", () => openSellerModal(offer, sc));
      card.querySelector('[data-action="open-offer"]').addEventListener("click", () => openOfferModal(offer, sc));

      listEl.appendChild(card);
    });

    logEvent("scenario_viewed", null, 0, conditionTag);
  }

  function openOfferModal(offer, sc) {
    state.activeModalOffer = offer;
    state.activeModalType = "offer";
    state.modalOpenedMs = Date.now();
    logEvent("offer_detail_opened", offer, 0);

    $("offer-modal-title").textContent = sc.product_title;
    $("offer-modal-content").innerHTML = `
      <div class="detail-grid detail-grid-compact">
        <div class="offer-img-box"><img src="${escapeHtml(sc.image_url)}" alt="${escapeHtml(sc.product_title)}" /></div>
        <div class="detail-price-summary">
          <div class="price-pair">${renderPriceHtml(offer, sc)}</div>
          <div style="margin-top:6px;"><span class="stock-pill">${escapeHtml(sc.availability)}</span></div>
        </div>
      </div>
      <table class="spec-table">
        <tr>
          <th>Seller</th>
          <td>
            <div><strong>${escapeHtml(offer.seller_name)}</strong></div>
            <div style="margin-top:3px;"><strong>${Number(offer.seller_rating).toFixed(1)}</strong> ${renderStarsHtml(offer.seller_rating)} <span class="muted">(${formatInt(offer.seller_review_count)} ratings)</span></div>
          </td>
        </tr>
        <tr><th>Time on Marketplace</th><td><span class="tenure-blue">${escapeHtml(offer.tenure_text)}</span></td></tr>
        <tr><th>Shipping</th><td><span class="delivery-line">${escapeHtml(offer.delivery_text || sc.delivery_text)}</span></td></tr>
        <tr><th>Warranty</th><td><span class="warranty-line">${escapeHtml(offer.warranty || sc.warranty)}</span></td></tr>
        <tr><th>Return Policy</th><td>${escapeHtml(sc.return_policy)}</td></tr>
      </table>
    `;
    $("modal-offer").classList.remove("hidden");
  }

  function closeOfferModal() {
    if ($("modal-offer").classList.contains("hidden")) return;
    const dwell = Date.now() - state.modalOpenedMs;
    logEvent("offer_detail_closed", state.activeModalOffer, dwell);
    $("modal-offer").classList.add("hidden");
  }

  async function submitOfferDirect(offer, btn, modalType) {
    if (!offer || state.isSubmittingChoice) return;
    state.isSubmittingChoice = true;
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Saving...";

    const sc = state.scenarios[state.currentIndex];
    const decisionTimeMs = Date.now() - state.scenarioStartMs;
    if (modalType === "offer" || modalType === "seller") {
      const dwell = Date.now() - state.modalOpenedMs;
      logEvent(modalType === "seller" ? "seller_profile_closed" : "offer_detail_closed", offer, dwell);
    }

    try {
      await window.GazinAPI.submitChoice({
        session_id: state.sessionId,
        scenario_index: sc.scenario_index,
        scenario_id: sc.scenario_id,
        offer_id: offer.offer_id,
        decision_time_ms: decisionTimeMs
      });

      $("modal-offer").classList.add("hidden");
      $("modal-seller").classList.add("hidden");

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

  $("btn-close-offer").addEventListener("click", closeOfferModal);
  $("btn-offer-back").addEventListener("click", closeOfferModal);
  $("btn-offer-select").addEventListener("click", () => {
    submitOfferDirect(state.activeModalOffer, $("btn-offer-select"), "offer");
  });

  function openSellerModal(offer, sc) {
    state.activeModalOffer = offer;
    state.activeModalType = "seller";
    state.modalOpenedMs = Date.now();
    logEvent("seller_profile_opened", offer, 0);

    $("seller-modal-title").textContent = offer.seller_name;
    $("seller-modal-content").innerHTML = `
      <p class="muted">Verified storefront on Gazin Market &middot; ${escapeHtml(offer.on_time_rate)} on-time delivery</p>
      <div class="stat-cards-3">
        <div class="stat-tile">
          <div class="stat-val">${Number(offer.seller_rating).toFixed(1)}</div>
          <div style="margin:2px 0;">${renderStarsHtml(offer.seller_rating)}</div>
          <div class="stat-lbl">Seller Star Rating</div>
        </div>
        <div class="stat-tile">
          <div class="stat-val">${formatInt(offer.seller_review_count)}</div>
          <div class="stat-lbl">Customer Ratings</div>
        </div>
        <div class="stat-tile">
          <div class="stat-val">${escapeHtml(offer.tenure_short.replace(" active", ""))}</div>
          <div class="stat-lbl">Marketplace Tenure</div>
        </div>
      </div>
      <table class="spec-table">
        <tr><th>Storefront History</th><td>${escapeHtml(offer.tenure_text)}</td></tr>
        <tr><th>Product Offered</th><td>${escapeHtml(sc.product_title)}</td></tr>
        <tr><th>Offer Price</th><td><span class="price-pair-inline">${renderPriceHtml(offer, sc)}</span></td></tr>
        <tr><th>Shipping</th><td>${escapeHtml(offer.delivery_text || sc.delivery_text)}</td></tr>
        <tr><th>Warranty</th><td>${escapeHtml(offer.warranty || sc.warranty)}</td></tr>
        <tr><th>Return Policy</th><td>${escapeHtml(sc.return_policy)}</td></tr>
      </table>
    `;
    $("modal-seller").classList.remove("hidden");
  }

  function closeSellerModal() {
    if ($("modal-seller").classList.contains("hidden")) return;
    const dwell = Date.now() - state.modalOpenedMs;
    logEvent("seller_profile_closed", state.activeModalOffer, dwell);
    $("modal-seller").classList.add("hidden");
  }

  $("btn-close-seller").addEventListener("click", closeSellerModal);
  $("btn-seller-back").addEventListener("click", closeSellerModal);
  $("btn-seller-select").addEventListener("click", () => {
    submitOfferDirect(state.activeModalOffer, $("btn-seller-select"), "seller");
  });

  $("survey-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = $("survey-error");
    errBox.classList.add("hidden");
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

(() => {
  "use strict";

  const PASSWORD = "333";
  const REFRESH_INTERVAL = 30 * 60 * 1000;
  const PAGE_SIZE = 50;
  const STATUSES = ["Не дзвонив", "Передзвонити", "🔥 Гарячий лід", "Відмова"];
  const STATUS_KEY = "dniproLeadsStatuses";

  const elements = {
    loginScreen: document.getElementById("loginScreen"),
    loginForm: document.getElementById("loginForm"),
    loginError: document.getElementById("loginError"),
    password: document.getElementById("password"),
    crm: document.getElementById("crm"),
    managerName: document.getElementById("managerName"),
    processedCount: document.getElementById("processedCount"),
    refreshCountdown: document.getElementById("refreshCountdown"),
    refreshNow: document.getElementById("refreshNow"),
    openPitch: document.getElementById("openPitch"),
    pitchDialog: document.getElementById("pitchDialog"),
    pitchManager: document.getElementById("pitchManager"),
    hotFilter: document.getElementById("hotFilter"),
    categoryFilter: document.getElementById("categoryFilter"),
    statusFilter: document.getElementById("statusFilter"),
    searchInput: document.getElementById("searchInput"),
    leadList: document.getElementById("leadList"),
    leadCount: document.getElementById("leadCount"),
    showMore: document.getElementById("showMore"),
    notice: document.getElementById("notice")
  };

  let leads = [];
  let visibleCount = PAGE_SIZE;
  let hotOnly = false;
  let isLoading = false;
  let nextRefreshAt = Date.now() + REFRESH_INTERVAL;
  let noticeTimeout;

  function readStatuses() {
    try {
      const saved = JSON.parse(localStorage.getItem(STATUS_KEY) || "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch (error) {
      console.error("Не вдалося прочитати статуси лідів із localStorage.", error);
      return {};
    }
  }

  let statuses = readStatuses();

  function leadKey(lead) {
    const digits = String(lead.phone || "").replace(/\D/g, "");
    return digits || String(lead.maps_url || lead.name || "");
  }

  function leadStatus(lead) {
    const value = statuses[leadKey(lead)];
    return STATUSES.includes(value) ? value : STATUSES[0];
  }

  function saveStatuses() {
    try {
      localStorage.setItem(STATUS_KEY, JSON.stringify(statuses));
    } catch (error) {
      showNotice("Не вдалося зберегти статус у localStorage.");
      console.error("Не вдалося зберегти статуси лідів.", error);
    }
  }

  function showNotice(message) {
    elements.notice.textContent = message;
    elements.notice.hidden = false;
    window.clearTimeout(noticeTimeout);
    noticeTimeout = window.setTimeout(() => {
      elements.notice.hidden = true;
    }, 5000);
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function phoneDigits(phone) {
    return String(phone || "").replace(/\D/g, "");
  }

  function filteredLeads() {
    const category = elements.categoryFilter.value;
    const status = elements.statusFilter.value;
    const query = elements.searchInput.value.trim().toLocaleLowerCase("uk");
    return leads.filter((lead) => {
      if (hotOnly && (lead.has_website || lead.website)) return false;
      if (category && lead.category !== category) return false;
      if (status && leadStatus(lead) !== status) return false;
      if (query && ![lead.name, lead.category, lead.address, lead.phone]
        .some((value) => String(value || "").toLocaleLowerCase("uk").includes(query))) return false;
      return true;
    });
  }

  function makeCard(lead) {
    const phone = String(lead.phone || "");
    const digits = phoneDigits(phone);
    const category = String(lead.category || lead.search_query || "Інша сфера");
    const mapsUrl = lead.maps_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lead.name || ""} ${lead.address || ""}`)}`;
    const websiteMissing = !lead.has_website && !lead.website;
    const card = document.createElement("article");
    card.className = `lead-card${websiteMissing ? " is-hot" : ""}`;
    card.innerHTML = `
      <div class="lead-heading">
        <h2>${escapeHtml(lead.name || "Без назви")}</h2>
        ${websiteMissing ? '<span class="badge">🔥 Без сайту</span>' : ""}
      </div>
      <div class="lead-meta">
        <p>${escapeHtml(category)}</p>
        <p>${escapeHtml(lead.address || "Адресу не вказано")}</p>
        ${lead.rating != null ? `<p class="lead-rating">★ ${escapeHtml(lead.rating)}${lead.reviews ? ` · ${escapeHtml(lead.reviews)} відгуків` : ""}</p>` : ""}
      </div>
      <a class="lead-phone" href="tel:${escapeHtml(phone.replace(/[^\d+]/g, ""))}">${escapeHtml(phone)}</a>
      <div class="lead-actions">
        <button type="button" data-action="copy" data-phone="${escapeHtml(phone)}">📋 Копіювати</button>
        <a href="https://t.me/share/url?url=${encodeURIComponent(mapsUrl)}&text=${encodeURIComponent(`${lead.name || ""} ${phone}`)}" target="_blank" rel="noopener noreferrer">✈️ Telegram</a>
        <a href="viber://chat?number=%2B${encodeURIComponent(digits)}">💬 Viber</a>
        <a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer">📍 Карта</a>
      </div>
      <div class="status-row">
        <label for="status-${escapeHtml(leadKey(lead))}">Статус дзвінка</label>
        <select id="status-${escapeHtml(leadKey(lead))}" data-action="status" data-key="${escapeHtml(leadKey(lead))}">
          ${STATUSES.map((value) => `<option${leadStatus(lead) === value ? " selected" : ""}>${escapeHtml(value)}</option>`).join("")}
        </select>
      </div>
      <button class="button transfer-button" type="button" data-action="transfer" data-key="${escapeHtml(leadKey(lead))}">🚀 Передати ліда @MrJackq</button>
    `;
    return card;
  }

  function render() {
    const matches = filteredLeads();
    const shown = matches.slice(0, visibleCount);
    elements.leadCount.textContent = `Показано ${shown.length} із ${matches.length} лідів · у базі ${leads.length}`;
    elements.leadList.replaceChildren();
    if (!shown.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = leads.length ? "За вибраними фільтрами нічого не знайдено." : "У базі поки немає лідів із телефоном.";
      elements.leadList.append(empty);
    } else {
      elements.leadList.append(...shown.map(makeCard));
    }
    elements.showMore.hidden = matches.length <= visibleCount;
    const processed = leads.filter((lead) => leadStatus(lead) !== STATUSES[0]).length;
    elements.processedCount.textContent = `Оброблено: ${processed}`;
  }

  function populateCategories() {
    const selected = elements.categoryFilter.value;
    const categories = [...new Set(leads.map((lead) => lead.category || lead.search_query).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "uk"));
    elements.categoryFilter.replaceChildren(new Option("Всі сфери", ""));
    categories.forEach((category) => elements.categoryFilter.add(new Option(category, category)));
    if (categories.includes(selected)) elements.categoryFilter.value = selected;
  }

  async function loadLeads(manual = false) {
    if (isLoading) return;
    isLoading = true;
    elements.refreshNow.disabled = true;
    try {
      const response = await fetch(`leads.json?t=${Date.now()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Очікувався JSON-масив лідів.");
      leads = data.filter((lead) => lead && typeof lead === "object" && lead.phone);
      populateCategories();
      visibleCount = PAGE_SIZE;
      render();
      nextRefreshAt = Date.now() + REFRESH_INTERVAL;
      elements.notice.hidden = true;
    } catch (error) {
      console.error("Не вдалося оновити leads.json.", error);
      showNotice("Не вдалося оновити базу. Перевірте підключення та доступність leads.json.");
    } finally {
      elements.refreshNow.disabled = false;
      isLoading = false;
      if (nextRefreshAt <= Date.now()) nextRefreshAt = Date.now() + REFRESH_INTERVAL;
      if (manual) elements.refreshNow.textContent = "Оновити зараз";
    }
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) throw new Error("Браузер не дозволив копіювання.");
  }

  function getLead(key) {
    return leads.find((lead) => leadKey(lead) === key);
  }

  function manager() {
    return elements.managerName.value.trim() || "[ім’я менеджера]";
  }

  elements.loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (elements.password.value !== PASSWORD) {
      elements.loginError.hidden = false;
      elements.password.focus();
      return;
    }
    sessionStorage.setItem("dniproLeadsAuthenticated", "true");
    elements.loginError.hidden = true;
    elements.loginScreen.hidden = true;
    elements.crm.hidden = false;
    loadLeads();
  });

  if (sessionStorage.getItem("dniproLeadsAuthenticated") === "true") {
    elements.loginScreen.hidden = true;
    elements.crm.hidden = false;
    loadLeads();
  }

  elements.managerName.value = localStorage.getItem("dniproLeadsManager") || "";
  elements.managerName.addEventListener("input", () => {
    localStorage.setItem("dniproLeadsManager", elements.managerName.value);
  });
  elements.openPitch.addEventListener("click", () => {
    elements.pitchManager.textContent = manager();
    elements.pitchDialog.showModal();
  });
  elements.refreshNow.addEventListener("click", () => loadLeads(true));
  elements.hotFilter.addEventListener("click", () => {
    hotOnly = !hotOnly;
    elements.hotFilter.setAttribute("aria-pressed", String(hotOnly));
    visibleCount = PAGE_SIZE;
    render();
  });
  [elements.categoryFilter, elements.statusFilter, elements.searchInput].forEach((control) => {
    control.addEventListener("input", () => {
      visibleCount = PAGE_SIZE;
      render();
    });
    control.addEventListener("change", () => {
      visibleCount = PAGE_SIZE;
      render();
    });
  });
  elements.showMore.addEventListener("click", () => {
    visibleCount += PAGE_SIZE;
    render();
  });
  elements.leadList.addEventListener("change", (event) => {
    if (event.target.dataset.action !== "status") return;
    statuses[event.target.dataset.key] = event.target.value;
    saveStatuses();
    render();
  });
  elements.leadList.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    try {
      if (button.dataset.action === "copy") {
        await copyText(button.dataset.phone);
        showNotice("Телефон скопійовано.");
      } else if (button.dataset.action === "transfer") {
        const lead = getLead(button.dataset.key);
        if (!lead) throw new Error("Ліда більше немає в актуальній базі.");
        const form = [
          "Анкета ліда",
          `Менеджер: ${manager()}`,
          `Сфера: ${lead.category || lead.search_query || "Не вказано"}`,
          `Назва: ${lead.name || "Не вказано"}`,
          `Телефон: ${lead.phone || "Не вказано"}`
        ].join("\n");
        window.open("https://t.me/MrJackq", "_blank", "noopener,noreferrer");
        await copyText(form);
        showNotice("Анкету скопійовано. Відкрито Telegram @MrJackq.");
      }
    } catch (error) {
      console.error("Не вдалося виконати дію з лідом.", error);
      showNotice(`Помилка: ${error.message}`);
    }
  });

  window.setInterval(() => {
    if (elements.crm.hidden) return;
    const remaining = Math.max(0, nextRefreshAt - Date.now());
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    elements.refreshCountdown.textContent = `🔄 Автооновлення бази через: ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    if (remaining === 0) loadLeads();
  }, 1000);
})();

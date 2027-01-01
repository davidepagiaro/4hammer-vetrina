// 4Hammer Vetrina Pubblica (GitHub Pages / Statico) — Zero segreti, 100% live su Supabase Edge Function public-catalog
const PUBLIC_CATALOG_API = "https://fwfutukbothjobnxppvx.supabase.co/functions/v1/public-catalog";
const CART_STORAGE_KEY = "4hammer_public_vetrina_cart_v1";
const CUST_STORAGE_KEY = "4hammer_public_vetrina_cust_v1";
const BUNDLE_DISCOUNT_MIN_ITEMS = 3;
const BUNDLE_DISCOUNT_PCT = 10;

const state = {
    allItems: [],
    categories: [],
    shop: { name: "4Hammer", whatsapp_number: "", pickup_city: "Genova" },
    searchQuery: "",
    activeCategory: "all",
    sortBy: "recent",
    selectedIds: [],
    sharedListMode: false,
    sharedListCode: "",
    sharedListIds: [],
    sharedListMeta: null,
    sharedListSent: false,
    detailItem: null,
    detailPhotoIdx: 0,
    lastRequest: null,
};

function esc(str) {
    return String(str == null ? "" : str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function fmtPrice(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return "Su richiesta";
    return Number.isInteger(n) ? `${n} €` : `${n.toFixed(2).replace(".", ",")} €`;
}

function fmtEur(val) {
    const n = Number(val) || 0;
    return `${n.toFixed(2).replace(".", ",")} €`;
}

function calcSelectionPricing(selectedItems) {
    const list = Array.isArray(selectedItems) ? selectedItems : [];
    const count = list.length;
    const subtotal = Math.round(list.reduce((s, it) => s + (Number(it.prezzo) || 0), 0) * 100) / 100;
    const hasDiscount = count >= BUNDLE_DISCOUNT_MIN_ITEMS && subtotal > 0;
    const discountEur = hasDiscount ? Math.round(subtotal * (BUNDLE_DISCOUNT_PCT / 100) * 100) / 100 : 0;
    const finalTotal = Math.round((subtotal - discountEur) * 100) / 100;
    return {
        count,
        subtotal,
        hasDiscount,
        discountPct: hasDiscount ? BUNDLE_DISCOUNT_PCT : 0,
        discountEur,
        finalTotal,
    };
}

function renderPricingHtml(pricing) {
    if (pricing.hasDiscount) {
        return `
            <s class="v-price-orig">${esc(fmtEur(pricing.subtotal))}</s>
            <span class="v-disc-pill">-${pricing.discountPct}%</span>
            <strong class="v-price-final">${esc(fmtEur(pricing.finalTotal))}</strong>
        `;
    }
    return `
        <strong class="v-price-final">${esc(fmtEur(pricing.finalTotal))}</strong>
        <span class="v-disc-hint">(-${BUNDLE_DISCOUNT_PCT}% da ${BUNDLE_DISCOUNT_MIN_ITEMS}+ art.)</span>
    `;
}

function showToast(msg) {
    const el = document.getElementById("v-toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2800);
}

function saveCartToStorage() {
    try {
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.selectedIds));
    } catch (_) {}
}

function loadCartFromStorage() {
    try {
        const raw = localStorage.getItem(CART_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
            state.selectedIds = parsed.map(String).filter(Boolean);
        }
    } catch (_) {}
}

function getFilteredAndSortedItems() {
    if (state.sharedListMode && state.sharedListIds.length > 0) {
        const byId = new Map(state.allItems.map(it => [String(it.id), it]));
        return state.sharedListIds.map(id => byId.get(String(id))).filter(Boolean);
    }

    const q = state.searchQuery.toLowerCase().trim();
    const cat = state.activeCategory;
    let list = state.allItems.filter(it => {
        if (cat !== "all" && it.categoria_generale !== cat) return false;
        if (q) {
            const hay = `${it.titolo} ${it.categoria_generale} ${it.categoria} ${it.brand} ${it.descrizione}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    const sortBy = state.sortBy;
    list = [...list];
    if (sortBy === "price_asc") {
        list.sort((a, b) => (a.prezzo || 999999) - (b.prezzo || 999999));
    } else if (sortBy === "price_desc") {
        list.sort((a, b) => (b.prezzo || 0) - (a.prezzo || 0));
    } else if (sortBy === "name_asc") {
        list.sort((a, b) => String(a.titolo || "").localeCompare(String(b.titolo || ""), "it", { sensitivity: "base" }));
    } else if (sortBy === "cat_asc") {
        list.sort((a, b) => {
            const c = String(a.categoria_generale || "").localeCompare(String(b.categoria_generale || ""), "it");
            return c !== 0 ? c : String(a.titolo || "").localeCompare(String(b.titolo || ""), "it");
        });
    } else {
        list.sort((a, b) => Date.parse(b.data_inserimento || "") - Date.parse(a.data_inserimento || ""));
    }
    return list;
}

function renderCategories() {
    const box = document.getElementById("v-category-chips");
    if (!box) return;
    const counts = { all: state.allItems.length };
    state.allItems.forEach(it => {
        counts[it.categoria_generale] = (counts[it.categoria_generale] || 0) + 1;
    });

    const orderedCats = [...state.categories].sort((a, b) => {
        const aAlt = String(a || "").trim().toLowerCase() === "altro";
        const bAlt = String(b || "").trim().toLowerCase() === "altro";
        if (aAlt !== bAlt) return aAlt ? 1 : -1;
        return String(a || "").localeCompare(String(b || ""), "it");
    });

    const chips = [
        `<button type="button" class="v-cat-chip${state.activeCategory === "all" ? " active" : ""}" onclick="setVetrinaCategory('all')">Tutte (${counts.all})</button>`,
        ...orderedCats.map(cat =>
            `<button type="button" class="v-cat-chip${state.activeCategory === cat ? " active" : ""}" onclick="setVetrinaCategory('${esc(cat)}')">${esc(cat)} (${counts[cat] || 0})</button>`
        ),
    ];
    box.innerHTML = chips.join("");

    const activePill = document.getElementById("v-tags-active-pill");
    if (activePill) {
        if (state.activeCategory === "all") {
            activePill.textContent = `Tutte (${counts.all})`;
            activePill.classList.remove("is-filtered");
        } else {
            activePill.textContent = `${state.activeCategory} (${counts[state.activeCategory] || 0})`;
            activePill.classList.add("is-filtered");
        }
    }
}

window.shareVetrinaPage = async function() {
    const shareUrl = `${location.origin}${location.pathname}`;
    const shareTitle = "4Hammer — Vetrina Miniature, Warhammer & Hobby";
    const shareText = "Dai un'occhiata alla Vetrina 4Hammer! Miniature Warhammer, Magic e hobby aggiornati in tempo reale:";

    if (navigator.share) {
        try {
            await navigator.share({ title: shareTitle, text: shareText, url: shareUrl });
            return;
        } catch (err) {
            if (err && err.name === "AbortError") return;
        }
    }

    const waEl = document.getElementById("v-share-wa-link");
    const tgEl = document.getElementById("v-share-tg-link");
    const fbEl = document.getElementById("v-share-fb-link");
    const mailEl = document.getElementById("v-share-mail-link");
    if (waEl) waEl.href = `https://wa.me/?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`;
    if (tgEl) tgEl.href = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`;
    if (fbEl) fbEl.href = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`;
    if (mailEl) mailEl.href = `mailto:?subject=${encodeURIComponent(shareTitle)}&body=${encodeURIComponent(`${shareText}\n\n${shareUrl}`)}`;
    document.getElementById("v-share-modal")?.classList.remove("hidden");
};

window.closeShareModal = function() {
    document.getElementById("v-share-modal")?.classList.add("hidden");
};

window.copyCurrentVetrinaUrl = async function() {
    const shareUrl = `${location.origin}${location.pathname}`;
    try {
        await navigator.clipboard.writeText(shareUrl);
        showToast("Link Vetrina copiato negli appunti!");
        window.closeShareModal();
    } catch (_) {
        showToast(shareUrl);
    }
};

function updateSelectionUi() {
    const idSet = new Set(state.selectedIds);
    const selectedItems = state.selectedIds
        .map(id => state.allItems.find(x => x.id === id))
        .filter(Boolean);
    const pricing = calcSelectionPricing(selectedItems);

    const fBar = document.getElementById("v-floating-bar");
    const fCnt = document.getElementById("v-floating-count");
    const fTot = document.getElementById("v-floating-total");
    const fCta = document.getElementById("v-floating-cta-btn");
    if (fBar) {
        fBar.classList.toggle("hidden", selectedItems.length === 0);
        if (fCnt) fCnt.textContent = `${selectedItems.length} ${selectedItems.length === 1 ? "articolo selezionato" : "articoli selezionati"}`;
        if (fTot) fTot.innerHTML = renderPricingHtml(pricing);
        if (fCta) {
            if (state.sharedListMode && state.sharedListSent) {
                fCta.textContent = "✓ Richiesta inviata a 4Hammer";
                fCta.classList.add("is-sent");
            } else {
                fCta.textContent = state.sharedListMode ? "Procedi in 4Hammer →" : "Mostra lista selezionata";
                fCta.classList.remove("is-sent");
            }
        }
    }

    document.querySelectorAll(".v-card[data-id]").forEach(card => {
        const isSel = idSet.has(card.getAttribute("data-id"));
        card.classList.toggle("is-selected", isSel);
        const btn = card.querySelector(".v-card-select-btn");
        if (btn) {
            btn.classList.toggle("is-selected", isSel);
            btn.textContent = isSel ? "✓ Nella mia lista" : "+ Seleziona";
        }
    });

    if (state.detailItem) {
        const dBtn = document.getElementById("v-detail-toggle-btn");
        const isSel = idSet.has(state.detailItem.id);
        if (dBtn) {
            dBtn.textContent = isSel ? "✓ Rimuovi dalla mia lista" : "+ Aggiungi alla mia lista";
        }
    }
}

function renderGrid() {
    const grid = document.getElementById("v-grid");
    if (!grid) return;

    const list = getFilteredAndSortedItems();
    const idSet = new Set(state.selectedIds);

    if (list.length === 0) {
        grid.innerHTML = `<div class="v-loading-box">Nessun articolo trovato con i filtri attuali.</div>`;
        return;
    }

    grid.innerHTML = list.map(it => {
        const isSel = idSet.has(it.id);
        const cover = (it.immagini && it.immagini[0]) || "";
        const imgCount = (it.immagini || []).length;

        return `
            <article class="v-card${isSel ? " is-selected" : ""}" data-id="${esc(it.id)}">
                <div class="v-card-cover" onclick="openDetailModal('${esc(it.id)}')">
                    ${cover ? `<img src="${esc(cover)}" alt="${esc(it.titolo)}" loading="lazy" decoding="async">` : `<div class="v-card-noimg">🖼️</div>`}
                    <span class="v-cat-pill">${esc(it.categoria_generale)}</span>
                    <span class="v-price-pill">${esc(fmtPrice(it.prezzo))}</span>
                    ${imgCount > 1 ? `<span class="v-photo-cnt">📷 ${imgCount}</span>` : ""}
                </div>
                <div class="v-card-body">
                    <div class="v-card-title" onclick="openDetailModal('${esc(it.id)}')" title="${esc(it.titolo)}">${esc(it.titolo)}</div>
                    <button type="button" class="v-card-select-btn${isSel ? " is-selected" : ""}" onclick="toggleSelectProduct('${esc(it.id)}')">
                        ${isSel ? "✓ Nella mia lista" : "+ Seleziona"}
                    </button>
                </div>
            </article>
        `;
    }).join("");
}

window.onVetrinaSearch = function(val) {
    state.searchQuery = String(val || "");
    const clr = document.getElementById("v-search-clear");
    if (clr) clr.classList.toggle("hidden", !state.searchQuery.trim());
    renderGrid();
};

window.clearVetrinaSearch = function() {
    const inp = document.getElementById("v-search-input");
    if (inp) inp.value = "";
    window.onVetrinaSearch("");
};

window.onVetrinaSort = function(val) {
    state.sortBy = String(val || "recent");
    renderGrid();
};

window.setVetrinaCategory = function(cat) {
    state.activeCategory = String(cat || "all");
    renderCategories();
    renderGrid();
};

window.toggleSelectProduct = function(productId) {
    const pid = String(productId || "");
    if (!pid) return;
    const idx = state.selectedIds.indexOf(pid);
    if (idx >= 0) {
        state.selectedIds.splice(idx, 1);
    } else {
        if (state.selectedIds.length >= 40) {
            showToast("Puoi selezionare al massimo 40 articoli per richiesta.");
            return;
        }
        state.selectedIds.push(pid);
    }
    saveCartToStorage();
    updateSelectionUi();
};

window.clearCartSelection = function() {
    state.selectedIds = [];
    saveCartToStorage();
    updateSelectionUi();
    renderCartModalContents();
};

/* ---------------- SCHEDA SINTETICA PRODOTTO ---------------- */
function renderDetailPhoto() {
    const it = state.detailItem;
    if (!it) return;
    const imgs = it.immagini || [];
    const imgEl = document.getElementById("v-detail-img");
    const cntEl = document.getElementById("v-detail-counter");
    const prevBtn = document.getElementById("v-detail-prev");
    const nextBtn = document.getElementById("v-detail-next");
    const thumbsEl = document.getElementById("v-detail-thumbs");

    if (imgs.length === 0) {
        if (imgEl) imgEl.src = "";
        if (cntEl) cntEl.textContent = "0 / 0";
        if (prevBtn) prevBtn.classList.add("hidden");
        if (nextBtn) nextBtn.classList.add("hidden");
        if (thumbsEl) thumbsEl.innerHTML = "";
        return;
    }

    const idx = ((state.detailPhotoIdx % imgs.length) + imgs.length) % imgs.length;
    state.detailPhotoIdx = idx;
    if (imgEl) {
        imgEl.src = imgs[idx];
        imgEl.alt = it.titolo;
    }
    if (cntEl) cntEl.textContent = `${idx + 1} / ${imgs.length}`;
    if (prevBtn) prevBtn.classList.toggle("hidden", imgs.length <= 1);
    if (nextBtn) nextBtn.classList.toggle("hidden", imgs.length <= 1);
    if (thumbsEl) {
        thumbsEl.innerHTML = imgs.length > 1
            ? imgs.map((u, i) =>
                `<button type="button" class="v-detail-thumb${i === idx ? " active" : ""}" onclick="setDetailPhoto(${i})"><img src="${esc(u)}" alt=""></button>`
            ).join("")
            : "";
    }
}

window.openDetailModal = function(productId) {
    const it = state.allItems.find(x => x.id === String(productId));
    if (!it) return;
    state.detailItem = it;
    state.detailPhotoIdx = 0;

    document.getElementById("v-detail-title").textContent = it.titolo;
    document.getElementById("v-detail-price").textContent = fmtPrice(it.prezzo);
    const descEl = document.getElementById("v-detail-desc");
    descEl.textContent = it.descrizione || "Articolo come da foto. Per dettagli extra o lotti multipli aggiungilo alla tua lista.";

    const condLabels = { "1": "Nuovo", "2": "Nuovo senza etichetta", "3": "Ottimo", "4": "Buono", "5": "Discreto" };
    const condNice = condLabels[String(it.condizione || "").trim()] || String(it.condizione || "").trim();
    const condEl = document.getElementById("v-detail-cond");
    if (condEl) {
        if (condNice) {
            condEl.innerHTML = `<span class="v-detail-cond-label">Condizione:</span> <strong>${esc(condNice)}</strong>`;
            condEl.classList.remove("hidden");
        } else {
            condEl.innerHTML = "";
            condEl.classList.add("hidden");
        }
    }

    const chLinks = [];
    if (it.vinted_url) {
        chLinks.push(`<a href="${esc(it.vinted_url)}" target="_blank" rel="noopener" class="v-ext-link vinted">Vedi su Vinted ↗</a>`);
    }
    if (it.wallapop_url) {
        chLinks.push(`<a href="${esc(it.wallapop_url)}" target="_blank" rel="noopener" class="v-ext-link wallapop">Vedi su Wallapop ↗</a>`);
    }
    document.getElementById("v-detail-channels").innerHTML = chLinks.length
        ? `<span class="v-detail-channels-txt">Disponibile anche su:</span> ${chLinks.join("")}`
        : `<span class="v-detail-channels-txt">Disponibile per lotto dedicato su Vinted/Wallapop o consegna a mano.</span>`;

    renderDetailPhoto();
    updateSelectionUi();
    document.getElementById("v-detail-modal").classList.remove("hidden");
};

window.stepDetailPhoto = function(delta) {
    state.detailPhotoIdx += Number(delta) || 0;
    renderDetailPhoto();
};

window.setDetailPhoto = function(idx) {
    state.detailPhotoIdx = Number(idx) || 0;
    renderDetailPhoto();
};

window.closeDetailModal = function() {
    state.detailItem = null;
    document.getElementById("v-detail-modal").classList.add("hidden");
};

window.toggleCurrentDetailInCart = function() {
    if (!state.detailItem) return;
    window.toggleSelectProduct(state.detailItem.id);
};

/* ---------------- CARRELLO & INVIO RICHIESTA ---------------- */
function renderCartModalContents() {
    const itemsBox = document.getElementById("v-cart-items");
    const sumBox = document.getElementById("v-cart-summary-box");
    const totalEl = document.getElementById("v-cart-total-val");
    if (!itemsBox || !sumBox) return;

    const selected = state.selectedIds
        .map(id => state.allItems.find(x => x.id === id))
        .filter(Boolean);

    if (selected.length === 0) {
        itemsBox.innerHTML = `<div class="v-loading-box" style="padding:24px;">Non hai ancora selezionato nessun articolo. Clicca <strong>+ Seleziona</strong> sugli articoli che ti interessano!</div>`;
        sumBox.classList.add("hidden");
        return;
    }

    const pricing = calcSelectionPricing(selected);
    const totalLblEl = document.getElementById("v-cart-total-label");
    if (totalLblEl) {
        totalLblEl.textContent = pricing.hasDiscount ? `Totale lotto (-${pricing.discountPct}%)` : "Totale indicativo";
    }
    if (totalEl) totalEl.innerHTML = renderPricingHtml(pricing);
    sumBox.classList.remove("hidden");

    itemsBox.innerHTML = selected.map(it => {
        const thumb = (it.immagini && it.immagini[0]) || "";
        return `
            <div class="v-cart-item">
                ${thumb ? `<img src="${esc(thumb)}" alt="">` : ""}
                <div class="v-cart-item-info">
                    <div class="v-cart-item-title">${esc(it.titolo)}</div>
                    <div class="v-cart-item-price">${esc(fmtPrice(it.prezzo))}</div>
                </div>
                <button type="button" class="v-cart-rem" onclick="removeCartItem('${esc(it.id)}')" aria-label="Rimuovi">&times;</button>
            </div>
        `;
    }).join("");
}

window.removeCartItem = function(id) {
    window.toggleSelectProduct(id);
    renderCartModalContents();
};

window.openCartModal = function() {
    document.getElementById("v-cart-step-form").classList.remove("hidden");
    document.getElementById("v-cart-step-done").classList.add("hidden");
    try {
        const saved = JSON.parse(localStorage.getItem(CUST_STORAGE_KEY) || "null");
        if (saved && typeof saved === "object") {
            const nEl = document.getElementById("v-cust-name");
            const pEl = document.getElementById("v-cust-phone");
            if (nEl && !nEl.value && saved.name) nEl.value = saved.name;
            if (pEl && !pEl.value && saved.phone) pEl.value = saved.phone;
        }
    } catch (_) {}
    renderCartModalContents();
    document.getElementById("v-cart-modal").classList.remove("hidden");
};

window.closeCartModal = function() {
    document.getElementById("v-cart-modal").classList.add("hidden");
};

window.submitVetrinaRequest = async function() {
    const selected = state.selectedIds.filter(id => state.allItems.some(x => x.id === id));
    if (selected.length === 0) {
        showToast("Seleziona almeno 1 prodotto.");
        return;
    }
    const modeEl = document.querySelector('input[name="v-fulfillment-mode"]:checked');
    const mode = modeEl ? modeEl.value : "vinted";
    const customerName = (document.getElementById("v-cust-name")?.value || "").trim();
    const customerPhone = (document.getElementById("v-cust-phone")?.value || "").trim();
    const customerNote = (document.getElementById("v-cust-note")?.value || "").trim();
    try {
        if (customerName || customerPhone) {
            localStorage.setItem(CUST_STORAGE_KEY, JSON.stringify({ name: customerName, phone: customerPhone }));
        }
    } catch (_) {}

    const btn = document.getElementById("v-submit-req-btn");
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Creazione lista...";
    }
    try {
        const originClean = `${location.origin}${location.pathname}`;
        const res = await fetch(PUBLIC_CATALOG_API, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                action: "create_request",
                product_ids: selected,
                fulfillment_mode: mode,
                customer_name: customerName,
                customer_phone: customerPhone,
                customer_note: customerNote,
                origin_url: originClean,
            }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
            throw new Error(data.error || `Errore HTTP ${res.status}`);
        }
        state.lastRequest = data;

        document.getElementById("v-done-code").textContent = data.code || "";
        const isHand = String(mode).startsWith("hand_");
        document.getElementById("v-done-desc").textContent = isHand
            ? "Richiesta inviata! Mandami subito un messaggio su WhatsApp per accordarci per la consegna a mano e il pagamento."
            : `Richiesta inviata! Mandami subito un messaggio su WhatsApp: creerò subito il lotto dedicato su ${mode === "vinted" ? "Vinted" : "Wallapop"} e ti manderò il link per l'acquisto.`;

        const waBtn = document.getElementById("v-done-wa-link");
        if (waBtn) {
            if (data.whatsapp_url) {
                waBtn.href = data.whatsapp_url;
                waBtn.classList.remove("hidden");
            } else {
                waBtn.classList.add("hidden");
            }
        }

        const ta = document.getElementById("v-done-preview-text");
        if (ta) ta.value = data.share_text || "";

        document.getElementById("v-cart-step-form").classList.add("hidden");
        document.getElementById("v-cart-step-done").classList.remove("hidden");
        showToast(`Lista ${data.code} pronta!`);
    } catch (err) {
        showToast(`Errore: ${err.message}`);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = "Conferma e prepara richiesta →";
        }
    }
};

window.copyLastRequestText = async function() {
    const txt = (state.lastRequest && state.lastRequest.share_text) || document.getElementById("v-done-preview-text")?.value || "";
    if (!txt) return;
    const btn = document.getElementById("v-done-copy-text-btn");
    const markCopied = () => {
        if (btn) {
            const lbl = btn.querySelector("span");
            if (lbl) {
                const orig = lbl.textContent;
                lbl.textContent = "Copiato ✓";
                btn.classList.add("is-copied");
                setTimeout(() => {
                    lbl.textContent = orig;
                    btn.classList.remove("is-copied");
                }, 2000);
            }
        }
        showToast("Testo copiato negli appunti!");
    };
    try {
        await navigator.clipboard.writeText(txt);
        markCopied();
    } catch (_) {
        const ta = document.getElementById("v-done-preview-text");
        if (ta) {
            ta.select();
            try {
                document.execCommand("copy");
                markCopied();
                return;
            } catch (__) {}
        }
        showToast("Seleziona e copia il testo dal riquadro.");
    }
};

window.resetCartAfterDone = function() {
    state.selectedIds = [];
    saveCartToStorage();
    updateSelectionUi();
    window.closeCartModal();
};

window.onFloatingProceedClick = function() {
    if (state.sharedListMode && state.sharedListCode) {
        window.sendSharedListToApp();
        return;
    }
    window.openCartModal();
};

window.exitSharedListMode = function() {
    state.sharedListMode = false;
    document.querySelector(".v-controls-card")?.classList.remove("hidden");
    const banner = document.getElementById("v-shared-list-banner");
    if (banner) banner.classList.add("hidden");
    renderCategories();
    renderGrid();
    updateSelectionUi();
};

window.sendSharedListToApp = async function() {
    const code = state.sharedListCode;
    if (!code) {
        window.openCartModal();
        return;
    }
    const ctaBtn = document.getElementById("v-floating-cta-btn");
    if (ctaBtn) {
        ctaBtn.disabled = true;
        ctaBtn.textContent = "Invio a 4Hammer...";
    }

    let syncOk = false;
    let syncErr = "";
    try {
        const res = await fetch(PUBLIC_CATALOG_API, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                action: "send_to_app",
                code,
                product_ids: state.selectedIds,
            }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
            syncOk = true;
        } else {
            syncErr = data.error || `HTTP ${res.status}`;
        }
    } catch (err) {
        syncErr = err && err.message ? err.message : "Errore di rete";
    }

    if (ctaBtn) ctaBtn.disabled = false;

    if (!syncOk) {
        if (ctaBtn) {
            ctaBtn.textContent = "Procedi in 4Hammer →";
            ctaBtn.classList.remove("is-sent");
        }
        showToast(`Errore invio a 4Hammer: ${syncErr}`);
        return;
    }

    state.sharedListSent = true;
    if (ctaBtn) {
        ctaBtn.textContent = "✓ Richiesta inviata a 4Hammer";
        ctaBtn.classList.add("is-sent");
    }
    showToast(`✓ Richiesta ${code} inviata a 4Hammer!`);
};

async function maybeLoadSharedListFromUrl() {
    const params = new URLSearchParams(location.search);
    const qParam = params.get("q");
    const catParam = params.get("cat");
    const listCode = (params.get("lista") || "").trim().toUpperCase();

    if (qParam) {
        state.searchQuery = qParam;
        const inp = document.getElementById("v-search-input");
        if (inp) inp.value = qParam;
        const clr = document.getElementById("v-search-clear");
        if (clr) clr.classList.remove("hidden");
    }
    if (catParam && state.categories.includes(catParam)) {
        state.activeCategory = catParam;
    }

    if (listCode) {
        try {
            const res = await fetch(`${PUBLIC_CATALOG_API}?code=${encodeURIComponent(listCode)}`);
            const data = await res.json();
            if (res.ok && data.ok && data.request) {
                const req = data.request;
                const availSet = new Set(state.allItems.map(x => String(x.id)));
                const ids = (req.product_ids || []).map(String).filter(id => availSet.has(id));
                state.sharedListMode = ids.length > 0;
                state.sharedListCode = listCode;
                state.sharedListIds = ids;
                state.sharedListMeta = req;
                if (ids.length > 0) {
                    state.selectedIds = [...ids];
                    saveCartToStorage();
                    document.querySelector(".v-controls-card")?.classList.add("hidden");
                }
                const modeNice = {
                    vinted: "Lotto su Vinted",
                    wallapop: "Lotto su Wallapop",
                    hand_paypal: "Consegna a mano",
                    hand_cash: "Consegna a mano",
                }[String(req.fulfillment_mode || "").toLowerCase()] || "Lotto";
                const subParts = [
                    modeNice,
                    req.customer_name ? `Cliente: ${req.customer_name}` : "",
                    req.customer_note ? `Note: ${req.customer_note}` : "",
                ].filter(Boolean);
                const banner = document.getElementById("v-shared-list-banner");
                if (banner) {
                    banner.classList.remove("hidden");
                    banner.innerHTML = `
                        <div class="v-shared-banner-meta">
                            <span>📋 <strong>Lista ${esc(listCode)}</strong> · ${ids.length} articol${ids.length === 1 ? "o" : "i"} selezionat${ids.length === 1 ? "o" : "i"}</span>
                            <span class="v-shared-banner-sub">${esc(subParts.join(" · "))}</span>
                        </div>
                        <div class="v-shared-banner-actions">
                            <button type="button" class="v-btn-muted" style="padding:6px 10px;font-size:0.75rem;" onclick="exitSharedListMode()">Mostra tutto il catalogo</button>
                        </div>
                    `;
                }
            }
        } catch (_) {}
    }
}

async function initPublicVetrina() {
    loadCartFromStorage();
    try {
        const res = await fetch(PUBLIC_CATALOG_API);
        const data = await res.json();
        if (!res.ok || !data.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        state.allItems = Array.isArray(data.items) ? data.items : [];
        state.categories = Array.isArray(data.categories) ? data.categories : [];
        if (data.shop) state.shop = data.shop;

        // Rimuovi dal carrello locale eventuali prodotti già venduti
        const validIds = new Set(state.allItems.map(x => x.id));
        state.selectedIds = state.selectedIds.filter(id => validIds.has(id));
        saveCartToStorage();

        await maybeLoadSharedListFromUrl();
        renderCategories();
        renderGrid();
        updateSelectionUi();
    } catch (err) {
        const grid = document.getElementById("v-grid");
        if (grid) {
            grid.innerHTML = `<div class="v-loading-box">Impossibile caricare il catalogo al momento (${esc(err.message)}). Riprova tra qualche secondo.</div>`;
        }
    }
}

document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
        window.closeDetailModal();
        window.closeCartModal();
        window.closeShareModal();
    } else if (state.detailItem && e.key === "ArrowLeft") {
        window.stepDetailPhoto(-1);
    } else if (state.detailItem && e.key === "ArrowRight") {
        window.stepDetailPhoto(1);
    }
});

document.addEventListener("DOMContentLoaded", initPublicVetrina);

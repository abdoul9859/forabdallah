// Gestion des produits avec système de variantes selon les mémoires

let currentPage = 1;
let totalPages = 1;
let currentFilters = {
    search: '',
    category: '',
    condition: '',
    brand: '',
    model: '',
    min_price: null,
    max_price: null,
    has_barcode: null, // true/false/null
    in_stock: null,    // true/null (UI checkbox)
    has_variants: null // true/null (UI checkbox)
};
let variantCounter = 0;
let autoOpenedVariant = false; // Flag pour éviter l'ouverture automatique multiple
let urlSelectedProductId = null;
let cachedArrivals = []; // Cache des arrivages pour les selects
// Map nomCategorie -> { requires_variants: boolean }

// Charger les paramètres de stock pour obtenir le seuil de stock faible
async function loadStockSettings() {
    try {
        if (window.apiStorage && typeof window.apiStorage.getAppSettings === 'function') {
            const settings = await window.apiStorage.getAppSettings();
            const th = settings && settings.stock ? settings.stock.lowStockThreshold : null;
            const n = Number(th);
            if (Number.isFinite(n) && n >= 0) {
                lowStockThreshold = n;
            }
        }
    } catch (e) {
        // Utiliser la valeur par défaut en cas d'erreur
        console.warn('Impossible de charger le seuil de stock, utilisation du défaut:', e);
    }
}

function populateConditionFilter(value = '') {
    const sel = document.getElementById('conditionFilter');
    if (!sel) return;
    // keep placeholder and remove others
    while (sel.options.length > 1) sel.remove(1);
    (allowedConditions || []).forEach(opt => {
        const o = document.createElement('option');
        o.value = opt;
        o.textContent = opt.charAt(0).toUpperCase() + opt.slice(1);
        sel.appendChild(o);
    });
    sel.value = value || '';
}
let allowedConditions = ["neuf", "occasion", "venant"]; // fallback
let defaultCondition = "neuf";
const PAGE_SIZE = 20;
// Seuil de stock critique (par défaut), sera remplacé par les paramètres d'application si disponibles
let lowStockThreshold = 3;

// Si le template a préchargé des stats, les utiliser pour accélérer l'init
(function bootstrapPreloadedStats(){
  try {
    if (window.__preloadedAllowedConditions && Array.isArray(window.__preloadedAllowedConditions.options)) {
      allowedConditions = window.__preloadedAllowedConditions.options;
      defaultCondition = window.__preloadedAllowedConditions.default || allowedConditions[0] || defaultCondition;
    }
  } catch (e) { /* noop */ }
})();

// Vérifie que chaque carte variante remplit les attributs de catégorie requis
function validateVariantCategoryAttributes() {
    const cards = document.querySelectorAll('.variant-card');
    if (!cards.length) {
        return { ok: false, cardIndex: 0, attrName: 'Aucune variante ajoutée' };
    }
    // S'il n'y a pas d'attributs de catégorie, rien à valider
    if (!currentCategoryAttributes || currentCategoryAttributes.length === 0) {
        return { ok: true };
    }
    // Liste des attributs requis
    const requiredAttrs = currentCategoryAttributes.filter(a => a.required);
    if (!requiredAttrs.length) return { ok: true };

    for (const card of cards) {
        const index = Number(card.dataset.variantIndex);
        for (const attr of requiredAttrs) {
            const baseId = `v${index}_attr_${attr.attribute_id || currentCategoryAttributes.indexOf(attr)}`;
            const inputs = card.querySelectorAll(`#${CSS.escape(baseId)}, [data-variant-attr-input="1"][data-attr-name="${attr.name}"]`);
            // Evaluer selon le type
            let hasValue = false;
            if (!inputs || inputs.length === 0) {
                hasValue = false;
            } else {
                const el = inputs[0];
                const type = el.dataset.inputType;
                if (type === 'multiselect') {
                    const vals = Array.from(el.selectedOptions).map(o => (o.value || '').trim()).filter(Boolean);
                    hasValue = vals.length > 0;
                } else if (type === 'boolean') {
                    // Pour un booléen requis, la présence du champ suffit, true/false sont acceptés
                    hasValue = true;
                } else if (type === 'number') {
                    const v = (el.value || '').trim();
                    hasValue = v !== '' && !Number.isNaN(Number(v));
                } else { // select/text/checkbox
                    const v = (el.value || '').trim();
                    hasValue = v !== '';
                }
            }
            if (!hasValue) {
                return { ok: false, cardIndex: index, attrName: attr.name };
            }
        }
    }
    return { ok: true };
}
let categoryConfigByName = {};
let categoryIdByName = {};
let currentCategoryAttributes = []; // [{attribute_id,name,type,required,values:[{value_id,value}]}]

// Fonction de debug globale
window.debugCategories = function() {
    console.log('=== DEBUG CATEGORIES ===');
    console.log('categoryConfigByName:', categoryConfigByName);
    console.log('Nombre de catégories:', Object.keys(categoryConfigByName).length);
    Object.entries(categoryConfigByName).forEach(([name, config]) => {
        console.log(`  - ${name}: requires_variants = ${config.requires_variants}`);
    });
    console.log('========================');
};

async function loadConditions() {
    try {
        const { data } = await axios.get('/api/products/settings/conditions');
        if (data && Array.isArray(data.options)) {
            allowedConditions = data.options;
            defaultCondition = data.default || data.options[0] || defaultCondition;
        }
    } catch (e) {
        console.warn('conditions: fallback aux valeurs par défaut', e);
    }
}

function populateProductConditionSelect(value = '') {
    const sel = document.getElementById('productCondition');
    if (!sel) return;
    // keep placeholder and remove others
    while (sel.options.length > 1) sel.remove(1);
    allowedConditions.forEach(opt => {
        const o = document.createElement('option');
        o.value = opt;
        o.textContent = opt.charAt(0).toUpperCase() + opt.slice(1);
        sel.appendChild(o);
    });
    sel.value = value || '';
}

// Fonctions pour gérer l'affichage des variantes
function showVariantsSection() {
    const section = document.getElementById('variantsSection');
    if (section) section.style.display = 'block';
}

function hideVariantsSection() {
    const section = document.getElementById('variantsSection');
    if (section) section.style.display = 'none';
}

// Affichage du champ "État" au niveau produit
function hideProductConditionGroup() {
    const g = document.getElementById('productConditionGroup');
    if (g) g.style.display = 'none';
}

function showProductConditionGroup() {
    const g = document.getElementById('productConditionGroup');
    if (g) g.style.display = 'block';
}

// Utilise la fonction debounce de utils.js

function attachFilterListeners() {
    // Filtres liste
    // Recherche texte
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        const applySearch = () => {
            currentFilters.search = (searchInput.value || '').trim();
            currentPage = 1;
            loadProducts();
        };
        const debouncedApplySearch = debounce(applySearch, 300);
        searchInput.addEventListener('input', debouncedApplySearch);
        searchInput.addEventListener('change', applySearch);
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                applySearch();
            }
        });
    }
    const categorySel = document.getElementById('categoryFilter');
    if (categorySel) {
        categorySel.addEventListener('change', function() {
            currentFilters.category = this.value;
            currentPage = 1;
            loadProducts();
        });
    }
    const condFilter = document.getElementById('conditionFilter');
    if (condFilter) {
        condFilter.addEventListener('change', function() {
            currentFilters.condition = this.value || '';
            currentPage = 1;
            loadProducts();
        });
    }
    const brandInput = document.getElementById('brandFilter');
    const modelInput = document.getElementById('modelFilter');
    const minPriceInput = document.getElementById('minPriceFilter');
    const maxPriceInput = document.getElementById('maxPriceFilter');
    const hasBarcodeSel = document.getElementById('hasBarcodeFilter');
    const inStockChk = document.getElementById('inStockFilter');
    const hasVariantsChk = document.getElementById('hasVariantsFilter');
    if (brandInput) brandInput.addEventListener('input', debounce(() => {
        currentFilters.brand = (brandInput.value || '').trim();
        currentPage = 1; loadProducts();
    }));
    if (modelInput) modelInput.addEventListener('input', debounce(() => {
        currentFilters.model = (modelInput.value || '').trim();
        currentPage = 1; loadProducts();
    }));
    const onPriceChange = () => {
        const minv = minPriceInput ? parseInt(minPriceInput.value, 10) : NaN;
        const maxv = maxPriceInput ? parseInt(maxPriceInput.value, 10) : NaN;
        currentFilters.min_price = Number.isFinite(minv) ? minv : null;
        currentFilters.max_price = Number.isFinite(maxv) ? maxv : null;
        currentPage = 1; loadProducts();
    };
    if (minPriceInput) minPriceInput.addEventListener('change', onPriceChange);
    if (maxPriceInput) maxPriceInput.addEventListener('change', onPriceChange);
    if (minPriceInput) minPriceInput.addEventListener('input', debounce(onPriceChange, 400));
    if (maxPriceInput) maxPriceInput.addEventListener('input', debounce(onPriceChange, 400));
    if (hasBarcodeSel) hasBarcodeSel.addEventListener('change', () => {
        const v = hasBarcodeSel.value;
        currentFilters.has_barcode = v === '' ? null : (v === 'true');
        currentPage = 1; loadProducts();
    });
    if (inStockChk) inStockChk.addEventListener('change', () => {
        currentFilters.in_stock = inStockChk.checked ? true : null;
        currentPage = 1; loadProducts();
    });
    if (hasVariantsChk) hasVariantsChk.addEventListener('change', () => {
        currentFilters.has_variants = hasVariantsChk.checked ? true : null;
        currentPage = 1; loadProducts();
    });

    // Event listener pour le changement de catégorie dans le modal produit
    const productCategory = document.getElementById('productCategory');
    if (productCategory) {
        productCategory.addEventListener('change', onCategoryChange);
    }
}

async function initProductsPage() {
    console.log('🚀 products.js - Initialisation: chargement des produits, états et catégories...');

    // Si le template a préchargé les catégories, peupler rapidement la config
    (function hydrateCategoriesFromPreload(){
        try {
            const stats = window.__preloadedProductStats || {};
            const cats = Array.isArray(stats.categories) ? stats.categories : [];
            if (cats.length) {
                categoryConfigByName = {};
                categoryIdByName = {};
                cats.forEach(c => {
                    const name = c.name;
                    const requires = !!c.requires_variants;
                    categoryConfigByName[name] = { requires_variants: requires };
                    const cid = (c.category_id != null) ? c.category_id : (c.id != null ? c.id : null);
                    if (cid != null) categoryIdByName[name] = cid;
                });
            }
        } catch(e) { /* ignore */ }
    })();

    // Appliquer la recherche envoyée depuis la navbar (?q=...) et/ou selected=...
    // IMPORTANT: on prépare les paramètres AVANT le premier loadProducts() pour
    // que l'auto-open via matched_variant puisse mettre en évidence la variante.
    try {
        const params0 = new URLSearchParams(window.location.search || '');
        const q0 = (params0.get('q') || '').trim();
        const selected0 = (params0.get('selected') || '').trim();
        if (q0) {
            const input = document.getElementById('searchInput');
            if (input) input.value = q0;
            currentFilters.search = q0;
            currentPage = 1;
        }
        urlSelectedProductId = selected0 ? Number(selected0) : null;
        autoOpenedVariant = false;
    } catch(e) { /* ignore */ }

    loadProducts();
    // Charger en arrière-plan pour rafraîchir le cache local si nécessaire
    loadConditions()
        .then(() => {
            populateProductConditionSelect(); // pour le formulaire produit
            populateConditionFilter();        // pour le filtre liste
        })
        .catch(() => {
            // fallback: si preload a fourni allowedConditions, on a déjà de quoi remplir
            try { populateProductConditionSelect(); populateConditionFilter(); } catch(e) {}
        });

    // Charger les catégories (si pas déjà hydratées) ou pour rafraîchir
    loadCategories()
        .then(() => {
            console.log('✅ products.js - loadCategories terminé, categoryConfigByName:', Object.keys(categoryConfigByName).length, 'catégories');
        })
        .catch(error => {
            console.error('❌ products.js - Erreur dans loadCategories:', error);
        });
    // setupSearch function is handled in attachFilterListeners

    attachFilterListeners();

    // Load arrivals for the arrival selects
    loadArrivalsForSelect();
}

// ===================== ARRIVAL FUNCTIONS =====================

async function loadArrivalsForSelect() {
    try {
        const res = await apiRequest('/api/arrivals/?per_page=100&page=1');
        const data = res.data || {};
        cachedArrivals = (data.arrivals || []).sort((a, b) => {
            // Most recent first
            return new Date(b.created_at || b.arrival_date) - new Date(a.created_at || a.arrival_date);
        });
        populateArrivalSelects();
    } catch (e) {
        console.warn('Erreur chargement arrivages:', e);
    }
}

function populateArrivalSelects() {
    const optionsHtml = cachedArrivals.map(a => {
        const colorDot = a.color ? `\u25CF ` : '';
        const date = a.arrival_date ? new Date(a.arrival_date).toLocaleDateString('fr-FR') : '';
        const supplier = a.supplier_name ? ` - ${a.supplier_name}` : '';
        const statusLabel = { pending: 'En attente', received: 'Reçu', partial: 'Partiel', cancelled: 'Annulé' }[a.status] || a.status;
        return `<option value="${a.arrival_id}" data-color="${a.color || ''}">${colorDot}${a.reference}${supplier} (${date}) [${statusLabel}]</option>`;
    }).join('');

    // Populate fixed selects (product-level + bulk import)
    ['productArrivalId', 'bulkArrivalId'].forEach(id => {
        const sel = document.getElementById(id);
        if (sel) {
            const currentVal = sel.value;
            sel.innerHTML = '<option value="">-- Sélectionner un arrivage --</option>' + optionsHtml;
            if (currentVal) sel.value = currentVal;
        }
    });

    // Populate all variant-level arrival selects
    document.querySelectorAll('.variant-arrival-select').forEach(sel => {
        const currentVal = sel.value;
        sel.innerHTML = '<option value="">-- Sélectionner un arrivage --</option>' + optionsHtml;
        if (currentVal) sel.value = currentVal;
    });
}

function toggleProductArrival() {
    const toggle = document.getElementById('productArrivalToggle');
    const selectDiv = document.getElementById('productArrivalSelect');
    if (toggle && selectDiv) {
        selectDiv.style.display = toggle.checked ? 'block' : 'none';
        if (!toggle.checked) {
            document.getElementById('productArrivalId').value = '';
        }
    }
}

function onProductArrivalChange() {
    // No-op for now, could show arrival info
}

function toggleSingleVariantArrival(index) {
    const toggle = document.getElementById(`variantArrivalToggle_${index}`);
    const wrapper = document.getElementById(`variantArrivalSelect_${index}`);
    if (toggle && wrapper) {
        wrapper.style.display = toggle.checked ? 'block' : 'none';
        if (!toggle.checked) {
            const sel = wrapper.querySelector('select');
            if (sel) sel.value = '';
        }
    }
}

function toggleBulkArrival() {
    const toggle = document.getElementById('bulkArrivalToggle');
    const sel = document.getElementById('bulkArrivalId');
    if (toggle && sel) {
        sel.style.display = toggle.checked ? 'block' : 'none';
        if (!toggle.checked) sel.value = '';
    }
}

// ===================== END ARRIVAL FUNCTIONS =====================

// Etat de tri courant (par défaut: created_at desc - dernier ajouté en haut)
let currentSort = { by: 'created_at', dir: 'desc' };

function setSort(by, dir) {
    const normalizedBy = (by || 'created_at').toLowerCase();
    const normalizedDir = (dir || 'desc').toLowerCase() === 'desc' ? 'desc' : 'asc';
    currentSort = { by: normalizedBy, dir: normalizedDir };
    currentPage = 1;
    loadProducts();
}

function buildSortHeader(label, byKey) {
    // Boutons personnalisés sans bord blanc, avec icônes chevrons
    const isActive = currentSort.by === byKey;
    const ascActive = isActive && currentSort.dir === 'asc';
    const descActive = isActive && currentSort.dir === 'desc';
    return `
        <div class="d-flex align-items-center gap-2 sort-header">
            <span>${label}</span>
            <div class="sort-btn-group" role="group" aria-label="Trier ${label}">
                <button type="button" class="sort-btn ${ascActive ? 'active' : ''}" data-sort-by="${byKey}" data-sort-dir="asc" title="Trier par ${label} (croissant)">
                    <i class="bi bi-chevron-up"></i>
                </button>
                <button type="button" class="sort-btn ${descActive ? 'active' : ''}" data-sort-by="${byKey}" data-sort-dir="desc" title="Trier par ${label} (décroissant)">
                    <i class="bi bi-chevron-down"></i>
                </button>
            </div>
        </div>
    `;
}

function wireSortHeaderButtons() {
    document.querySelectorAll('[data-sort-by]')?.forEach(btn => {
        btn.addEventListener('click', (e) => {
            const by = btn.getAttribute('data-sort-by');
            const dir = btn.getAttribute('data-sort-dir');
            setSort(by, dir);
        });
    });
}

document.addEventListener('DOMContentLoaded', function() {
    // Autoriser aussi les sessions basées sur cookie (userData rempli après /api/auth/verify)
    const ready = () => {
        const hasAuthManager = !!window.authManager;
        const hasToken = !!(hasAuthManager && window.authManager.token);
        const hasUser = !!(hasAuthManager && window.authManager.userData && Object.keys(window.authManager.userData).length);
        return hasToken || hasUser;
    };

    // Initialiser immédiatement sans délai pour un chargement instantané
    initProductsPage();
});

function resetFilters() {
    // Inputs/selects
    const idsToClear = [
        'searchInput', 'categoryFilter', 'conditionFilter', 'brandFilter', 'modelFilter', 'minPriceFilter', 'maxPriceFilter', 'hasBarcodeFilter'
    ];
    idsToClear.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            if (el.tagName === 'SELECT') {
                el.value = '';
            } else {
                el.value = '';
            }
        }
    });
    const inStockChk = document.getElementById('inStockFilter');
    if (inStockChk) inStockChk.checked = false;
    const hasVariantsChk = document.getElementById('hasVariantsFilter');
    if (hasVariantsChk) hasVariantsChk.checked = false;

    // State
    if (typeof currentFilters === 'object') {
        currentFilters.search = '';
        currentFilters.category = '';
        currentFilters.condition = '';
        currentFilters.brand = '';
        currentFilters.model = '';
        currentFilters.min_price = null;
        currentFilters.max_price = null;
        currentFilters.has_barcode = null;
        currentFilters.in_stock = null;
        currentFilters.has_variants = null;
    }
    if (typeof currentPage !== 'undefined') currentPage = 1;
    loadProducts();
}

async function loadProducts() {
    const tbody = document.getElementById('productsTableBody');
    
    try {
        // Ne pas afficher d'indicateur de chargement pour une expérience instantanée
        if (tbody) {
            // Optionnel: laisser le contenu tel quel pour éviter le flicker
        }

        const params = new URLSearchParams({
            page: currentPage,
            page_size: PAGE_SIZE,
            sort_by: currentSort.by,
            sort_dir: currentSort.dir
        });
        
        if (currentFilters.search) params.append('search', currentFilters.search);
        if (currentFilters.category) params.append('category', currentFilters.category);
        if (currentFilters.condition) params.append('condition', currentFilters.condition);
        if (currentFilters.brand) params.append('brand', currentFilters.brand);
        if (currentFilters.model) params.append('model', currentFilters.model);
        if (currentFilters.min_price != null) params.append('min_price', String(currentFilters.min_price));
        if (currentFilters.max_price != null) params.append('max_price', String(currentFilters.max_price));
        if (currentFilters.has_barcode != null) params.append('has_barcode', String(currentFilters.has_barcode));
        if (currentFilters.in_stock != null) params.append('in_stock', String(currentFilters.in_stock));
        if (currentFilters.has_variants != null) params.append('has_variants', String(currentFilters.has_variants));
        
        // Utiliser safeLoadData pour éviter les chargements infinis
        const response = await safeLoadData(
            () => apiRequest(`/api/products/paginated?${params}`),
            {
                timeout: 8000,
                fallbackData: { items: [], total: 0 },
                errorMessage: 'Erreur lors du chargement des produits'
            }
        );
        
        const payload = response.data || { items: [], total: 0 };
        const products = Array.isArray(payload.items) ? payload.items : [];
        const total = Number(payload.total || 0);
        const matchedVariant = payload.matched_variant || null;
        
        displayProducts(products);
        
        // Pagination basée sur le total retourné par l'API
        totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
        updatePagination();
        
        // Si une variante spécifique a été trouvée, ouvrir le produit et mettre en évidence la variante
        // Mais seulement si on ne l'a pas déjà ouvert automatiquement
        if (!autoOpenedVariant) {
            if (matchedVariant && matchedVariant.product_id) {
                // Si on a selected=..., on priorise le surlignage de la variante trouvée
                if (urlSelectedProductId != null) {
                    if (Number(matchedVariant.product_id) === Number(urlSelectedProductId)) {
                        autoOpenedVariant = true;
                        setTimeout(() => {
                            openProductWithVariant(matchedVariant.product_id, matchedVariant.variant_id);
                        }, 300);
                    } else {
                        autoOpenedVariant = true;
                        setTimeout(() => {
                            viewProduct(Number(urlSelectedProductId));
                        }, 300);
                    }
                } else {
                    autoOpenedVariant = true;
                    setTimeout(() => {
                        openProductWithVariant(matchedVariant.product_id, matchedVariant.variant_id);
                    }, 300);
                }
            } else if (urlSelectedProductId != null) {
                // Pas de variante trouvée mais selected=... existe → ouvrir le produit
                autoOpenedVariant = true;
                setTimeout(() => {
                    viewProduct(Number(urlSelectedProductId));
                }, 300);
            } else {
                // Aucun auto-open à faire
                autoOpenedVariant = false;
            }
        }
        
    } catch (error) {
        console.error('Erreur lors du chargement des produits:', error);
        
        // Afficher un message d'erreur dans le tableau
        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" class="text-center text-danger">
                        <i class="bi bi-exclamation-triangle me-2"></i>
                        Erreur lors du chargement des produits
                    </td>
                </tr>
            `;
        }
        
        showAlert('Erreur lors du chargement des produits', 'danger');
    }
}

// Cache pour les vérifications de modification des produits
const productModificationCache = new Map();

// Cache pour les variantes vendues
const soldVariantsCache = new Map();

async function canModifyProduct(productId) {
    // Vérifier le cache d'abord
    if (productModificationCache.has(productId)) {
        return productModificationCache.get(productId);
    }
    
    try {
        const response = await apiRequest(`/api/products/id/${productId}/can-modify`);
        const canModify = response.data?.can_modify || false;
        // Mettre en cache pour 5 minutes
        productModificationCache.set(productId, canModify);
        setTimeout(() => productModificationCache.delete(productId), 5 * 60 * 1000);
        return canModify;
    } catch (error) {
        console.error('Erreur lors de la vérification de modification:', error);
        // En cas d'erreur, permettre la modification par défaut
        return true;
    }
}

async function loadSoldVariants(productId) {
    // Vérifier le cache d'abord
    if (soldVariantsCache.has(productId)) {
        return soldVariantsCache.get(productId);
    }
    
    try {
        const response = await apiRequest(`/api/products/id/${productId}/variants/sold`);
        const soldVariants = response.data?.sold_variants || [];
        // Mettre en cache pour 5 minutes
        soldVariantsCache.set(productId, soldVariants);
        setTimeout(() => soldVariantsCache.delete(productId), 5 * 60 * 1000);
        return soldVariants;
    } catch (error) {
        console.error('Erreur lors du chargement des variantes vendues:', error);
        return [];
    }
}

function displayProducts(products) {
    const tbody = document.getElementById('productsTableBody');
    
    if (products.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted">Aucun produit trouvé</td></tr>';
        return;
    }
    
    let html = '';
    products.forEach(product => {
        const hasVariants = (product.has_variants != null) ? !!product.has_variants : (product.variants && product.variants.length > 0);
        const availableVariants = (product.variants_available != null) ? Number(product.variants_available) : (
            (Array.isArray(product.variants) ? product.variants.filter(v => !v.is_sold).length : 0)
        );
        const stockDisplay = hasVariants ? `${availableVariants} variantes` : `${product.quantity} unités`;
        const barcodeDisplay = product.barcode || (hasVariants ? 'Variantes' : 'Aucun');

        // Badge d'état au niveau produit: seulement si pas de variantes
        const condBadge = (!hasVariants && product.condition) ? `<span class="badge bg-secondary ms-1">${product.condition}</span>` : '';

        // Calcul du stock disponible et application du seuil critique
        const stockCount = hasVariants ? availableVariants : Number(product.quantity);
        const isOutOfStock = stockCount <= 0;
        const isLowStock = !isOutOfStock && (stockCount <= Number(lowStockThreshold || 0));
        const stockBadgeClass = (isOutOfStock || isLowStock) ? 'bg-danger' : (hasVariants ? 'bg-info' : 'bg-primary');

        // Comptes par état pour variantes disponibles (préférence au résumé backend)
        let conditionBadges = '';
        if (hasVariants) {
            const counts = {};
            if (product.variant_condition_counts && typeof product.variant_condition_counts === 'object') {
                Object.entries(product.variant_condition_counts).forEach(([k, v]) => { counts[k] = Number(v) || 0; });
            } else {
                const variantsArr = Array.isArray(product.variants) ? product.variants : [];
                (allowedConditions || []).forEach(c => counts[c] = 0);
                variantsArr.forEach(v => {
                    if (v && !v.is_sold) {
                        const c = (v.condition || '').toString().trim();
                        if (c) counts[c] = (counts[c] || 0) + 1;
                    }
                });
            }
            const parts = Object.entries(counts)
                .filter(([, n]) => n > 0)
                .map(([c, n]) => `<span class="badge rounded-pill bg-light text-dark border me-1">${c.charAt(0).toUpperCase()+c.slice(1)}: ${n}</span>`);
            conditionBadges = parts.length ? `<div class="mt-1">${parts.join('')}</div>` : '';
        }
        html += `
            <tr>
                <td>
                    ${product.image_path ? `
                        <img src="/${product.image_path}" alt="${escapeHtml(product.name)}"
                             style="width: 60px; height: 60px; object-fit: cover; border-radius: 8px; border: 1px solid #ddd;">
                    ` : `
                        <div style="width: 60px; height: 60px; background: #f0f0f0; border-radius: 8px; display: flex; align-items: center; justify-content: center;">
                            <i class="bi bi-image text-muted"></i>
                        </div>
                    `}
                </td>
                <td>
                    <div>
                        <strong>${escapeHtml(product.name)}</strong> ${condBadge}
                        ${product.brand ? `<br><small class="text-muted">${escapeHtml(product.brand)} ${escapeHtml(product.model || '')}</small>` : ''}
                    </div>
                </td>
                <td>
                    ${product.category ? `<span class="badge bg-secondary">${escapeHtml(product.category)}</span>` : '-'}
                </td>
                <td>${formatCurrency(product.price)}</td>
                <td>${product.wholesale_price ? formatCurrency(product.wholesale_price) : '<span class="text-muted">-</span>'}</td>
                <td>
                    <span class="badge ${stockBadgeClass}">${stockDisplay}</span>
                    ${conditionBadges}
                </td>
                <td>
                    <span class="badge ${(product.variants_sold || 0) > 0 ? 'bg-success' : 'bg-secondary'}">${product.variants_sold || 0}</span>
                </td>
                <td>
                    <small class="text-muted">${barcodeDisplay}</small>
                </td>
                <td>
                    <div class="btn-group btn-group-sm">
                        <button class="btn btn-outline-info" onclick="viewProduct(${product.product_id})" title="Voir détails">
                            <i class="bi bi-eye"></i>
                        </button>
                        <button class="btn btn-outline-primary" onclick="editProduct(${product.product_id})"
                                id="edit-btn-${product.product_id}" title="Modifier">
                            <i class="bi bi-pencil"></i>
                        </button>
                        ${authManager.isAdmin() ? `
                            <button class="btn btn-outline-danger" onclick="deleteProduct(${product.product_id})"
                                    id="delete-btn-${product.product_id}" title="Supprimer">
                                <i class="bi bi-trash"></i>
                            </button>
                        ` : ''}
                    </div>
                </td>
            </tr>
        `;
    });
    
    tbody.innerHTML = html;
    
    // Vérifier et désactiver les boutons pour les produits utilisés
    // Les produits peuvent toujours être modifiés maintenant
    // checkAndDisableProductButtons(products);
}

async function checkAndDisableProductButtons(products) {
    for (const product of products) {
        try {
            const canModify = await canModifyProduct(product.product_id);
            if (!canModify) {
                const editBtn = document.getElementById(`edit-btn-${product.product_id}`);
                const deleteBtn = document.getElementById(`delete-btn-${product.product_id}`);
                
                if (editBtn) {
                    editBtn.disabled = true;
                    editBtn.classList.remove('btn-outline-primary');
                    editBtn.classList.add('btn-outline-secondary');
                    editBtn.title = 'Ce produit ne peut pas être modifié car il est utilisé dans des factures, devis ou bons de livraison';
                }
                
                if (deleteBtn) {
                    deleteBtn.disabled = true;
                    deleteBtn.classList.remove('btn-outline-danger');
                    deleteBtn.classList.add('btn-outline-secondary');
                    deleteBtn.title = 'Ce produit ne peut pas être supprimé car il est utilisé dans des factures, devis ou bons de livraison';
                }
            }
        } catch (error) {
            console.error(`Erreur lors de la vérification du produit ${product.product_id}:`, error);
        }
    }
}

// Injecte les boutons de tri dans l'en-tête du tableau si présent
(function enhanceTableHeaderWithSort(){
    try {
        const nameTh = document.querySelector('#productsTable thead th[data-col="name"]');
        const catTh = document.querySelector('#productsTable thead th[data-col="category"]');
        const priceTh = document.querySelector('#productsTable thead th[data-col="price"]');
        const stockTh = document.querySelector('#productsTable thead th[data-col="stock"]');
        const barcodeTh = document.querySelector('#productsTable thead th[data-col="barcode"]');
        if (nameTh) nameTh.innerHTML = buildSortHeader('Nom', 'name');
        if (catTh) catTh.innerHTML = buildSortHeader('Catégorie', 'category');
        if (priceTh) priceTh.innerHTML = buildSortHeader('Prix', 'price');
        if (stockTh) stockTh.innerHTML = buildSortHeader('Stock', 'stock');
        // Pas de tri pour Code-barres, gardons seulement le label
        if (barcodeTh) barcodeTh.innerHTML = 'Code-barres';
        wireSortHeaderButtons();
    } catch (e) { /* ignore */ }
})();

function updatePagination() {
    const paginationContainer = document.getElementById('pagination-container');
    if (!paginationContainer) return;

    paginationContainer.innerHTML = '';

    if (totalPages <= 1) {
        return;
    }

    const ul = document.createElement('ul');
    ul.className = 'pagination justify-content-center';

    // Previous button
    const prevLi = document.createElement('li');
    prevLi.className = `page-item ${currentPage === 1 ? 'disabled' : ''}`;
    const prevLink = document.createElement('a');
    prevLink.className = 'page-link';
    prevLink.href = '#';
    prevLink.textContent = 'Précédent';
    prevLink.addEventListener('click', (e) => {
        e.preventDefault();
        if (currentPage > 1) {
            changePage(currentPage - 1);
        }
    });
    prevLi.appendChild(prevLink);
    ul.appendChild(prevLi);

    // Page number links logic
    const maxPagesToShow = 5;
    let startPage, endPage;

    if (totalPages <= maxPagesToShow) {
        startPage = 1;
        endPage = totalPages;
    } else {
        const maxPagesBeforeCurrent = Math.floor(maxPagesToShow / 2);
        const maxPagesAfterCurrent = Math.ceil(maxPagesToShow / 2) - 1;
        if (currentPage <= maxPagesBeforeCurrent) {
            startPage = 1;
            endPage = maxPagesToShow;
        } else if (currentPage + maxPagesAfterCurrent >= totalPages) {
            startPage = totalPages - maxPagesToShow + 1;
            endPage = totalPages;
        } else {
            startPage = currentPage - maxPagesBeforeCurrent;
            endPage = currentPage + maxPagesAfterCurrent;
        }
    }

    if (startPage > 1) {
        const firstLi = document.createElement('li');
        firstLi.className = 'page-item';
        const firstLink = document.createElement('a');
        firstLink.className = 'page-link';
        firstLink.href = '#';
        firstLink.textContent = '1';
        firstLink.addEventListener('click', (e) => { e.preventDefault(); changePage(1); });
        firstLi.appendChild(firstLink);
        ul.appendChild(firstLi);
        if (startPage > 2) {
            const dotsLi = document.createElement('li');
            dotsLi.className = 'page-item disabled';
            dotsLi.innerHTML = `<span class="page-link">...</span>`;
            ul.appendChild(dotsLi);
        }
    }

    for (let i = startPage; i <= endPage; i++) {
        const pageLi = document.createElement('li');
        pageLi.className = `page-item ${i === currentPage ? 'active' : ''}`;
        const pageLink = document.createElement('a');
        pageLink.className = 'page-link';
        pageLink.href = '#';
        pageLink.textContent = i;
        pageLink.addEventListener('click', (e) => { e.preventDefault(); changePage(i); });
        pageLi.appendChild(pageLink);
        ul.appendChild(pageLi);
    }

    if (endPage < totalPages) {
        if (endPage < totalPages - 1) {
            const dotsLi = document.createElement('li');
            dotsLi.className = 'page-item disabled';
            dotsLi.innerHTML = `<span class="page-link">...</span>`;
            ul.appendChild(dotsLi);
        }
        const lastLi = document.createElement('li');
        lastLi.className = 'page-item';
        const lastLink = document.createElement('a');
        lastLink.className = 'page-link';
        lastLink.href = '#';
        lastLink.textContent = totalPages;
        lastLink.addEventListener('click', (e) => { e.preventDefault(); changePage(totalPages); });
        lastLi.appendChild(lastLink);
        ul.appendChild(lastLi);
    }

    // Next button
    const nextLi = document.createElement('li');
    nextLi.className = `page-item ${currentPage === totalPages ? 'disabled' : ''}`;
    const nextLink = document.createElement('a');
    nextLink.className = 'page-link';
    nextLink.href = '#';
    nextLink.textContent = 'Suivant';
    nextLink.addEventListener('click', (e) => {
        e.preventDefault();
        if (currentPage < totalPages) {
            changePage(currentPage + 1);
        }
    });
    nextLi.appendChild(nextLink);
    ul.appendChild(nextLi);

    paginationContainer.appendChild(ul);
}

function changePage(page) {
    if (page < 1 || page > totalPages || page === currentPage) {
        return;
    }
    currentPage = page;
    window.scrollTo(0, 0);
    loadProducts();
}

async function loadCategories() {
    console.log('🔄 loadCategories - DÉBUT DE LA FONCTION');
    try {
        // Utiliser axios directement pour éviter les problèmes avec apiRequest
        console.log('📡 loadCategories - Appel API /api/products/categories...');
        const response = await axios.get('/api/products/categories');
        let categories = [];
        const data = response.data;

        console.log('✅ loadCategories - Raw API response:', response);
        console.log('📋 loadCategories - Data:', data);
        console.log('🔍 loadCategories - Type de data:', typeof data);
        console.log('📊 loadCategories - Array.isArray(data):', Array.isArray(data));

        // Support multiple shapes: [{id,name,...}], {categories:[...]}, ["name1","name2"], {data:[...]}
        if (Array.isArray(data)) {
            console.log('🎯 loadCategories - Data est un array direct');
            categories = data;
        } else if (data && Array.isArray(data.categories)) {
            console.log('🎯 loadCategories - Data contient data.categories');
            categories = data.categories;
        } else if (data && Array.isArray(data.data)) {
            console.log('🎯 loadCategories - Data contient data.data');
            categories = data.data;
        } else {
            console.log('⚠️ loadCategories - Aucun format reconnu, categories = []');
            categories = [];
        }
        
        console.log('📝 loadCategories - Processed categories:', categories);
        console.log('📏 loadCategories - categories.length:', categories.length);
        
        // Build config map and names list
        categoryConfigByName = {};
        categoryIdByName = {};
        const categoryNames = [];
        
        if (categories.length === 0) {
            console.warn('loadCategories - Aucune catégorie trouvée, ajout de catégories par défaut');
            // Ajouter quelques catégories par défaut si l'API ne retourne rien
            const defaultCategories = [
                { name: 'Smartphones', requires_variants: true },
                { name: 'Ordinateurs portables', requires_variants: true },
                { name: 'Tablettes', requires_variants: true },
                { name: 'Accessoires', requires_variants: false },
                { name: 'Téléphones fixes', requires_variants: false },
                { name: 'Montres connectées', requires_variants: true }
            ];
            categories = defaultCategories;
        }
        
        categories.forEach(c => {
            if (typeof c === 'string') {
                categoryConfigByName[c] = { requires_variants: false };
                categoryNames.push(c);
                console.log(`loadCategories - Added string category: ${c}, requires_variants: false`);
            } else if (c && c.name) {
                const name = c.name;
                const requires = !!c.requires_variants;
                categoryConfigByName[name] = { requires_variants: requires };
                const cid = (c.category_id != null) ? c.category_id : (c.id != null ? c.id : (c.categoryId != null ? c.categoryId : null));
                if (cid != null) categoryIdByName[name] = cid;
                categoryNames.push(name);
                console.log(`loadCategories - Added object category: ${name}, requires_variants: ${requires}`);
            } else {
                console.log('loadCategories - Skipped invalid category:', c);
            }
        });

        console.log('loadCategories - Final categoryConfigByName:', categoryConfigByName);
        console.log('loadCategories - categoryNames:', categoryNames);

        // Validation finale
        if (Object.keys(categoryConfigByName).length === 0) {
            console.error('loadCategories - ERREUR: categoryConfigByName est toujours vide après le traitement !');
        } else {
            console.log('loadCategories - SUCCESS: categoryConfigByName peuplé avec', Object.keys(categoryConfigByName).length, 'catégories');
        }

        const categoryFilter = document.getElementById('categoryFilter');
        const productCategory = document.getElementById('productCategory');

        if (categoryFilter) {
            // keep the first option (placeholder) and remove others
            while (categoryFilter.options.length > 1) categoryFilter.remove(1);
        }
        if (productCategory) {
            while (productCategory.options.length > 1) productCategory.remove(1);
        }

        categoryNames.forEach(name => {
            if (categoryFilter) {
                const opt1 = document.createElement('option');
                opt1.value = name;
                opt1.textContent = name;
                categoryFilter.appendChild(opt1);
            }
            if (productCategory) {
                const opt2 = document.createElement('option');
                opt2.value = name;
                opt2.textContent = name;
                productCategory.appendChild(opt2);
            }
        });
        // Note: L'event listener pour onCategoryChange est déjà configuré dans l'initialisation DOMContentLoaded
    } catch (error) {
        console.error('Erreur lors du chargement des catégories:', error);
    }
}

function openProductModal(productId = null) {
    const modal = document.getElementById('productModal');
    const title = document.getElementById('productModalTitle');
    // Ouvrir/afficher le modal même si déclenché par un bouton sans data-bs-toggle
    try {
        const instance = bootstrap.Modal.getOrCreateInstance(modal);
        instance.show();
    } catch (e) {
        // ignore si Bootstrap non chargé (cas improbable)
    }
    
    if (productId) {
        title.innerHTML = '<i class="bi bi-pencil me-2"></i>Modifier le Produit';
        loadProductForEdit(productId);
    } else {
        title.innerHTML = '<i class="bi bi-plus-circle me-2"></i>Nouveau Produit';
        clearProductForm();
        // Appliquer la logique de catégorie après le reset du formulaire
        setTimeout(() => {
            onCategoryChange();
        }, 50);
        // Charger les états et remplir le select
        populateProductConditionSelect('');
    }
}

function clearProductForm() {
    document.getElementById('productForm').reset();
    document.getElementById('productId').value = '';
    document.getElementById('variantsList').innerHTML = '<p class="text-muted text-center">Aucune variante ajoutée</p>';
    variantCounter = 0;

    // Clear image preview
    const preview = document.getElementById('productImagePreview');
    const previewImg = document.getElementById('productImagePreviewImg');
    const imageFile = document.getElementById('productImageFile');
    if (preview) preview.style.display = 'none';
    if (previewImg) previewImg.src = '';
    if (imageFile) imageFile.value = '';

    // Réinitialiser la visibilité des champs
    showProductBarcodeField();
    showQuantityField();
    hideVariantsSection();

    // Reset arrival fields
    const productArrivalToggle = document.getElementById('productArrivalToggle');
    if (productArrivalToggle) { productArrivalToggle.checked = false; toggleProductArrival(); }
    const productArrivalId = document.getElementById('productArrivalId');
    if (productArrivalId) productArrivalId.value = '';

    // Masquer le bouton d'archivage et le badge (nouveau produit)
    const archiveBtn = document.getElementById('archiveProductBtn');
    const archivedBadge = document.getElementById('archivedBadge');
    if (archiveBtn) archiveBtn.style.display = 'none';
    if (archivedBadge) archivedBadge.style.display = 'none';
    
    // Réinitialiser les variables globales
    window.currentProductId = null;
    window.currentProductIsArchived = false;
}

async function loadProductForEdit(productId) {
    try {
        const response = await apiRequest(`/api/products/id/${productId}`);
        const product = response.data;
        
        // Stocker l'état d'archivage pour la fonction toggleArchiveProduct
        window.currentProductIsArchived = product.is_archived || false;
        window.currentProductId = productId;
        
        // Remplir le formulaire
        document.getElementById('productId').value = product.product_id;
        document.getElementById('productName').value = product.name;
        document.getElementById('productCategory').value = product.category || '';
        document.getElementById('productBrand').value = product.brand || '';
        document.getElementById('productModel').value = product.model || '';
        document.getElementById('productPrice').value = Math.round(product.price || 0);
        document.getElementById('productWholesalePrice').value = Math.round(product.wholesale_price || 0);
        document.getElementById('productPurchasePrice').value = Math.round(product.purchase_price || 0);
        document.getElementById('productBarcode').value = product.barcode || '';
        document.getElementById('productQuantity').value = product.quantity;
        document.getElementById('productDescription').value = product.description || '';
        document.getElementById('productNotes').value = product.notes || '';
        populateProductConditionSelect(product.condition || '');

        // Restore arrival state for non-variant product
        if (product.arrival_id) {
            const toggle = document.getElementById('productArrivalToggle');
            if (toggle) {
                toggle.checked = true;
                toggleProductArrival();
                const sel = document.getElementById('productArrivalId');
                if (sel) sel.value = product.arrival_id;
            }
        }

        // Variant arrival states are handled per-variant in createVariantForm()

        // Load and display existing product image
        if (product.image_path) {
            const preview = document.getElementById('productImagePreview');
            const previewImg = document.getElementById('productImagePreviewImg');
            if (preview && previewImg) {
                previewImg.src = '/' + product.image_path;
                preview.style.display = 'block';
            }
        }

        // Charger les variantes vendues pour les protéger
        const soldVariants = await loadSoldVariants(productId);
        const soldVariantIds = new Set(soldVariants.map(v => v.variant_id));

        // Appliquer la logique de visibilité selon la catégorie d'abord
        onCategoryChange();

        // Puis charger les variantes avec protection (après que les attributs de catégorie soient chargés)
        loadVariants(product.variants || [], soldVariantIds);

        // Mettre à jour l'affichage du statut d'archivage
        updateArchiveUI(product.is_archived || false);

        // S'assurer que le modal est visible
        try { bootstrap.Modal.getOrCreateInstance(document.getElementById('productModal')).show(); } catch(e) {}
        
    } catch (error) {
        console.error('Erreur lors du chargement du produit:', error);
        showAlert('Erreur lors du chargement du produit', 'danger');
    }
}

// Mettre à jour l'interface pour l'état d'archivage
function updateArchiveUI(isArchived) {
    const archiveBtn = document.getElementById('archiveProductBtn');
    const archiveBtnText = document.getElementById('archiveBtnText');
    const archivedBadge = document.getElementById('archivedBadge');
    
    if (archiveBtn) {
        archiveBtn.style.display = 'inline-block';
        if (isArchived) {
            archiveBtn.className = 'btn btn-outline-warning';
            archiveBtnText.textContent = 'Désarchiver';
        } else {
            archiveBtn.className = 'btn btn-warning';
            archiveBtnText.textContent = 'Archiver';
        }
    }
    
    if (archivedBadge) {
        archivedBadge.style.display = isArchived ? 'inline-block' : 'none';
    }
}

// Archiver/Désarchiver un produit
async function toggleArchiveProduct() {
    const productId = window.currentProductId;
    if (!productId) {
        showAlert('Aucun produit sélectionné', 'warning');
        return;
    }
    
    const isArchived = window.currentProductIsArchived || false;
    const actionText = isArchived ? 'désarchiver' : 'archiver';
    const confirmText = isArchived 
        ? 'Voulez-vous désarchiver ce produit ? Il réapparaîtra dans la liste des produits actifs.'
        : 'Voulez-vous archiver ce produit ? Il sera masqué de la liste des produits actifs mais pourra être retrouvé dans les archives.';
    
    if (!confirm(confirmText)) {
        return;
    }
    
    try {
        const response = await apiRequest(`/api/products/id/${productId}/archive`, {
            method: 'POST'
        });
        
        if (response.data) {
            const newArchivedState = response.data.is_archived;
            window.currentProductIsArchived = newArchivedState;
            updateArchiveUI(newArchivedState);
            
            const successText = newArchivedState ? 'Produit archivé avec succès' : 'Produit désarchivé avec succès';
            showAlert(successText, 'success');
            
            // Rafraîchir la liste des produits pour refléter le changement
            loadProducts();
        }
    } catch (error) {
        console.error('Erreur lors de l\'archivage:', error);
        showAlert('Erreur lors de l\'archivage du produit', 'danger');
    }
}

function loadVariants(variants, soldVariantIds = new Set()) {
    const variantsList = document.getElementById('variantsList');
    variantCounter = 0;
    
    if (variants.length === 0) {
        variantsList.innerHTML = '<p class="text-muted text-center">Aucune variante ajoutée</p>';
        updateVariantStats();
        return;
    }
    
    let html = '';
    variants.forEach(variant => {
        const isSold = soldVariantIds.has(variant.variant_id);
        html += createVariantForm(variant, variantCounter++, isSold);
    });
    
    variantsList.innerHTML = html;
    
    // Mettre à jour les stats
    updateVariantStats();
    
    // Injecter les attributs de catégorie dans chaque carte déjà rendue
    // Seulement si les attributs de catégorie sont déjà chargés ET pas encore rendus
    if (currentCategoryAttributes && currentCategoryAttributes.length > 0) {
        for (let i = 0; i < variantCounter; i++) {
            const host = document.getElementById(`cat_attributes_${i}`);
            if (host && !host.querySelector('[data-variant-attr-input="1"]')) {
                renderVariantCategoryAttributes(i);
            }
        }
    }
    
    // Pré-remplir les attributs de catégorie avec les valeurs existantes
    variants.forEach((variant, index) => {
        if (variant.attributes && variant.attributes.length > 0) {
            // Utiliser setTimeout pour s'assurer que le DOM est complètement rendu
            setTimeout(() => {
                prefillVariantCategoryAttributes(index, variant.attributes);
            }, 100);
        }
    });
    
    // Si beaucoup de variantes, les replier par défaut
    if (variants.length > 5) {
        allVariantsExpanded = false;
        setTimeout(() => {
            toggleAllVariants();
        }, 100);
    }
}

// Fonction appelée lors du changement de catégorie (selon les mémoires)
function onCategoryChange() {
    const category = document.getElementById('productCategory').value;
    console.log('onCategoryChange - Catégorie:', `"${category}"`, 'Config:', categoryConfigByName[category]);
    
    // Si aucune catégorie sélectionnée, afficher le mode produit simple par défaut
    if (!category || category === '') {
        console.log('onCategoryChange - Aucune catégorie sélectionnée, mode produit simple par défaut');
        showProductBarcodeField();
        showQuantityField();
        hideVariantsSection();
        showProductConditionGroup();
        const ag = document.getElementById('productArrivalGroup');
        if (ag) ag.style.display = 'block';
        renderCategoryAttributesPreview([]);
        return;
    }

    // Vérification de sécurité : si la config n'est pas encore chargée, utiliser un comportement par défaut
    if (Object.keys(categoryConfigByName).length === 0) {
        console.log('onCategoryChange - Config vide, utilisation du comportement par défaut (pas de variantes)');
        // Comportement par défaut : pas de variantes
        showProductBarcodeField();
        showQuantityField();
        hideVariantsSection();
        showProductConditionGroup();
        const ag2 = document.getElementById('productArrivalGroup');
        if (ag2) ag2.style.display = 'block';
        renderCategoryAttributesPreview([]);
        return;
    }
    
    const requiresVariants = !!(categoryConfigByName[category] && categoryConfigByName[category].requires_variants);
    
    const arrivalGroup = document.getElementById('productArrivalGroup');
    if (requiresVariants) {
        // Masquer le champ code-barres produit et afficher le message d'aide
        hideProductBarcodeField();
        hideQuantityField();
        document.getElementById('productBarcode').value = ''; // Effacer la valeur
        showVariantsSection();
        hideProductConditionGroup();
        // Hide product-level arrival (variants have their own)
        if (arrivalGroup) arrivalGroup.style.display = 'none';
    } else {
        // Afficher le champ code-barres produit
        showProductBarcodeField();
        showQuantityField();
        // Cacher les variantes et réinitialiser la liste
        hideVariantsSection();
        const variantsList = document.getElementById('variantsList');
        if (variantsList) variantsList.innerHTML = '<p class="text-muted text-center">Aucune variante ajoutée</p>';
        variantCounter = 0;
        showProductConditionGroup();
        // Show product-level arrival
        if (arrivalGroup) arrivalGroup.style.display = 'block';
    }

    // Charger et afficher les attributs de la catégorie
    fetchAndRenderCategoryAttributes(category).catch(err => {
        console.error('Erreur fetch attributs catégorie:', err);
        renderCategoryAttributesPreview([]);
    });
}

function hideProductBarcodeField() {
    const barcodeGroup = document.getElementById('productBarcodeGroup');
    const barcodeInput = document.getElementById('productBarcode');
    const helpText = document.getElementById('barcodeHelpText');
    const genBtn = document.getElementById('productBarcodeGenBtn');
    
    barcodeInput.disabled = true;
    barcodeInput.style.display = 'none';
    if (genBtn) genBtn.style.display = 'none';
    helpText.style.display = 'block';
}

function showProductBarcodeField() {
    const barcodeGroup = document.getElementById('productBarcodeGroup');
    const barcodeInput = document.getElementById('productBarcode');
    const helpText = document.getElementById('barcodeHelpText');
    const genBtn = document.getElementById('productBarcodeGenBtn');
    
    barcodeInput.disabled = false;
    barcodeInput.style.display = 'block';
    if (genBtn) genBtn.style.display = 'inline-block';
    helpText.style.display = 'none';
}

function hideQuantityField() {
    document.getElementById('productQuantityGroup').style.display = 'none';
}

function showQuantityField() {
    document.getElementById('productQuantityGroup').style.display = 'block';
}

// === Helpers génération de codes-barres ===
function generateRandomBarcode(length = 12) {
    // Génère une chaîne numérique de longueur donnée
    const now = Date.now().toString();
    let base = now + Math.floor(Math.random() * 1e9).toString().padStart(9, '0');
    let out = '';
    for (let i = 0; i < length; i++) {
        out += base[i % base.length];
    }
    return out;
}

function generateNewProductBarcode() {
    try {
        const input = document.getElementById('productBarcode');
        if (!input) return;
        // Utilise 12 chiffres (compatibles EAN-13 si on ajoute une clé plus tard)
        const code = generateRandomBarcode(12);
        input.value = code;
    } catch (e) { /* noop */ }
}

function generateVariantBarcode(index) {
    try {
        const card = document.querySelector(`.variant-card[data-variant-index="${index}"]`);
        if (!card) return;
        const input = card.querySelector(`input[name="variant_${index}_barcode"]`);
        if (!input) return;
        input.value = generateRandomBarcode(12);
    } catch (e) { /* noop */ }
}

function addVariant() {
    const variantsList = document.getElementById('variantsList');
    
    if (variantsList.innerHTML.includes('Aucune variante')) {
        variantsList.innerHTML = '';
    }
    
    // Calculer l'index basé sur le nombre de variantes existantes
    const existingVariants = variantsList.querySelectorAll('.variant-card');
    const newIndex = existingVariants.length;
    
    const variantHtml = createVariantForm(null, newIndex, false);
    variantsList.insertAdjacentHTML('beforeend', variantHtml);
    
    // Mettre à jour les stats
    updateVariantStats();
    
    // Après insertion, injecter les attributs de catégorie pour cette variante
    // Seulement si les attributs de catégorie sont déjà chargés
    if (currentCategoryAttributes && currentCategoryAttributes.length > 0) {
        // Utiliser setTimeout pour s'assurer que le DOM est mis à jour avant d'appeler renderVariantCategoryAttributes
        setTimeout(() => {
            renderVariantCategoryAttributes(newIndex);
        }, 0);
    }
}

function addMultipleVariants(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    
    let count = parseInt(input.value) || 1;
    if (count < 1) count = 1;
    if (count > 100) count = 100;
    
    for (let i = 0; i < count; i++) {
        addVariant();
    }
    
    // Réinitialiser le champ à 1
    input.value = 1;
}

function showBulkImeiModal() {
    const modal = new bootstrap.Modal(document.getElementById('bulkImeiModal'));
    modal.show();
    
    // Écouter les changements dans le textarea pour compter les IMEI
    const textarea = document.getElementById('bulkImeiInput');
    const counter = document.getElementById('bulkImeiCount');
    
    textarea.addEventListener('input', function() {
        const lines = textarea.value.split('\n').filter(line => line.trim().length > 0);
        counter.textContent = `${lines.length} IMEI détecté(s)`;
    });
}

function importBulkImei() {
    const textarea = document.getElementById('bulkImeiInput');
    const barcodeOption = document.getElementById('bulkBarcodeOption').value;
    const conditionOption = document.getElementById('bulkConditionOption').value;

    // Get bulk arrival option
    const bulkArrivalToggle = document.getElementById('bulkArrivalToggle');
    const bulkArrivalId = document.getElementById('bulkArrivalId');
    const selectedArrivalId = (bulkArrivalToggle && bulkArrivalToggle.checked && bulkArrivalId)
        ? parseInt(bulkArrivalId.value) || null
        : null;

    const imeis = textarea.value.split('\n')
        .map(line => line.trim())
        .filter(line => line.length > 0);

    if (imeis.length === 0) {
        showAlert('Aucun IMEI à importer', 'warning');
        return;
    }

    if (imeis.length > 500) {
        showAlert('Maximum 500 IMEI à la fois', 'warning');
        return;
    }

    // Créer les variantes
    const variantsList = document.getElementById('variantsList');
    if (variantsList.innerHTML.includes('Aucune variante')) {
        variantsList.innerHTML = '';
    }

    const newCardIndices = [];

    imeis.forEach(imei => {
        const existingVariants = variantsList.querySelectorAll('.variant-card');
        const newIndex = existingVariants.length;
        newCardIndices.push(newIndex);

        const variantHtml = createVariantForm(null, newIndex, false);
        variantsList.insertAdjacentHTML('beforeend', variantHtml);

        // Remplir l'IMEI
        const imeiInput = variantsList.querySelector(`input[name="variant_${newIndex}_imei"]`);
        if (imeiInput) {
            imeiInput.value = imei;
        }

        // Générer le code-barres si demandé
        if (barcodeOption === 'auto') {
            const barcodeInput = variantsList.querySelector(`input[name="variant_${newIndex}_barcode"]`);
            if (barcodeInput) {
                const timestamp = Date.now();
                const random = Math.floor(Math.random() * 10000);
                const barcode = `${timestamp}${random}`.slice(-13);
                barcodeInput.value = barcode;
            }
        }

        // Définir l'état si spécifié
        if (conditionOption) {
            const conditionSelect = variantsList.querySelector(`select[name="variant_${newIndex}_condition"]`);
            if (conditionSelect) {
                conditionSelect.value = conditionOption;
            }
        }

        // Injecter les attributs de catégorie
        if (currentCategoryAttributes && currentCategoryAttributes.length > 0) {
            setTimeout(() => {
                renderVariantCategoryAttributes(newIndex);
            }, 0);
        }
    });

    // If arrival selected via bulk, enable toggle + set select on each new variant
    if (selectedArrivalId) {
        setTimeout(() => {
            newCardIndices.forEach(idx => {
                const toggle = document.getElementById(`variantArrivalToggle_${idx}`);
                if (toggle) {
                    toggle.checked = true;
                    toggleSingleVariantArrival(idx);
                    const sel = document.querySelector(`.variant-card[data-variant-index="${idx}"] .variant-arrival-select`);
                    if (sel) sel.value = selectedArrivalId;
                }
            });
        }, 50);
    }

    // Fermer le modal et réinitialiser
    const modal = bootstrap.Modal.getInstance(document.getElementById('bulkImeiModal'));
    if (modal) modal.hide();

    textarea.value = '';
    document.getElementById('bulkImeiCount').textContent = '0 IMEI détecté(s)';
    document.getElementById('bulkBarcodeOption').value = 'none';
    document.getElementById('bulkConditionOption').value = '';
    if (bulkArrivalToggle) bulkArrivalToggle.checked = false;
    if (bulkArrivalId) { bulkArrivalId.value = ''; bulkArrivalId.style.display = 'none'; }

    // Mettre à jour les stats
    updateVariantStats();

    showAlert(`${imeis.length} variante(s) créée(s) avec succès`, 'success');
}

function createVariantForm(variant = null, index, isSold = false) {
    const variantData = variant || {
        imei_serial: '',
        barcode: '',
        condition: '',
        arrival_id: null,
        arrival_reference: null,
        arrival_color: null,
        attributes: []
    };


    const disabledAttr = isSold ? 'disabled' : '';
    const soldBadge = isSold ? '<span class="badge bg-warning ms-2">VENDUE</span>' : '';
    const soldClass = isSold ? 'border-warning' : '';

    // Arrival info
    const hasArrival = !!variantData.arrival_id;
    const arrivalBadge = hasArrival
        ? `<span class="badge bg-light text-dark ms-2 border" title="Arrivage"><span class="arrival-color-dot me-1" style="background:${variantData.arrival_color || '#ccc'}"></span>${variantData.arrival_reference || ''}</span>`
        : '';

    // Build arrival options from cached arrivals
    const arrivalOptionsHtml = cachedArrivals.map(a => {
        const colorDot = a.color ? `\u25CF ` : '';
        const date = a.arrival_date ? new Date(a.arrival_date).toLocaleDateString('fr-FR') : '';
        const supplier = a.supplier_name ? ` - ${a.supplier_name}` : '';
        const statusLabel = { pending: 'En attente', received: 'Reçu', partial: 'Partiel', cancelled: 'Annulé' }[a.status] || a.status;
        const selected = variantData.arrival_id == a.arrival_id ? 'selected' : '';
        return `<option value="${a.arrival_id}" data-color="${a.color || ''}" ${selected}>${colorDot}${a.reference}${supplier} (${date}) [${statusLabel}]</option>`;
    }).join('');

    return `
        <div class="card mb-3 variant-card ${soldClass}" data-variant-index="${index}" data-arrival-id="${variantData.arrival_id || ''}">
            <div class="card-header d-flex justify-content-between align-items-center" style="cursor: pointer;" onclick="toggleVariantCollapse(${index})">
                <div class="d-flex align-items-center">
                    <i class="bi bi-chevron-down me-2 toggle-icon"></i>
                    <h6 class="mb-0">Variante #${index + 1}${soldBadge}${arrivalBadge}</h6>
                </div>
                <div class="d-flex align-items-center gap-2">
                    <button type="button" class="btn btn-sm btn-outline-danger" onclick="event.stopPropagation(); removeVariant(this)" ${disabledAttr}>
                        <i class="bi bi-trash"></i>
                    </button>
                </div>
            </div>
            <div class="card-body">
                ${isSold ? '<div class="alert alert-warning alert-sm mb-3"><i class="bi bi-exclamation-triangle me-2"></i>Cette variante est vendue et ne peut pas être modifiée</div>' : ''}
                <div class="row">
                    <div class="col-md-6">
                        <label class="form-label">IMEI/Numéro de série *</label>
                        <input type="text" class="form-control"
                               name="variant_${index}_imei"
                               value="${variantData.imei_serial}"
                               required ${disabledAttr}>
                    </div>
                    <div class="col-md-6">
                        <label class="form-label">Code-barres variante</label>
                        <div class="input-group">
                            <input type="text" class="form-control"
                                   name="variant_${index}_barcode"
                                   value="${variantData.barcode || ''}" ${disabledAttr}>
                            <button type="button" class="btn btn-outline-secondary" onclick="generateVariantBarcode(${index})" title="Générer un code-barres" ${disabledAttr}>
                                <i class="bi bi-upc-scan"></i>
                            </button>
                        </div>
                    </div>
                </div>
                <div class="row mt-2">
                    <div class="col-md-6">
                        <label class="form-label">État de la variante</label>
                        <select class="form-select" name="variant_${index}_condition" data-variant-condition="1" ${disabledAttr}>
                            <option value="">(Hériter du produit)</option>
                            ${allowedConditions.map(c => `<option value="${c}" ${variantData.condition === c ? 'selected' : ''}>${c.charAt(0).toUpperCase()+c.slice(1)}</option>`).join('')}
                        </select>
                    </div>
                </div>

                <!-- Arrivage de la variante -->
                <div class="mt-3 variant-arrival-section">
                    <div class="form-check form-switch mb-2">
                        <input class="form-check-input variant-arrival-toggle" type="checkbox"
                               id="variantArrivalToggle_${index}"
                               onchange="toggleSingleVariantArrival(${index})"
                               ${hasArrival ? 'checked' : ''} ${disabledAttr}>
                        <label class="form-check-label" for="variantArrivalToggle_${index}">
                            <i class="bi bi-truck me-1"></i>Lier à un arrivage
                        </label>
                    </div>
                    <div class="variant-arrival-select-wrapper" id="variantArrivalSelect_${index}" style="display:${hasArrival ? 'block' : 'none'}">
                        <select class="form-select form-select-sm variant-arrival-select" name="variant_${index}_arrival_id" ${disabledAttr}>
                            <option value="">-- Sélectionner un arrivage --</option>
                            ${arrivalOptionsHtml}
                        </select>
                    </div>
                </div>

                <!-- Attributs de la catégorie (dynamiques) -->
                <div class="mt-3">
                    <label class="form-label mb-2">Attributs de la catégorie</label>
                    <div id="cat_attributes_${index}">
                        <p class="text-muted small mb-0">Aucun attribut pour cette catégorie</p>
                    </div>
                </div>

            </div>
        </div>
    `;
}

function removeVariant(button) {
    const variantCard = button.closest('.variant-card');
    variantCard.remove();
    
    // Mettre à jour les stats
    updateVariantStats();
    
    // Vérifier s'il reste des variantes
    const variantsList = document.getElementById('variantsList');
    if (variantsList.children.length === 0) {
        variantsList.innerHTML = '<p class="text-muted text-center">Aucune variante ajoutée</p>';
        return;
    }
    
    // Renuméroter toutes les variantes restantes
    const remainingVariants = variantsList.querySelectorAll('.variant-card');
    remainingVariants.forEach((card, newIndex) => {
        // Mettre à jour l'attribut data-variant-index
        card.setAttribute('data-variant-index', newIndex);
        
        // Mettre à jour le titre de la variante
        const header = card.querySelector('.card-header h6');
        if (header) {
            const soldBadge = header.querySelector('.badge');
            const badgeHtml = soldBadge ? soldBadge.outerHTML : '';
            header.innerHTML = `Variante #${newIndex + 1}${badgeHtml}`;
        }
        
        // Mettre à jour les noms des champs input
        const imeiInput = card.querySelector('input[name^="variant_"][name$="_imei"]');
        if (imeiInput) imeiInput.name = `variant_${newIndex}_imei`;
        
        const barcodeInput = card.querySelector('input[name^="variant_"][name$="_barcode"]');
        if (barcodeInput) barcodeInput.name = `variant_${newIndex}_barcode`;
        
        const conditionSelect = card.querySelector('select[name^="variant_"][name$="_condition"]');
        if (conditionSelect) conditionSelect.name = `variant_${newIndex}_condition`;
        
        // Mettre à jour l'ID du conteneur d'attributs
        const attrContainer = card.querySelector('[id^="cat_attributes_"]');
        if (attrContainer) attrContainer.id = `cat_attributes_${newIndex}`;
        
        // Mettre à jour les IDs et noms des inputs d'attributs
        const attrInputs = card.querySelectorAll('[id^="v"][data-variant-attr-input="1"]');
        attrInputs.forEach(input => {
            const attrName = input.getAttribute('data-attr-name');
            const oldId = input.id;
            const attrNumber = oldId.match(/_attr_(\d+)$/)?.[1];
            if (attrNumber) {
                input.id = `v${newIndex}_attr_${attrNumber}`;
            }
        });
        
        // Mettre à jour le onclick du bouton de génération de code-barres
        const barcodeBtn = card.querySelector('button[onclick^="generateVariantBarcode"]');
        if (barcodeBtn) {
            barcodeBtn.setAttribute('onclick', `generateVariantBarcode(${newIndex})`);
        }
    });
}

// État des filtres de variantes
let variantFilters = {
    search: '',
    status: '',  // 'available', 'sold', ''
    condition: ''  // 'neuf', 'occasion', 'venant', ''
};

// État du collapse des variantes
let allVariantsExpanded = false;

function updateVariantStats() {
    const variantCards = document.querySelectorAll('.variant-card');
    let available = 0;
    let sold = 0;
    
    variantCards.forEach(card => {
        const isSold = card.classList.contains('border-warning') || card.querySelector('.badge.bg-warning');
        if (isSold) {
            sold++;
        } else {
            available++;
        }
    });
    
    const total = variantCards.length;
    
    // Mettre à jour les badges
    const availableEl = document.getElementById('availableCount');
    const soldEl = document.getElementById('soldCount');
    const totalEl = document.getElementById('totalCount');
    const badgeEl = document.getElementById('variantCountBadge');
    
    if (availableEl) availableEl.textContent = available;
    if (soldEl) soldEl.textContent = sold;
    if (totalEl) totalEl.textContent = total;
    if (badgeEl) badgeEl.textContent = total;
}

function toggleVariantCollapse(index) {
    const card = document.querySelector(`.variant-card[data-variant-index="${index}"]`);
    if (!card) return;
    
    const body = card.querySelector('.card-body');
    const header = card.querySelector('.card-header');
    
    if (body.style.display === 'none') {
        body.style.display = '';
        header.classList.remove('collapsed');
    } else {
        body.style.display = 'none';
        header.classList.add('collapsed');
    }
}

function toggleAllVariants() {
    const variantCards = document.querySelectorAll('.variant-card');
    allVariantsExpanded = !allVariantsExpanded;
    
    variantCards.forEach(card => {
        const body = card.querySelector('.card-body');
        const header = card.querySelector('.card-header');
        
        if (allVariantsExpanded) {
            body.style.display = '';
            header.classList.remove('collapsed');
        } else {
            body.style.display = 'none';
            header.classList.add('collapsed');
        }
    });
    
    // Mettre à jour le texte du bouton
    const toggleText = document.getElementById('toggleAllText');
    if (toggleText) {
        toggleText.textContent = allVariantsExpanded ? 'Tout replier' : 'Tout déplier';
    }
}

function filterVariants() {
    const searchInput = document.getElementById('variantSearchInput');
    const statusFilter = document.getElementById('variantStatusFilter');
    const conditionFilter = document.getElementById('variantConditionFilter');
    
    if (!searchInput) return;
    
    // Récupérer les valeurs des filtres
    variantFilters.search = searchInput.value.toLowerCase().trim();
    variantFilters.status = statusFilter ? statusFilter.value : '';
    variantFilters.condition = conditionFilter ? conditionFilter.value : '';
    
    const variantCards = document.querySelectorAll('.variant-card');
    let visibleCount = 0;
    
    variantCards.forEach(card => {
        const index = card.dataset.variantIndex;
        const imeiInput = card.querySelector(`input[name="variant_${index}_imei"]`);
        const barcodeInput = card.querySelector(`input[name="variant_${index}_barcode"]`);
        const conditionSelect = card.querySelector(`select[name="variant_${index}_condition"]`);
        
        const imeiValue = imeiInput ? imeiInput.value.toLowerCase() : '';
        const barcodeValue = barcodeInput ? barcodeInput.value.toLowerCase() : '';
        const conditionValue = conditionSelect ? conditionSelect.value : '';
        
        // Vérifier si la variante est vendue
        const isSold = card.classList.contains('border-warning') || card.querySelector('.badge.bg-warning');
        
        // Filtre de recherche
        const matchesSearch = !variantFilters.search || 
                              imeiValue.includes(variantFilters.search) || 
                              barcodeValue.includes(variantFilters.search);
        
        // Filtre de statut (vendu/disponible)
        let matchesStatus = true;
        if (variantFilters.status === 'sold') {
            matchesStatus = isSold;
        } else if (variantFilters.status === 'available') {
            matchesStatus = !isSold;
        }
        
        // Filtre d'état (condition)
        let matchesCondition = true;
        if (variantFilters.condition) {
            matchesCondition = conditionValue === variantFilters.condition;
        }
        
        // Appliquer les filtres
        const matches = matchesSearch && matchesStatus && matchesCondition;
        
        if (matches) {
            card.style.display = '';
            visibleCount++;
        } else {
            card.style.display = 'none';
        }
    });
    
    // Afficher un message si aucune variante ne correspond
    const variantsList = document.getElementById('variantsList');
    const noResultsMsg = variantsList.querySelector('.no-results-message');
    
    if (visibleCount === 0 && variantCards.length > 0) {
        if (!noResultsMsg) {
            const msg = document.createElement('p');
            msg.className = 'text-muted text-center no-results-message';
            msg.textContent = 'Aucune variante ne correspond à votre recherche';
            variantsList.appendChild(msg);
        }
    } else {
        if (noResultsMsg) {
            noResultsMsg.remove();
        }
    }
    
    // Mettre à jour les stats
    updateVariantStats();
}

function resetVariantFilters() {
    const searchInput = document.getElementById('variantSearchInput');
    const statusFilter = document.getElementById('variantStatusFilter');
    const conditionFilter = document.getElementById('variantConditionFilter');
    
    if (searchInput) searchInput.value = '';
    if (statusFilter) statusFilter.value = '';
    if (conditionFilter) conditionFilter.value = '';
    
    variantFilters = { search: '', status: '', condition: '' };
    
    filterVariants();
}


function serializeVariants() {
    const variants = [];
    const variantCards = document.querySelectorAll('.variant-card');
    
    variantCards.forEach(card => {
        const index = card.dataset.variantIndex;
        const imeiInput = card.querySelector(`input[name="variant_${index}_imei"]`);
        const barcodeInput = card.querySelector(`input[name="variant_${index}_barcode"]`);
        const condSelect = card.querySelector(`select[name="variant_${index}_condition"]`);
        
        if (imeiInput && imeiInput.value.trim()) {
            // Determine arrival_id from the variant's own select
            let variantArrivalId = null;
            const arrivalToggle = card.querySelector('.variant-arrival-toggle');
            if (arrivalToggle && arrivalToggle.checked) {
                const arrivalSelect = card.querySelector('.variant-arrival-select');
                variantArrivalId = arrivalSelect ? (parseInt(arrivalSelect.value) || null) : null;
            }

            const variant = {
                imei_serial: imeiInput.value.trim(),
                barcode: barcodeInput && barcodeInput.value.trim() ? barcodeInput.value.trim() : null,
                condition: condSelect && condSelect.value ? condSelect.value : null,
                arrival_id: variantArrivalId,
                attributes: []
            };

            // Sérialiser les attributs de catégorie (nouveau système)
            const catAttrInputs = card.querySelectorAll('[data-variant-attr-input="1"]');
            const grouped = {};
            catAttrInputs.forEach(el => {
                const type = el.dataset.inputType;
                const attrName = el.dataset.attrName;
                if (!attrName) return;
                if (type === 'checkbox') {
                    if (!grouped[attrName]) grouped[attrName] = [];
                    if (el.checked) grouped[attrName].push(el.value);
                } else if (type === 'multiselect') {
                    const vals = Array.from(el.selectedOptions).map(o => o.value).filter(Boolean);
                    if (vals.length) grouped[attrName] = vals;
                } else if (type === 'boolean') {
                    grouped[attrName] = [el.checked ? 'true' : 'false'];
                } else {
                    const val = (el.value || '').trim();
                    if (val) grouped[attrName] = [val];
                }
            });
            Object.entries(grouped).forEach(([name, values]) => {
                values.forEach(val => {
                    variant.attributes.push({ attribute_name: name, attribute_value: val });
                });
            });
            
            variants.push(variant);
        }
    });
    
    return variants;
}

// --- Duplicate variant detection & highlighting ---
function clearVariantDuplicateHighlights() {
    document.querySelectorAll('.variant-card .duplicate-highlight').forEach(el => {
        el.classList.remove('duplicate-highlight', 'border-danger');
        el.style.removeProperty('box-shadow');
    });
    document.querySelectorAll('.variant-card .duplicate-badge').forEach(el => el.remove());
}

function highlightVariantDuplicates(duplicateImeis, duplicateBarcodes) {
    clearVariantDuplicateHighlights();
    const cards = document.querySelectorAll('.variant-card');
    let firstBadCard = null;

    cards.forEach(card => {
        const index = card.dataset.variantIndex;
        const imeiInput = card.querySelector(`input[name="variant_${index}_imei"]`);
        const barcodeInput = card.querySelector(`input[name="variant_${index}_barcode"]`);
        let hasDup = false;

        if (imeiInput && duplicateImeis.includes(imeiInput.value.trim())) {
            imeiInput.classList.add('duplicate-highlight', 'border-danger');
            imeiInput.style.boxShadow = '0 0 0 0.2rem rgba(220, 53, 69, 0.25)';
            if (!imeiInput.parentElement.querySelector('.duplicate-badge')) {
                imeiInput.insertAdjacentHTML('afterend',
                    '<small class="duplicate-badge text-danger d-block mt-1"><i class="bi bi-exclamation-triangle-fill me-1"></i>IMEI en double</small>');
            }
            hasDup = true;
        }
        if (barcodeInput && duplicateBarcodes.includes(barcodeInput.value.trim())) {
            barcodeInput.classList.add('duplicate-highlight', 'border-danger');
            barcodeInput.style.boxShadow = '0 0 0 0.2rem rgba(220, 53, 69, 0.25)';
            if (!barcodeInput.closest('.input-group').querySelector('.duplicate-badge')) {
                barcodeInput.closest('.input-group').insertAdjacentHTML('afterend',
                    '<small class="duplicate-badge text-danger d-block mt-1"><i class="bi bi-exclamation-triangle-fill me-1"></i>Code-barres en double</small>');
            }
            hasDup = true;
        }
        if (hasDup) {
            card.classList.add('border-danger');
            card.style.boxShadow = '0 0 0 0.15rem rgba(220, 53, 69, 0.3)';
            // Expand collapsed card so user can see the duplicate
            const body = card.querySelector('.card-body');
            if (body && body.style.display === 'none') {
                body.style.display = '';
            }
            if (!firstBadCard) firstBadCard = card;
        }
    });

    if (firstBadCard) {
        firstBadCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

function checkVariantDuplicatesClientSide() {
    const cards = document.querySelectorAll('.variant-card');
    const imeiMap = {};
    const barcodeMap = {};

    cards.forEach(card => {
        const index = card.dataset.variantIndex;
        const imeiInput = card.querySelector(`input[name="variant_${index}_imei"]`);
        const barcodeInput = card.querySelector(`input[name="variant_${index}_barcode"]`);

        const imei = imeiInput ? imeiInput.value.trim() : '';
        const barcode = barcodeInput ? barcodeInput.value.trim() : '';

        if (imei) {
            if (!imeiMap[imei]) imeiMap[imei] = 0;
            imeiMap[imei]++;
        }
        if (barcode) {
            if (!barcodeMap[barcode]) barcodeMap[barcode] = 0;
            barcodeMap[barcode]++;
        }
    });

    const dupImeis = Object.keys(imeiMap).filter(k => imeiMap[k] > 1);
    const dupBarcodes = Object.keys(barcodeMap).filter(k => barcodeMap[k] > 1);

    if (dupImeis.length || dupBarcodes.length) {
        highlightVariantDuplicates(dupImeis, dupBarcodes);
        const parts = [];
        if (dupImeis.length) parts.push(`IMEI en double: ${dupImeis.join(', ')}`);
        if (dupBarcodes.length) parts.push(`Codes-barres en double: ${dupBarcodes.join(', ')}`);
        showAlert(parts.join(' | '), 'danger', 10000);
        return true; // has duplicates
    }
    return false;
}

async function saveProduct() {
    try {
        clearVariantDuplicateHighlights();

        if (!validateForm('productForm')) {
            showAlert('Veuillez remplir tous les champs obligatoires', 'warning');
            return;
        }

        const productId = document.getElementById('productId').value;
        const selectedCategory = document.getElementById('productCategory').value;
        const requiresVariants = !!(categoryConfigByName[selectedCategory] && categoryConfigByName[selectedCategory].requires_variants);

        // Validation stricte des attributs requis par variante si la catégorie l'exige
        if (requiresVariants) {
            const validation = validateVariantCategoryAttributes();
            if (!validation.ok) {
                showAlert(`Variante #${validation.cardIndex + 1}: l'attribut « ${validation.attrName} » est requis`, 'warning');
                // Scroll vers la carte fautive
                const badCard = document.querySelector(`.variant-card[data-variant-index="${validation.cardIndex}"]`);
                if (badCard && badCard.scrollIntoView) badCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            // Vérification des doublons côté client
            if (checkVariantDuplicatesClientSide()) {
                return;
            }
        }
        const variants = requiresVariants ? serializeVariants() : [];
        
        // Gestion du prix en gros : null si vide, sinon la valeur
        const wholesalePriceValue = document.getElementById('productWholesalePrice').value;
        const wholesalePrice = wholesalePriceValue && wholesalePriceValue.trim() !== ''
            ? parseInt(wholesalePriceValue, 10)
            : null;

        const productData = {
            name: document.getElementById('productName').value.trim(),
            category: document.getElementById('productCategory').value || null,
            brand: document.getElementById('productBrand').value.trim() || null,
            model: document.getElementById('productModel').value.trim() || null,
            price: parseInt(document.getElementById('productPrice').value, 10) || 0,
            wholesale_price: wholesalePrice,
            purchase_price: parseInt(document.getElementById('productPurchasePrice').value, 10) || 0,
            barcode: document.getElementById('productBarcode').value.trim() || null,
            quantity: parseInt(document.getElementById('productQuantity').value) || 0,
            description: document.getElementById('productDescription').value.trim() || null,
            notes: document.getElementById('productNotes').value.trim() || null,
            condition: requiresVariants ? null : (document.getElementById('productCondition').value || null),
            arrival_id: !requiresVariants ? (parseInt(document.getElementById('productArrivalId')?.value) || null) : null,
            variants: variants
        };

        console.log('🔍 Product data to send:', productData);
        console.log('🔍 Variants data:', variants);

        // Si variantes requises, ne pas conserver visuellement une valeur de condition produit
        if (requiresVariants) {
            const sel = document.getElementById('productCondition');
            if (sel) sel.value = '';
            // Supprimer complètement la clé pour éviter la validation côté backend
            delete productData.condition;
        }
        
        let response;
        if (productId) {
            response = await apiRequest(`/api/products/id/${productId}`, {
                method: 'PUT',
                data: productData
            });
        } else {
            response = await apiRequest('/api/products', {
                method: 'POST',
                data: productData
            });
        }

        // Upload image if a file is selected
        const imageFile = document.getElementById('productImageFile').files[0];
        if (imageFile) {
            try {
                const savedProductId = productId || (response.data?.product_id || response.data?.id);
                if (savedProductId) {
                    await uploadProductImage(savedProductId, imageFile);
                    console.log('✅ Image uploaded successfully for product', savedProductId);
                }
            } catch (imageError) {
                console.error('Erreur lors de l\'upload de l\'image:', imageError);
                showAlert('Produit sauvegardé mais erreur lors de l\'upload de l\'image', 'warning');
            }
        }

        showAlert(
            productId ? 'Produit modifié avec succès' : 'Produit créé avec succès',
            'success'
        );

        // Fermer le modal et recharger la liste
        const modal = bootstrap.Modal.getInstance(document.getElementById('productModal'));
        modal.hide();
        loadProducts();
        
    } catch (error) {
        console.error('Erreur lors de la sauvegarde:', error);
        let errorMessage = 'Erreur lors de la sauvegarde du produit';

        if (error.response && error.response.data && error.response.data.detail) {
            const detail = error.response.data.detail;
            if (typeof detail === 'object' && detail.message) {
                errorMessage = detail.message;
                const dupImeis = detail.duplicate_imeis || [];
                const dupBarcodes = detail.duplicate_barcodes || [];
                if (dupImeis.length || dupBarcodes.length) {
                    highlightVariantDuplicates(dupImeis, dupBarcodes);
                    const parts = [];
                    if (dupImeis.length) parts.push(`IMEI: ${dupImeis.join(', ')}`);
                    if (dupBarcodes.length) parts.push(`Codes-barres: ${dupBarcodes.join(', ')}`);
                    errorMessage += ' — ' + parts.join(' | ');
                }
            } else {
                errorMessage = detail;
            }
        }

        showAlert(errorMessage, 'danger', 10000);
    }
}

async function viewProduct(productId) {
    try {
        const response = await apiRequest(`/api/products/id/${productId}`);
        const product = response.data;
        
        let html = `
            <div class="row">
                ${product.image_path ? `
                <div class="col-12 mb-3 text-center">
                    <img src="/${product.image_path}" alt="${product.name}"
                         style="max-width: 300px; max-height: 300px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                </div>
                ` : ''}
                <div class="col-md-6">
                    <h6>Informations générales</h6>
                    <table class="table table-sm">
                        <tr><td><strong>Nom:</strong></td><td>${product.name}</td></tr>
                        <tr><td><strong>Catégorie:</strong></td><td>${product.category || '-'}</td></tr>
                        <tr><td><strong>Marque:</strong></td><td>${product.brand || '-'}</td></tr>
                        <tr><td><strong>Modèle:</strong></td><td>${product.model || '-'}</td></tr>
                        <tr><td><strong>Prix unitaire:</strong></td><td>${formatCurrency(product.price)}</td></tr>
                        <tr><td><strong>Prix en gros:</strong></td><td>${product.wholesale_price ? formatCurrency(product.wholesale_price) : '-'}</td></tr>
                        ${window.authManager && window.authManager.isAdmin() ? `<tr><td><strong>Prix d'achat:</strong></td><td>${formatCurrency(product.purchase_price)}</td></tr>` : ''}
                        <tr><td><strong>État:</strong></td><td>${product.condition || '-'}</td></tr>
                        <tr><td><strong>Stock:</strong></td><td>${product.quantity} unités</td></tr>
                        <tr><td><strong>Code-barres:</strong></td><td>${product.barcode || '-'}</td></tr>
                    </table>
                </div>
                <div class="col-md-6">
                    <h6>Description</h6>
                    <p>${product.description || 'Aucune description'}</p>
                    <h6>Notes</h6>
                    <p>${product.notes || 'Aucune note'}</p>
                </div>
            </div>
        `;
        
        if (product.variants && product.variants.length > 0) {
            const availableCount = (product.variants || []).filter(v => !v.is_sold).length;

            // Build arrival filter options from variants
            const arrivalRefs = {};
            (product.variants || []).forEach(v => {
                if (v.arrival_id && v.arrival_reference) {
                    arrivalRefs[v.arrival_id] = { ref: v.arrival_reference, color: v.arrival_color };
                }
            });
            const arrivalFilterOpts = Object.entries(arrivalRefs).map(([id, a]) =>
                `<option value="${id}">${a.ref}</option>`
            ).join('');

            html += `
                <hr>
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <h6 class="mb-0">Variantes (${availableCount})</h6>
                    ${arrivalFilterOpts ? `
                    <select class="form-select form-select-sm" style="width:auto" onchange="filterVariantsByArrival(this.value)">
                        <option value="">Tous les arrivages</option>
                        ${arrivalFilterOpts}
                    </select>` : ''}
                </div>
                <div class="table-responsive">
                    <table class="table table-sm">
                        <thead>
                            <tr>
                                <th>IMEI/Série</th>
                                <th>Code-barres</th>
                                <th>État</th>
                                <th>Attributs</th>
                                <th>Arrivage</th>
                                <th>Statut</th>
                            </tr>
                        </thead>
                        <tbody id="variantsTbody">
            `;

            product.variants.forEach(variant => {
                let attributesText = '';
                if (variant.attributes && variant.attributes.length > 0) {
                    attributesText = variant.attributes.map(attr =>
                        `${attr.attribute_name}: ${attr.attribute_value}`
                    ).join(', ');
                }

                html += `
                    <tr data-arrival-id="${variant.arrival_id || ''}">
                        <td><code>${variant.imei_serial}</code></td>
                        <td>
                            <div class="d-flex align-items-center gap-3">
                                <div>
                                    ${variant.barcode ? `<code class="text-primary">${variant.barcode}</code>` : '-'}
                                    <div class="mt-1">
                                        <svg id="variant-barcode-${variant.variant_id || variant.imei_serial}"></svg>
                                    </div>
                                </div>
                                ${variant.barcode ? `
                                <button class="btn btn-sm btn-outline-secondary" onclick="printVariantBarcode('${variant.barcode}', '${product.name.replace(/'/g, "&#39;")}')">
                                    <i class="bi bi-printer"></i>
                                </button>` : ''}
                            </div>
                        </td>
                        <td>${variant.condition || product.condition || '-'}</td>
                        <td><small>${attributesText || '-'}</small></td>
                        <td>
                            ${variant.arrival_id ? `
                                <span class="arrival-color-dot me-1" style="background:${variant.arrival_color || '#ccc'}"></span>
                                <small>${variant.arrival_reference || ''}</small>
                            ` : '<span class="text-muted">-</span>'}
                        </td>
                        <td>
                            <span class="badge ${variant.is_sold ? 'bg-danger' : 'bg-success'}">
                                ${variant.is_sold ? 'Vendu' : 'Disponible'}
                            </span>
                            ${variant.is_sold && variant.imei_serial ? `
                                <button class="btn btn-sm btn-outline-primary ms-2"
                                        onclick="openVariantInvoice(${product.product_id}, '${String(variant.imei_serial).replace(/'/g, "\\'")}')">
                                    <i class="bi bi-file-text"></i>
                                    Facture
                                </button>
                            ` : ''}
                        </td>
                    </tr>
                `;
            });
            
            html += '</tbody></table></div>';
        }
        
        document.getElementById('productDetailsContent').innerHTML = html;
        const modalEl = document.getElementById('productDetailsModal');
        if (modalEl) {
            if (!modalEl.__cleanupBound) {
                modalEl.__cleanupBound = true;
                modalEl.addEventListener('hidden.bs.modal', () => {
                    try {
                        if (document.querySelectorAll('.modal.show').length === 0) {
                            document.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
                            document.body.classList.remove('modal-open');
                            document.body.style.removeProperty('padding-right');
                        }
                    } catch(e) {}
                });
            }
            try {
                if (document.querySelectorAll('.modal.show').length === 0) {
                    document.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
                    document.body.classList.remove('modal-open');
                    document.body.style.removeProperty('padding-right');
                }
            } catch(e) {}
            const inst = bootstrap.Modal.getOrCreateInstance(modalEl);
            if (!modalEl.classList.contains('show')) inst.show();
        }

        // Générer les rendus de codes-barres pour chaque variante affichée
        setTimeout(() => {
            try {
                (product.variants || []).forEach(v => {
                    if (!v.barcode) return;
                    const elId = `#variant-barcode-${v.variant_id || v.imei_serial}`;
                    const svgEl = document.querySelector(elId);
                    if (!svgEl) return;
                    JsBarcode(elId, v.barcode, {
                        format: "CODE128",
                        width: 2,
                        height: 40,
                        displayValue: true,
                        fontSize: 10,
                        margin: 2
                    });
                });
            } catch (e) {
                console.warn('Erreur rendu codes-barres variantes:', e);
            }
        }, 50);
        
    } catch (error) {
        console.error('Erreur lors du chargement des détails:', error);
        showAlert('Erreur lors du chargement des détails du produit', 'danger');
    }
}

async function openProductWithVariant(productId, variantId) {
    try {
        const response = await apiRequest(`/api/products/id/${productId}`);
        const product = response.data;
        
        let html = `
            <div class="row">
                ${product.image_path ? `
                <div class="col-12 mb-3 text-center">
                    <img src="/${product.image_path}" alt="${product.name}"
                         style="max-width: 300px; max-height: 300px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                </div>
                ` : ''}
                <div class="col-md-6">
                    <h6>Informations générales</h6>
                    <table class="table table-sm">
                        <tr><td><strong>Nom:</strong></td><td>${product.name}</td></tr>
                        <tr><td><strong>Catégorie:</strong></td><td>${product.category || '-'}</td></tr>
                        <tr><td><strong>Marque:</strong></td><td>${product.brand || '-'}</td></tr>
                        <tr><td><strong>Modèle:</strong></td><td>${product.model || '-'}</td></tr>
                        <tr><td><strong>Prix unitaire:</strong></td><td>${formatCurrency(product.price)}</td></tr>
                        <tr><td><strong>Prix en gros:</strong></td><td>${product.wholesale_price ? formatCurrency(product.wholesale_price) : '-'}</td></tr>
                        ${window.authManager && window.authManager.isAdmin() ? `<tr><td><strong>Prix d'achat:</strong></td><td>${formatCurrency(product.purchase_price)}</td></tr>` : ''}
                        <tr><td><strong>État:</strong></td><td>${product.condition || '-'}</td></tr>
                        <tr><td><strong>Stock:</strong></td><td>${product.quantity} unités</td></tr>
                        <tr><td><strong>Code-barres:</strong></td><td>${product.barcode || '-'}</td></tr>
                    </table>
                </div>
                <div class="col-md-6">
                    <h6>Description</h6>
                    <p>${product.description || 'Aucune description'}</p>
                    <h6>Notes</h6>
                    <p>${product.notes || 'Aucune note'}</p>
                </div>
            </div>
        `;
        
        if (product.variants && product.variants.length > 0) {
            const availableCount = (product.variants || []).filter(v => !v.is_sold).length;
            html += `
                <hr>
                <h6>Variantes (${availableCount})</h6>
                <div class="table-responsive">
                    <table class="table table-sm">
                        <thead>
                            <tr>
                                <th>IMEI/Série</th>
                                <th>Code-barres</th>
                                <th>État</th>
                                <th>Attributs</th>
                                <th>Arrivage</th>
                                <th>Statut</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

            product.variants.forEach(variant => {
                let attributesText = '';
                if (variant.attributes && variant.attributes.length > 0) {
                    attributesText = variant.attributes.map(attr =>
                        `${attr.attribute_name}: ${attr.attribute_value}`
                    ).join(', ');
                }

                // Mettre en évidence la variante trouvée
                const targetKey = variantId != null ? String(variantId) : '';
                const rowKey = String(variant.variant_id ?? variant.id ?? variant.imei_serial ?? '');
                const isHighlighted = !!targetKey && (
                    rowKey === targetKey ||
                    String(variant.imei_serial ?? '') === targetKey ||
                    String(variant.barcode ?? '') === targetKey
                );
                const rowClass = isHighlighted ? 'table-warning' : '';
                const highlightIcon = isHighlighted ? '<i class="bi bi-arrow-right-circle-fill text-primary me-2"></i>' : '';

                html += `
                    <tr class="${rowClass}" id="variant-row-${rowKey}" data-variant-key="${rowKey}">
                        <td>${highlightIcon}<code>${variant.imei_serial}</code></td>
                        <td>
                            <div class="d-flex align-items-center gap-3">
                                <div>
                                    ${variant.barcode ? `<code class="text-primary">${variant.barcode}</code>` : '-'}
                                    <div class="mt-1">
                                        <svg id="variant-barcode-${variant.variant_id || variant.imei_serial}"></svg>
                                    </div>
                                </div>
                                ${variant.barcode ? `
                                <button class="btn btn-sm btn-outline-secondary" onclick="printVariantBarcode('${variant.barcode}', '${product.name.replace(/'/g, "&#39;")}')">
                                    <i class="bi bi-printer"></i>
                                </button>` : ''}
                            </div>
                        </td>
                        <td>${variant.condition || product.condition || '-'}</td>
                        <td><small>${attributesText || '-'}</small></td>
                        <td>
                            ${variant.arrival_id ? `
                                <span class="arrival-color-dot me-1" style="background:${variant.arrival_color || '#ccc'}"></span>
                                <small>${variant.arrival_reference || ''}</small>
                            ` : '<span class="text-muted">-</span>'}
                        </td>
                        <td>
                            <span class="badge ${variant.is_sold ? 'bg-danger' : 'bg-success'}">
                                ${variant.is_sold ? 'Vendu' : 'Disponible'}
                            </span>
                            ${variant.is_sold && variant.imei_serial ? `
                                <button class="btn btn-sm btn-outline-primary ms-2"
                                        onclick="openVariantInvoice(${product.product_id}, '${String(variant.imei_serial).replace(/'/g, "\\'")}')">
                                    <i class="bi bi-file-text"></i>
                                    Facture
                                </button>
                            ` : ''}
                        </td>
                    </tr>
                `;
            });
            
            html += '</tbody></table></div>';
        }
        
        document.getElementById('productDetailsContent').innerHTML = html;

        const modalEl = document.getElementById('productDetailsModal');
        if (modalEl) {
            if (!modalEl.__cleanupBound) {
                modalEl.__cleanupBound = true;
                modalEl.addEventListener('hidden.bs.modal', () => {
                    try {
                        if (document.querySelectorAll('.modal.show').length === 0) {
                            document.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
                            document.body.classList.remove('modal-open');
                            document.body.style.removeProperty('padding-right');
                        }
                    } catch(e) {}
                });
            }
            // Si une ancienne ouverture a laissé un backdrop orphelin, nettoyer avant de montrer
            try {
                if (document.querySelectorAll('.modal.show').length === 0) {
                    document.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
                    document.body.classList.remove('modal-open');
                    document.body.style.removeProperty('padding-right');
                }
            } catch(e) {}
            const inst = bootstrap.Modal.getOrCreateInstance(modalEl);
            if (!modalEl.classList.contains('show')) inst.show();
        }

        // Générer les rendus de codes-barres pour chaque variante affichée
        setTimeout(() => {
            try {
                (product.variants || []).forEach(v => {
                    if (!v.barcode) return;
                    const elId = `#variant-barcode-${v.variant_id || v.imei_serial}`;
                    const svgEl = document.querySelector(elId);
                    if (!svgEl) return;
                    JsBarcode(elId, v.barcode, {
                        format: "CODE128",
                        width: 2,
                        height: 40,
                        displayValue: true,
                        fontSize: 10,
                        margin: 2
                    });
                });
            } catch (e) {
                console.warn('Erreur rendu codes-barres variantes:', e);
            }
            
            // Scroller vers la variante mise en évidence
            if (variantId) {
                const targetKey = String(variantId);
                const highlightedRow = document.getElementById(`variant-row-${targetKey}`) || document.querySelector(`tr[data-variant-key="${CSS.escape(targetKey)}"]`);
                if (highlightedRow) {
                    highlightedRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }
        }, 50);
        
    } catch (error) {
        console.error('Erreur lors du chargement des détails:', error);
        showAlert('Erreur lors du chargement des détails du produit', 'danger');
    }
}

async function openVariantInvoice(productId, imeiSerial) {
    try {
        if (!productId || !imeiSerial) {
            showAlert('Informations de variante manquantes', 'warning');
            return;
        }
        const url = `/api/products/id/${productId}/sales/invoices-by-serial?imei=${encodeURIComponent(imeiSerial)}`;
        const res = await apiRequest(url);
        const payload = res && res.data ? res.data : {};
        const invoices = Array.isArray(payload.invoices) ? payload.invoices : [];
        if (!invoices.length) {
            showAlert("Aucune facture trouvée pour cette variante", 'warning');
            return;
        }
        const invoice = invoices[0];
        if (!invoice.invoice_id) {
            showAlert("Facture introuvable pour cette variante", 'warning');
            return;
        }
        try {
            sessionStorage.setItem('open_invoice_detail_id', String(invoice.invoice_id));
        } catch (e) {
            console.warn('Impossible de stocker open_invoice_detail_id dans sessionStorage:', e);
        }
        window.location.href = '/invoices';
    } catch (e) {
        console.error('Erreur lors de la récupération de la facture liée à la variante:', e);
        showAlert("Erreur lors de la récupération de la facture", 'danger');
    }
}

async function editProduct(productId) {
    // Les produits peuvent toujours être modifiés maintenant
    openProductModal(productId);
}

// Impression individuelle d'un code-barres de variante
function printVariantBarcode(barcodeValue, productName) {
    if (!barcodeValue) return;
    const w = window.open('', '_blank');
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Impression Code-barres</title>
        <style>
            body{font-family: Arial, sans-serif; padding: 12px}
            .barcode-container{width:220px; height:120px; border:1px solid #000; display:flex; flex-direction:column; align-items:center; justify-content:center}
            .label{font-size:12px; font-weight:bold; margin-bottom:6px; text-align:center}
        </style>
    </head><body>
        <div class="barcode-container">
            <div class="label">${(productName || '').replace(/</g,'&lt;')}</div>
            <svg id="to-print"></svg>
        </div>
        <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js"></script>
        <script>
            try { JsBarcode('#to-print', '${barcodeValue.replace(/'/g, "\'")}', { format: 'CODE128', width: 2, height: 60, displayValue: true, fontSize: 12, margin: 0 });
                setTimeout(() => { window.print(); setTimeout(() => window.close(), 300); }, 200);
            } catch(e) { document.body.innerHTML = '<p>Erreur impression code-barres</p>'; }
        <\/script>
    </body></html>`);
    w.document.close();
}

async function deleteProduct(productId) {
    try {
        const canModify = await canModifyProduct(productId);
        if (!canModify) {
            showAlert('Ce produit ne peut pas être supprimé car il est déjà utilisé dans des factures, devis ou bons de livraison', 'warning');
            return;
        }
        
        if (!confirm('Êtes-vous sûr de vouloir supprimer ce produit ? Cette action est irréversible.')) {
            return;
        }
        
        await apiRequest(`/api/products/id/${productId}`, { method: 'DELETE' });
        showAlert('Produit supprimé avec succès', 'success');
        loadProducts();
    } catch (error) {
        console.error('Erreur lors de la suppression:', error);
        showAlert('Erreur lors de la suppression du produit', 'danger');
    }
}

function resetFilters() {
    const searchEl = document.getElementById('searchInput');
    const categoryEl = document.getElementById('categoryFilter');
    const condEl = document.getElementById('conditionFilter');
    const brandEl = document.getElementById('brandFilter');
    const modelEl = document.getElementById('modelFilter');
    const minEl = document.getElementById('minPriceFilter');
    const maxEl = document.getElementById('maxPriceFilter');
    const barcodeEl = document.getElementById('hasBarcodeFilter');
    const inStockEl = document.getElementById('inStockFilter');
    const hasVarEl = document.getElementById('hasVariantsFilter');

    if (searchEl) searchEl.value = '';
    if (categoryEl) categoryEl.value = '';
    if (condEl) condEl.value = '';
    if (brandEl) brandEl.value = '';
    if (modelEl) modelEl.value = '';
    if (minEl) minEl.value = '';
    if (maxEl) maxEl.value = '';
    if (barcodeEl) barcodeEl.value = '';
    if (inStockEl) inStockEl.checked = false;
    if (hasVarEl) hasVarEl.checked = false;

    currentFilters = {
        search: '', category: '', condition: '', brand: '', model: '',
        min_price: null, max_price: null, has_barcode: null, in_stock: null, has_variants: null
    };
    currentPage = 1;
    loadProducts();
}

function updatePagination() {
    const container = document.getElementById('pagination-container');
    if (!container) return;
    if (!totalPages || totalPages <= 1) {
        container.innerHTML = '';
        return;
    }

    const makePageItem = (label, page, disabled = false, active = false) => {
        return `
            <li class="page-item ${disabled ? 'disabled' : ''} ${active ? 'active' : ''}">
                <a class="page-link" href="#" data-page="${page}">${label}</a>
            </li>
        `;
    };

    // Fenêtre de pagination (max 5 numéros)
    const windowSize = 5;
    let start = Math.max(1, currentPage - Math.floor(windowSize / 2));
    let end = start + windowSize - 1;
    if (end > totalPages) {
        end = totalPages;
        start = Math.max(1, end - windowSize + 1);
    }

    let itemsHtml = '';
    // First/Prev
    itemsHtml += makePageItem('«', 1, currentPage === 1);
    itemsHtml += makePageItem('‹', currentPage - 1, currentPage === 1);
    // Numbers
    for (let p = start; p <= end; p++) {
        itemsHtml += makePageItem(String(p), p, false, p === currentPage);
    }
    // Next/Last
    itemsHtml += makePageItem('›', currentPage + 1, currentPage === totalPages);
    itemsHtml += makePageItem('»', totalPages, currentPage === totalPages);

    container.innerHTML = `
        <nav aria-label="Pagination produits">
            <ul class="pagination justify-content-center mb-0">
                ${itemsHtml}
            </ul>
        </nav>
        <div class="text-center text-muted small mt-2">
            Page ${currentPage} / ${totalPages}
        </div>
    `;

    // Wire click handlers
    container.querySelectorAll('a.page-link').forEach(a => {
        a.addEventListener('click', (e) => {
            e.preventDefault();
            const target = Number(a.getAttribute('data-page'));
            if (!target || target === currentPage || target < 1 || target > totalPages) return;
            currentPage = target;
            loadProducts();
        });
    });
}

// ====== Attributs de catégorie: chargement et rendu ======

async function fetchAndRenderCategoryAttributes(categoryName) {
    const hint = document.getElementById('categoryAttributesHint');
    const container = document.getElementById('categoryAttributesContainer');
    if (!hint || !container) return;

    const catId = categoryIdByName[categoryName];
    if (!catId) {
        console.warn('[products] fetchAndRenderCategoryAttributes: catId introuvable pour', categoryName, 'mapping:', categoryIdByName);
        currentCategoryAttributes = [];
        renderCategoryAttributesPreview([]);
        return;
    }

    container.innerHTML = '<div class="text-center"><div class="spinner-border" role="status"><span class="visually-hidden">Chargement...</span></div></div>';
    try {
        const { data } = await axios.get(`/api/products/categories/${catId}/attributes`);
        currentCategoryAttributes = Array.isArray(data) ? data : [];
        renderCategoryAttributesPreview(currentCategoryAttributes);
        // Mettre à jour les cartes variantes existantes
        document.querySelectorAll('.variant-card').forEach(card => {
            const idx = Number(card.dataset.variantIndex);
            const host = document.getElementById(`cat_attributes_${idx}`);
            if (host && !host.querySelector('[data-variant-attr-input="1"]')) {
                renderVariantCategoryAttributes(idx);
            }
        });
    } catch (e) {
        console.error('fetchAndRenderCategoryAttributes error:', e);
        currentCategoryAttributes = [];
        renderCategoryAttributesPreview([]);
    }
}

function renderCategoryAttributesPreview(attrs) {
    const hint = document.getElementById('categoryAttributesHint');
    const container = document.getElementById('categoryAttributesContainer');
    if (!hint || !container) return;
    if (!attrs || attrs.length === 0) {
        hint.textContent = 'Aucun attribut pour cette catégorie';
        container.innerHTML = '<p class="text-muted mb-0">Aucun attribut à afficher</p>';
        return;
    }
    hint.textContent = `${attrs.length} attribut(s)`;
    container.innerHTML = attrs.map(a => {
        const req = a.required ? '<span class="badge bg-danger ms-1">Obligatoire</span>' : '';
        const type = `<span class=\"badge bg-light text-dark ms-1\">${a.type}</span>`;
        const values = (a.values || []).map(v => `<span class=\"badge rounded-pill bg-info text-dark me-1\">${escapeHtml(v.value)}</span>`).join(' ');
        return `<div class=\"mb-1\"><strong>${escapeHtml(a.name)}</strong> ${type} ${req}<div class=\"small text-muted\">${values || '—'}</div></div>`;
    }).join('');
}

function renderVariantCategoryAttributes(index) {
    const host = document.getElementById(`cat_attributes_${index}`);
    if (!host) return;
    
    console.log(`[DEBUG] renderVariantCategoryAttributes(${index}) - host:`, host);
    console.log(`[DEBUG] currentCategoryAttributes:`, currentCategoryAttributes);
    
    if (!currentCategoryAttributes || currentCategoryAttributes.length === 0) {
        host.innerHTML = '<p class="text-muted small mb-0">Aucun attribut pour cette catégorie</p>';
        return;
    }
    
    // Vérifier si les attributs sont déjà rendus pour éviter les duplications
    const existingInputs = host.querySelectorAll('[data-variant-attr-input="1"]');
    console.log(`[DEBUG] existingInputs.length:`, existingInputs.length);
    console.log(`[DEBUG] host.innerHTML before:`, host.innerHTML);
    
    if (existingInputs.length > 0) {
        // Les attributs sont déjà rendus, ne pas les dupliquer
        console.log(`[DEBUG] Attributs déjà rendus, skip pour variante ${index}`);
        return;
    }
    
    // Vider complètement le contenu avant de le remplir
    host.innerHTML = '';
    
    const fields = currentCategoryAttributes.map((a, i) => renderAttrInput(index, a, i)).join('');
    host.innerHTML = fields;
    
    console.log(`[DEBUG] host.innerHTML after:`, host.innerHTML);
    
}


function renderAttrInput(index, attr, order) {
    const baseId = `v${index}_attr_${attr.attribute_id || order}`;
    const name = attr.name;
    const values = attr.values || [];
    switch (attr.type) {
        case 'select': {
            const options = ['<option value="">Sélectionner...</option>']
                .concat(values.map(v => `<option value="${escapeHtml(v.value)}">${escapeHtml(v.value)}</option>`)).join('');
            return `
            <div class="mb-2">
                <label class="form-label small">${escapeHtml(name)}${attr.required ? ' *' : ''}</label>
                <select class="form-select form-select-sm" id="${baseId}" data-variant-attr-input="1" data-input-type="select" data-attr-name="${escapeHtml(name)}">
                    ${options}
                </select>
            </div>`;
        }
        case 'multiselect': {
            const options = values.map(v => `<option value="${escapeHtml(v.value)}">${escapeHtml(v.value)}</option>`).join('');
            return `
            <div class="mb-2">
                <label class="form-label small">${escapeHtml(name)}${attr.required ? ' *' : ''}</label>
                <select multiple class="form-select form-select-sm" id="${baseId}" data-variant-attr-input="1" data-input-type="multiselect" data-attr-name="${escapeHtml(name)}">
                    ${options}
                </select>
            </div>`;
        }
        case 'boolean': {
            return `
            <div class="form-check form-switch mb-2">
                <input class="form-check-input" type="checkbox" id="${baseId}" data-variant-attr-input="1" data-input-type="boolean" data-attr-name="${escapeHtml(name)}">
                <label class="form-check-label small" for="${baseId}">${escapeHtml(name)}${attr.required ? ' *' : ''}</label>
            </div>`;
        }
        case 'number': {
            return `
            <div class="mb-2">
                <label class="form-label small">${escapeHtml(name)}${attr.required ? ' *' : ''}</label>
                <input type="number" step="any" class="form-control form-control-sm" id="${baseId}" data-variant-attr-input="1" data-input-type="number" data-attr-name="${escapeHtml(name)}">
            </div>`;
        }
        case 'text':
        default: {
            return `
            <div class="mb-2">
                <label class="form-label small">${escapeHtml(name)}${attr.required ? ' *' : ''}</label>
                <input type="text" class="form-control form-control-sm" id="${baseId}" data-variant-attr-input="1" data-input-type="text" data-attr-name="${escapeHtml(name)}">
            </div>`;
        }
    }
}

// Fonction pour pré-remplir les attributs de catégorie avec les valeurs existantes des variantes
function prefillVariantCategoryAttributes(index, variantAttributes = []) {
    const card = document.querySelector(`.variant-card[data-variant-index="${index}"]`);
    if (!card || !variantAttributes || variantAttributes.length === 0) return;
    
    console.log(`[DEBUG] prefillVariantCategoryAttributes(${index}) - variantAttributes:`, variantAttributes);
    
    // Créer une map des attributs existants par nom
    const attrMap = {};
    variantAttributes.forEach(attr => {
        const name = attr.attribute_name;
        if (!attrMap[name]) attrMap[name] = [];
        attrMap[name].push(attr.attribute_value);
    });
    
    console.log(`[DEBUG] attrMap:`, attrMap);
    
    // Pré-remplir chaque input d'attribut de catégorie
    const inputs = card.querySelectorAll('[data-variant-attr-input="1"]');
    inputs.forEach(input => {
        const attrName = input.dataset.attrName;
        const inputType = input.dataset.inputType;
        const values = attrMap[attrName];
        
        if (!values || values.length === 0) return;
        
        console.log(`[DEBUG] Pré-remplissage ${attrName} (${inputType}) avec:`, values);
        
        switch (inputType) {
            case 'select':
                // Sélectionner la première valeur correspondante
                const option = Array.from(input.options).find(opt => 
                    values.some(val => val === opt.value)
                );
                if (option) {
                    input.value = option.value;
                    console.log(`[DEBUG] Sélectionné: ${option.value}`);
                }
                break;
                
            case 'multiselect':
                // Sélectionner toutes les valeurs correspondantes
                Array.from(input.options).forEach(opt => {
                    opt.selected = values.includes(opt.value);
                });
                break;
                
            case 'checkbox':
            case 'boolean':
                // Cocher si la valeur 'true' est trouvée
                const hasTrue = values.some(val => 
                    ['true', '1', 'oui', 'yes'].includes(String(val).toLowerCase())
                );
                input.checked = hasTrue;
                break;
                
            case 'text':
            case 'number':
                // Utiliser la première valeur
                if (values[0]) {
                    input.value = values[0];
                }
                break;
        }
    });
}

// ==== GESTION DES IMAGES PRODUITS ====

// Prévisualiser l'image sélectionnée
function previewProductImage(input) {
    const preview = document.getElementById('productImagePreview');
    const previewImg = document.getElementById('productImagePreviewImg');

    if (input.files && input.files[0]) {
        const reader = new FileReader();
        reader.onload = function(e) {
            previewImg.src = e.target.result;
            preview.style.display = 'block';
        };
        reader.readAsDataURL(input.files[0]);
    }
}

// Uploader l'image du produit
async function uploadProductImage(productId, file) {
    try {
        const formData = new FormData();
        formData.append('file', file);

        const response = await axios.post(
            `/api/products/id/${productId}/upload-image`,
            formData,
            {
                headers: {
                    'Content-Type': 'multipart/form-data'
                }
            }
        );

        return response.data;
    } catch (error) {
        console.error('Erreur lors de l\'upload de l\'image:', error);
        throw error;
    }
}

// Supprimer l'image d'un produit
async function deleteProductImage() {
    const productId = document.getElementById('productId').value;
    if (!productId) {
        showAlert('Impossible de supprimer l\'image: produit non identifié', 'danger');
        return;
    }

    if (!confirm('Êtes-vous sûr de vouloir supprimer l\'image de ce produit ?')) {
        return;
    }

    try {
        await apiRequest(`/api/products/id/${productId}/delete-image`, {
            method: 'DELETE'
        });

        // Réinitialiser l'affichage
        document.getElementById('productImagePreview').style.display = 'none';
        document.getElementById('productImagePreviewImg').src = '';
        document.getElementById('productImageFile').value = '';

        showAlert('Image supprimée avec succès', 'success');
    } catch (error) {
        console.error('Erreur lors de la suppression de l\'image:', error);
        showAlert('Erreur lors de la suppression de l\'image', 'danger');
    }
}

// ===================== Filtre variantes par arrivage =====================

function filterVariantsByArrival(arrivalId) {
    const rows = document.querySelectorAll('#variantsTbody tr[data-arrival-id]');
    rows.forEach(row => {
        if (!arrivalId || row.getAttribute('data-arrival-id') === String(arrivalId)) {
            row.style.display = '';
        } else {
            row.style.display = 'none';
        }
    });
}

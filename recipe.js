(function () {
  'use strict';

  const API_ENDPOINT = '/api/recipes';
  const PAGE_SIZE = 12;
  const QUICK_MEAL_MAX_MINUTES = 30;
  const SAVED_STORAGE_KEY = 'smart_recipe_finder_saved_v1';

  const state = {
    recipes: [],
    totalResults: 0,
    offset: 0,
    mode: 'search', // 'search' | 'random' | 'saved'
    isLoading: false,
    savedMap: loadSavedRecipes(),
    detailCache: new Map(),
    lastFocusedElement: null
  };

  const els = {
    form: document.getElementById('search-form'),
    queryInput: document.getElementById('query-input'),
    ingredientsInput: document.getElementById('ingredients-input'),
    dietSelect: document.getElementById('diet-select'),
    cuisineSelect: document.getElementById('cuisine-select'),
    intoleranceSelect: document.getElementById('intolerance-select'),
    timeSelect: document.getElementById('time-select'),
    sortSelect: document.getElementById('sort-select'),
    searchBtn: document.getElementById('search-btn'),
    clearFiltersBtn: document.getElementById('clear-filters-btn'),
    surpriseBtn: document.getElementById('surprise-btn'),
    savedToggleBtn: document.getElementById('saved-toggle-btn'),
    savedCount: document.getElementById('saved-count'),
    brandReset: document.getElementById('brand-reset'),
    chipButtons: Array.from(document.querySelectorAll('.chip-btn')),
    errorBanner: document.getElementById('error-banner'),
    resultsMeta: document.getElementById('results-meta'),
    activeFilters: document.getElementById('active-filters'),
    recipeGrid: document.getElementById('recipe-grid'),
    loadMoreWrap: document.getElementById('load-more-wrap'),
    loadMoreBtn: document.getElementById('load-more-btn'),
    modal: document.getElementById('recipe-modal'),
    modalBackdrop: document.getElementById('modal-backdrop'),
    modalCloseBtn: document.getElementById('modal-close-btn'),
    modalBody: document.getElementById('modal-body')
  };

  function loadSavedRecipes() {
    try {
      const raw = localStorage.getItem(SAVED_STORAGE_KEY);
      if (!raw) return new Map();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Map();
      const map = new Map();
      for (const item of parsed) {
        if (item && typeof item.id === 'number') {
          map.set(item.id, item);
        }
      }
      return map;
    } catch (_err) {
      return new Map();
    }
  }

  function persistSavedRecipes() {
    try {
      const list = Array.from(state.savedMap.values());
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(list));
    } catch (_err) {
      // Ignore storage quota errors cleanly.
    }
    updateSavedCount();
  }

  function updateSavedCount() {
    els.savedCount.textContent = String(state.savedMap.size);
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stripHtml(html) {
    if (!html) return '';
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    return (tmp.textContent || tmp.innerText || '').trim();
  }

  function safeExternalUrl(url) {
    if (typeof url !== 'string') return '';
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch (_err) {
      return '';
    }
    return '';
  }

  function parseIngredientList(raw) {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function syncChipStates() {
    const current = new Set(
      parseIngredientList(els.ingredientsInput.value).map((item) => item.toLowerCase())
    );
    for (const btn of els.chipButtons) {
      const ing = (btn.dataset.ingredient || '').toLowerCase();
      btn.classList.toggle('is-active', current.has(ing));
    }
  }

  function toggleIngredientChip(ingredient) {
    const list = parseIngredientList(els.ingredientsInput.value);
    const lowerTarget = ingredient.toLowerCase();
    const existingIndex = list.findIndex((item) => item.toLowerCase() === lowerTarget);

    if (existingIndex >= 0) {
      list.splice(existingIndex, 1);
    } else {
      list.push(ingredient);
    }

    els.ingredientsInput.value = list.join(', ');
    syncChipStates();
  }

  function getFormFilters() {
    return {
      query: els.queryInput.value.trim(),
      includeIngredients: parseIngredientList(els.ingredientsInput.value).join(','),
      diet: els.dietSelect.value,
      cuisine: els.cuisineSelect.value,
      intolerances: els.intoleranceSelect.value,
      maxReadyTime: els.timeSelect.value,
      sort: els.sortSelect.value
    };
  }

  function showError(message) {
    els.errorBanner.textContent = message;
    els.errorBanner.hidden = false;
  }

  function clearError() {
    els.errorBanner.textContent = '';
    els.errorBanner.hidden = true;
  }

  function renderSkeletons(count) {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i += 1) {
      const box = document.createElement('div');
      box.className = 'skeleton-card';
      box.setAttribute('aria-hidden', 'true');
      fragment.appendChild(box);
    }
    els.recipeGrid.innerHTML = '';
    els.recipeGrid.appendChild(fragment);
  }

  function renderActiveFilterPills(filters) {
    if (state.mode !== 'search') {
      els.activeFilters.innerHTML = '';
      return;
    }

    const pills = [];
    if (filters.query) pills.push(`Search: ${filters.query}`);
    if (filters.includeIngredients) pills.push(`Pantry: ${filters.includeIngredients}`);
    if (filters.diet) pills.push(`Diet: ${filters.diet}`);
    if (filters.cuisine) pills.push(`Cuisine: ${filters.cuisine}`);
    if (filters.intolerances) pills.push(`No ${filters.intolerances}`);
    if (filters.maxReadyTime) pills.push(`≤ ${filters.maxReadyTime} mins`);

    els.activeFilters.innerHTML = pills
      .map((label) => `<span class="filter-pill">${escapeHtml(label)}</span>`)
      .join('');
  }

  function isQuickMeal(recipe) {
    return (
      typeof recipe.readyInMinutes === 'number' &&
      recipe.readyInMinutes > 0 &&
      recipe.readyInMinutes <= QUICK_MEAL_MAX_MINUTES
    );
  }

  function renderQuickMealBadge(recipe) {
    if (!isQuickMeal(recipe)) return '';
    return '<span class="quick-meal-badge" title="Ready in 30 minutes or less">⚡ Quick Meal</span>';
  }

  function buildRecipeTags(recipe) {
    const tags = [];
    if (recipe.vegetarian) tags.push('Vegetarian');
    if (recipe.vegan) tags.push('Vegan');
    if (recipe.glutenFree) tags.push('Gluten Free');
    if (recipe.dairyFree) tags.push('Dairy Free');
    if (tags.length === 0 && Array.isArray(recipe.diets)) {
      for (const diet of recipe.diets.slice(0, 2)) {
        tags.push(diet);
      }
    }
    return tags.slice(0, 3);
  }

  function toSavedSummary(recipe) {
    return {
      id: recipe.id,
      title: recipe.title,
      image: recipe.image,
      readyInMinutes: recipe.readyInMinutes,
      servings: recipe.servings,
      vegetarian: Boolean(recipe.vegetarian),
      vegan: Boolean(recipe.vegan),
      glutenFree: Boolean(recipe.glutenFree),
      dairyFree: Boolean(recipe.dairyFree),
      diets: Array.isArray(recipe.diets) ? recipe.diets.slice(0, 3) : []
    };
  }

  function renderRecipes() {
    els.recipeGrid.innerHTML = '';

    if (state.recipes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      if (state.mode === 'saved') {
        empty.innerHTML = `
          <h2>No saved recipes yet</h2>
          <p>Tap the heart icon on any recipe card to save it here for quick access.</p>
          <button type="button" class="btn btn-primary" id="empty-discover-btn">Explore Recipes</button>
        `;
      } else {
        empty.innerHTML = `
          <h2>No matching recipes found</h2>
          <p>Try broadening your keywords, removing a dietary filter, or trying fewer ingredients.</p>
          <button type="button" class="btn btn-secondary" id="empty-reset-btn">Reset Filters</button>
        `;
      }
      els.recipeGrid.appendChild(empty);
      els.loadMoreWrap.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const recipe of state.recipes) {
      const isSaved = state.savedMap.has(recipe.id);
      const card = document.createElement('article');
      card.className = 'recipe-card';

      const imageSrc = recipe.image || 'https://spoonacular.com/recipeImages/placeholder.jpg';
      const readyTime = recipe.readyInMinutes ? `${recipe.readyInMinutes} mins` : 'Time N/A';
      const servings = recipe.servings ? `${recipe.servings} servings` : '';
      const tags = buildRecipeTags(recipe);

      const usedCount = typeof recipe.usedIngredientCount === 'number' ? recipe.usedIngredientCount : null;
      const missedCount = typeof recipe.missedIngredientCount === 'number' ? recipe.missedIngredientCount : null;
      const pantryHtml =
        usedCount !== null && usedCount > 0
          ? `<div class="pantry-match">${usedCount} pantry match${usedCount === 1 ? '' : 'es'}${
              missedCount !== null ? ` <span class="pantry-missing">&middot; ${missedCount} missing</span>` : ''
            }</div>`
          : '';

      const tagsHtml = tags
        .map((tag) => `<span class="diet-tag">${escapeHtml(tag)}</span>`)
        .join('');

      const quickMealHtml = renderQuickMealBadge(recipe);

      card.innerHTML = `
        <div class="card-media">
          <img src="${escapeHtml(imageSrc)}" alt="${escapeHtml(recipe.title)}" loading="lazy">
          ${quickMealHtml}
          <button
            type="button"
            class="card-save-btn ${isSaved ? 'is-saved' : ''}"
            data-action="toggle-save"
            data-id="${recipe.id}"
            aria-label="${isSaved ? 'Remove from saved recipes' : 'Save recipe'}"
            aria-pressed="${isSaved ? 'true' : 'false'}"
          >${isSaved ? '♥' : '♡'}</button>
        </div>
        <div class="card-body">
          <h2 class="card-title">${escapeHtml(recipe.title)}</h2>
          <div class="card-meta">
            <span>⏱ ${escapeHtml(readyTime)}</span>
            ${servings ? `<span>🍽 ${escapeHtml(servings)}</span>` : ''}
          </div>
          ${pantryHtml}
          ${tagsHtml ? `<div class="card-tags">${tagsHtml}</div>` : ''}
          <div class="card-footer">
            <button
              type="button"
              class="btn btn-secondary card-view-btn"
              data-action="view-recipe"
              data-id="${recipe.id}"
            >View Recipe</button>
          </div>
        </div>
      `;

      fragment.appendChild(card);
    }

    els.recipeGrid.appendChild(fragment);

    const hasMore =
      state.mode === 'search' && state.recipes.length < state.totalResults;
    els.loadMoreWrap.hidden = !hasMore;
  }

  function updateResultsMeta(filters) {
    if (state.mode === 'saved') {
      els.resultsMeta.textContent = `Saved Recipes (${state.recipes.length})`;
      renderActiveFilterPills(filters);
      return;
    }

    if (state.mode === 'random') {
      els.resultsMeta.textContent = `Chef's Picks (${state.recipes.length} random recipes)`;
      renderActiveFilterPills(filters);
      return;
    }

    if (state.totalResults === 0) {
      els.resultsMeta.textContent = '0 recipes found';
    } else {
      els.resultsMeta.textContent = `Showing ${state.recipes.length} of ${state.totalResults} recipes`;
    }
    renderActiveFilterPills(filters);
  }

  async function callRecipesApi(paramsObj) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(paramsObj)) {
      if (value !== undefined && value !== null && String(value) !== '') {
        params.set(key, String(value));
      }
    }

    const response = await fetch(`${API_ENDPOINT}?${params.toString()}`);
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      const msg = (payload && payload.error) || `Request failed with status ${response.status}.`;
      throw new Error(msg);
    }

    return payload;
  }

  function setBusyState(isBusy, isLoadMore) {
    state.isLoading = isBusy;
    els.searchBtn.disabled = isBusy;
    els.surpriseBtn.disabled = isBusy;
    els.loadMoreBtn.disabled = isBusy;
    if (isLoadMore) {
      els.loadMoreBtn.textContent = isBusy ? 'Loading...' : 'Load More Recipes';
    }
  }

  async function fetchSearchRecipes({ append = false } = {}) {
    if (state.isLoading) return;
    clearError();

    state.mode = 'search';
    els.savedToggleBtn.setAttribute('aria-pressed', 'false');

    const filters = getFormFilters();
    const nextOffset = append ? state.offset + PAGE_SIZE : 0;

    setBusyState(true, append);
    if (!append) {
      els.resultsMeta.textContent = 'Searching recipes...';
      els.loadMoreWrap.hidden = true;
      renderSkeletons(6);
    }

    try {
      const data = await callRecipesApi({
        action: 'search',
        ...filters,
        number: PAGE_SIZE,
        offset: nextOffset
      });

      const incoming = Array.isArray(data.results) ? data.results : [];
      state.recipes = append ? state.recipes.concat(incoming) : incoming;
      state.totalResults = typeof data.totalResults === 'number' ? data.totalResults : state.recipes.length;
      state.offset = nextOffset;

      updateResultsMeta(filters);
      renderRecipes();
    } catch (err) {
      if (!append) {
        state.recipes = [];
        state.totalResults = 0;
        els.recipeGrid.innerHTML = '';
        els.resultsMeta.textContent = 'Unable to load recipes';
      }
      showError(err.message || 'Something went wrong while fetching recipes.');
    } finally {
      setBusyState(false, append);
    }
  }

  async function fetchRandomRecipes() {
    if (state.isLoading) return;
    clearError();

    state.mode = 'random';
    els.savedToggleBtn.setAttribute('aria-pressed', 'false');

    const filters = getFormFilters();
    const tags = [filters.diet, filters.cuisine].filter(Boolean).join(',');

    setBusyState(true, false);
    els.resultsMeta.textContent = 'Picking surprise recipes...';
    els.loadMoreWrap.hidden = true;
    renderSkeletons(6);

    try {
      const data = await callRecipesApi({
        action: 'random',
        number: 6,
        tags
      });

      state.recipes = Array.isArray(data.recipes) ? data.recipes : [];
      state.totalResults = state.recipes.length;
      state.offset = 0;

      updateResultsMeta(filters);
      renderRecipes();
    } catch (err) {
      state.recipes = [];
      els.recipeGrid.innerHTML = '';
      els.resultsMeta.textContent = 'Unable to load surprise recipes';
      showError(err.message || 'Failed to fetch random recipes.');
    } finally {
      setBusyState(false, false);
    }
  }

  function showSavedView() {
    clearError();
    state.mode = 'saved';
    els.savedToggleBtn.setAttribute('aria-pressed', 'true');
    state.recipes = Array.from(state.savedMap.values());
    state.totalResults = state.recipes.length;
    els.loadMoreWrap.hidden = true;
    updateResultsMeta(getFormFilters());
    renderRecipes();
  }

  function resetAllFiltersAndSearch() {
    els.form.reset();
    syncChipStates();
    fetchSearchRecipes({ append: false });
  }

  function toggleSavedRecipe(id) {
    if (state.savedMap.has(id)) {
      state.savedMap.delete(id);
    } else {
      const fromResults = state.recipes.find((r) => r.id === id) || state.detailCache.get(id);
      if (fromResults) {
        state.savedMap.set(id, toSavedSummary(fromResults));
      }
    }

    persistSavedRecipes();

    if (state.mode === 'saved') {
      state.recipes = Array.from(state.savedMap.values());
      updateResultsMeta(getFormFilters());
    }
    renderRecipes();
  }

  function openModalShell() {
    state.lastFocusedElement = document.activeElement;
    els.modal.hidden = false;
    document.body.style.overflow = 'hidden';
    els.modalCloseBtn.focus();
  }

  function closeModal() {
    els.modal.hidden = true;
    document.body.style.overflow = '';
    if (state.lastFocusedElement && typeof state.lastFocusedElement.focus === 'function') {
      state.lastFocusedElement.focus();
    }
  }

  function renderModalDetail(recipe) {
    const isSaved = state.savedMap.has(recipe.id);
    const ingredients = Array.isArray(recipe.extendedIngredients)
      ? recipe.extendedIngredients
      : [];

    const analyzedSteps =
      Array.isArray(recipe.analyzedInstructions) &&
      recipe.analyzedInstructions.length > 0 &&
      Array.isArray(recipe.analyzedInstructions[0].steps)
        ? recipe.analyzedInstructions[0].steps
        : [];

    const fallbackInstructions = stripHtml(recipe.instructions);
    const summaryText = stripHtml(recipe.summary);
    const shortSummary =
      summaryText.length > 360 ? `${summaryText.slice(0, 357).trim()}...` : summaryText;
    const sourceUrl = safeExternalUrl(recipe.sourceUrl);

    const ingredientsHtml = ingredients.length
      ? `<ul class="ingredients-list">${ingredients
          .map((ing) => `<li>${escapeHtml(ing.original || ing.name)}</li>`)
          .join('')}</ul>`
      : '<p>Ingredient list is unavailable for this recipe.</p>';

    let instructionsHtml = '<p>Step-by-step instructions are not available. Check the original source below.</p>';
    if (analyzedSteps.length > 0) {
      instructionsHtml = `<ol class="instructions-list">${analyzedSteps
        .map((step) => `<li>${escapeHtml(step.step)}</li>`)
        .join('')}</ol>`;
    } else if (fallbackInstructions) {
      instructionsHtml = `<p>${escapeHtml(fallbackInstructions)}</p>`;
    }

    const tags = buildRecipeTags(recipe);
    const quickBadge = renderQuickMealBadge(recipe);
    const tagsHtml =
      quickBadge || tags.length
        ? `<div class="card-tags" style="margin-top: 0.65rem;">${quickBadge}${tags
            .map((tag) => `<span class="diet-tag">${escapeHtml(tag)}</span>`)
            .join('')}</div>`
        : '';

    els.modalBody.innerHTML = `
      ${
        recipe.image
          ? `<img class="modal-hero" src="${escapeHtml(recipe.image)}" alt="${escapeHtml(recipe.title)}">`
          : ''
      }
      <div class="modal-content">
        <div class="modal-header-row">
          <h2 id="modal-title">${escapeHtml(recipe.title)}</h2>
          <button
            type="button"
            class="btn ${isSaved ? 'btn-primary' : 'btn-outline'}"
            id="modal-save-btn"
            data-id="${recipe.id}"
          >${isSaved ? '♥ Saved' : '♡ Save Recipe'}</button>
        </div>

        ${tagsHtml}

        <div class="modal-stats">
          <span>⏱ Ready in ${escapeHtml(recipe.readyInMinutes || 'N/A')} mins</span>
          <span>🍽 ${escapeHtml(recipe.servings || 'N/A')} servings</span>
          ${
            typeof recipe.healthScore === 'number'
              ? `<span>🌿 Health score: ${Math.round(recipe.healthScore)}</span>`
              : ''
          }
        </div>

        ${shortSummary ? `<p class="modal-summary">${escapeHtml(shortSummary)}</p>` : ''}

        <div class="modal-columns">
          <section>
            <h3 class="modal-section-title">Ingredients</h3>
            ${ingredientsHtml}
          </section>
          <section>
            <h3 class="modal-section-title">Instructions</h3>
            ${instructionsHtml}
          </section>
        </div>

        ${
          sourceUrl
            ? `<div class="modal-source">Original recipe: <a href="${escapeHtml(
                sourceUrl
              )}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                recipe.sourceName || sourceUrl
              )}</a></div>`
            : ''
        }
      </div>
    `;
  }

  async function openRecipeDetail(id) {
    openModalShell();

    if (state.detailCache.has(id)) {
      renderModalDetail(state.detailCache.get(id));
      return;
    }

    els.modalBody.innerHTML = '<div class="modal-loading">Loading recipe details...</div>';

    try {
      const detail = await callRecipesApi({ action: 'detail', id });
      state.detailCache.set(id, detail);
      if (!els.modal.hidden) {
        renderModalDetail(detail);
      }
    } catch (err) {
      els.modalBody.innerHTML = `
        <div class="modal-content">
          <h2 id="modal-title">Could not load recipe</h2>
          <p class="modal-summary">${escapeHtml(
            err.message || 'Please try again in a moment.'
          )}</p>
        </div>
      `;
    }
  }

  // Event listeners
  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    fetchSearchRecipes({ append: false });
  });

  els.ingredientsInput.addEventListener('input', syncChipStates);

  for (const btn of els.chipButtons) {
    btn.addEventListener('click', () => {
      const ingredient = btn.dataset.ingredient;
      if (ingredient) {
        toggleIngredientChip(ingredient);
      }
    });
  }

  els.clearFiltersBtn.addEventListener('click', resetAllFiltersAndSearch);

  els.brandReset.addEventListener('click', (event) => {
    event.preventDefault();
    resetAllFiltersAndSearch();
  });

  els.surpriseBtn.addEventListener('click', fetchRandomRecipes);

  els.savedToggleBtn.addEventListener('click', () => {
    if (state.mode === 'saved') {
      fetchSearchRecipes({ append: false });
    } else {
      showSavedView();
    }
  });

  els.loadMoreBtn.addEventListener('click', () => {
    fetchSearchRecipes({ append: true });
  });

  els.recipeGrid.addEventListener('click', (event) => {
    const emptyDiscover = event.target.closest('#empty-discover-btn');
    if (emptyDiscover) {
      fetchSearchRecipes({ append: false });
      return;
    }

    const emptyReset = event.target.closest('#empty-reset-btn');
    if (emptyReset) {
      resetAllFiltersAndSearch();
      return;
    }

    const actionBtn = event.target.closest('[data-action]');
    if (!actionBtn) return;

    const id = Number.parseInt(actionBtn.dataset.id, 10);
    if (Number.isNaN(id)) return;

    if (actionBtn.dataset.action === 'toggle-save') {
      toggleSavedRecipe(id);
    } else if (actionBtn.dataset.action === 'view-recipe') {
      openRecipeDetail(id);
    }
  });

  els.modalBody.addEventListener('click', (event) => {
    const saveBtn = event.target.closest('#modal-save-btn');
    if (!saveBtn) return;

    const id = Number.parseInt(saveBtn.dataset.id, 10);
    if (Number.isNaN(id)) return;

    toggleSavedRecipe(id);
    const detail = state.detailCache.get(id);
    if (detail) {
      renderModalDetail(detail);
    } else {
      const isSaved = state.savedMap.has(id);
      saveBtn.textContent = isSaved ? '♥ Saved' : '♡ Save Recipe';
      saveBtn.className = `btn ${isSaved ? 'btn-primary' : 'btn-outline'}`;
    }
  });

  els.modalCloseBtn.addEventListener('click', closeModal);
  els.modalBackdrop.addEventListener('click', closeModal);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.modal.hidden) {
      closeModal();
    }
  });

  // Initialize
  updateSavedCount();
  syncChipStates();
  fetchSearchRecipes({ append: false });
})();

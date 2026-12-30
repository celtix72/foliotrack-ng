/**
 * FolioTrack Signature Theme Engine
 * Instant dark/light mode toggle with zero FOUC and persistence in localStorage.
 */

(function () {
  const THEME_STORAGE_KEY = 'foliotrack_theme';

  function getSystemPreference() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function getSavedTheme() {
    return localStorage.getItem(THEME_STORAGE_KEY);
  }

  function applyTheme(theme) {
    const root = document.documentElement;
    const effectiveTheme = theme === 'system' || !theme ? getSystemPreference() : theme;

    if (effectiveTheme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }

    // Update theme toggle icons across the page if present
    updateThemeIcons(effectiveTheme);

    // Dispatch custom event for widgets, charts, and GridStack
    document.dispatchEvent(new CustomEvent('themeChanged', {
      detail: {
        theme: effectiveTheme,
        isDark: effectiveTheme === 'dark'
      }
    }));
  }

  function updateThemeIcons(effectiveTheme) {
    const toggleBtns = document.querySelectorAll('[data-theme-toggle]');
    toggleBtns.forEach(btn => {
      const sunIcon = btn.querySelector('.theme-icon-sun');
      const moonIcon = btn.querySelector('.theme-icon-moon');
      const textLabel = btn.querySelector('.theme-label');

      if (effectiveTheme === 'dark') {
        if (sunIcon) sunIcon.classList.remove('hidden');
        if (moonIcon) moonIcon.classList.add('hidden');
        if (textLabel) textLabel.textContent = 'Tema Chiaro';
      } else {
        if (sunIcon) sunIcon.classList.add('hidden');
        if (moonIcon) moonIcon.classList.remove('hidden');
        if (textLabel) textLabel.textContent = 'Tema Scuro';
      }
    });
  }

  // ==========================================
  // WIDGET TYPOGRAPHY & APPEARANCE SYSTEM
  // ==========================================
  const WIDGET_FONT_FAMILY_KEY = 'foliotrack_widget_font_family';
  const WIDGET_FONT_SIZE_KEY = 'foliotrack_widget_font_size';
  const WIDGET_FONT_VARIANT_KEY = 'foliotrack_widget_font_variant';
  const WIDGET_FONT_WEIGHT_KEY = 'foliotrack_widget_font_weight';

  const WIDGET_FONTS = {
    'inter': "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    'system': "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    'plus-jakarta': "'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
    'roboto': "'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    'jetbrains': "'JetBrains Mono', monospace"
  };

  const WIDGET_SIZES = {
    'compact': 0.90,
    'standard': 1.0,
    'large': 1.10
  };

  const WIDGET_VARIANTS = {
    'tabular-mono': "'JetBrains Mono', monospace",
    'proportional': "inherit"
  };

  const WIDGET_WEIGHTS = {
    'balanced': { title: '600', val: '700' },
    'bold': { title: '700', val: '800' }
  };

  function getSavedWidgetTypography() {
    return {
      fontFamily: localStorage.getItem(WIDGET_FONT_FAMILY_KEY) || 'inter',
      fontSize: localStorage.getItem(WIDGET_FONT_SIZE_KEY) || 'standard',
      fontVariant: localStorage.getItem(WIDGET_FONT_VARIANT_KEY) || 'tabular-mono',
      fontWeight: localStorage.getItem(WIDGET_FONT_WEIGHT_KEY) || 'balanced'
    };
  }

  function applyWidgetTypography(cfg) {
    if (!cfg) cfg = getSavedWidgetTypography();
    const root = document.documentElement;

    const family = WIDGET_FONTS[cfg.fontFamily] || WIDGET_FONTS.inter;
    const scale = WIDGET_SIZES[cfg.fontSize] || 1.0;
    const numFamily = WIDGET_VARIANTS[cfg.fontVariant] || WIDGET_VARIANTS['tabular-mono'];
    const weights = WIDGET_WEIGHTS[cfg.fontWeight] || WIDGET_WEIGHTS.balanced;

    root.style.setProperty('--ft-widget-font-family', family);
    root.style.setProperty('--ft-widget-font-scale', scale);
    root.style.setProperty('--ft-widget-num-family', numFamily);
    root.style.setProperty('--ft-widget-font-weight-title', weights.title);
    root.style.setProperty('--ft-widget-font-weight-val', weights.val);

    // Apply numerical font-variant
    if (cfg.fontVariant === 'tabular-mono') {
      root.style.setProperty('--ft-widget-num-variant', 'tabular-nums');
    } else {
      root.style.setProperty('--ft-widget-num-variant', 'normal');
    }

    document.dispatchEvent(new CustomEvent('widgetTypographyChanged', {
      detail: {
        ...cfg,
        family,
        scale,
        numFamily,
        weights
      }
    }));
  }

  // Anti-FOUC immediate execution
  const initialTheme = getSavedTheme() || getSystemPreference();
  applyTheme(initialTheme);
  applyWidgetTypography(getSavedWidgetTypography());

  // Expose global methods
  window.getWidgetTypography = function () {
    return getSavedWidgetTypography();
  };

  window.setWidgetTypography = function (cfg, persistBackend = false) {
    if (!cfg) return;

    if (cfg.fontFamily) localStorage.setItem(WIDGET_FONT_FAMILY_KEY, cfg.fontFamily);
    if (cfg.fontSize) localStorage.setItem(WIDGET_FONT_SIZE_KEY, cfg.fontSize);
    if (cfg.fontVariant) localStorage.setItem(WIDGET_FONT_VARIANT_KEY, cfg.fontVariant);
    if (cfg.fontWeight) localStorage.setItem(WIDGET_FONT_WEIGHT_KEY, cfg.fontWeight);

    const updated = getSavedWidgetTypography();
    applyWidgetTypography(updated);

    if (persistBackend) {
      try {
        fetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            widget_font_family: updated.fontFamily,
            widget_font_size: updated.fontSize,
            widget_font_variant: updated.fontVariant,
            widget_font_weight: updated.fontWeight
          })
        }).catch(err => console.warn('Could not persist widget typography to backend:', err));
      } catch (e) {
        // Ignored in non-network environments
      }
    }

    return updated;
  };

  window.WIDGET_FONTS = WIDGET_FONTS;
  window.WIDGET_SIZES = WIDGET_SIZES;
  window.WIDGET_VARIANTS = WIDGET_VARIANTS;
  window.WIDGET_WEIGHTS = WIDGET_WEIGHTS;

  // Expose global methods
  window.toggleTheme = function () {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    const newTheme = isCurrentlyDark ? 'light' : 'dark';
    localStorage.setItem(THEME_STORAGE_KEY, newTheme);
    applyTheme(newTheme);
    return newTheme;
  };

  window.setTheme = function (theme) {
    if (theme === 'system') {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
    applyTheme(theme);
  };

  window.getCurrentTheme = function () {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  };

  // Listen for OS system theme changes
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!getSavedTheme()) {
        applyTheme(e.matches ? 'dark' : 'light');
      }
    });
  }

  // ==========================================
  // FLOATING INFO TOOLTIP PORTAL (UNCLIPPED)
  // Prevents .ft-tooltip-popup from being clipped by GridStack / overflow-hidden cards
  // ==========================================
  function initTooltipPortal() {
    if (window.FolioTrackTooltip || typeof document === 'undefined' || !document.body) return;

    document.documentElement.classList.add('ft-tooltip-portal-ready');

    let portalEl = document.getElementById('ft-tooltip-portal');
    if (!portalEl) {
      portalEl = document.createElement('div');
      portalEl.id = 'ft-tooltip-portal';
      portalEl.className = 'ft-tooltip-portal';
      portalEl.setAttribute('role', 'tooltip');
      document.body.appendChild(portalEl);
    }

    let activeBtn = null;
    let activeWrapper = null;
    let isPinned = false;
    let hideTimer = null;

    function clearHideTimer() {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    }

    function hideTooltip() {
      clearHideTimer();
      portalEl.classList.remove('visible');
      if (activeWrapper) activeWrapper.classList.remove('active');
      activeBtn = null;
      activeWrapper = null;
      isPinned = false;
    }

    function extractContentHtml(wrapper, btn) {
      const inlinePopup = wrapper ? wrapper.querySelector('.ft-tooltip-popup') : null;
      if (inlinePopup && inlinePopup.innerHTML && inlinePopup.innerHTML.trim()) {
        return inlinePopup.innerHTML;
      }
      const rawTitle = btn.getAttribute('data-tooltip-title') || '';
      const rawText = btn.getAttribute('data-tooltip-text') || btn.getAttribute('title') || btn.getAttribute('aria-label') || '';
      const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `${rawTitle ? `<strong class="block font-semibold text-emerald-400 dark:text-emerald-300 mb-0.5 text-[11px] leading-tight">${esc(rawTitle)}</strong>` : ''}<span class="block">${esc(rawText)}</span>`;
    }

    function positionPortal(btn) {
      if (!btn || typeof btn.getBoundingClientRect !== 'function') return false;
      const btnRect = btn.getBoundingClientRect();
      if (!btnRect || (btnRect.width === 0 && btnRect.height === 0)) return false;

      // Suppress native browser title tooltip while floating popover is open
      if (btn.hasAttribute('title')) {
        if (!btn.dataset.ftOrigTitle) btn.dataset.ftOrigTitle = btn.getAttribute('title') || '';
        btn.removeAttribute('title');
      }

      const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
      const vh = window.innerHeight || document.documentElement.clientHeight || 768;

      // If scrolled out of viewport, close cleanly
      if (btnRect.bottom < 0 || btnRect.top > vh) {
        hideTooltip();
        return false;
      }

      // Reset coordinates before measuring so previous placement near edges cannot shrink width
      portalEl.style.left = '0px';
      portalEl.style.top = '0px';
      const pRect = portalEl.getBoundingClientRect();
      const pw = pRect.width || 240;
      const ph = pRect.height || 72;
      const gap = 10;

      let placement = 'top';
      let top = btnRect.top - ph - gap;
      if (top < 10) {
        placement = 'bottom';
        top = Math.min(vh - ph - 10, btnRect.bottom + gap);
      }
      if (top < 8) top = 8;

      const btnCenterX = btnRect.left + (btnRect.width / 2);
      const minLeft = 12;
      const maxLeft = Math.max(minLeft, vw - pw - 12);
      const left = Math.max(minLeft, Math.min(maxLeft, btnCenterX - (pw / 2)));
      const arrowX = Math.max(14, Math.min(pw - 14, btnCenterX - left));

      portalEl.setAttribute('data-placement', placement);
      portalEl.style.top = `${Math.round(top)}px`;
      portalEl.style.left = `${Math.round(left)}px`;
      portalEl.style.setProperty('--ft-arrow-x', `${Math.round(arrowX)}px`);
      return true;
    }

    function showTooltip(btn, { pinned = false } = {}) {
      if (!btn) return;
      clearHideTimer();
      const wrapper = btn.closest('.ft-tooltip-wrapper');
      if (activeWrapper && activeWrapper !== wrapper) {
        activeWrapper.classList.remove('active');
      }
      activeBtn = btn;
      activeWrapper = wrapper;
      isPinned = Boolean(pinned);

      if (activeWrapper) {
        activeWrapper.classList.toggle('active', isPinned);
      }

      portalEl.innerHTML = extractContentHtml(wrapper, btn);
      if (!positionPortal(btn)) return;
      portalEl.classList.add('visible');
    }

    function toggleTooltip(btn) {
      if (!btn) return;
      if (isPinned && activeBtn === btn && portalEl.classList.contains('visible')) {
        hideTooltip();
      } else {
        showTooltip(btn, { pinned: true });
      }
    }

    // Hover support (capture phase since mouseenter/mouseleave do not bubble)
    document.addEventListener('mouseenter', (e) => {
      if (!e.target || typeof e.target.closest !== 'function') return;
      const wrapper = e.target.closest('.ft-tooltip-wrapper');
      if (!wrapper) return;
      if (isPinned && activeWrapper !== wrapper) return;
      const btn = wrapper.querySelector('.ft-tooltip-btn') || e.target;
      showTooltip(btn, { pinned: isPinned && activeWrapper === wrapper });
    }, true);

    document.addEventListener('mouseleave', (e) => {
      if (!e.target || typeof e.target.closest !== 'function') return;
      const wrapper = e.target.closest('.ft-tooltip-wrapper');
      if (!wrapper || isPinned) return;
      clearHideTimer();
      hideTimer = setTimeout(() => {
        if (!isPinned) hideTooltip();
      }, 90);
    }, true);

    portalEl.addEventListener('mouseenter', clearHideTimer);
    portalEl.addEventListener('mouseleave', () => {
      if (!isPinned) {
        clearHideTimer();
        hideTimer = setTimeout(() => {
          if (!isPinned) hideTooltip();
        }, 90);
      }
    });

    // Keyboard focus accessibility
    document.addEventListener('focusin', (e) => {
      if (!e.target || typeof e.target.closest !== 'function') return;
      const btn = e.target.closest('.ft-tooltip-btn');
      if (btn && !isPinned) showTooltip(btn, { pinned: false });
    });

    document.addEventListener('focusout', (e) => {
      if (!e.target || typeof e.target.closest !== 'function') return;
      const btn = e.target.closest('.ft-tooltip-btn');
      if (btn && !isPinned) hideTooltip();
    });

    // Click / mobile tap toggle
    document.addEventListener('click', (e) => {
      if (!e.target || typeof e.target.closest !== 'function') return;
      const btn = e.target.closest('.ft-tooltip-btn');
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        toggleTooltip(btn);
        return;
      }
      if (!e.target.closest('#ft-tooltip-portal')) {
        hideTooltip();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideTooltip();
    });

    const reposition = () => {
      if (activeBtn && portalEl.classList.contains('visible')) {
        positionPortal(activeBtn);
      }
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);

    window.FolioTrackTooltip = {
      show: showTooltip,
      hide: hideTooltip,
      toggle: toggleTooltip,
      reposition
    };
  }

  // Initialize button handlers once DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      const effective = window.getCurrentTheme();
      updateThemeIcons(effective);

      document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          window.toggleTheme();
        });
      });

      initTooltipPortal();
    });
  } else {
    initTooltipPortal();
  }
})();


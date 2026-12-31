(() => {
  'use strict';

  // -------------------------------------------------------------------------
  // 1. Two-state Theme Toggle (synced with <meta name="color-scheme">)
  // -------------------------------------------------------------------------
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  const themeToggleBtn = document.getElementById('theme-toggle');
  const darkMql = window.matchMedia('(prefers-color-scheme: dark)');

  function getStoredScheme() {
    try {
      const val = localStorage.getItem('color-scheme');
      return val === 'light' || val === 'dark' ? val : null;
    } catch {
      return null;
    }
  }

  function applyColorScheme(value) {
    if (!colorSchemeMeta) return;
    colorSchemeMeta.content = value ?? 'light dark';
  }

  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
      const systemScheme = darkMql.matches ? 'dark' : 'light';
      const currentRendered = getStoredScheme() ?? systemScheme;
      const target = currentRendered === 'dark' ? 'light' : 'dark';

      try {
        if (target === systemScheme) {
          localStorage.removeItem('color-scheme');
          applyColorScheme(null);
        } else {
          localStorage.setItem('color-scheme', target);
          applyColorScheme(target);
        }
      } catch {
        applyColorScheme(target);
      }
    });
  }

  window.addEventListener('storage', (event) => {
    if (event.key === 'color-scheme') {
      applyColorScheme(getStoredScheme());
    }
  });

  // -------------------------------------------------------------------------
  // 2. Mobile Navigation Drawer (<dialog> + native CSS scroll-snap swipe)
  // -------------------------------------------------------------------------
  const drawer = document.getElementById('mobile-drawer');
  const drawerOpenBtn = document.getElementById('drawer-open');
  const drawerCloseBtn = document.getElementById('drawer-close');
  const drawerScroller = drawer?.querySelector('.Drawer-scroller');
  const drawerSheet = drawer?.querySelector('.Drawer-sheet');

  if (drawer && drawerOpenBtn && drawerCloseBtn && drawerScroller && drawerSheet) {
    async function openDrawer() {
      if (drawer.open) return;
      drawer.showModal();

      if (!CSS.supports('scroll-initial-target', 'nearest')) {
        drawerScroller.scrollTo({ left: drawerScroller.offsetWidth, behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }

      drawerScroller.scrollTo({ left: 0, behavior: 'auto' });
    }

    function closeDrawer() {
      if (!drawer.open) return;
      drawerScroller.scrollTo({ left: drawerScroller.offsetWidth, behavior: 'auto' });
    }

    function onDrawerOpened() {
      drawerOpenBtn.setAttribute('aria-expanded', 'true');
    }

    function onDrawerClosed() {
      if (drawer.open) drawer.close();
      drawerOpenBtn.setAttribute('aria-expanded', 'false');
    }

    const visibleThreshold = Math.max(0.001, 1 / Math.max(window.innerWidth, 320));
    const drawerObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry || !drawer.open) return;
        if (entry.intersectionRatio < visibleThreshold) onDrawerClosed();
        if (entry.intersectionRatio === 1) onDrawerOpened();
      },
      { root: drawer, threshold: [visibleThreshold, 1] },
    );
    drawerObserver.observe(drawerSheet);

    if (!CSS.supports('animation-timeline: scroll()')) {
      drawerScroller.addEventListener('scroll', () => {
        const width = drawerSheet.offsetWidth || 1;
        const ratio = Math.max(0, Math.min(1, 1 - drawerScroller.scrollLeft / width));
        drawer.style.setProperty('--drawer-backdrop', String(ratio));
      });
    }

    drawerOpenBtn.addEventListener('click', () => void openDrawer());
    drawerCloseBtn.addEventListener('click', closeDrawer);

    drawer.addEventListener('click', (event) => {
      if (!drawerSheet.contains(event.target)) {
        closeDrawer();
      }
    });

    drawer.addEventListener('cancel', (event) => {
      if (event.cancelable) {
        event.preventDefault();
        closeDrawer();
      }
    });

    drawerSheet.querySelectorAll('a[href^="#"]').forEach((link) => {
      link.addEventListener('click', () => {
        onDrawerClosed();
      });
    });
  }

  // -------------------------------------------------------------------------
  // 3. Accessible Tabs (selection follows focus + hidden="until-found")
  // -------------------------------------------------------------------------
  document.querySelectorAll('.tabs').forEach((tabsRoot) => {
    const tablist = tabsRoot.querySelector('[role="tablist"]');
    const tabs = Array.from(tabsRoot.querySelectorAll('[role="tab"]'));
    const panels = Array.from(tabsRoot.querySelectorAll('[role="tabpanel"]'));
    if (!tablist || tabs.length === 0) return;

    function selectTab(nextTab, shouldFocus = false) {
      const targetIndex = tabs.indexOf(nextTab);
      if (targetIndex === -1) return;

      tabs.forEach((tab, idx) => {
        const isSelected = idx === targetIndex;
        tab.setAttribute('aria-selected', String(isSelected));
        tab.tabIndex = isSelected ? 0 : -1;
      });

      panels.forEach((panel, idx) => {
        const isSelected = idx === targetIndex;
        if (isSelected) {
          panel.removeAttribute('hidden');
        } else {
          panel.setAttribute('hidden', 'until-found');
        }
      });

      nextTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (shouldFocus) nextTab.focus();
    }

    tabs.forEach((tab, idx) => {
      tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;

      tab.addEventListener('click', () => selectTab(tab, false));

      tab.addEventListener('keydown', (event) => {
        let nextIdx = idx;
        if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') nextIdx = 0;
        else if (event.key === 'End') nextIdx = tabs.length - 1;
        else return;

        event.preventDefault();
        selectTab(tabs[nextIdx], true);
      });
    });

    panels.forEach((panel, idx) => {
      panel.addEventListener('beforematch', () => {
        if (tabs[idx]) selectTab(tabs[idx], false);
      });
    });
  });

  // -------------------------------------------------------------------------
  // 4. Copy Buttons (code blocks + install bar)
  // -------------------------------------------------------------------------
  document.querySelectorAll('[data-copy-target], .code-block .copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetId = btn.getAttribute('data-copy-target');
      const codeEl = targetId
        ? document.getElementById(targetId)
        : btn.closest('.code-block')?.querySelector('code');
      const text = codeEl?.textContent?.trim() ?? '';
      if (!text) return;

      const original = btn.textContent;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied';
      } catch {
        btn.textContent = 'Failed';
      }
      setTimeout(() => {
        btn.textContent = original;
      }, 1500);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Quick Search Dialog (Cmd/Ctrl+K or /)
  // -------------------------------------------------------------------------
  const searchDialog = document.getElementById('search-dialog');
  const searchOpenBtn = document.getElementById('search-open');
  const searchCloseBtn = document.getElementById('search-close');
  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');

  if (searchDialog && searchOpenBtn && searchInput && searchResults) {
    const sections = Array.from(document.querySelectorAll('section[id], header[id]')).map((el) => {
      const heading = el.querySelector('h1, h2')?.textContent?.trim() ?? el.id;
      const keywords = el.getAttribute('data-keywords') ?? '';
      const snippet = el.querySelector('p')?.textContent?.trim() ?? '';
      return { id: el.id, heading, keywords, snippet };
    });

    function renderSearch(query) {
      const q = query.trim().toLowerCase();
      const matches = q
        ? sections.filter(
            (s) =>
              s.heading.toLowerCase().includes(q) ||
              s.keywords.toLowerCase().includes(q) ||
              s.snippet.toLowerCase().includes(q),
          )
        : sections;

      searchResults.innerHTML = '';
      if (matches.length === 0) {
        const li = document.createElement('li');
        li.className = 'search-empty';
        li.textContent = `No sections matching "${query}".`;
        searchResults.appendChild(li);
        return;
      }

      for (const item of matches) {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = `#${item.id}`;
        a.innerHTML = `<span class="search-result-title"></span><span class="search-result-meta"></span>`;
        a.querySelector('.search-result-title').textContent = item.heading;
        a.querySelector('.search-result-meta').textContent =
          item.snippet.length > 96 ? `${item.snippet.slice(0, 96)}…` : item.snippet;
        a.addEventListener('click', () => {
          searchDialog.close();
        });
        li.appendChild(a);
        searchResults.appendChild(li);
      }
    }

    function openSearch() {
      renderSearch('');
      searchInput.value = '';
      searchDialog.showModal();
      searchInput.focus();
    }

    searchOpenBtn.addEventListener('click', openSearch);
    searchCloseBtn?.addEventListener('click', () => searchDialog.close());

    searchDialog.addEventListener('click', (event) => {
      if (event.target === searchDialog) searchDialog.close();
    });

    searchInput.addEventListener('input', () => renderSearch(searchInput.value));
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        searchDialog.close();
      }
    });

    document.addEventListener('keydown', (event) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (searchDialog.open) searchDialog.close();
        else openSearch();
      } else if (event.key === '/' && !isTyping && !searchDialog.open) {
        event.preventDefault();
        openSearch();
      }
    });
  }

  // -------------------------------------------------------------------------
  // 6. Active Section Scrollspy (Sidebar + Right TOC)
  // -------------------------------------------------------------------------
  const observedSections = Array.from(document.querySelectorAll('section[id], header[id]'));
  const navLinks = Array.from(document.querySelectorAll('.nav-link[href^="#"], .toc-link[href^="#"]'));

  if (observedSections.length > 0 && navLinks.length > 0) {
    const spy = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const activeId = visible[0]?.target.id;
        if (!activeId) return;

        navLinks.forEach((link) => {
          const matches = link.getAttribute('href') === `#${activeId}`;
          if (matches) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        });
      },
      { rootMargin: '-18% 0px -68% 0px', threshold: 0 },
    );

    observedSections.forEach((sec) => spy.observe(sec));
  }
})();

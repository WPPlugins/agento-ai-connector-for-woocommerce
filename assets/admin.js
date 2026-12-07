(function () {
  'use strict';

  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const key = params.get('agento_key');
  const state = params.get('agento_state');
  if (key && state && window.AgentoWoo) {
    const body = new URLSearchParams({
      action: 'agento_save_oauth_result',
      nonce: window.AgentoWoo.nonce,
      api_key: key,
      state: state,
    });
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    fetch(window.AgentoWoo.ajaxUrl, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString(),
    })
      .then((response) => response.json())
      .then((result) => {
        const query = new URLSearchParams(window.location.search);
        query.set('agento_notice', result.success ? 'connection_ok' : 'connection_failed');
        window.location.replace(window.location.pathname + '?' + query.toString());
      })
      .catch(() => {
        window.location.replace(window.location.pathname + '?page=agento-ai-connector-for-woocommerce&tab=settings&agento_notice=connection_failed');
      });
  }

  const selectionKey = 'agentoWooProductSelection';
  const productChecks = Array.from(document.querySelectorAll('input[name="product_ids[]"]'));
  let selected = [];
  try {
    selected = JSON.parse(window.localStorage.getItem(selectionKey) || '[]').map(String);
  } catch (_) {
    selected = [];
  }

  productChecks.forEach((checkbox) => {
    checkbox.checked = selected.includes(String(checkbox.value)) || checkbox.dataset.synced === '1';
    checkbox.addEventListener('change', () => {
      const values = new Set(selected);
      if (checkbox.checked && !values.has(String(checkbox.value)) && values.size >= 20) {
        checkbox.checked = false;
        window.alert('در هر بار همگام‌سازی حداکثر ۲۰ محصول انتخاب کنید.');
        return;
      }
      if (checkbox.checked) values.add(String(checkbox.value));
      else values.delete(String(checkbox.value));
      selected = Array.from(values);
      window.localStorage.setItem(selectionKey, JSON.stringify(selected));
    });
  });

  document.querySelectorAll('[data-select-all]').forEach((master) => {
    master.addEventListener('change', () => {
      productChecks.forEach((checkbox) => {
        checkbox.checked = master.checked;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  });

  document.querySelectorAll('[data-product-sync-form]').forEach((form) => {
    form.addEventListener('submit', () => {
      const pageIds = new Set(productChecks.map((item) => String(item.value)));
      const checkedIds = new Set(productChecks.filter((item) => item.checked).map((item) => String(item.value)));
      selected.forEach((id) => {
        if (pageIds.has(id) || checkedIds.has(id)) return;
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = 'product_ids[]';
        input.value = id;
        form.appendChild(input);
      });
    });
  });

  if (new URLSearchParams(window.location.search).get('agento_notice') === 'products_queued') {
    window.localStorage.removeItem(selectionKey);
  }

  const productProgress = document.querySelector('[data-product-sync-progress]');
  if (productProgress && window.AgentoWoo) {
    const refreshProductProgress = async () => {
      try {
        const query = new URLSearchParams({ action: 'agento_product_sync_status', nonce: window.AgentoWoo.productSyncNonce });
        const response = await fetch(window.AgentoWoo.ajaxUrl + '?' + query, { credentials: 'same-origin', cache: 'no-store' });
        const result = await response.json();
        if (result.success && result.data) {
          productProgress.textContent = result.data.message || '';
          if (result.data.running) window.setTimeout(refreshProductProgress, 5000);
        }
      } catch (_) {
        window.setTimeout(refreshProductProgress, 10000);
      }
    };
    refreshProductProgress();
  }

  const progress = document.querySelector('[data-historical-progress]');
  if (progress && window.AgentoWoo) {
    const refreshProgress = async () => {
      try {
        const query = new URLSearchParams({ action: 'agento_historical_sync_status', nonce: window.AgentoWoo.syncNonce });
        const response = await fetch(window.AgentoWoo.ajaxUrl + '?' + query, { credentials: 'same-origin', cache: 'no-store' });
        const result = await response.json();
        if (!result.success || !result.data || !result.data.started_at) return;
        const state = result.data;
        progress.hidden = false;
        const processed = Number(state.processed || 0);
        const total = Number(state.total || 0);
        progress.querySelector('[data-progress-bar]').style.width = (total ? Math.min(100, Math.round(processed * 100 / total)) : (state.running ? 0 : 100)) + '%';
        const label = state.running ? 'در حال همگام‌سازی' : (state.failed || (state.errors && state.errors.length) ? 'پایان با خطا' : 'همگام‌سازی پایان یافت');
        progress.querySelector('[data-progress-text]').textContent = label + ' · بررسی‌شده: ' + processed.toLocaleString('fa-IR') + ' از ' + total.toLocaleString('fa-IR') + ' · موفق: ' + Number(state.succeeded || 0).toLocaleString('fa-IR') + ' · ناموفق: ' + Number(state.failed || 0).toLocaleString('fa-IR');
        progress.querySelector('[data-progress-errors]').textContent = (state.errors || []).join(' | ');
        if (state.running) window.setTimeout(refreshProgress, 5000);
      } catch (_) {
        progress.hidden = false;
        progress.querySelector('[data-progress-text]').textContent = 'دریافت وضعیت ناموفق بود؛ در حال تلاش مجدد…';
        window.setTimeout(refreshProgress, 10000);
      }
    };
    refreshProgress();
  }
})();
